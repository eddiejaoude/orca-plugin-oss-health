import { fileRule } from './define.ts'
import { communityFile } from './evidence.ts'
import { checkThresholds } from './thresholds.ts'

const thresholds = checkThresholds.contributing

export const contributing = fileRule(
  {
    id: 'contrib.contributing',
    version: 2,
    thresholds,
    title: 'Contributing guide',
    category: 'contributors',
    impact: 'high',
    effort: 'low',
    description: 'Contributors need to know how to set up, test and propose a change.',
    action: 'Write a contributing guide',
    steps: ['Document setup and the existing test commands.', 'Explain how to propose a change.'],
    link: {
      title: 'Contributing guide',
      url: 'https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/setting-guidelines-for-repository-contributors',
    },
  },
  ['CONTRIBUTING.md'],
  'Document the repository’s real setup, test and pull request process in {paths}.',
  (ctx) =>
    communityFile(ctx, 'CONTRIBUTING', 'Contributing guide', 'CONTRIBUTING.md', thresholds.minCharacters),
)
