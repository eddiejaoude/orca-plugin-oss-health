import { settingRule } from './define.ts'
import { outcome } from './evidence.ts'

export const description = settingRule(
  {
    id: 'discover.description',
    title: 'Repository description',
    category: 'discoverability',
    impact: 'high',
    effort: 'low',
    description: 'A short description tells people what the project does before they open it.',
    action: 'Add a repository description',
    steps: [
      'Write one sentence that names the problem and how the project helps.',
      'Set it in the repository’s About section.',
    ],
    link: {
      title: 'About repositories',
      url: 'https://docs.github.com/en/repositories/creating-and-managing-repositories/about-repositories',
    },
  },
  'https://github.com/{repo}',
  (ctx) =>
    ctx.need(ctx.snapshot.github.repo).hasDescription
      ? outcome('pass', 'Repository description is set.')
      : outcome('fail', 'Repository description is not set.'),
)
