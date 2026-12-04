// The engine's contract (docs/mvp-spec.md §3–§5). Collectors (src/github, src/local) produce a
// RepoSnapshot; checks (src/core/checks) read it and return outcomes; the runner and scoring turn
// outcomes into an AuditReport. Everything here is plain JSON. Reports and narrowed facts are
// stored (docs/mvp-spec.md §2.7); a snapshot, which holds the worktree path and file contents, never is.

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
 * - `not_verified`: the evidence could not be collected (auth, rate limit, network, remote
 *   workspace, truncated listing).
 * - `ignored`: the user excluded the check, with a reason.
 * - `error`: the check threw; a bug in the check, never the repository's fault.
 */
export type CheckStatus = OutcomeStatus | 'not_verified' | 'ignored' | 'error'

/** Why a piece of evidence could not be collected. The panel picks its copy and next action by it. */
export type UnavailableReason =
  | 'unauthenticated' // needs a credential the user has not given
  | 'forbidden' // the credential lacks access (fine-grained scope, SAML SSO)
  | 'not_found'
  | 'rate_limited'
  | 'network' // offline, proxy or DNS failure
  | 'remote_workspace' // the files are not in a local worktree (SSH or runtime host, or a fork's parent)
  | 'not_github' // the repository is not on github.com; GitHub checks are not applicable
  | 'truncated' // a listing was truncated: by the matcher, or a paged list cut at its request budget
  | 'not_ready' // GitHub is still computing the data (HTTP 202); a later audit can read it
  | 'error' // a collector failed

/**
 * One piece of collected evidence. A check never treats unavailable evidence as absent: reading
 * an unavailable fact through `ctx.need` makes the check `not_verified` (or `not_applicable` for
 * `not_github`).
 */
export type Fact<T> = (
  | { ok: true; value: T }
  | { ok: false; reason: UnavailableReason; message: string; retryAfter?: string }
) & {
  /** ISO 8601, set when reused instead of obtained from a fresh request. */
  cachedAt?: string
  /**
   * Set by the GitHub client only on a fact it returns from GitHub's answer in that same call: a
   * 200, or a 304 that revalidated the stored fact. Never stored, so a stored fact reused without
   * asking GitHub never has it, whatever the clock says. OpenSSF Scorecard is asked only about a
   * repository whose `repo` fact has it (AGENTS.md).
   */
  answered?: true
}

// ---------------------------------------------------------------------------------------------
// Snapshot: everything collected about one repository at one moment.

export interface RepoRef {
  owner: string
  name: string
  /** `owner/name` */
  fullName: string
}

/** The listing file checks search first: the local worktree, or the default branch's tree on GitHub. */
export type PrimarySource = 'worktree' | 'repo-tree'

/** Where a file listing came from, which decides the provenance shown to the user. */
export type FileSource = PrimarySource | 'owner-defaults'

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
   * Only the places the checks read are listed (docs/mvp-spec.md §3):
   * - files at the root;
   * - everything under `.github/`;
   * - files in `docs/`, and in `docs/PULL_REQUEST_TEMPLATE/`;
   * - files in a root `PULL_REQUEST_TEMPLATE/`;
   * - `.circleci/config.yml`;
   * - `LICENSES/`.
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
   * UTF-8 contents of the README, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, SUPPORT, CHANGELOG and
   * FUNDING.yml (or `.yaml`) files found in the listing, and the root `package.json` and `CITATION.cff`,
   * keyed by path, each capped at 256 KiB. A file that could not be read is missing here.
   */
  contents: Record<string, string>
}

