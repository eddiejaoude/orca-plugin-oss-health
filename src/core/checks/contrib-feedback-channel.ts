import { settingRule } from './define.ts'
import { outcome } from './evidence.ts'

export const feedbackChannel = settingRule(
  {
    id: 'contrib.feedback-channel',
    version: 2,
    title: 'Feedback channel',
    category: 'contributors',
    impact: 'medium',
    effort: 'low',
    description: 'A visible channel tells users where to ask questions or report problems.',
    action: 'Enable an appropriate feedback channel',
    steps: [
      'Enable Issues for actionable bugs, or Discussions for questions.',
      'If you use a different platform, document the channel and exclude this check.',
    ],
    link: {
      title: 'About GitHub Discussions',
      url: 'https://docs.github.com/en/discussions/collaborating-with-your-community-using-discussions/about-discussions',
    },
  },
  'https://github.com/{repo}/settings',
  (ctx) => {
    const { hasIssues, hasDiscussions } = ctx.need(ctx.snapshot.github.repo)
    return hasIssues || hasDiscussions
      ? outcome('pass', 'Issues or Discussions is enabled.')
      : outcome('fail', 'GitHub Issues and Discussions are both disabled.')
  },
)
