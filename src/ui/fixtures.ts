import { buildReport } from '../core/audit.ts'
import { checks } from '../core/checks/index.ts'
import { available, emptyRepo, emptySnapshot, engagement, unavailable } from '../core/fixtures.ts'
import type { AuditReport, EngagementItem, RepoSnapshot, UnavailableReason } from '../core/types.ts'
import type { AuditHistory, PanelState } from '../plugin/protocol.ts'

const now = new Date('2026-06-01T12:00:00Z')
const repo = { owner: 'northstar', name: 'Toolkit', fullName: 'northstar/Toolkit' }
const files = {
  'README.md': `# Toolkit\n\n${'A small, fast library for developers who care about the details. '.repeat(6)}\n## Quick start\n\`\`\`sh\nnpm install toolkit\n\`\`\``,
  LICENSE: 'MIT',
  'CONTRIBUTING.md': 'Read our contribution guide before opening a change. '.repeat(5),
  'SECURITY.md': 'Use private reporting to contact a maintainer.',
  'package.json': '{}',
  '.github/workflows/check.yml': 'name: Check',
  '.github/FUNDING.yml': 'github: [northstar]\nopen_collective: toolkit\n',
}
const fixture = emptySnapshot({
  files,
  github: {
    repo: available(emptyRepo({ topicCount: 2, hasDescription: true, license: 'MIT' })),
    goodFirstIssues: available(3),
    defaultBranch: available({ name: 'main', protected: true, lastCommitAt: '2026-05-30T12:00:00Z' }),
    privateVulnerabilityReporting: available(true),
    latestRelease: available({ tagName: 'v0.1.0', publishedAt: '2026-04-12T12:00:00Z', bodyLength: 400 }),
    rateLimit: { limit: 60, remaining: 48, resetAt: '2026-06-01T13:00:00Z' },
  },
})
const snapshot = { ...fixture, repo }
const report = buildReport(checks, snapshot, { now })
const audits = [
  '2026-04-20T09:00:00Z',
  '2026-05-04T09:00:00Z',
  '2026-05-18T09:00:00Z',
  '2026-05-30T12:00:00Z',
]
const earlier = [41, 48, 55, 62]
const history: AuditHistory = {
  points: [
    ...audits.map((generatedAt, index) => ({ generatedAt, score: earlier[index] ?? null, rescored: false })),
    { generatedAt: report.generatedAt, score: report.score.value, rescored: false },
  ],
  categories: report.categories
    .filter(({ scored }) => scored)
    .map(({ id, title, score }, index) => {
      const latest = score === null ? null : Math.round(score)
      const scores = [...audits, report.generatedAt].map((_, step) =>
        latest === null ? null : Math.max(0, latest - (4 - step) * (3 + index * 2)),
      )
      return { id, title, scores, change: latest === null ? null : 3 + index * 2 }
    }),
  completed: report.results
    .filter(({ status, impact }) => status === 'pass' && impact !== 'critical')
    .slice(0, 3)
    .map(({ id }, index) => ({
      checkId: id,
      title: checks.find((check) => check.id === id)?.recommendation.title ?? id,
      completedAt: [report.generatedAt, audits[3], audits[2]][index] ?? report.generatedAt,
    })),
}
const publicState = {
  kind: 'repo',
  workspace: { key: 'northstar', name: 'Toolkit', path: '/demo/toolkit', branch: 'main', remote: false },
  target: { repo, remote: { kind: 'github', host: 'github.com' }, override: null, fork: null },
  report,
  reportId: 'toolkit-fixture',
  previous: { generatedAt: '2026-05-30T12:00:00Z', score: 62, comparableScore: null, rulesChanged: false },
  history,
  exceptions: [],
  running: false,
  progress: null,
  error: null,
  saveError: null,
  auth: { mode: 'anonymous', ghCliEnabled: false, tokenSaved: false, canSaveToken: true, problem: null },
  scorecard: false,
} satisfies Extract<PanelState, { kind: 'repo' }>

function unavailableReport(reason: UnavailableReason, message: string): AuditReport {
  const fact = unavailable<never>(reason, message)
  const partial: RepoSnapshot = {
    ...snapshot,
    ownerDefaults: fact,
    github: {
      ...snapshot.github,
      repo: fact,
      defaultBranch: fact,
      privateVulnerabilityReporting: fact,
      goodFirstIssues: fact,
      latestRelease: fact,
    },
  }
  return buildReport(checks, partial, { now })
}

