import {
  categories,
  categoryMinScored,
  credit,
  criticalFailCap,
  effortCost,
  gates,
  impactWeight,
  levels,
} from './categories.ts'
import type { EvaluatedCheck } from './runner.ts'
import { type ScoredResults, scoreResults } from './scoring.ts'
import type { CheckDefinition, CheckResult } from './types.ts'

export function rulesetVersion(checks: readonly CheckDefinition[]): string {
  const rules = checks
    .map(({ id, version, impact, fix, category, thresholds }) => [
      id,
      version,
      impact,
      fix,
      category,
      thresholds && Object.entries(thresholds).sort(),
    ])
    .sort()
  const input = JSON.stringify([
    rules,
    categories,
    categoryMinScored,
    credit,
    criticalFailCap,
    effortCost,
    gates,
    impactWeight,
    levels,
  ])
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(input)) hash = Math.imul(hash ^ byte, 0x01000193)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** What a stored audit keeps of one check: enough to score it again under other rules. */
export type StoredOutcome = Pick<CheckResult, 'id' | 'status' | 'underlying'>

/**
 * Score stored outcomes using the current weights and only checks that still exist. The outcomes
 * are not re-evaluated (docs/mvp-spec.md §5, ruleset version).
 */
export function rescoreResults(
  previousResults: readonly StoredOutcome[],
  currentChecks: readonly CheckDefinition[],
  { empty = false } = {},
): ScoredResults {
  const previous = new Map(previousResults.map((result) => [result.id, result]))
  const shared = currentChecks.flatMap((check): EvaluatedCheck[] => {
    const old = previous.get(check.id)
    if (!old) return []
    const status =
      check.impact === 'critical' && old.status === 'ignored'
        ? (old.underlying ?? 'not_verified')
        : old.status
    const underlying = status === 'ignored' ? old.underlying : undefined
    return [
      {
        id: check.id,
        version: check.version,
        title: check.title,
        category: check.category,
        impact: check.impact,
        effort: check.effort,
        fix: check.fix,
        weight: impactWeight[check.impact],
        status,
        ...(underlying ? { underlying } : {}),
        evidence: [],
        files: [],
        suggestedPaths: [],
      },
    ]
  })
  return scoreResults(shared, { empty })
}

/** The overall score of `rescoreResults`. */
export function rescore(
  previousResults: readonly StoredOutcome[],
  currentChecks: readonly CheckDefinition[],
  options: { empty?: boolean } = {},
): number | null {
  return rescoreResults(previousResults, currentChecks, options).score.value
}
