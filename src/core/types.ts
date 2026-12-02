// The engine's contract (docs/mvp-spec.md §3–§5). Collectors (src/github, src/local) produce a
// RepoSnapshot; checks (src/core/checks) read it and return outcomes; the runner and scoring turn
// outcomes into an AuditReport. Everything here is plain JSON so snapshots and reports can be
// stored, diffed and exported.

export type CategoryId =
  | 'documentation'
  | 'contributors'
  | 'discoverability'
  | 'community'
  | 'security'
  | 'configuration'
  | 'releases'

/** Impact fixes a check's weight: critical 5, high 3, medium 2, low 1. */
export type Impact = 'critical' | 'high' | 'medium' | 'low'

export type Effort = 'low' | 'medium' | 'high'

/**
 * How a recommendation is carried out. Only `file` fixes can be handed to an agent.
 * - `file`: a file change in the worktree.
 * - `setting`: a GitHub setting the user changes through a deep link.
 * - `manual`: maintainer work, such as triaging issues.
 */
export type FixKind = 'file' | 'setting' | 'manual'

/** Statuses a check's `evaluate` may return. */
export type OutcomeStatus = 'pass' | 'warn' | 'fail' | 'not_applicable'

/**
 * Every status a result can have. The runner adds:
 * - `not_verified`: the evidence could not be collected (auth, rate limit, network, remote workspace).
 * - `ignored`: the user excluded the check, with a reason.
 * - `error`: the check threw; a bug in the check, never the repository's fault.
 */
export type CheckStatus = OutcomeStatus | 'not_verified' | 'ignored' | 'error'

/** Why a piece of evidence could not be collected. */
export type UnavailableReason =
  | 'unauthenticated' // needs a credential the user has not given
  | 'forbidden' // the credential lacks access (fine-grained scope, SAML SSO)
  | 'not_found'
  | 'rate_limited'
  | 'network' // offline, proxy or DNS failure
  | 'remote_workspace' // SSH or runtime host: the files are not on this machine
  | 'not_github' // the repository is not on github.com; GitHub checks are not applicable
  | 'error'

/**
 * One piece of collected evidence. A check never treats unavailable evidence as absent: reading
 * an unavailable fact through `ctx.need` makes the check `not_verified` (or `not_applicable` for
 * `not_github`).
 */
export type Fact<T> =
  | {
      ok: true
      value: T
      /** ISO 8601, set when the value came from cache instead of a fresh request. */
      cachedAt?: string
    }
  | { ok: false; reason: UnavailableReason; message: string; retryAfter?: string }

// ---------------------------------------------------------------------------------------------
// Snapshot: everything collected about one repository at one moment.

export interface RepoRef {
  owner: string
  name: string
  /** `owner/name` */
  fullName: string
}

/** Where a file listing came from, which decides the provenance shown to the user. */
export type FileSource = 'worktree' | 'repo-tree' | 'owner-defaults'

export interface FileEntry {
  /** Repository-relative POSIX path. */
  path: string
  /** False for a worktree file that is new or modified and not committed. Always true otherwise. */
  committed: boolean
}

export interface FileListing {
  source: FileSource
  /** Branch the listing reflects (the worktree's branch, or the default branch on GitHub). */
  ref: string | null
  /** For `owner-defaults`: the `owner/.github` repository. */
  repository?: string
  /** False for a worktree read without `git` (readdir fallback): `committed` is then meaningless. */
  tracked: boolean
  /**
   * Only root files, `.github/**`, files directly in `docs/`, `.circleci/config.yml` and `LICENSES/`
   * are listed (docs/mvp-spec.md §3).
   */
  files: FileEntry[]
  /** Entries were dropped; a file not found here is `not_verified`, never absent. */
  truncated: boolean
}

export interface Worktree {
  /** Absolute path on this machine. */
  root: string
  branch: string | null
  headSha: string | null
  /** Uncommitted changes exist. */
  dirty: boolean
  listing: FileListing
  /**
   * UTF-8 contents of the README, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY and CHANGELOG files found in
   * the listing, and the root `package.json`, keyed by path, each capped at 256 KiB.
   */
  contents: Record<string, string>
}

