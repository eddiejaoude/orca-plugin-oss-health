import { findFiles } from '../files.ts'
import { fileRule } from './define.ts'
import { outcome } from './evidence.ts'

export const pullRequestTemplate = fileRule(
  {
    id: 'contrib.pr-template',
    title: 'Pull request template',
    category: 'contributors',
    impact: 'low',
    effort: 'low',
    description: 'A short pull request template makes changes easier to review.',
    action: 'Add a pull request template',
    steps: [
      'Prompt for the reason for the change and how it was tested.',
      'Ask only for information that helps reviewers.',
    ],
    link: {
      title: 'Create a pull request template',
      url: 'https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/creating-a-pull-request-template-for-your-repository',
    },
  },
  ['.github/PULL_REQUEST_TEMPLATE.md'],
  'Add a concise template in {paths} asking for context, verification and any relevant screenshots.',
  (ctx) => {
    const files = findFiles(ctx, [
      { names: ['PULL_REQUEST_TEMPLATE*', 'PULL-REQUEST-TEMPLATE*'], inheritable: true },
      { directory: 'PULL_REQUEST_TEMPLATE', names: ['*'], inheritable: true },
    ])
    return files.length
      ? outcome('pass', 'Pull request template found.', files)
      : outcome('fail', 'No pull request template found.', undefined, ['.github/PULL_REQUEST_TEMPLATE.md'])
  },
)
