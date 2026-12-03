import { findFiles } from '../files.ts'
import { manualRule } from './define.ts'
import { licenceQuery, outcome } from './evidence.ts'

export const licenceDetected = manualRule(
  {
    id: 'discover.license-detected',
    version: 2,
    title: 'GitHub licence detection',
    category: 'discoverability',
    impact: 'low',
    effort: 'low',
    description: 'GitHub displays and indexes licences that it can recognise.',
    action: 'Make the licence recognisable',
    steps: [
      'Confirm which licence the project uses.',
      'Commit the standard text on the default branch so GitHub can detect it.',
    ],
    link: {
      title: 'Licensing a repository',
      url: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository',
    },
  },
  (ctx) => {
    const files = findFiles(ctx, licenceQuery)
    if (!files.length) return outcome('not_applicable', 'No licence file to detect.')
    const spdx = ctx.need(ctx.snapshot.github.repo).license
    return spdx && spdx !== 'NOASSERTION'
      ? outcome('pass', `GitHub recognises the repository licence as ${spdx}.`, files)
      : outcome(
          'warn',
          'GitHub detects the licence once a standard licence text reaches the default branch.',
          files,
        )
  },
)