interface SnapshotEvidence {
  /** Null when the repository is not on github.com. */
  repo: RepoRef | null
  /** ISO 8601 */
  collectedAt: string
  worktree: Fact<Worktree>
  /**
   * The owner's `.github` repository tree, for inherited community files. An available empty
   * listing when the owner has none; `not_github` off GitHub, which the matcher also treats as an
   * empty listing (docs/mvp-spec.md §3).
   */
  ownerDefaults: Fact<FileListing>
  github: GitHubEvidence
  /**
   * OpenSSF Scorecard results, reported beside the score. Absent when the user has not opted in;
   * null when nothing was requested because GitHub did not confirm the repository is public.
   */
  scorecard?: Fact<Scorecard> | null
}

/**
 * The collector decides where file checks read (docs/mvp-spec.md §3, §6):
 * - `worktree`: a local workspace's files.
 * - `repo-tree`: the default branch's tree on GitHub, for a remote workspace, or when the user
 *   chose to audit a fork's parent. The local worktree is then not read, even when it is available.
 */
export type RepoSnapshot =
  | (SnapshotEvidence & { fileSource: 'worktree' })
  | (SnapshotEvidence & { fileSource: 'repo-tree'; repoTree: Fact<FileListing> })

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
  /** Null only for a confirmed empty repository; a missing or inaccessible branch is unavailable. */
  defaultBranch: Fact<BranchInfo | null>
  privateVulnerabilityReporting: Fact<boolean>
  /** Open issues labelled `good first issue`, counted up to 5. */
  goodFirstIssues: Fact<number>
  /** Null when the repository has no release. */
  latestRelease: Fact<GitHubRelease | null>
  rateLimit: RateLimit | null
  /**
   * Settings only a credential with admin rights can read. Null when the credential has no admin
   * rights (`permissions.admin` on `GET /repos/{o}/{r}`), including anonymous audits. Reported beside
   * the score, never read by a scored check: the score must not depend on the credential.
   */
  admin: Fact<AdminEvidence | null>
  /**
   * Community engagement evidence, read only with a credential (`unauthenticated` without one) and
   * within its own request budget. Feeds unscored signals only, never a scored check. Absent while it
   * is still being read: the worker saves the report without it first, so the score never waits for it.
   */
  engagement?: Fact<EngagementEvidence>
}

/**
 * An issue or pull request by a person (never automation) from `GET /repos/{o}/{r}/issues`, narrowed
 * to numbers, flags and dates. The author is GitHub's numeric user id, kept only to tell the author's
 * own responses apart; never a login, and it never reaches a report.
 */
export interface EngagementItem {
  number: number
  pullRequest: boolean
  /** Null for a deleted account. */
  author: number | null
  /** `author_association` is `OWNER`, `MEMBER` or `COLLABORATOR`. */
  maintainer: boolean
  /** `author_association` is `FIRST_TIME_CONTRIBUTOR` or `FIRST_TIMER`. */
  firstTime: boolean
  open: boolean
  /** A draft pull request: its author says it isn't ready for review, so it never counts as waiting. */
  draft: boolean
  /** ISO 8601 */
  createdAt: string
  /** ISO 8601; null while open. */
  closedAt: string | null
  /** ISO 8601, for a merged pull request. */
  mergedAt: string | null
}

/**
 * A comment, or a submitted pull request review, by a person (never automation), narrowed like
 * `EngagementItem`.
 */
export interface EngagementComment {
  /** The issue or pull request number. */
  issue: number
  author: number | null
  /** ISO 8601 */
  createdAt: string
}

/**
 * What the community engagement signals are computed from (docs/architecture.md, "Unscored signals").
 * Every list is complete for its window or unavailable: a list cut at its request budget is
 * `truncated`, never a partial value.
 */
