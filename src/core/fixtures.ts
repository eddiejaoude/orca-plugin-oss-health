// Snapshot builders for tests. `emptySnapshot()` is a public GitHub repository with nothing in it:
// every fact is available and every check that looks for something fails. Tests add what they need.
import type {
  Fact,
  FileListing,
  GitHubEvidence,
  GitHubRepo,
  RepoSnapshot,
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
    description: null,
    homepage: null,
    topics: [],
    license: null,
    visibility: 'public',
    archived: false,
    fork: false,
    parent: null,
    defaultBranch: 'main',
    hasIssues: true,
    hasDiscussions: false,
    stars: 0,
    forks: 0,
    pushedAt: '2026-05-30T12:00:00Z',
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

export function emptyGitHub(overrides: Partial<GitHubEvidence> = {}): GitHubEvidence {
  return {
    auth: 'anonymous',
    repo: available(emptyRepo()),
    defaultBranch: available({ name: 'main', protected: false, lastCommitAt: '2026-05-30T12:00:00Z' }),
    privateVulnerabilityReporting: available(false),
    goodFirstIssues: available(0),
    latestRelease: available(null),
    rateLimit: null,
    ...overrides,
  }
}

/** A repository with nothing in it. `files` adds committed worktree files with their contents. */
export function emptySnapshot(
  options: {
    files?: Record<string, string>
    github?: Partial<GitHubEvidence>
    ownerDefaults?: string[]
  } = {},
): RepoSnapshot {
  return {
    repo: { owner: 'acme', name: 'widget', fullName: 'acme/widget' },
    collectedAt: fixtureNow.toISOString(),
    worktree: available(worktree(options.files)),
    repoTree: null,
    ownerDefaults: available(listing('owner-defaults', options.ownerDefaults ?? [])),
    github: emptyGitHub(options.github),
  }
}
