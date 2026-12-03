import { findFiles } from '../files.ts'
import { fileRule } from './define.ts'
import { outcome } from './evidence.ts'

export const support = fileRule(
  {
    id: 'contrib.support',
    title: 'Support resources',
    category: 'contributors',
    impact: 'low',
    effort: 'low',
    description: 'A SUPPORT file tells users where to ask for help, so issues are not the only channel.',
    action: 'Add a support file',
    steps: [
      'List the channels where users can ask questions, such as Discussions or a forum.',
      'Say what belongs in an issue and what belongs in those channels.',
    ],
    link: {
      title: 'Adding support resources to your project',
      url: 'https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/adding-support-resources-to-your-project',
    },
  },
  ['SUPPORT.md'],
  'Write {paths} for {repo} explaining where users can ask for help. Ask the maintainer which channels to list; never invent one.',
  (ctx) => {
    const files = findFiles(ctx, [{ communityStems: ['SUPPORT'], inheritable: true }])
    return files.length
      ? outcome('pass', 'Support file found.', files)
      : outcome('fail', 'No support file found.', undefined, ['SUPPORT.md'])
  },
)
