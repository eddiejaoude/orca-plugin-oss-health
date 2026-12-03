import { settingRule } from './define.ts'
import { outcome } from './evidence.ts'

export const defaultBranchProtected = settingRule(
  {
    id: 'security.default-branch-protected',
    title: 'Default branch protection',
    category: 'security',
    impact: 'high',
    effort: 'low',
    description:
      'Protecting the default branch reduces accidental changes to the version contributors rely on.',
    action: 'Protect the default branch',
    steps: [
      'Set a branch rule that matches the default branch.',
      'Require the reviews or checks your contributors can realistically meet.',
    ],
    link: {
      title: 'About protected branches',
      url: 'https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches',
    },
  },
  'https://github.com/{repo}/settings/branches',
  (ctx) => {
    if (ctx.need(ctx.snapshot.github.repo).visibility !== 'public')
      return outcome('not_applicable', 'The repository is not public.')
    const branch = ctx.need(ctx.snapshot.github.defaultBranch)
    if (!branch) return outcome('not_applicable', 'No default-branch commits yet.')
    return branch.protected
      ? outcome('pass', 'The default branch is protected.')
      : outcome('fail', 'The default branch is not protected.')
  },
)
