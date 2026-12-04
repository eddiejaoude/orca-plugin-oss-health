// Community engagement evidence (docs/architecture.md, "Unscored signals"). Read only with a
// credential, after every other GitHub request, within its own budget of `engagementBudget` requests.
// Every request is a GET to api.github.com through the client. Responses are narrowed to numbers,
// flags and dates before they are cached: no title, body, login or name is kept. Bots are dropped
// here: users of type `Bot` and logins ending in `[bot]`.
import { recentDays, yearDays } from '../core/engagement.ts'
import type {
  EngagementComment,
  EngagementEvidence,
  EngagementItem,
  Fact,
  UnavailableReason,
} from '../core/types.ts'
import { type GitHubClient, number, object } from './client.ts'
import { hasNextPage, text } from './decode.ts'

/** Pages each list may read; together the engagement budget, separate from the evidence budget. */
export const engagementPages = { commits: 1, releases: 2, items: 4, comments: 5 } as const
export const engagementBudget = Object.values(engagementPages).reduce((sum, pages) => sum + pages, 0)

const perPage = 100
/** GitHub's contributor statistics list at most this many people. */
const statisticsCap = 100
const day = 86_400_000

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

/** The user's numeric id, or null for a deleted account; whether it is a bot. Never the login. */
function person(value: unknown): { id: number | null; bot: boolean } {
  if (value === null) return { id: null, bot: false }
  const user = object(value)
  const login = typeof user.login === 'string' ? user.login : ''
  return { id: number(user.id), bot: user.type === 'Bot' || login.endsWith('[bot]') }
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

/** One page of `GET /repos/{o}/{r}/issues`: people's items opened or closed on or after `since`. */
export function itemPage(since: number) {
  return (value: unknown, headers: Headers): { items: EngagementItem[]; hasNext: boolean } => {
    if (!Array.isArray(value)) throw new Error('Invalid GitHub issue list')
    const items: EngagementItem[] = []
    for (const entry of value) {
      const fields = object(entry)
      const author = person(fields.user)
      if (author.bot) continue
      const pull = fields.pull_request == null ? null : object(fields.pull_request)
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
        bot: false,
        maintainer: role === 'maintainer',
        firstTime: role === 'first-time',
        open: fields.state === 'open',
        createdAt,
        closedAt,
        mergedAt: pull?.merged_at == null ? null : isoDate(pull.merged_at),
      })
    }
    return { items, hasNext: hasNextPage(headers) }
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
 * One page of `GET /repos/{o}/{r}/releases`, newest created first: the publication dates on or after
 * `since`, and whether the page reached a release created before it. Drafts have no date.
 */
export function releasePage(since: number) {
  return (value: unknown, headers: Headers): { dates: string[]; reachedStart: boolean; hasNext: boolean } => {
    if (!Array.isArray(value)) throw new Error('Invalid GitHub release list')
    const dates: string[] = []
    let reachedStart = false
    for (const entry of value) {
      const fields = object(entry)
      if (Date.parse(isoDate(fields.created_at)) < since) reachedStart = true
      if (fields.draft === true || fields.published_at == null) continue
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
async function readPages<P extends { hasNext: boolean }, T>(
  client: GitHubClient,
  list: string,
  pages: number,
  decode: (value: unknown, headers: Headers) => P,
  cacheVariant: string,
  take: (page: P) => { values: readonly T[]; done: boolean },
  what: string,
): Promise<Fact<T[]>> {
  const values: T[] = []
  for (let page = 1; page <= pages; page += 1) {
    // Only the Link header says whether another page exists. The supplied URL is never requested.
    const fact = await client.get(page === 1 ? list : `${list}&page=${page}`, decode, { cacheVariant })
    if (!fact.ok) return fact
    const next = take(fact.value)
    values.push(...next.values)
    if (next.done || !fact.value.hasNext) return { ok: true, value: values }
  }
  return truncated(what)
}

/**
 * The engagement evidence for one repository, or unavailable without a credential. `empty` skips the
 * contributor statistics for a repository with no commits. The windows start at UTC midnight, so the
 * request paths, and with them the cache keys, stay the same through the day.
 */
export async function collectEngagement(
  client: GitHubClient,
  route: string,
  { now, empty }: { now: Date; empty: boolean },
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

  let commits: Fact<number[]> = { ok: true, value: [] }
  if (!empty) {
    const stats = await client.get(`${route}/stats/contributors`, contributorCommits(yearStart), {
      cacheVariant: year,
    })
    commits = !stats.ok
      ? stats
      : stats.value.capped
        ? truncated('contributors')
        : { ok: true, value: stats.value.counts }
  }
  const releases = await readPages(
    client,
    `${route}/releases?per_page=${perPage}`,
    engagementPages.releases,
    releasePage(yearStart),
    year,
    (page) => ({ values: page.dates, done: page.reachedStart }),
    'releases',
  )
  const since = encodeURIComponent(`${recentSince}T00:00:00Z`)
  const items = await readPages(
    client,
    `${route}/issues?state=all&sort=updated&direction=desc&since=${since}&per_page=${perPage}`,
    engagementPages.items,
    itemPage(recentStart),
    recent,
    (page) => ({ values: page.items, done: false }),
    'issues and pull requests',
  )
  // Without the items, the comments can't be matched to anything: no request is made for them.
  const comments = items.ok
    ? await readPages(
        client,
        `${route}/issues/comments?sort=created&direction=asc&since=${since}&per_page=${perPage}`,
        engagementPages.comments,
        commentPage(recentStart),
        recent,
        (page) => ({ values: page.comments, done: false }),
        'comments',
      )
    : items
  return {
    ok: true,
    value: { until: now.toISOString(), recentSince, yearSince, items, comments, releases, commits },
  }
}
