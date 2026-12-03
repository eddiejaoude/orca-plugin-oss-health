import { findFiles } from '../files.ts'
import { fileRule } from './define.ts'
import { licenceQuery, outcome } from './evidence.ts'

export const licence = fileRule(
  {
    id: 'docs.license-file',
    version: 2,
    title: 'Licence file',
    category: 'documentation',
    impact: 'critical',
    effort: 'low',
    description: 'A licence tells others what they are allowed to use, change or distribute.',
    action: 'Add an open-source licence',
    steps: ['Ask the maintainer which licence to use.', 'Add the full, unmodified licence text.'],
    link: {
      title: 'Licensing a repository',
      url: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository',
    },
  },
  ['LICENSE'],
  'Ask the maintainer to choose a licence. Add its exact text to {paths}; do not pick or change a licence without approval.',
  (ctx) => {
    const files = findFiles(ctx, licenceQuery)
    return files.length
      ? outcome('pass', 'Licence file found.', files)
      : outcome('fail', 'No licence file found.', undefined, ['LICENSE'])
  },
)
