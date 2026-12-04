import { fileRule } from './define.ts'
import { communityFile } from './evidence.ts'

export const codeOfConduct = fileRule(
  {
    id: 'contrib.code-of-conduct',
    version: 2,
    title: 'Code of conduct',
    category: 'contributors',
    impact: 'medium',
    effort: 'low',
    description: 'A code of conduct sets expectations and explains how to report unacceptable behaviour.',
    action: 'Publish a code of conduct',
    steps: [
      'Choose a code of conduct with the maintainers.',
      'Confirm reporting contacts and remove unfilled placeholders.',
    ],
    link: {
      title: 'Code of conduct',
      url: 'https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/adding-a-code-of-conduct-to-your-project',
    },
  },
  ['CODE_OF_CONDUCT.md'],
  'Draft {paths} using a code approved by the maintainer. Ask for the reporting contact; never invent one.',
  (ctx) => communityFile(ctx, 'CODE_OF_CONDUCT', 'Code of conduct', 'CODE_OF_CONDUCT.md'),
)
