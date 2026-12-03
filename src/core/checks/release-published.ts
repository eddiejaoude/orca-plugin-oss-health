import { manualRule } from './define.ts'
import { outcome, publishableManifest } from './evidence.ts'

export const publishedRelease = manualRule(
  {
    id: 'release.published',
    title: 'Published release',
    category: 'releases',
    impact: 'medium',
    effort: 'medium',
    description: 'A published release gives users an identifiable version to install or cite.',
    action: 'Publish a release',
    steps: [
      'Choose a meaningful version for a supported change.',
      'Publish a GitHub release with install instructions and notes.',
    ],
    link: {
      title: 'About GitHub releases',
      url: 'https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases',
    },
  },
  (ctx) => {
    if (ctx.need(ctx.snapshot.github.latestRelease)) return outcome('pass', 'A GitHub release is published.')
    const manifest = publishableManifest(ctx)
    return manifest
      ? outcome('fail', 'A publishable package has no GitHub release.', [manifest])
      : outcome('not_applicable', 'No publishable package or GitHub release found.')
  },
)
