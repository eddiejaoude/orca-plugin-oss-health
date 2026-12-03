import { findFiles } from '../files.ts'
import { fileRule } from './define.ts'
import { outcome, publishableManifest } from './evidence.ts'

export const changelog = fileRule(
  {
    id: 'release.changelog',
    title: 'Changelog or release notes',
    category: 'releases',
    impact: 'medium',
    effort: 'low',
    description: 'Release notes help users understand what changed and how to upgrade.',
    action: 'Document release changes',
    steps: [
      'Write concise notes for the last meaningful changes.',
      'Call out fixes, breaking changes and migration steps.',
    ],
    link: {
      title: 'About GitHub releases',
      url: 'https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases',
    },
  },
  ['CHANGELOG.md'],
  'Document verified release changes in {paths}. Do not invent dates, versions or changes.',
  (ctx) => {
    const releaseFact = ctx.snapshot.github.latestRelease
    const release = releaseFact.ok ? releaseFact.value : null
    if (release?.bodyLength) return outcome('pass', 'The latest GitHub release has notes.')
    if (!release && !publishableManifest(ctx) && !ctx.optional(releaseFact)) {
      return outcome('not_applicable', 'No publishable package or GitHub release found.')
    }
    const files = findFiles(ctx, [{ names: ['CHANGELOG*', 'HISTORY*', 'RELEASES*', 'NEWS*'] }])
    if (files.length) return outcome('pass', 'Changelog found.', files)
    ctx.optional(releaseFact)
    return outcome('fail', 'No changelog or release notes found.', undefined, ['CHANGELOG.md'])
  },
)
