import type {
  AdminEvidence,
  BranchInfo,
  BranchRules,
  EngagementEvidence,
  Fact,
  FileListing,
  GitHubEvidence,
  GitHubRepo,
  RepoRef,
  RepoSettings,
} from '../core/types.ts'
import type { GitHubClient } from './client.ts'
import {
  branchMetadata,
  classicProtection,
  firstIssuePage,
  latestRelease,
  recentActivity,
  repoDetails,
  reportingEnabled,
  rulesetRules,
} from './decode.ts'
import { collectEngagement, unauthenticatedEngagement } from './engagement.ts'
import { readOwnerDefaults, readRepositoryTree, readRootTree } from './trees.ts'

export interface CollectedGitHubEvidence {
  github: GitHubEvidence
  repoTree?: Fact<FileListing>
  ownerDefaults: Fact<FileListing>
  /**
   * Reads the community engagement evidence, with its own budget, when it needs requests:
   * `github.engagement` is then absent. Called after the report is saved, so the score never waits.
   */
  readEngagement?: () => Promise<Fact<EngagementEvidence>>
}

const issueCountCap = 5
const issuePageLimit = 4

async function countGoodFirstIssues(client: GitHubClient, route: string): Promise<Fact<number>> {
  const list = `${route}/issues?state=open&labels=good%20first%20issue&per_page=${issueCountCap}`
  let count = 0
  let cachedAt: string | undefined
  for (let page = 1; page <= issuePageLimit; page += 1) {
    // Only use the Link header to tell whether another page exists. Never request the supplied URL.
    const fact = await client.get(page === 1 ? list : `${list}&page=${page}`, firstIssuePage, {
      cacheVariant: 'issue-page',
    })
    if (!fact.ok) return fact
    if (fact.cachedAt && (!cachedAt || fact.cachedAt < cachedAt)) cachedAt = fact.cachedAt
    count += fact.value.count
    if (count >= issueCountCap || !fact.value.hasNext) {
      return { ok: true, value: Math.min(count, issueCountCap), ...(cachedAt ? { cachedAt } : {}) }
    }
  }
  return { ok: false, reason: 'error', message: 'The labelled issue list exceeded the audit page limit.' }
}

function coversEveryRule(rules: Fact<BranchRules>): boolean {
  if (!rules.ok) return false
  const { pullRequest, statusChecks, forcePushesBlocked, deletionsBlocked } = rules.value
  return pullRequest && statusChecks && forcePushesBlocked && deletionsBlocked
}

/**
 * Only with admin rights, after the public evidence, and at most three requests: the default
 * branch's ruleset rules, classic protection when the rulesets don't cover every rule, and one page
 * of recent events when the wiki or Discussions is on. A 403 or 404 leaves that evidence unavailable.
 */
async function collectAdminEvidence(
  client: GitHubClient,
  route: string,
  repo: GitHubRepo,
  settings: RepoSettings,
  branch: Fact<BranchInfo | null>,
): Promise<AdminEvidence> {
  let rulesets: Fact<BranchRules> | null = null
  let classic: Fact<BranchRules> | null = null
  if (branch.ok && branch.value?.protected) {
    const name = encodeURIComponent(repo.defaultBranch)
    rulesets = await client.get(`${route}/rules/branches/${name}?per_page=100`, rulesetRules)
    if (!coversEveryRule(rulesets)) {
      classic = await client.get(`${route}/branches/${name}/protection`, classicProtection)
    }
  }
  const activity =
    settings.hasWiki || repo.hasDiscussions
      ? await client.get(`${route}/events?per_page=100`, recentActivity)
      : null
  return { settings, rulesets, classic, activity }
}

export async function collectGitHubEvidence(
  client: GitHubClient,
  target: RepoRef,
  { needRepoTree = false, force = false, now = new Date() } = {},
): Promise<CollectedGitHubEvidence> {
  await client.plan(needRepoTree ? 12 : 8, force)
  const route = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.name)}`
  // The settings an admin can read come with the same response, so the cached shape differs.
  const details = await client.get(route, repoDetails, { cacheVariant: 'settings' })
  const ownerDefaults = await readOwnerDefaults(client, target.owner)
  if (!details.ok) {
    return {
      github: {
        auth: client.auth,
        rateLimit: client.rateLimit,
        repo: details,
        defaultBranch: details,
        privateVulnerabilityReporting: details,
        goodFirstIssues: details,
        latestRelease: details,
        admin: details,
        engagement: client.auth === 'anonymous' ? unauthenticatedEngagement : details,
      },
      ownerDefaults,
      ...(needRepoTree ? { repoTree: details } : {}),
    }
  }
  const { metadata, settings } = details.value
  const repo = { ...details, value: metadata }
  const branch = repo.value.defaultBranch
  let defaultBranch = await client.get<BranchInfo | null>(
    `${route}/branches/${encodeURIComponent(branch)}`,
    branchMetadata,
    { conflict: null },
  )
  let repoTree: Fact<FileListing> | undefined
  if (needRepoTree || (!defaultBranch.ok && defaultBranch.reason === 'not_found')) {
    const root = await readRootTree(client, route, branch)
    if (root.ok && root.value.empty) defaultBranch = { ok: true, value: null, cachedAt: root.cachedAt }
    if (needRepoTree) repoTree = await readRepositoryTree(client, route, branch, root)
  }
  const privateVulnerabilityReporting = await client.get(
    `${route}/private-vulnerability-reporting`,
    reportingEnabled,
  )
  const release = await client.get(`${route}/releases/latest`, latestRelease, { notFound: null })
  const goodFirstIssues =
    repo.value.hasIssues && !repo.value.archived
      ? await countGoodFirstIssues(client, route)
      : ({ ok: true, value: 0 } as const)
  const admin: Fact<AdminEvidence | null> = settings
    ? { ok: true, value: await collectAdminEvidence(client, route, repo.value, settings, defaultBranch) }
    : { ok: true, value: null }
  // Last, with its own budget, and only once the caller has shown the score.
  const readEngagement =
    client.auth === 'anonymous'
      ? undefined
      : () =>
          collectEngagement(client, route, {
            now,
            empty: defaultBranch.ok && defaultBranch.value === null,
            visibility: repo.value.visibility,
          })
  return {
    github: {
      auth: client.auth,
      rateLimit: client.rateLimit,
      repo,
      defaultBranch,
      privateVulnerabilityReporting,
      goodFirstIssues,
      latestRelease: release,
      admin,
      ...(readEngagement ? {} : { engagement: unauthenticatedEngagement }),
    },
    ownerDefaults,
    ...(repoTree ? { repoTree } : {}),
    ...(readEngagement ? { readEngagement } : {}),
  }
}