const item = (number: number, overrides: Partial<EngagementItem> = {}): EngagementItem => ({
  number,
  pullRequest: false,
  author: 100 + number,
  maintainer: false,
  firstTime: false,
  open: false,
  draft: false,
  createdAt: '2026-05-01T09:00:00Z',
  closedAt: '2026-05-03T09:00:00Z',
  mergedAt: null,
  ...overrides,
})
const engaged = engagement({
  items: available([
    item(1),
    item(2, { pullRequest: true, mergedAt: '2026-05-03T09:00:00Z' }),
    item(3, {
      pullRequest: true,
      open: true,
      closedAt: null,
      firstTime: true,
      createdAt: '2026-05-28T09:00:00Z',
    }),
    item(4, { open: true, closedAt: null, firstTime: true, createdAt: '2026-05-30T09:00:00Z' }),
    item(5, { pullRequest: true, maintainer: true, author: 1, mergedAt: '2026-05-03T09:00:00Z' }),
  ]),
  comments: available([
    { issue: 1, author: 1, createdAt: '2026-05-01T15:00:00Z' },
    { issue: 2, author: 1, createdAt: '2026-05-02T09:00:00Z' },
    { issue: 5, author: 7, createdAt: '2026-05-01T13:00:00Z' },
  ]),
  releases: available(['2025-09-01T12:00:00Z', '2026-01-10T12:00:00Z', '2026-04-12T12:00:00Z']),
  commits: available([64, 22, 9, 3]),
})

