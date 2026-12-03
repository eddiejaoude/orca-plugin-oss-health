import { manualRule } from './define.ts'
import { monthsBefore, outcome } from './evidence.ts'

export const recentCommit = manualRule(
  {
    id: 'maintenance.recent-commit',
    version: 2,
    title: 'Recent maintenance',
    category: 'security',
    impact: 'low',
    effort: 'high',
    description: 'A sign of recent maintenance helps users decide whether to adopt the project.',
    action: 'Clarify the maintenance status',
    steps: [
      'Triage outstanding reports and prioritise worthwhile fixes.',
      'If development is intentionally complete, document the maintenance status or exclude this check.',
    ],
    link: {
      title: 'Archive a repository',
      url: 'https://docs.github.com/en/repositories/archiving-a-github-repository/archiving-repositories',
    },
  },
  (ctx) => {
    if (ctx.need(ctx.snapshot.github.repo).archived)
      return outcome('not_applicable', 'The repository is archived.')
    const branch = ctx.need(ctx.snapshot.github.defaultBranch)
    if (!branch) return outcome('not_applicable', 'No default-branch commits yet.')
    const commit = Date.parse(branch.lastCommitAt)
    if (commit >= monthsBefore(ctx.now, 6))
      return outcome('pass', 'The default branch has a commit within six months.')
    if (commit >= monthsBefore(ctx.now, 12))
      return outcome('warn', 'The latest default-branch commit was more than six months ago.')
    return outcome('fail', 'The latest default-branch commit was more than twelve months ago.')
  },
)
