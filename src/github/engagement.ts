// Community engagement evidence (docs/architecture.md, "Unscored signals"). Read only with a
// credential, after every other GitHub request, within its own budget of `engagementBudget` requests.
// Every request is a GET to api.github.com through the client. Responses are narrowed to numbers,
// flags and dates before they are cached: no title, body, login or name is kept. Automation is dropped
// here (`isAutomation`).
import { recentDays, reviewSample, sampledPulls, yearDays } from '../core/engagement.ts'
import type {
  EngagementComment,
  EngagementEvidence,
  EngagementItem,
  Fact,
  UnavailableReason,
} from '../core/types.ts'
import { type GitHubClient, number, object } from './client.ts'
import { hasNextPage, text } from './decode.ts'

/**
 * Requests each source may make, separate from the evidence budget. `pulls` is one request that
 * confirms a private repository's issue list includes pull requests; `reviews` is one request for each
 * of the latest pull requests opened in the window (`sampledPulls`).
 */
export const engagementPages = {
  commits: 1,
  releases: 2,
  items: 4,
  pulls: 1,
  comments: 5,
  reviews: reviewSample,
} as const
/**
 * The most requests one audit can make. `pulls` is left out: it runs only when the issue list held no
 * pull request, and then there is none to review, so it and `reviews` never both happen.
 */
export const engagementBudget =
  engagementPages.commits +
  engagementPages.releases +
  engagementPages.items +
  engagementPages.comments +
  engagementPages.reviews
/** Review requests in flight at once. */
const reviewConcurrency = 4

const perPage = 100
/** GitHub's contributor statistics list at most this many people, over the repository's whole history. */
const statisticsCap = 100
const day = 86_400_000

/**
 * Automation that comments as an ordinary account (type `User`, no `[bot]` suffix), lower case:
 * coverage, CLA and CI services and project merge bots. Each is a `User` account that GitHub search
 * shows commenting on at least 40,000 issues and pull requests (checked 2026-12-04, docs/mvp-spec.md
 * §5). A fixed list, never a guess from the name: automation missing from it counts as a person.
 */
export const automationLogins: Readonly<Record<string, true>> = {
  bors: true,
  claassistant: true,
  'codecov-commenter': true,
  'codecov-io': true,
  coveralls: true,
  elasticmachine: true,
  'facebook-github-bot': true,
  googlebot: true,
  'istio-testing': true,
  'k8s-ci-robot': true,
  kibanamachine: true,
  'knative-prow-robot': true,
  msftclas: true,
  'openshift-ci-robot': true,
  'rust-highfive': true,
  rustbot: true,
  'ti-chi-bot': true,
}

/** A user of type `Bot`, a login ending in `[bot]`, or a login in `automationLogins`. */
export function isAutomation(type: unknown, login: string): boolean {
  return type === 'Bot' || login.endsWith('[bot]') || Object.hasOwn(automationLogins, login.toLowerCase())
}

function failure(reason: UnavailableReason, message: string): Fact<never> {
  return { ok: false, reason, message }
}

const truncated = (what: string) =>
  failure('truncated', `More ${what} than the audit's request budget reads, so this was not verified.`)

/** Without a credential nothing is requested: these metrics are for authenticated audits only. */
export const unauthenticatedEngagement = failure(
  'unauthenticated',
  'Community engagement metrics need a GitHub credential.',
)

function isoDate(value: unknown): string {
  const parsed = Date.parse(text(value))
  if (!Number.isFinite(parsed)) throw new Error('Invalid GitHub date')
  return new Date(parsed).toISOString()
}

/** The user's numeric id, or null for a deleted account; whether it is automation. Never the login. */
function person(value: unknown): { id: number | null; bot: boolean } {
  if (value === null) return { id: null, bot: false }
  const user = object(value)
  return {
    id: number(user.id),
    bot: isAutomation(user.type, typeof user.login === 'string' ? user.login : ''),
  }
}

/** `YYYY-MM-DD` of the UTC day `days` before `now`. */
function dayBefore(now: Date, days: number): string {
  return new Date(now.getTime() - days * day).toISOString().slice(0, 10)
}