export const examples: { label: string; state: PanelState }[] = [
  { label: 'Public repository', state: publicState },
  {
    label: 'Admin credential',
    state: {
      ...publicState,
      auth: { ...publicState.auth, mode: 'token', tokenSaved: true },
      report: buildReport(
        checks,
        {
          ...snapshot,
          github: {
            ...snapshot.github,
            auth: 'token',
            repo: available(
              emptyRepo({ topicCount: 2, hasDescription: true, license: 'MIT', hasDiscussions: true }),
            ),
            admin: available({
              settings: {
                secretScanning: true,
                secretScanningPushProtection: false,
                dependabotSecurityUpdates: false,
                deleteBranchOnMerge: true,
                allowMergeCommit: false,
                allowSquashMerge: true,
                allowRebaseMerge: false,
                hasWiki: true,
                hasProjects: false,
              },
              rulesets: available({
                pullRequest: true,
                approvals: 1,
                statusChecks: true,
                forcePushesBlocked: true,
                deletionsBlocked: true,
                complete: true,
              }),
              classic: null,
              activity: available({ discussionStarted: true, wikiEdited: false, complete: true }),
            }),
            engagement: available(engaged),
          },
        },
        { now },
      ),
    },
  },
  {
    label: 'Engagement over budget',
    state: {
      ...publicState,
      auth: { ...publicState.auth, mode: 'gh-cli', ghCliEnabled: true },
      report: buildReport(
        checks,
        {
          ...snapshot,
          github: {
            ...snapshot.github,
            auth: 'gh-cli',
            engagement: available({
              ...engaged,
              items: unavailable('truncated', 'More issues and pull requests than the budget reads.'),
              comments: unavailable('truncated', 'More issues and pull requests than the budget reads.'),
            }),
          },
        },
        { now },
      ),
    },
  },
  {
    label: 'Reading engagement',
    state: {
      ...publicState,
      auth: { ...publicState.auth, mode: 'gh-cli', ghCliEnabled: true },
      running: true,
      progress: {
        workspaceKey: 'northstar',
        step: 'Reading community engagement',
        done: report.results.length,
        total: checks.length,
        results: [],
      },
      report: buildReport(
        checks,
        { ...snapshot, github: { ...snapshot.github, auth: 'gh-cli', engagement: undefined } },
        { now },
      ),
    },
  },
  {
    label: 'OpenSSF Scorecard',
    state: {
      ...publicState,
      scorecard: true,
      report: buildReport(
        checks,
        {
          ...snapshot,
          scorecard: {
            ok: true,
            cachedAt: '2026-06-01T09:00:00Z',
            value: {
              date: '2026-05-25T01:39:13.000Z',
              score: 6.4,
              checks: [
                {
                  name: 'Branch-Protection',
                  score: 3,
                  reason: 'branch protection is not maximal on development and all release branches',
                },
                { name: 'Code-Review', score: 10, reason: 'all changesets reviewed' },
                { name: 'Fuzzing', score: 0, reason: 'project is not fuzzed' },
                { name: 'Signed-Releases', score: null, reason: 'no releases found' },
              ],
            },
          },
        },
        { now },
      ),
    },
  },
  {
    label: 'OpenSSF Scorecard not scanned',
    state: {
      ...publicState,
      scorecard: true,
      report: buildReport(
        checks,
        {
          ...snapshot,
          scorecard: unavailable('not_found', 'OpenSSF Scorecard has not scanned this repository.'),
        },
        { now },
      ),
    },
  },
  {
    label: 'Scoring rules changed',
    state: {
      ...publicState,
      previous: { generatedAt: '2026-05-30T12:00:00Z', score: 58, comparableScore: 62, rulesChanged: true },
      history: {
        ...history,
        points: history.points.map((point, index) => ({ ...point, rescored: index < 4 })),
      },
    },
  },
  {
    label: 'Partial audit',
    state: {
      ...publicState,
      report: { ...report, score: { ...report.score, display: 'partial', coverage: 0.78, level: null } },
    },
  },
  { label: 'No workspace', state: { kind: 'no-workspace' } },
  { label: 'Not a Git repository', state: { kind: 'not-git', workspace: publicState.workspace } },
  {
    label: 'Remote — needs a target',
    state: { kind: 'needs-target', workspace: { ...publicState.workspace, remote: true } },
  },
  {
    label: 'First audit',
    state: {
      ...publicState,
      report: null,
      reportId: null,
      running: true,
      progress: {
        workspaceKey: 'northstar',
        step: 'Reading the working tree',
        done: 0,
        total: checks.length,
        results: [],
      },
    },
  },
  {
    label: 'Local only',
    state: {
      ...publicState,
      report: unavailableReport('not_github', 'No GitHub remote.'),
      target: { repo: null, remote: { kind: 'other', host: 'gitlab.com' }, override: null, fork: null },
    },
  },
  {
    label: 'Enterprise',
    state: {
      ...publicState,
      report: unavailableReport('not_github', 'Enterprise is not supported.'),
      target: {
        repo: null,
        remote: { kind: 'enterprise', host: 'northstar.ghe.com' },
        override: null,
        fork: null,
      },
    },
  },
  {
    label: 'Private without access',
    state: {
      ...publicState,
      report: unavailableReport(
        'not_found',
        'GitHub answered 404. The repository may be private, or the name may be wrong.',
      ),
    },
  },
  {
    label: 'Credential without access',
    state: {
      ...publicState,
      auth: {
        ...publicState.auth,
        tokenSaved: true,
        mode: 'token',
        problem: 'GitHub requires the token to be authorised for SAML SSO.',
      },
      report: unavailableReport('forbidden', 'GitHub did not grant access.'),
    },
  },
  {
    label: 'Rate limited',
    state: {
      ...publicState,
      report: unavailableReport(
        'rate_limited',
        'GitHub is limiting requests. Some evidence could not be verified.',
      ),
    },
  },
  {
    label: 'Offline',
    state: { ...publicState, report: unavailableReport('network', 'Can’t reach api.github.com.') },
  },
  {
    label: 'Fork',
    state: {
      ...publicState,
      target: { ...publicState.target, fork: { parent: 'upstream/Toolkit', choice: null } },
    },
  },
  {
    label: 'Remote — auditing GitHub',
    state: {
      ...publicState,
      workspace: { ...publicState.workspace, remote: true },
      report: { ...report, repository: { ...report.repository, fileSource: 'repo-tree' } },
    },
  },
  {
    label: 'Archived',
    state: { ...publicState, report: { ...report, repository: { ...report.repository, archived: true } } },
  },
  {
    label: 'No commits',
    state: {
      ...publicState,
      report: buildReport(
        checks,
        { ...snapshot, github: { ...snapshot.github, defaultBranch: available(null) } },
        { now },
      ),
    },
  },
  {
    label: 'Storage error',
    state: { ...publicState, saveError: 'Could not save this audit. It may be lost when Orca restarts.' },
  },
]
