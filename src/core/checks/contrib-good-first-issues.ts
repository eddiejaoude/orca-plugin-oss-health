import { manualRule } from './define.ts'
import { outcome } from './evidence.ts'

export const goodFirstIssues = manualRule(
  {
    id: 'contrib.good-first-issues',
    title: 'Good first issues',
    category: 'contributors',
    impact: 'medium',
    effort: 'medium',
    description: 'A scoped first issue gives new contributors a way to help.',
    action: 'Make a good first issue available',
    steps: [
      'Find a small real task with clear acceptance criteria.',
      'Label it “good first issue” and link to the relevant code.',
    ],
    link: {
      title: 'Help new contributors',
      url: 'https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/helping-new-contributors-find-your-project-with-labels',
    },
  },
  (ctx) => {
    const meta = ctx.need(ctx.snapshot.github.repo)
    if (!meta.hasIssues || meta.archived)
      return outcome('not_applicable', 'The repository is archived or does not use Issues.')
    return ctx.need(ctx.snapshot.github.goodFirstIssues)
      ? outcome('pass', 'At least one open good first issue found.')
      : outcome('warn', 'No open good first issues found.')
  },
)
