import { settingRule } from './define.ts'
import { outcome } from './evidence.ts'
import { checkThresholds } from './thresholds.ts'

const thresholds = checkThresholds.topics
const { minTopics } = thresholds

export const topics = settingRule(
  {
    id: 'discover.topics',
    thresholds,
    title: 'Repository topics',
    category: 'discoverability',
    impact: 'medium',
    effort: 'low',
    description: 'Accurate topics help GitHub users discover related projects.',
    action: 'Add relevant topics',
    steps: [
      `Pick ${minTopics} or more topics that describe the project’s purpose and ecosystem.`,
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
    if (count >= minTopics) return outcome('pass', `${count} repository topics found.`)
    return outcome(
      count ? 'warn' : 'fail',
      count ? `${count} of ${minTopics} suggested topics set.` : 'No repository topics found.',
    )
  },
)
