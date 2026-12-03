import { settingRule } from './define.ts'
import { outcome } from './evidence.ts'

export const homepage = settingRule(
  {
    id: 'discover.homepage',
    title: 'Project homepage',
    category: 'discoverability',
    impact: 'low',
    effort: 'low',
    description: 'A homepage or documentation link gives visitors a clear next step.',
    action: 'Link to the project homepage',
    steps: [
      'Add the canonical project website, documentation or demo URL in the repository’s About section.',
    ],
    link: {
      title: 'About repositories',
      url: 'https://docs.github.com/en/repositories/creating-and-managing-repositories/about-repositories',
    },
  },
  'https://github.com/{repo}',
  (ctx) =>
    ctx.need(ctx.snapshot.github.repo).hasHomepage
      ? outcome('pass', 'Project homepage is set.')
      : outcome('warn', 'Project homepage is not set.'),
)
