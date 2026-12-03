import { settingRule } from './define.ts'
import { outcome } from './evidence.ts'

export const topics = settingRule(
  {
    id: 'discover.topics',
    title: 'Repository topics',
    category: 'discoverability',
    impact: 'medium',
    effort: 'low',
    description: 'Accurate topics help GitHub users discover related projects.',
    action: 'Add relevant topics',
    steps: [
      'Pick at least three topics that describe the project’s purpose and ecosystem.',
      'Avoid tags unrelated to the repository.',
    ],
    link: {
      title: 'Classify repositories with topics',
      url: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/classifying-your-repository-with-topics',
    },
  },
  'https://github.com/{repo}',
  (ctx) => {
    const count = ctx.need(ctx.snapshot.github.repo).topicCount
    if (count >= 3) return outcome('pass', `${count} repository topics found.`)
    return outcome(
      count ? 'warn' : 'fail',
      count ? `${count} of 3 suggested topics set.` : 'No repository topics found.',
    )
  },
)
