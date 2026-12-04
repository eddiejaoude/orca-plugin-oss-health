// Unscored signals (docs/architecture.md, "Unscored signals"): facts the audit reports beside the score.
// They come from evidence the audit already collects and change neither the score, coverage nor
// `rulesetVersion`.
import { createContext, NotVerifiedError } from './context.ts'
import { type FileQuery, findFiles, readContent } from './files.ts'
import type {
  AuditReport,
  CheckContext,
  FundingPlatform,
  FundingSignal,
  RepoSnapshot,
  Signal,
  SignalId,
  SignalValues,
} from './types.ts'

/**
 * GitHub reads `FUNDING.yml` from the `.github` folder of the default branch, or of the owner's
 * `.github` repository when the repository has none.
 */
export const fundingQuery: FileQuery = { names: ['FUNDING.yml'], locations: ['.github'], inheritable: true }

/** The platforms GitHub documents for `FUNDING.yml`, by key, in GitHub's order. */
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
  custom: 'Custom link',
}

function isFundingPlatform(key: string): key is FundingPlatform {
  return Object.hasOwn(fundingPlatforms, key)
}

const topLevelKey = /^(["']?)([A-Za-z_]+)\1[ \t]*:(?=[ \t]|$)(.*)$/
const comment = /(?:^|[ \t])#.*$/

/** A YAML value that names nothing: GitHub's template leaves every key empty. */
function isBlank(value: string): boolean {
  return /^(?:|~|null|Null|NULL|\[\s*\]|""|'')$/.test(value.replace(comment, '').trim())
}

/**
 * The documented platforms a `FUNDING.yml` names with a value, in GitHub's order. Only the keys are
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

function funding(ctx: CheckContext): FundingSignal | null {
  try {
    const [file] = findFiles(ctx, [fundingQuery])
    if (!file) return { file: null, platforms: null }
    const text = readContent(ctx, file)
    return { file, platforms: text === null ? null : namedFundingPlatforms(text) }
  } catch (error) {
    if (error instanceof NotVerifiedError) return null
    throw error
  }
}

/** Every signal, in display order. */
export function collectSignals(snapshot: RepoSnapshot, now: Date): Signal[] {
  const { goodFirstIssues, defaultBranch } = snapshot.github
  const branch = defaultBranch.ok ? defaultBranch.value : null
  return [
    { id: 'good-first-issues', value: goodFirstIssues.ok ? goodFirstIssues.value : null },
    {
      id: 'days-since-last-commit',
      value: branch
        ? Math.max(0, Math.floor((now.getTime() - Date.parse(branch.lastCommitAt)) / 86_400_000))
        : null,
    },
    { id: 'funding', value: funding(createContext(snapshot, now)) },
  ]
}

/** A report's signals, including those of reports saved before signals became a list. */
export function listSignals(signals: AuditReport['signals']): Signal[] {
  if (Array.isArray(signals)) return signals
  return [
    { id: 'good-first-issues', value: signals.goodFirstIssues },
    { id: 'days-since-last-commit', value: signals.daysSinceLastCommit },
  ]
}

/** One signal's value: null when it was not verified, undefined when the report predates it. */
export function signalValue<K extends SignalId>(
  signals: AuditReport['signals'],
  id: K,
): SignalValues[K] | null | undefined {
  const found = listSignals(signals).find((signal) => signal.id === id)
  return found?.value as SignalValues[K] | null | undefined
}