export interface EngagementEvidence {
  /** ISO 8601: when the evidence was collected, the end of every window. */
  until: string
  /** First day (UTC, `YYYY-MM-DD`) of the 90-day window. */
  recentSince: string
  /** First day (UTC, `YYYY-MM-DD`) of the 12-month window. */
  yearSince: string
  /** Issues and pull requests by people, opened or closed since `recentSince`. */
  items: Fact<EngagementItem[]>
  /** Comments by people made since `recentSince`, oldest first; empty when nothing was opened. */
  comments: Fact<EngagementComment[]>
  /**
   * Reviews of the pull requests opened since `recentSince` by people other than each one's author;
   * empty when nothing was opened.
   */
  reviews: Fact<EngagementComment[]>
  /** Publication dates (ISO 8601) of the releases published since `yearSince`. */
  releases: Fact<string[]>
  /**
   * Each person's commits in GitHub's weekly statistics for the weeks starting on or after
   * `yearSince`, most first, without zeros or bots.
   */
  commits: Fact<number[]>
}

/** Repository settings from `GET /repos/{o}/{r}`; null where GitHub did not report the field. */
export interface RepoSettings {
  secretScanning: boolean | null
  secretScanningPushProtection: boolean | null
  dependabotSecurityUpdates: boolean | null
  deleteBranchOnMerge: boolean | null
  allowMergeCommit: boolean | null
  allowSquashMerge: boolean | null
  allowRebaseMerge: boolean | null
  hasWiki: boolean | null
  hasProjects: boolean | null
}

/** The protections that apply to the default branch, from one source. */
export interface BranchRules {
  pullRequest: boolean
  /** Approving reviews a pull request needs; 0 without a pull request rule. */
  approvals: number
  statusChecks: boolean
  forcePushesBlocked: boolean
  deletionsBlocked: boolean
  /** False when GitHub had more rules than one page: a rule not found here is unknown, not absent. */
  complete: boolean
}

/** Recent repository events, narrowed to the feature use they show. */
export interface RecentActivity {
  discussionStarted: boolean
  wikiEdited: boolean
  /** The page held every event GitHub keeps (the last 30 days): nothing older was left out. */
  complete: boolean
}

export interface AdminEvidence {
  settings: RepoSettings
  /**
   * Active ruleset rules for the default branch. Null when not requested: the branch is not
   * protected, has no commits, or its details are unavailable.
   */
  rulesets: Fact<BranchRules> | null
  /** Classic branch protection. Null when not requested, including when rulesets cover every rule. */
  classic: Fact<BranchRules> | null
  /** Null when neither the wiki nor Discussions is on, so no use needs checking. */
  activity: Fact<RecentActivity> | null
}

export interface GitHubRepo {
  hasDescription: boolean
  hasHomepage: boolean
  topicCount: number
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
}

export interface BranchInfo {
  name: string
  /** True for classic branch protection and for rulesets. */
  protected: boolean
  /** ISO 8601 committer date of the branch head. */
  lastCommitAt: string
}

/** A Scorecard result narrowed and capped by `src/github/scorecard.ts`: untrusted text, shown as plain text. */
export interface Scorecard {
  /** ISO 8601 date of the Scorecard run. */
  date: string
  /** 0–10 */
  score: number
  /** Sorted by name. */
  checks: ScorecardCheck[]
}

