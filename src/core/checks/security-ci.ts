import { findFiles } from '../files.ts'
import { fileRule } from './define.ts'
import { ciQuery, outcome } from './evidence.ts'

export const continuousIntegration = fileRule(
  {
    id: 'security.ci',
    title: 'Continuous integration',
    category: 'security',
    impact: 'high',
    effort: 'medium',
    description: 'CI gives maintainers a repeatable signal that proposed changes still work.',
    action: 'Add a continuous integration workflow',
    steps: [
      'Run the project’s existing build, lint or tests on pull requests.',
      'Keep workflow permissions to the minimum needed.',
    ],
    link: {
      title: 'Understand GitHub Actions',
      url: 'https://docs.github.com/en/actions/about-github-actions/understanding-github-actions',
    },
  },
  ['.github/workflows/ci.yml'],
  'Use the project’s existing test or build command in {paths}. Run it on pull requests with minimal permissions.',
  (ctx) => {
    const files = findFiles(ctx, ciQuery)
    return files.length
      ? outcome('pass', 'CI configuration found.', files)
      : outcome('fail', 'No recognised CI workflow found.', undefined, ['.github/workflows/ci.yml'])
  },
)