/** The `author_association` values that make an author a maintainer or a first-time contributor. */
const associations: Readonly<Record<string, 'maintainer' | 'first-time'>> = {
  OWNER: 'maintainer',
  MEMBER: 'maintainer',
  COLLABORATOR: 'maintainer',
  FIRST_TIME_CONTRIBUTOR: 'first-time',
  FIRST_TIMER: 'first-time',
}

/**
 * One page of `GET /repos/{o}/{r}/issues`: people's items opened or closed on or after `since`, and
 * whether the page held any pull request at all, from anyone.
 */
export function itemPage(since: number) {
  return (
    value: unknown,
    headers: Headers,
  ): { items: EngagementItem[]; sawPull: boolean; hasNext: boolean } => {
    if (!Array.isArray(value)) throw new Error('Invalid GitHub issue list')
    const items: EngagementItem[] = []
    let sawPull = false
    for (const entry of value) {
      const fields = object(entry)
      const pull = fields.pull_request == null ? null : object(fields.pull_request)
      if (pull) sawPull = true
      const author = person(fields.user)
      if (author.bot) continue
      const createdAt = isoDate(fields.created_at)
      const closedAt = fields.closed_at == null ? null : isoDate(fields.closed_at)
      if (Date.parse(createdAt) < since && (closedAt === null || Date.parse(closedAt) < since)) continue
      const role =
        typeof fields.author_association === 'string' &&
        Object.hasOwn(associations, fields.author_association)
          ? associations[fields.author_association]
          : undefined
      items.push({
        number: number(fields.number),
        pullRequest: pull !== null,
        author: author.id,
        maintainer: role === 'maintainer',
        firstTime: role === 'first-time',
        open: fields.state === 'open',
        draft: fields.draft === true,
        createdAt,
        closedAt,
        mergedAt: pull?.merged_at == null ? null : isoDate(pull.merged_at),
      })
    }
    return { items, sawPull, hasNext: hasNextPage(headers) }
  }
}

/** One page of `GET /repos/{o}/{r}/issues/comments`: people's comments made on or after `since`. */
export function commentPage(since: number) {
  return (value: unknown, headers: Headers): { comments: EngagementComment[]; hasNext: boolean } => {
    if (!Array.isArray(value)) throw new Error('Invalid GitHub comment list')
    const comments: EngagementComment[] = []
    for (const entry of value) {
      const fields = object(entry)
      const author = person(fields.user)
      const createdAt = isoDate(fields.created_at)
      if (author.bot || Date.parse(createdAt) < since) continue
      const issue = /\/issues\/(\d+)$/.exec(text(fields.issue_url))?.[1]
      if (!issue) throw new Error('Invalid GitHub comment')
      comments.push({ issue: Number(issue), author: author.id, createdAt })
    }
    return { comments, hasNext: hasNextPage(headers) }
  }
}

/**
 * The first page of `GET /repos/{o}/{r}/pulls/{n}/reviews`, oldest first: people's submitted reviews.
 * A review comment always belongs to a review, so this covers review comments too.
 */
export function reviewPage(pull: number) {
  return (value: unknown, headers: Headers): { reviews: EngagementComment[]; hasNext: boolean } => {
    if (!Array.isArray(value)) throw new Error('Invalid GitHub review list')
    const reviews: EngagementComment[] = []
    for (const entry of value) {
      const fields = object(entry)
      // A pending review is visible only to its author and has no submission time.
      if (fields.state === 'PENDING' || fields.submitted_at == null) continue
      const author = person(fields.user)
      if (!author.bot)
        reviews.push({ issue: pull, author: author.id, createdAt: isoDate(fields.submitted_at) })
    }
    return { reviews, hasNext: hasNextPage(headers) }
  }
}

/** `GET /repos/{o}/{r}/pulls?state=all&sort=updated&direction=desc&per_page=1`: when the newest-updated pull request was updated. */
export function newestPull(value: unknown): string | null {
  if (!Array.isArray(value)) throw new Error('Invalid GitHub pull request list')
  return value.length ? isoDate(object(value[0]).updated_at) : null
}