export interface RepoSnapshot {
  /** Null when the repository is not on github.com. */
  repo: RepoRef | null
  /** ISO 8601 */
  collectedAt: string
  worktree: Fact<Worktree>
  /** The default branch's tree on GitHub; null when not needed (a local checkout exists). */
  repoTree: Fact<FileListing> | null
  /** The owner's `.github` repository tree, for inherited community files. */
  ownerDefaults: Fact<FileListing>
  github: GitHubEvidence
}

export type AuthMode = 'token' | 'gh-cli' | 'anonymous'

export interface RateLimit {
  limit: number
  remaining: number
  /** ISO 8601 */
  resetAt: string
}

export interface GitHubEvidence {
  auth: AuthMode
  repo: Fact<GitHubRepo>
  defaultBranch: Fact<BranchInfo>
  privateVulnerabilityReporting: Fact<boolean>
  /** Open issues labelled `good first issue`, counted up to 5. */
  goodFirstIssues: Fact<number>
  /** Null when the repository has no release. */
  latestRelease: Fact<GitHubRelease | null>
  rateLimit: RateLimit | null
}

export interface GitHubRepo {
  description: string | null
  homepage: string | null
  topics: string[]
  /** SPDX id, `NOASSERTION` for an unrecognised licence, null for none. */
  license: string | null
  visibility: 'public' | 'private' | 'internal'
  archived: boolean
  fork: boolean
  /** `owner/name` of the parent when this is a fork. */
  parent: string | null
  defaultBranch: string
  hasIssues: boolean
  hasDiscussions: boolean
  stars: number
  forks: number
  /** ISO 8601 */
  pushedAt: string
}

export interface BranchInfo {
  name: string
  /** True for classic branch protection and for rulesets. */
  protected: boolean
  /** ISO 8601 committer date of the branch head. */
  lastCommitAt: string
}

export interface GitHubRelease {
  tagName: string
  /** ISO 8601 */
  publishedAt: string
  bodyLength: number
}

// ---------------------------------------------------------------------------------------------
// Checks

export interface DocLink {
  title: string
  url: string
}

/** What a check's `evaluate` returns. */
export interface CheckOutcome {
  status: OutcomeStatus
  /** Facts that justify the status, as short sentences shown to the user. Never sent to agents. */
  evidence: string[]
  /** Repository paths the check is about (the file found, or where to create it). */
  paths?: string[]
}

export interface Recommendation {
  /** Imperative title, e.g. "Add a contributing guide". */
  title: string
  /** Why it matters to users and contributors. */
  why: string
  /** Concrete steps, in order. */
  steps: string[]
}

export interface CheckDefinition {
  /** Stable dotted id, e.g. `docs.readme`. A public contract: never renamed or reused. */
  id: string
  /** Bump when evaluation or thresholds change; it feeds `rulesetVersion`. */
  version: number
  title: string
  description: string
  category: CategoryId
  impact: Impact
  effort: Effort
  fix: FixKind
  docs: DocLink[]
  recommendation: Recommendation
  /**
   * For `fix: 'file'` only: the static instruction an agent receives. It may use the placeholders
   * `{repo}`, `{branch}` and `{paths}`, which the prompt builder fills from validated values. It
   * must never contain repository text.
   */
  agentTask?: string
  /** For `fix: 'setting'`: GitHub settings URL with `{repo}` placeholder. */
  settingsUrl?: string
  /**
   * Pure and synchronous, no I/O. Read facts through `ctx.need(fact)`, which throws when the fact
   * is unavailable; the runner turns that into `not_verified`.
   */
  evaluate(ctx: CheckContext): CheckOutcome
}

