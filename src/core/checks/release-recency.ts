import { manualRule } from './define.ts'
import { monthCount, monthsBefore, outcome } from './evidence.ts'
import { checkThresholds } from './thresholds.ts'

const thresholds = checkThresholds.releaseRecency
const { warnAfterMonths } = thresholds
const warnAge = monthCount(warnAfterMonths)

export const releaseRecency = manualRule(
  {
    id: 'release.recency',
    thresholds,
    title: 'Release recency',
    category: 'releases',
    impact: 'low',
    effort: 'medium',
    description: 'Publishing meaningful changes lets users benefit from work already on the default branch.',
    action: 'Review unreleased changes',
    steps: [
      'Review whether newer commits include changes users should receive.',
      'Publish a release only when there is a useful version to ship.',
    ],
    link: {
      title: 'About GitHub releases',
      url: 'https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases',
    },
  },
  (ctx) => {
    const release = ctx.need(ctx.snapshot.github.latestRelease)
    if (!release) return outcome('not_applicable', 'No GitHub release to compare.')
    const branch = ctx.need(ctx.snapshot.github.defaultBranch)
    if (!branch) return outcome('not_applicable', 'No default-branch commits to compare.')
    const published = Date.parse(release.publishedAt)
    return published < monthsBefore(ctx.now, warnAfterMonths) && Date.parse(branch.lastCommitAt) > published
      ? outcome('warn', `The default branch has moved since a release over ${warnAge} ago.`)
      : outcome('pass', 'No ageing release with newer default-branch commits.')
  },
)
