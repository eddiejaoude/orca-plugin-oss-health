// OpenSSF Scorecard results, reported beside the score (docs/architecture.md). Nothing here feeds the
// score, coverage, recommendations or `rulesetVersion`. Check names, scores and reasons come from
// api.securityscorecards.dev, already validated and capped; they are shown only as plain text and
// never reach an agent prompt.
import type {
  BesideScoreItem,
  BesideScoreSection,
  Fact,
  GitHubRepo,
  RepoSnapshot,
  ScorecardCheck,
  UnavailableReason,
} from './types.ts'

/** The section's id; the worker leaves the section out of the panel and export while the setting is off. */
export const scorecardSectionId = 'openssf-scorecard'

/**
 * GitHub's answer in this audit says the repository is public: the GitHub client marked the fact
 * `answered` (a 200, or a 304 that revalidated the stored one). A stored answer reused without asking
 * GitHub, which can be of any age when GitHub is limiting requests or unreachable, never counts,
 * whatever its timestamp says: the repository may have gone private since.
 */
export function confirmedPublic(details: Fact<GitHubRepo>): boolean {
  return details.ok && details.answered === true && details.value.visibility === 'public'
}

const base = {
  id: scorecardSectionId,
  title: 'OpenSSF Scorecard',
  description:
    'Security practice results from OpenSSF Scorecard’s own scan of public repositories. They are reported beside the score, never in it.',
}

const documentation = 'https://github.com/ossf/scorecard/blob/main/docs/checks.md'

function unavailableMessage(reason: UnavailableReason): string {
  switch (reason) {
    case 'not_found':
      return 'OpenSSF Scorecard has not scanned this repository, so there are no results to show.'
    case 'network':
      return 'Can’t reach api.securityscorecards.dev, so Scorecard results are not available.'
    case 'rate_limited':
      return 'OpenSSF Scorecard is limiting requests, so its results are not available.'
    default:
      return 'OpenSSF Scorecard’s answer could not be read, so its results are not available.'
  }
}

function item({ name, score, reason }: ScorecardCheck): BesideScoreItem {
  const evidence = reason ? [reason] : []
  const link = { label: 'About this check', url: `${documentation}#${name.toLowerCase()}` }
  if (score === null)
    return {
      id: name,
      title: name,
      status: 'not_verified',
      evidence,
      message: 'Scorecard gave no score for this check.',
      link,
    }
  return {
    id: name,
    title: name,
    status: score === 10 ? 'pass' : score === 0 ? 'fail' : 'warn',
    evidence: [`Scored ${score} of 10.`, ...evidence],
    link,
  }
}

function notSent(details: Fact<GitHubRepo>): string {
  if (!details.ok)
    return 'GitHub could not confirm this repository is public, so nothing was sent to OpenSSF Scorecard.'
  if (details.value.visibility !== 'public')
    return 'OpenSSF Scorecard covers public repositories only, so nothing was sent for this one.'
  return 'GitHub’s answer that this repository is public came from the cache, not this audit, so nothing was sent to OpenSSF Scorecard.'
}

/**
 * Null when the user has not opted in, or the repository is not on GitHub. When GitHub's answer was
 * reused from storage, `readScorecard` sends nothing but may hand back Scorecard results stored in the
 * last day; they are shown with their age, as long as GitHub's latest answer still says public.
 */
export function scorecardSection({ scorecard, github, repo }: RepoSnapshot): BesideScoreSection | null {
  if (scorecard === undefined || !repo) return null
  if (scorecard === null || !github.repo.ok || github.repo.value.visibility !== 'public') {
    return { ...base, source: { available: false, message: notSent(github.repo) }, items: [] }
  }
  if (!scorecard.ok) {
    return {
      ...base,
      source: { available: false, reason: scorecard.reason, message: unavailableMessage(scorecard.reason) },
      items: [],
    }
  }
  const { date, score, checks } = scorecard.value
  return {
    ...base,
    score: { value: score, outOf: 10 },
    source: { available: true, ranAt: date, ...(scorecard.cachedAt ? { cachedAt: scorecard.cachedAt } : {}) },
    items: checks.map(item),
  }
}
