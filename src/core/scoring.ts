import {
  categories,
  categoryMinScored,
  credit,
  criticalFailCap,
  effortCost,
  gates,
  levels,
} from './categories.ts'
import type { EvaluatedCheck } from './runner.ts'
import type {
  CategoryScore,
  CheckDefinition,
  CheckResult,
  PrioritisedRecommendation,
  RepoRef,
  ScoreDisplay,
  ScoreSummary,
} from './types.ts'

interface ScoreTotals {
  applicable: number
  evaluated: number
  scored: number
  applicableWeight: number
  evaluatedWeight: number
  ignoredWeight: number
  scoredWeight: number
  creditedWeight: number
  criticalFailures: number
}

function totals(): ScoreTotals {
  return {
    applicable: 0,
    evaluated: 0,
    scored: 0,
    applicableWeight: 0,
    evaluatedWeight: 0,
    ignoredWeight: 0,
    scoredWeight: 0,
    creditedWeight: 0,
    criticalFailures: 0,
  }
}

function accumulate(tally: ScoreTotals, result: EvaluatedCheck): void {
  if (result.status === 'not_applicable') return
  tally.applicable += 1
  tally.applicableWeight += result.weight
  const status = result.status === 'ignored' ? result.underlying : result.status
  if (result.status === 'ignored') tally.ignoredWeight += result.weight
  if (status !== 'pass' && status !== 'warn' && status !== 'fail') return
  tally.evaluated += 1
  tally.evaluatedWeight += result.weight
  if (result.status === 'ignored') return
  tally.scored += 1
  tally.scoredWeight += result.weight
  tally.creditedWeight += result.weight * credit[status]
  if (status === 'fail' && result.impact === 'critical') tally.criticalFailures += 1
}

function scoreSummary(tally: ScoreTotals, empty: boolean): ScoreSummary {
  const raw = tally.scoredWeight ? (100 * tally.creditedWeight) / tally.scoredWeight : null
  const capped = tally.criticalFailures > 0
  const coverage = tally.applicableWeight ? tally.evaluatedWeight / tally.applicableWeight : 0
  const ignoredShare = tally.applicableWeight ? tally.ignoredWeight / tally.applicableWeight : 0
  const display: ScoreDisplay =
    empty || tally.scored < gates.minScored || coverage < gates.partial
      ? 'hidden'
      : coverage < gates.full
        ? 'partial'
        : 'full'
  const value =
    raw === null || display === 'hidden' ? null : Math.round(capped ? Math.min(raw, criticalFailCap) : raw)
  const level =
    value !== null && display === 'full' ? (levels.find(({ min }) => value >= min)?.id ?? null) : null
  return {
    raw,
    value,
    display,
    level,
    capped,
    coverage,
    ignoredShare,
    scoredCount: tally.scored,
    applicableCount: tally.applicable,
    evaluatedCount: tally.evaluated,
  }
}

export interface ScoredResults {
  results: CheckResult[]
  score: ScoreSummary
  categories: CategoryScore[]
}

export function scoreResults(results: readonly EvaluatedCheck[], { empty = false } = {}): ScoredResults {
  const overall = totals()
  const byCategory = new Map(
    categories.map(({ id, title, scored }) => [
      id,
      {
        tally: totals(),
        category: {
          id,
          title,
          scored,
          score: null,
          counts: { pass: 0, warn: 0, fail: 0, not_applicable: 0, not_verified: 0, ignored: 0, error: 0 },
        } satisfies CategoryScore,
      },
    ]),
  )
  for (const result of results) {
    const entry = byCategory.get(result.category)
    if (!entry) continue
    entry.category.counts[result.status] += 1
    accumulate(entry.tally, result)
    if (entry.category.scored) accumulate(overall, result)
  }
  const score = scoreSummary(overall, empty)
  const current = score.capped ? Math.min(score.raw ?? 0, criticalFailCap) : (score.raw ?? 0)
  return {
    score,
    categories: Array.from(byCategory.values(), ({ category, tally }) => ({
      ...category,
      score: tally.scored >= categoryMinScored ? (100 * tally.creditedWeight) / tally.scoredWeight : null,
    })),
    results: results.map((result) => {
      const { status, weight, impact, category } = result
      let gain = 0
      if ((status === 'fail' || status === 'warn') && byCategory.get(category)?.category.scored) {
        const credited = overall.creditedWeight + weight * (1 - credit[status])
        const remainingFailures =
          overall.criticalFailures - Number(status === 'fail' && impact === 'critical')
        const raw = (100 * credited) / overall.scoredWeight
        gain = (remainingFailures ? Math.min(raw, criticalFailCap) : raw) - current
      }
      return { ...result, gain }
    }),
  }
}

export function prioritise(
  results: readonly CheckResult[],
  checks: readonly CheckDefinition[],
  repo: RepoRef | null,
): PrioritisedRecommendation[] {
  const definitions = new Map(checks.map((check) => [check.id, check]))
  return results
    .filter((result) => result.status === 'fail' || result.status === 'warn')
    .sort((a, b) => {
      const aPriority = a.impact === 'critical' && a.status === 'fail'
      const bPriority = b.impact === 'critical' && b.status === 'fail'
      return (
        Number(bPriority) - Number(aPriority) ||
        b.gain / effortCost[b.effort] - a.gain / effortCost[a.effort] ||
        b.weight - a.weight ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      )
    })
    .flatMap((result) => {
      const { id, category, status, impact, effort, fix, gain, evidence, suggestedPaths } = result
      const check = definitions.get(id)
      if (!check || (status !== 'fail' && status !== 'warn')) return []
      const settingsUrl =
        check.fix === 'setting' && repo
          ? check.settingsUrl.replace(
              '{repo}',
              `${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`,
            )
          : undefined
      return [
        {
          ...check.recommendation,
          checkId: id,
          category,
          status,
          impact,
          effort,
          fix,
          gain,
          evidence,
          suggestedPaths,
          docs: check.docs,
          quickWin: (impact === 'critical' || impact === 'high') && effort === 'low',
          delegable: fix === 'file',
          ...(settingsUrl ? { settingsUrl } : {}),
        },
      ]
    })
}