export interface CheckContext {
  snapshot: RepoSnapshot
  /** The fact's value, or throws `NotVerifiedError` carrying its reason. */
  need<T>(fact: Fact<T>): T
  /**
   * For a GitHub fact a check uses only for applicability or as an alternative source: the value,
   * or `undefined` when the repository is not on GitHub; throws like `need` for any other reason.
   */
  optional<T>(fact: Fact<T>): T | undefined
  /** Audit time, for age calculations; checks never read the clock. */
  now: Date
}

// ---------------------------------------------------------------------------------------------
// Results and report

/**
 * A per-repository exclusion the user made: the check becomes `ignored` (docs/mvp-spec.md §5).
 * Critical checks cannot be excluded.
 */
export interface CheckException {
  checkId: string
  /** Why: it does not apply to this project, or the maintainers decided not to do it. */
  kind: 'not_applicable' | 'wont_fix'
  /** The user's note. */
  note: string
  /** ISO 8601 */
  createdAt: string
}

export interface CheckResult {
  id: string
  version: number
  title: string
  category: CategoryId
  status: CheckStatus
  /** For `ignored`: what the check found underneath. */
  underlying?: 'pass' | 'warn' | 'fail'
  evidence: string[]
  paths: string[]
  /** For `not_verified` and `error`: why. */
  reason?: string
  /** For `ignored`: the user's exception. */
  exception?: CheckException
  impact: Impact
  effort: Effort
  fix: FixKind
  weight: number
  /** Score points gained if this check passed (unrounded, "up to"); 0 unless fail or warn. */
  gain: number
}

export interface PrioritisedRecommendation extends Recommendation {
  checkId: string
  category: CategoryId
  status: 'fail' | 'warn'
  impact: Impact
  effort: Effort
  fix: FixKind
  gain: number
  evidence: string[]
  paths: string[]
  docs: DocLink[]
  /** Critical or high impact, and low effort. */
  quickWin: boolean
  /** True for `file` fixes: can be handed to an agent. */
  delegable: boolean
  /** For `setting` fixes: where to change it. */
  settingsUrl?: string
}

export interface CategoryScore {
  id: CategoryId
  title: string
  /** 0–100, unrounded; null when fewer than two checks in it were scored. */
  score: number | null
  /** Category is part of the MVP score. */
  scored: boolean
  counts: Record<CheckStatus, number>
}

export type HealthLevel = 'getting-started' | 'growing' | 'established' | 'thriving' | 'exemplary'

/**
 * How much of the score may be shown (docs/mvp-spec.md §5 gates):
 * - `full`: score and level.
 * - `partial`: score labelled "Partial audit", no level.
 * - `hidden`: no overall number, only "x of y checks verified".
 */
export type ScoreDisplay = 'full' | 'partial' | 'hidden'

export interface ScoreSummary {
  /** Unrounded score before the critical cap; null when nothing was scored. */
  raw: number | null
  /** Rounded and capped; null when `display` is `hidden`. */
  value: number | null
  display: ScoreDisplay
  level: HealthLevel | null
  /** A critical check failed, so the score is capped at 39. */
  capped: boolean
  /** W(E) / W(A), 0–1. */
  coverage: number
  /** W(I) / W(A), 0–1. */
  ignoredShare: number
  scoredCount: number
  applicableCount: number
  evaluatedCount: number
}

export interface AuditReport {
  schemaVersion: 1
  /** Hash of the check set, weights, thresholds and scoring constants. */
  rulesetVersion: string
  repo: RepoRef | null
  /** ISO 8601 */
  generatedAt: string
  score: ScoreSummary
  categories: CategoryScore[]
  results: CheckResult[]
  recommendations: PrioritisedRecommendation[]
  /** Unscored community signals from requests the audit already makes. */
  signals: { goodFirstIssues: number | null; daysSinceLastCommit: number | null }
  sources: {
    worktree: { available: boolean; reason?: string; branch?: string | null; dirty?: boolean }
    github: {
      auth: AuthMode
      available: boolean
      reason?: string
      /** ISO 8601 of the oldest cached GitHub evidence used, if any. */
      cachedAt?: string
      rateLimit: RateLimit | null
    }
  }
}