export interface ScorecardCheck {
  /** Scorecard's check name, e.g. `Code-Review`. */
  name: string
  /** 0–10; null when Scorecard could not score the check (its -1). */
  score: number | null
  /** Scorecard's one-line reason, capped and stripped of control characters. */
  reason: string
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

/**
 * A file a check found, with its provenance as data (docs/mvp-spec.md §3, §8). The panel and the
 * export phrase it with `provenance()` in `files.ts`, and count the passing checks whose evidence
 * isn't on the default branch yet from it.
 */
export interface FileEvidence {
  /** Repository-relative POSIX path. Repository text: never sent to an agent. */
  path: string
  source: FileSource
  /** The worktree's branch, or the default branch for a GitHub listing; null when unknown. */
  ref: string | null
  /** For `owner-defaults`: the `owner/.github` repository it is inherited from. */
  repository: string | null
  /**
   * Committed on `ref`. False for a new or modified worktree file, null for a worktree read
   * without `git`, always true for a GitHub listing.
   */
  committed: boolean | null
}

/** What a check's `evaluate` returns. */
export interface CheckOutcome {
  status: OutcomeStatus
  /**
   * Short sentences shown to the user, generated from structured values. Never sent to agents. A
   * file that exists but whose content wasn't read says "content not checked".
   */
  evidence: string[]
  /** The files the check found. */
  files?: FileEvidence[]
  /**
   * Suggested paths for a missing file, for display only. Found files are recorded in `files`;
   * prompts use the check's static `agentPaths`.
   */
  suggestedPaths?: string[]
}

export interface Recommendation {
  /** Imperative title, e.g. "Add a contributing guide". */
  title: string
  /** Why it matters to users and contributors. */
  why: string
  /** Concrete steps, in order. */
  steps: string[]
}

interface CheckBase {
  /** Stable dotted id, e.g. `docs.readme`. A public contract: never renamed or reused. */
  id: string
  /** Bump when evaluation logic changes; threshold values are fingerprinted separately. */
  version: number
  /** Named numeric cutoffs used by the evaluator, included in `rulesetVersion`. */
  thresholds?: Readonly<Record<string, number>>
  title: string
  description: string
  category: CategoryId
  impact: Impact
  effort: Effort
  docs: DocLink[]
  recommendation: Recommendation
  /**
   * Pure and synchronous, no I/O. Read facts through `ctx.need(fact)`, which throws when the fact
   * is unavailable; the runner turns that into `not_verified`.
   */
  evaluate(ctx: CheckContext): CheckOutcome
}

/** A file change in the worktree, which can be handed to an agent (docs/mvp-spec.md §8). */
export interface FileCheck extends CheckBase {
  fix: 'file'
  /**
   * The static instruction an agent receives. Its only placeholders are `{repo}`, `{branch}` and
   * `{paths}`; the prompt builder fills them with the validated repository, the validated branch
   * and `agentPaths`. It never contains repository text.
   */
  agentTask: string
  /**
   * The paths `{paths}` names: constants of the check, such as `CONTRIBUTING.md` or
   * `.github/ISSUE_TEMPLATE/bug_report.yml`. A file name found in the repository never reaches a
   * prompt (docs/mvp-spec.md §8).
   */
  agentPaths: readonly string[]
}

/** A GitHub setting the user changes through a deep link. */
export interface SettingCheck extends CheckBase {
  fix: 'setting'
  /** GitHub settings URL with a `{repo}` placeholder. */
  settingsUrl: string
}

/** Maintainer work, such as triaging issues or merging a change. */
export interface ManualCheck extends CheckBase {
  fix: 'manual'
}

export type CheckDefinition = FileCheck | SettingCheck | ManualCheck

export interface CheckContext {
  snapshot: RepoSnapshot
  /** The fact's value, or throws `NotVerifiedError` carrying its reason. */
  need<T>(fact: Fact<T>): T
  /**
   * For a GitHub fact a check uses only for applicability or as an alternative source, and for the
   * owner defaults: the value, or `undefined` when the repository is not on GitHub; throws like
   * `need` for any other reason.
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
  /** For `ignored`: what the check found underneath; absent when its evidence was unavailable. */
  underlying?: 'pass' | 'warn' | 'fail'
  evidence: string[]
  /** The files the check found, with provenance (export items 6 and 7, docs/mvp-spec.md §8). */
  files: FileEvidence[]
  /** For display only, as `CheckOutcome.suggestedPaths`. */
  suggestedPaths: string[]
  /**
   * For `not_verified`, and `ignored` over unavailable evidence: why it was unavailable. For
   * `not_applicable` because the repository isn't on GitHub: `not_github`.
   */
  reason?: UnavailableReason
  /** With `reason`, and for `error`: one user-facing sentence, already redacted. */
  message?: string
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
  /** For display only, as `CheckOutcome.suggestedPaths`. */
  suggestedPaths: string[]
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
 * - `hidden`: no overall number, only "x of y checks verified". Also when the repository has no
 *   commits (`AuditReport.repository.empty`).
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

/** Why a source of evidence was unavailable, as the footer shows it. */
export interface SourceStatus {
  available: boolean
  reason?: UnavailableReason
  /** With `reason`: one user-facing sentence, already redacted. */
  message?: string
}

export interface AuditReport {
  schemaVersion: 1
  /** Hash of the check set, weights, thresholds and scoring constants. */
  rulesetVersion: string
  repo: RepoRef | null
  /** ISO 8601 */
  generatedAt: string
  /** The repository states the panel and the export show or gate on (docs/mvp-spec.md §5, §6). */
  repository: {
    /** Null when the repository isn't on GitHub or its evidence was unavailable. */
    defaultBranch: string | null
    /** Null when GitHub could not verify visibility. */
    visibility: GitHubRepo['visibility'] | null
    /** Shows the archived banner; false when unknown. */
    archived: boolean
    /** The default branch fact confirmed that the repository has no commits. */
    empty: boolean
    /** Where the file checks read (`RepoSnapshot.fileSource`). */
    fileSource: PrimarySource
  }
  score: ScoreSummary
  categories: CategoryScore[]
  results: CheckResult[]
  recommendations: PrioritisedRecommendation[]
  /**
   * Unscored community signals, in display order: facts shown beside the score that change neither the
   * score, coverage nor `rulesetVersion`. Reports saved before signals became a list hold
   * `LegacySignals`; read either through `listSignals` in `signals.ts`.
   */
  signals: Signal[] | LegacySignals
  /**
   * Results reported beside the score, never in it: they change neither the score, coverage nor
   * `rulesetVersion` (docs/architecture.md). Absent in reports saved before this field existed.
   */
  besideScore?: BesideScoreSection[]
  sources: {
    worktree: SourceStatus & { branch?: string | null; dirty?: boolean }
    github: SourceStatus & {
      auth: AuthMode
      /** ISO 8601 of the oldest cached GitHub evidence used, if any. */
      cachedAt?: string
      rateLimit: RateLimit | null
    }
  }
}

/** A status reported beside the score. */
export type BesideScoreStatus = Exclude<CheckStatus, 'ignored' | 'error'>

export interface BesideScoreItem {
  /** Stable within its section, e.g. `secret-scanning`. */
  id: string
  title: string
  status: BesideScoreStatus
  /**
   * Short sentences generated from structured values, as `CheckOutcome.evidence`. An external
   * source's validated text (a Scorecard reason) may appear here, shown only as plain text.
   */
  evidence: string[]
  /** For `not_verified`: why, in one user-facing sentence. */
  message?: string
  /** For `warn` and `fail`: what to do about it, in one sentence. */
  advice?: string
  /** Where the user acts on it, such as the settings page or the check's documentation. */
  link?: { label: string; url: string }
}

/**
 * A group of results from one source that is reported beside the score, such as repository
 * settings only an admin can read. Unavailable as a whole when its source can't be read; `message`
 * then says why, and `items` is empty. A section that doesn't apply (no GitHub repository) is left
 * out of the report.
 */
export interface BesideScoreSection {
  /** Stable, e.g. `repository-settings`. */
  id: string
  title: string
  /** One sentence: where the results come from. */
  description: string
  /** The source's own overall score, such as Scorecard's 0–10. Shown instead of the pass count. */
  score?: { value: number; outOf: number }
  source: SourceStatus & {
    /** ISO 8601 of the oldest cached evidence used, if any. Shown as the section's age. */
    cachedAt?: string
    /** ISO 8601 of when the source produced its results, such as the Scorecard run date. */
    ranAt?: string
  }
  items: BesideScoreItem[]
}

// ---------------------------------------------------------------------------------------------
// Unscored signals

/** The platform keys GitHub recognises in `FUNDING.yml`, the only ones a report records. */
export type FundingPlatform =
  | 'community_bridge'
  | 'github'
  | 'issuehunt'
  | 'ko_fi'
  | 'liberapay'
  | 'open_collective'
  | 'patreon'
  | 'tidelift'
  | 'polar'
  | 'buy_me_a_coffee'
  | 'thanks_dev'
  | 'lfx_crowdfunding'
  | 'custom'

/** `FUNDING.yml` or `FUNDING.yaml`, which makes GitHub show a Sponsor button. */
export interface FundingSignal {
  /** The file GitHub reads, here or inherited from the owner's `.github` repository; null when absent. */
  file: FileEvidence | null
  /**
   * The recognised platforms the file names, in display order. Never the values beside them
   * (usernames, URLs). Null when there is no file or its content wasn't read: inherited and
   * repository-tree files never are, and a local file can be unreadable.
   */
  platforms: FundingPlatform[] | null
}

/** The window a community engagement signal covers. */
export interface SignalWindow {
  /** First day of the window (UTC, `YYYY-MM-DD`). */
  since: string
  /** ISO 8601: when the evidence was collected. */
  until: string
}

/**
 * CHAOSS time to first response, over the issues opened in the last 90 days by people, and the latest
 * `reviewSample` pull requests opened in that window, whose reviews are read.
 */
export interface FirstResponseSignal extends SignalWindow {
  /** The issues and pull requests the median covers. */
  opened: number
  /** Pull requests opened in the window, all of them. */
  pullRequests: number
  /** Of those, the latest ones covered: at most 10. */
  pullRequestsSampled: number
  /** Those with a comment or review by someone other than the author or automation. */
  responded: number
  /** Median minutes from opening to that first response; null when none was answered. */
  medianMinutes: number | null
  /** Still open and unanswered, opened by someone outside the maintainers. */
  waiting: number
  /** Distinct first-time contributors among the authors of `waiting`. */
  waitingFirstTime: number
}

/** CHAOSS change request closure ratio: pull requests by people, in the last 90 days. */
export interface ChangeRequestClosureSignal extends SignalWindow {
  opened: number
  /** Closed in the window, merged or not, whenever they were opened. */
  closed: number
  merged: number
}

/** CHAOSS release frequency: releases published in the last 12 months. */
export interface ReleaseFrequencySignal extends SignalWindow {
  releases: number
  /** Median whole days between consecutive releases; null with fewer than two. */
  medianIntervalDays: number | null
}

/** CHAOSS contributor absence factor: commits by people in the last 12 months. */
export interface ContributorAbsenceSignal extends SignalWindow {
  /** The fewest people who made at least half of the commits; 0 without commits. */
  factor: number
  contributors: number
  commits: number
}

/** Each signal's value by id. A new signal adds an entry here, in `collectSignals` and in `describeSignal`. */
export interface SignalValues {
  /** Open issues labelled `good first issue`, counted up to 5. */
  'good-first-issues': number
  /** Whole days since the default branch's last commit. */
  'days-since-last-commit': number
  funding: FundingSignal
  'time-to-first-response': FirstResponseSignal
  'change-request-closure': ChangeRequestClosureSignal
  'release-frequency': ReleaseFrequencySignal
  'contributor-absence': ContributorAbsenceSignal
}

export type SignalId = keyof SignalValues

/**
 * One unscored signal: its value, or null when its evidence was unavailable. `reason` says why, when
 * a fact was unavailable; it is absent on reports saved before it existed, and for a value that is
 * null by itself (no commits yet). `recommendation` is one sentence built from a fixed template and
 * numbers only, never repository text; signals never reach an agent prompt.
 */
export type Signal = {
  [K in SignalId]: {
    id: K
    value: SignalValues[K] | null
    reason?: UnavailableReason
    recommendation?: string
  }
}[SignalId]

/** `AuditReport.signals` as reports saved before signals became a list hold it. */
export interface LegacySignals {
  goodFirstIssues: number | null
  daysSinceLastCommit: number | null
}
