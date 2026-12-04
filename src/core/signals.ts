// Unscored signals (docs/architecture.md, "Unscored signals"): facts the audit reports beside the score.
// Most come from evidence the audit already collects; the community engagement metrics have their own
// request budget. None changes the score, coverage nor `rulesetVersion`.
import { createContext, NotVerifiedError } from './context.ts'
import {
  changeRequestClosure,
  contributorAbsence,
  releaseFrequency,
  timeToFirstResponse,
} from './engagement.ts'
import { type FileQuery, findFiles, type Location, readContent } from './files.ts'
import type { AuditReport, CheckContext, FundingPlatform, RepoSnapshot, Signal, SignalId } from './types.ts'

/**
 * GitHub shows a Sponsor button for `FUNDING.yml` or `FUNDING.yaml` in the default branch's `.github/`
 * folder, root or `docs/`, else in the owner's `.github` repository: the order of every community file.
 * Within one folder GitHub uses `FUNDING.yaml` when both exist (krewire/krewire, docs/mvp-spec.md §4),
 * so each folder gets two queries, `.yaml` first; the matcher alone would prefer the shorter name.
 */
const fundingFolders: readonly Location[] = ['.github', 'root', 'docs']
export const fundingQueries: readonly FileQuery[] = fundingFolders.flatMap((location) =>
  ['FUNDING.yaml', 'FUNDING.yml'].map((name) => ({
    names: [name],
    locations: [location],
    inheritable: true,
  })),
)

/**
 * The platforms GitHub recognises in `FUNDING.yml`, by key: its documentation's table, plus
 * `lfx_crowdfunding` from GraphQL's `FundingPlatform`. Display order; custom links last.
 */
export const fundingPlatforms: Readonly<Record<FundingPlatform, string>> = {
  community_bridge: 'LFX Mentorship',
  github: 'GitHub Sponsors',
  issuehunt: 'IssueHunt',
  ko_fi: 'Ko-fi',
  liberapay: 'Liberapay',
  open_collective: 'Open Collective',
  patreon: 'Patreon',
  tidelift: 'Tidelift',
  polar: 'Polar',
  buy_me_a_coffee: 'Buy Me a Coffee',
  thanks_dev: 'thanks.dev',
  lfx_crowdfunding: 'LFX Crowdfunding',
  custom: 'Custom link',
}

export function isFundingPlatform(key: string): key is FundingPlatform {
  return Object.hasOwn(fundingPlatforms, key)
}

const topLevelKey = /^(["']?)([A-Za-z_]+)\1[ \t]*:(?=[ \t]|$)(.*)$/

/**
 * `value` without a YAML comment: from a `#` at the start or after a blank to the end. A line break the
 * line split keeps (a lone `\r`) ends no comment before it. An index scan, because the pattern
 * `/(?:^|[ \t])#.*$/` retried `.*` from every `#` and was quadratic on untrusted text.
 */
function withoutComment(value: string): string {
  const lineBreak = Math.max(
    value.lastIndexOf('\r'),
    value.lastIndexOf('\u2028'),
    value.lastIndexOf('\u2029'),
  )
  for (let hash = value.indexOf('#', lineBreak + 1); hash >= 0; hash = value.indexOf('#', hash + 1)) {
    if (hash === 0) return ''
    if (value[hash - 1] === ' ' || value[hash - 1] === '\t') return value.slice(0, hash - 1)
  }
  return value
}

/** A YAML value that names nothing: GitHub's template leaves every key empty. */
function isBlank(value: string): boolean {
  return /^(?:|~|null|Null|NULL|\[\s*\]|""|'')$/.test(withoutComment(value).trim())
}

/**
 * The recognised platforms a `FUNDING.yml` names with a value, in display order. Only the keys are
 * matched against the fixed list; the values (usernames, URLs) are never returned.
 */
export function namedFundingPlatforms(text: string): FundingPlatform[] {
  const named = new Set<FundingPlatform>()
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const match = topLevelKey.exec(lines[index] ?? '')
    const key = match?.[2]
    if (!match || !key || !isFundingPlatform(key)) continue
    let blank = isBlank(match[3] ?? '')
    // An empty inline value may continue as an indented scalar or a block sequence.
    for (let next = index + 1; blank && next < lines.length; next += 1) {
      const line = lines[next] ?? ''
      if (!line.trim() || line.trimStart().startsWith('#')) continue
      if (!/^[ \t-]/.test(line)) break
      blank = isBlank(line.trimStart().replace(/^-(?=[ \t]|$)/, ''))
    }
    if (!blank) named.add(key)
  }
  return (Object.keys(fundingPlatforms) as FundingPlatform[]).filter((key) => named.has(key))
}

function funding(ctx: CheckContext): Extract<Signal, { id: 'funding' }> {
  try {
    const [file] = findFiles(ctx, fundingQueries)
    if (!file) return { id: 'funding', value: { file: null, platforms: null } }
    const text = readContent(ctx, file)
    return { id: 'funding', value: { file, platforms: text === null ? null : namedFundingPlatforms(text) } }
  } catch (error) {
    if (error instanceof NotVerifiedError) return { id: 'funding', value: null, reason: error.reason }
    throw error
  }
}

/** Every signal, in display order. */
export function collectSignals(snapshot: RepoSnapshot, now: Date): Signal[] {
  const { goodFirstIssues, defaultBranch, engagement } = snapshot.github
  const branch = defaultBranch.ok ? defaultBranch.value : null
  return [
    goodFirstIssues.ok
      ? { id: 'good-first-issues', value: goodFirstIssues.value }
      : { id: 'good-first-issues', value: null, reason: goodFirstIssues.reason },
    {
      id: 'days-since-last-commit',
      value: branch
        ? Math.max(0, Math.floor((now.getTime() - Date.parse(branch.lastCommitAt)) / 86_400_000))
        : null,
      ...(defaultBranch.ok ? {} : { reason: defaultBranch.reason }),
    },
    funding(createContext(snapshot, now)),
    // Absent while the worker is still reading it: the report is saved again once it arrives.
    ...(engagement
      ? [
          timeToFirstResponse(engagement),
          changeRequestClosure(engagement),
          releaseFrequency(engagement),
          contributorAbsence(engagement),
        ]
      : []),
  ]
}

/** Every id this version can describe; a stored report may hold ids from a newer one. */
const knownSignals: Readonly<Record<SignalId, true>> = {
  'good-first-issues': true,
  'days-since-last-commit': true,
  funding: true,
  'time-to-first-response': true,
  'change-request-closure': true,
  'release-frequency': true,
  'contributor-absence': true,
}

/**
 * A report's signals this version knows, including those of reports saved before signals became a
 * list. Signals saved by a newer version are left out.
 */
export function listSignals(signals: AuditReport['signals']): Signal[] {
  if (Array.isArray(signals)) return signals.filter((signal) => Object.hasOwn(knownSignals, signal.id))
  return [
    { id: 'good-first-issues', value: signals.goodFirstIssues },
    { id: 'days-since-last-commit', value: signals.daysSinceLastCommit },
  ]
}
