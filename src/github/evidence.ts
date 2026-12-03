import type { BranchInfo, Fact, FileListing, GitHubEvidence, RepoRef } from '../core/types.ts'
import type { GitHubClient } from './client.ts'
import { branchMetadata, firstIssuePage, latestRelease, repoMetadata, reportingEnabled } from './decode.ts'
import { readOwnerDefaults, readRepositoryTree, readRootTree } from './trees.ts'

export interface CollectedGitHubEvidence {
  github: GitHubEvidence
  repoTree?: Fact<FileListing>
  ownerDefaults: Fact<FileListing>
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

export async function collectGitHubEvidence(
  client: GitHubClient,
  target: RepoRef,
  { needRepoTree = false, force = false } = {},
): Promise<CollectedGitHubEvidence> {
  await client.plan(needRepoTree ? 12 : 8, force)
  const route = `/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.name)}`
  const repo = await client.get(route, repoMetadata)
  const ownerDefaults = await readOwnerDefaults(client, target.owner)
  if (!repo.ok) {
    return {
      github: {
        auth: client.auth,
        rateLimit: client.rateLimit,
        repo,
        defaultBranch: repo,
        privateVulnerabilityReporting: repo,
        goodFirstIssues: repo,
        latestRelease: repo,
      },
      ownerDefaults,
      ...(needRepoTree ? { repoTree: repo } : {}),
    }
  }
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
  return {
    github: {
      auth: client.auth,
      rateLimit: client.rateLimit,
      repo,
      defaultBranch,
      privateVulnerabilityReporting,
      goodFirstIssues,
      latestRelease: release,
    },
    ownerDefaults,
    ...(repoTree ? { repoTree } : {}),
  }
}
