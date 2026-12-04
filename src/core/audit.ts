import { redactSecrets } from './redaction.ts'
import { repositorySettingsSection } from './repository-settings.ts'
import { rulesetVersion } from './ruleset.ts'
import { type RunOptions, runChecks } from './runner.ts'
import { scorecardSection } from './scorecard.ts'
import { prioritise, scoreResults } from './scoring.ts'
import type { AuditReport, CheckDefinition, Fact, RepoSnapshot, SourceStatus } from './types.ts'

function sourceStatus(fact: Fact<unknown>): SourceStatus {
  return fact.ok
    ? { available: true }
    : { available: false, reason: fact.reason, message: redactSecrets(fact.message) }
}

export function buildReport(
  checks: readonly CheckDefinition[],
  snapshot: RepoSnapshot,
  options: RunOptions,
): AuditReport {
  const { github, worktree, ownerDefaults, fileSource, repo } = snapshot
  const metadata = github.repo.ok ? github.repo.value : null
  const branch = github.defaultBranch.ok ? github.defaultBranch.value : null
  const empty = github.defaultBranch.ok && branch === null
  const { score, categories, results } = scoreResults(runChecks(checks, snapshot, options), { empty })
  const { goodFirstIssues, auth, rateLimit } = github
  const githubFacts = [
    github.repo,
    github.defaultBranch,
    github.goodFirstIssues,
    github.latestRelease,
    github.privateVulnerabilityReporting,
    ownerDefaults,
    ...(fileSource === 'repo-tree' ? [snapshot.repoTree] : []),
  ]
  let cachedAt: string | undefined
  for (const fact of githubFacts) {
    if (fact.cachedAt && (!cachedAt || fact.cachedAt < cachedAt)) cachedAt = fact.cachedAt
  }
  return {
    schemaVersion: 1,
    rulesetVersion: rulesetVersion(checks),
    repo,
    generatedAt: options.now.toISOString(),
    repository: {
      defaultBranch: metadata?.defaultBranch ?? null,
      visibility: metadata?.visibility ?? null,
      archived: metadata?.archived ?? false,
      empty,
      fileSource,
    },
    score,
    categories,
    results,
    recommendations: prioritise(results, checks, repo),
    signals: {
      goodFirstIssues: goodFirstIssues.ok ? goodFirstIssues.value : null,
      daysSinceLastCommit: branch
        ? Math.max(0, Math.floor((options.now.getTime() - Date.parse(branch.lastCommitAt)) / 86_400_000))
        : null,
    },
    besideScore: [repositorySettingsSection(github, repo), scorecardSection(snapshot)].filter(
      (section) => section !== null,
    ),
    sources: {
      worktree: {
        ...sourceStatus(worktree),
        ...(worktree.ok ? { branch: worktree.value.branch, dirty: worktree.value.dirty } : {}),
      },
      github: { ...sourceStatus(github.repo), auth, rateLimit, ...(cachedAt ? { cachedAt } : {}) },
    },
  }
}
