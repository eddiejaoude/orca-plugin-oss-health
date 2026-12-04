import { redactSecrets } from '../core/redaction.ts'
import type {
  BranchInfo,
  BranchRules,
  GitHubRelease,
  GitHubRepo,
  RecentActivity,
  RepoSettings,
} from '../core/types.ts'
import { number, object } from './client.ts'

export function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Invalid GitHub string')
  return value
}

function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Invalid GitHub boolean')
  return value
}

function isoDate(value: unknown): string {
  const parsed = Date.parse(text(value))
  return new Date(parsed).toISOString()
}

function repoMetadata(value: unknown): GitHubRepo {
  const fields = object(value)
  const visibility = fields.visibility
  if (visibility !== 'public' && visibility !== 'private' && visibility !== 'internal') {
    throw new Error('Invalid GitHub repository visibility')
  }
  if (!Array.isArray(fields.topics) || !fields.topics.every((value) => typeof value === 'string')) {
    throw new Error('Invalid GitHub topics')
  }
  const candidate = fields.license == null ? null : object(fields.license).spdx_id
  const license = typeof candidate === 'string' && /^[A-Za-z0-9.+-]{1,64}$/.test(candidate) ? candidate : null
  const fork = boolean(fields.fork)
  const parentName = fork && fields.parent ? text(object(fields.parent).full_name) : null
  const parent =
    parentName && /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(parentName) ? parentName : null
  return {
    hasDescription: fields.description === null ? false : Boolean(text(fields.description).trim()),
    hasHomepage: fields.homepage === null ? false : Boolean(text(fields.homepage).trim()),
    topicCount: fields.topics.length,
    license,
    visibility,
    archived: boolean(fields.archived),
    fork,
    parent,
    defaultBranch: text(fields.default_branch),
    hasIssues: boolean(fields.has_issues),
    hasDiscussions: boolean(fields.has_discussions),
  }
}

/** A `{ status: 'enabled' | 'disabled' }` setting; null when GitHub did not report it. */
function status(value: unknown): boolean | null {
  if (!value || typeof value !== 'object') return null
  const state = (value as Record<string, unknown>).status
  return state === 'enabled' ? true : state === 'disabled' ? false : null
}

function flag(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

export interface RepoDetails {
  metadata: GitHubRepo
  /** Null unless the credential has admin rights. */
  settings: RepoSettings | null
}

export function repoDetails(value: unknown): RepoDetails {
  const fields = object(value)
  const metadata = repoMetadata(value)
  const permissions = fields.permissions
  if (
    !permissions ||
    typeof permissions !== 'object' ||
    (permissions as Record<string, unknown>).admin !== true
  ) {
    return { metadata, settings: null }
  }
  const security =
    fields.security_and_analysis && typeof fields.security_and_analysis === 'object'
      ? (fields.security_and_analysis as Record<string, unknown>)
      : {}
  return {
    metadata,
    settings: {
      secretScanning: status(security.secret_scanning),
      secretScanningPushProtection: status(security.secret_scanning_push_protection),
      dependabotSecurityUpdates: status(security.dependabot_security_updates),
      deleteBranchOnMerge: flag(fields.delete_branch_on_merge),
      allowMergeCommit: flag(fields.allow_merge_commit),
      allowSquashMerge: flag(fields.allow_squash_merge),
      allowRebaseMerge: flag(fields.allow_rebase_merge),
      hasWiki: flag(fields.has_wiki),
      hasProjects: flag(fields.has_projects),
    },
  }
}

export function hasNextPage(headers: Headers): boolean {
  return />\s*;\s*rel="next"/.test(headers.get('link') ?? '')
}

/** `GET /repos/{o}/{r}/branches/{branch}/protection`. */
export function classicProtection(value: unknown): BranchRules {
  const fields = object(value)
  const reviews =
    fields.required_pull_request_reviews == null ? null : object(fields.required_pull_request_reviews)
  const checks = fields.required_status_checks == null ? null : object(fields.required_status_checks)
  const listed = (list: unknown) => Array.isArray(list) && list.length > 0
  // Classic protection blocks force pushes and deletion unless the rule allows them.
  const allowed = (setting: unknown) => setting != null && object(setting).enabled === true
  return {
    pullRequest: reviews !== null,
    approvals: reviews ? number(reviews.required_approving_review_count ?? 0) : 0,
    statusChecks: checks !== null && (listed(checks.contexts) || listed(checks.checks)),
    forcePushesBlocked: !allowed(fields.allow_force_pushes),
    deletionsBlocked: !allowed(fields.allow_deletions),
    complete: true,
  }
}

/** `GET /repos/{o}/{r}/rules/branches/{branch}`: the active ruleset rules for one branch. */
export function rulesetRules(value: unknown, headers: Headers): BranchRules {
  if (!Array.isArray(value)) throw new Error('Invalid GitHub rule list')
  const rules: BranchRules = {
    pullRequest: false,
    approvals: 0,
    statusChecks: false,
    forcePushesBlocked: false,
    deletionsBlocked: false,
    complete: !hasNextPage(headers),
  }
  for (const item of value) {
    const rule = object(item)
    const parameters = rule.parameters == null ? {} : object(rule.parameters)
    if (rule.type === 'pull_request') {
      rules.pullRequest = true
      rules.approvals = Math.max(rules.approvals, number(parameters.required_approving_review_count ?? 0))
    } else if (rule.type === 'required_status_checks') {
      // As for classic protection: the rule counts only when it names at least one check.
      const listed = parameters.required_status_checks
      if (Array.isArray(listed) && listed.length > 0) rules.statusChecks = true
    } else if (rule.type === 'non_fast_forward') rules.forcePushesBlocked = true
    else if (rule.type === 'deletion') rules.deletionsBlocked = true
  }
  return rules
}

/** `GET /repos/{o}/{r}/events`: whether the page shows a discussion started or a wiki page edited. */
export function recentActivity(value: unknown, headers: Headers): RecentActivity {
  if (!Array.isArray(value)) throw new Error('Invalid GitHub event list')
  let discussionStarted = false
  let wikiEdited = false
  for (const item of value) {
    const type = object(item).type
    if (type === 'DiscussionEvent') discussionStarted = true
    else if (type === 'GollumEvent') wikiEdited = true
  }
  return { discussionStarted, wikiEdited, complete: !hasNextPage(headers) }
}

export function branchMetadata(value: unknown): BranchInfo {
  const fields = object(value)
  return {
    name: text(fields.name),
    protected: boolean(fields.protected),
    lastCommitAt: isoDate(object(object(object(fields.commit).commit).committer).date),
  }
}

export function latestRelease(value: unknown): GitHubRelease {
  const fields = object(value)
  return {
    tagName: redactSecrets(text(fields.tag_name)),
    publishedAt: isoDate(fields.published_at),
    bodyLength: fields.body === null ? 0 : text(fields.body).trim().length,
  }
}

export function firstIssuePage(value: unknown, headers: Headers): { count: number; hasNext: boolean } {
  if (!Array.isArray(value)) throw new Error('Invalid GitHub issue list')
  let count = 0
  for (const item of value) if (!Object.hasOwn(object(item), 'pull_request')) count += 1
  return { count, hasNext: hasNextPage(headers) }
}

export function reportingEnabled(value: unknown): boolean {
  return boolean(object(value).enabled)
}
