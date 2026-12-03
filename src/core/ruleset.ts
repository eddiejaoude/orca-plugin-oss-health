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
import { scoreResults } from './scoring.ts'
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

/** Score stored outcomes using the current weights and only checks that still exist. */
export function rescore(
  previousResults: readonly CheckResult[],
  currentChecks: readonly CheckDefinition[],
  { empty = false } = {},
): number | null {
  const previous = new Map(previousResults.map((result) => [result.id, result]))
  const shared = currentChecks.flatMap(({ id, category, impact }) => {
    const old = previous.get(id)
    if (!old) return []
    const status =
      impact === 'critical' && old.status === 'ignored' ? (old.underlying ?? 'not_verified') : old.status
    return [{ ...old, category, impact, status, weight: impactWeight[impact] }]
  })
  return scoreResults(shared, { empty }).score.value
}