/**
 * One page of `GET /repos/{o}/{r}/releases`, newest created first: the publication dates on or after
 * `since`, and whether the page reached a release created before it. Drafts have no date; pre-releases
 * are left out.
 */
export function releasePage(since: number) {
  return (value: unknown, headers: Headers): { dates: string[]; reachedStart: boolean; hasNext: boolean } => {
    if (!Array.isArray(value)) throw new Error('Invalid GitHub release list')
    const dates: string[] = []
    let reachedStart = false
    for (const entry of value) {
      const fields = object(entry)
      if (Date.parse(isoDate(fields.created_at)) < since) reachedStart = true
      if (fields.draft === true || fields.prerelease === true || fields.published_at == null) continue
      const published = isoDate(fields.published_at)
      if (Date.parse(published) >= since) dates.push(published)
    }
    return { dates, reachedStart, hasNext: hasNextPage(headers) }
  }
}

/**
 * `GET /repos/{o}/{r}/stats/contributors`: each person's commits in the weeks starting on or after
 * `since`, without zeros, and whether GitHub's list was at its cap of 100 people.
 */
export function contributorCommits(since: number) {
  return (value: unknown): { counts: number[]; capped: boolean } => {
    if (!Array.isArray(value)) throw new Error('Invalid GitHub contributor statistics')
    const counts: number[] = []
    for (const entry of value) {
      const fields = object(entry)
      if (person(fields.author).bot) continue
      if (!Array.isArray(fields.weeks)) throw new Error('Invalid GitHub contributor statistics')
      let commits = 0
      for (const week of fields.weeks) {
        const { w, c } = object(week)
        if (number(w) * 1000 >= since) commits += number(c)
      }
      if (commits) counts.push(commits)
    }
    return { counts: counts.sort((a, b) => b - a), capped: value.length >= statisticsCap }
  }
}

/**
 * Reads up to `pages` pages of a list. Each page is one request; the list is `truncated` when it
 * needs more, and no further request is made.
 */
async function readPages<P extends { hasNext: boolean }>(
  client: GitHubClient,
  list: string,
  pages: number,
  decode: (value: unknown, headers: Headers) => P,
  cacheVariant: string,
  take: (page: P) => boolean,
  what: string,
): Promise<Fact<true>> {
  for (let page = 1; page <= pages; page += 1) {
    // Only the Link header says whether another page exists. The supplied URL is never requested.
    const fact = await client.get(page === 1 ? list : `${list}&page=${page}`, decode, { cacheVariant })
    if (!fact.ok) return fact
    if (take(fact.value) || !fact.value.hasNext) return { ok: true, value: true }
  }
  return truncated(what)
}

const ok = <T>(value: T): Fact<T> => ({ ok: true, value })

/**
 * The engagement evidence for one repository, or unavailable without a credential. `empty` skips the
 * contributor statistics for a repository with no commits; `visibility` other than `public` makes one
 * request that confirms the issue list includes pull requests. The windows start at UTC midnight, so
 * the request paths, and with them the cache keys, stay the same through the day.
 */
