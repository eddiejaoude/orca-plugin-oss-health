// Snapshot builders for tests. `emptySnapshot()` is a public GitHub repository with nothing in it:
// every fact is available and every check that looks for something fails. Tests add what they need.
import { listSignals } from './signals.ts'
import type {
  AuditReport,
  EngagementEvidence,
  Fact,
  FileListing,
  GitHubEvidence,
  GitHubRepo,
  RepoSnapshot,
  SignalId,
  SignalValues,
  UnavailableReason,
  Worktree,
} from './types.ts'

export const fixtureNow = new Date('2026-06-01T12:00:00Z')

export function available<T>(value: T): Fact<T> {
  return { ok: true, value }
}

export function unavailable<T>(reason: UnavailableReason, message = `unavailable: ${reason}`): Fact<T> {
  return { ok: false, reason, message }
}

export function emptyRepo(overrides: Partial<GitHubRepo> = {}): GitHubRepo {
  return {
    hasDescription: false,
    hasHomepage: false,
    topicCount: 0,
    license: null,
    visibility: 'public',
    archived: false,
    fork: false,
    parent: null,
    defaultBranch: 'main',
    hasIssues: true,
    hasDiscussions: false,
    ...overrides,
  }
}

/** A listing of committed files. */
export function listing(
  source: FileListing['source'],
  paths: string[],
  overrides: Partial<FileListing> = {},
): FileListing {
  return {
    source,
    ref: source === 'owner-defaults' ? null : 'main',
    ...(source === 'owner-defaults' ? { repository: 'acme/.github' } : {}),
    tracked: true,
    files: paths.map((path) => ({ path, committed: true })),
    truncated: false,
    ...overrides,
  }
}

/** A clean worktree whose files are `contents` (path → text), all committed. */
export function worktree(contents: Record<string, string> = {}, overrides: Partial<Worktree> = {}): Worktree {
  return {
    root: '/work/acme/widget',
    branch: 'main',
    headSha: '0000000000000000000000000000000000000000',
    dirty: false,
    listing: listing('worktree', Object.keys(contents)),
    contents,
    ...overrides,
  }
}

/** Engagement evidence collected at `fixtureNow`, with empty lists unless given. */
export function engagement(overrides: Partial<EngagementEvidence> = {}): EngagementEvidence {
  return {
    until: fixtureNow.toISOString(),
    recentSince: '2026-03-03',
    yearSince: '2025-06-01',
    items: available([]),
    comments: available([]),
    reviews: available([]),
    releases: available([]),
    commits: available([]),
    ...overrides,
  }
}

export function emptyGitHub(overrides: Partial<GitHubEvidence> = {}): GitHubEvidence {
  return {
    auth: 'anonymous',
    repo: available(emptyRepo()),
    defaultBranch: available({ name: 'main', protected: false, lastCommitAt: '2026-05-30T12:00:00Z' }),
    privateVulnerabilityReporting: available(false),
    goodFirstIssues: available(0),
    latestRelease: available(null),
    rateLimit: null,
    admin: available(null),
    engagement: unavailable('unauthenticated'),
    ...overrides,
  }
}

/**
 * A repository with nothing in it. `files` adds committed worktree files with their contents.
 * `repoTree` makes it a remote workspace instead: the worktree is unavailable and the file checks
 * read the default branch's tree on GitHub, which lists `repoTree`.
 */
export function emptySnapshot(
  options: {
    files?: Record<string, string>
    repoTree?: string[]
    github?: Partial<GitHubEvidence>
    ownerDefaults?: string[]
  } = {},
): RepoSnapshot {
  const evidence = {
    repo: { owner: 'acme', name: 'widget', fullName: 'acme/widget' },
    collectedAt: fixtureNow.toISOString(),
    ownerDefaults: available(listing('owner-defaults', options.ownerDefaults ?? [])),
    github: emptyGitHub(options.github),
  }
  if (!options.repoTree)
    return { ...evidence, fileSource: 'worktree', worktree: available(worktree(options.files)) }
  return {
    ...evidence,
    fileSource: 'repo-tree',
    worktree: unavailable('remote_workspace'),
    repoTree: available(listing('repo-tree', options.repoTree)),
  }
}

/** One signal's value: null when it was not verified, undefined when the report doesn't hold it. */
export function signalValue<K extends SignalId>(
  signals: AuditReport['signals'],
  id: K,
): SignalValues[K] | null | undefined {
  // A generic id doesn't narrow the union, so the matched value is cast to its id's type.
  return listSignals(signals).find((signal) => signal.id === id)?.value as SignalValues[K] | null | undefined
}

/**
 * Why `scan` is not linear on `input`, or undefined. `input(size)` builds hostile text of at least `size`
 * characters. Each round times `scan` on eight separate 32 KiB texts and on one 256 KiB text, so both
 * samples do the same work over the same amount of memory when the scan is linear; the best of each
 * counts. The 256 KiB scan must finish within 100 ms and, once above 5 ms, take at most 3 times as long
 * as the eight smaller ones: about as long when linear, 8 times as long when quadratic. After three rounds
 * it stops once that holds, and a busy machine gets up to ten rounds to find undisturbed samples. A 256 KiB
 * scan over 1 s, ten times the limit, fails at once: no busy machine slows a linear scan that much.
 */
export function linearTimeProblem(
  input: (size: number) => string,
  scan: (text: string) => unknown,
): string | undefined {
  const smalls = Array.from({ length: 8 }, () => input(32 * 1024))
  const large = input(256 * 1024)
  let smallTime = Number.POSITIVE_INFINITY
  let largeTime = Number.POSITIVE_INFINITY
  const linear = () => largeTime <= 100 && (largeTime <= 5 || largeTime <= 3 * smallTime)
  for (let round = 1; round <= 10 && !(round > 3 && linear()); round += 1) {
    let start = performance.now()
    for (const small of smalls) scan(small)
    smallTime = Math.min(smallTime, performance.now() - start)
    start = performance.now()
    scan(large)
    largeTime = Math.min(largeTime, performance.now() - start)
    if (largeTime > 1000) break
  }
  if (linear()) return undefined
  return `${JSON.stringify(large.slice(0, 12))}…: ${largeTime.toFixed(1)} ms once at 256 KiB, ${smallTime.toFixed(1)} ms for eight at 32 KiB`
}