export async function collectEngagement(
  client: GitHubClient,
  route: string,
  { now, empty, visibility }: { now: Date; empty: boolean; visibility: 'public' | 'private' | 'internal' },
): Promise<Fact<EngagementEvidence>> {
  if (client.auth === 'anonymous') return unauthenticatedEngagement
  const remaining = client.rateLimit?.remaining
  if (remaining !== undefined && remaining < engagementBudget)
    return failure('rate_limited', 'The GitHub request budget is too low for community engagement metrics.')
  const recentSince = dayBefore(now, recentDays)
  const yearSince = dayBefore(now, yearDays)
  const recentStart = Date.parse(`${recentSince}T00:00:00Z`)
  const yearStart = Date.parse(`${yearSince}T00:00:00Z`)
  const recent = `since-${recentSince}`
  const year = `since-${yearSince}`

  let commits: Fact<number[]> = ok([])
  if (!empty) {
    const stats = await client.get(`${route}/stats/contributors`, contributorCommits(yearStart), {
      cacheVariant: year,
    })
    commits = !stats.ok
      ? stats
      : stats.value.capped
        ? failure(
            'truncated',
            `GitHub lists at most ${statisticsCap} contributors, so this was not verified.`,
          )
        : ok(stats.value.counts)
  }

  const dates: string[] = []
  const releasesRead = await readPages(
    client,
    `${route}/releases?per_page=${perPage}`,
    engagementPages.releases,
    releasePage(yearStart),
    year,
    (page) => {
      dates.push(...page.dates)
      return page.reachedStart
    },
    'releases',
  )
  const releases = releasesRead.ok ? ok(dates) : releasesRead

  // Oldest created first, so an item updated between two pages can only be served twice, never
  // skipped; the map keeps one entry per number.
  const since = encodeURIComponent(`${recentSince}T00:00:00Z`)
  const byNumber = new Map<number, EngagementItem>()
  let sawPull = false
  const itemsRead = await readPages(
    client,
    `${route}/issues?state=all&sort=created&direction=asc&since=${since}&per_page=${perPage}`,
    engagementPages.items,
    itemPage(recentStart),
    recent,
    (page) => {
      for (const item of page.items) byNumber.set(item.number, item)
      sawPull ||= page.sawPull
      return false
    },
    'issues and pull requests',
  )
  let items: Fact<EngagementItem[]> = itemsRead.ok ? ok([...byNumber.values()]) : itemsRead
  // A fine-grained token may read a private repository's issues but not its pull requests, and GitHub's
  // documentation doesn't say whether the issue list then leaves them out. One request settles it.
  if (items.ok && visibility !== 'public' && !sawPull) {
    // GitHub answers 404 when the repository has pull requests turned off: there are none to leave out.
    const newest = await client.get(
      `${route}/pulls?state=all&sort=updated&direction=desc&per_page=1`,
      newestPull,
      { notFound: null },
    )
    if (!newest.ok) items = newest
    else if (newest.value !== null && Date.parse(newest.value) >= recentStart)
      items = failure('forbidden', 'GitHub left pull requests out of the issue list for this credential.')
  }

  // With nothing opened in the window there is nothing to respond to: no comment or review is requested.
  const opened = items.ok ? items.value.filter((item) => Date.parse(item.createdAt) >= recentStart) : []
  let comments: Fact<EngagementComment[]> = items.ok ? ok([]) : items
  let reviews: Fact<EngagementComment[]> = comments
  if (opened.length) {
    const found: EngagementComment[] = []
    const commentsRead = await readPages(
      client,
      `${route}/issues/comments?sort=created&direction=asc&since=${since}&per_page=${perPage}`,
      engagementPages.comments,
      commentPage(recentStart),
      recent,
      (page) => {
        found.push(...page.comments)
        return false
      },
      'comments',
    )
    comments = commentsRead.ok ? ok(found) : commentsRead
    reviews = comments.ok ? await readReviews(client, route, sampledPulls(opened, recentStart)) : comments
  }
  return {
    ok: true,
    value: { until: now.toISOString(), recentSince, yearSince, items, comments, reviews, releases, commits },
  }
}

/**
 * The reviews of the sampled pull requests, one request each, at most `reviewConcurrency` at a time.
 * A first page with more after it and no review by someone other than the author can't settle the
 * first response, so it is `truncated`; a refused request leaves the reviews unavailable.
 */
async function readReviews(
  client: GitHubClient,
  route: string,
  pulls: readonly EngagementItem[],
): Promise<Fact<EngagementComment[]>> {
  const reviews: EngagementComment[] = []
  for (let start = 0; start < pulls.length; start += reviewConcurrency) {
    const batch = pulls.slice(start, start + reviewConcurrency)
    const pages = await Promise.all(
      batch.map((pull) =>
        client.get(`${route}/pulls/${pull.number}/reviews?per_page=${perPage}`, reviewPage(pull.number)),
      ),
    )
    for (const [index, page] of pages.entries()) {
      if (!page.ok) return page
      const author = batch[index]?.author ?? null
      const others = page.value.reviews.filter((review) => author === null || review.author !== author)
      if (!others.length && page.value.hasNext) return truncated('reviews')
      reviews.push(...others)
    }
  }
  return ok(reviews)
}
