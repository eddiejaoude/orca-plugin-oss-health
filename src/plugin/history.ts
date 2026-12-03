// Turns a workspace's stored audits into the score history the panel shows (docs/mvp-spec.md §5).
import { categories } from '../core/categories.ts'
import { rescore, rescoreResults } from '../core/ruleset.ts'
import type { AuditReport, CategoryId, CheckDefinition } from '../core/types.ts'
import type { AuditHistory, CompletedRecommendation, PreviousAudit } from './protocol.ts'
import { type AuditSummary, type Outcome, outcomes, summarise } from './storage.ts'

const open = (outcome: Outcome | undefined) => outcome === 'fail' || outcome === 'warn'

/** The change badge: the latest audit against the one before it. */
export function previousAudit(
  latest: AuditReport,
  previous: AuditSummary | undefined,
  checks: readonly CheckDefinition[],
): PreviousAudit | null {
  if (!previous) return null
  const rulesChanged = latest.rulesetVersion !== previous.rulesetVersion
  return {
    generatedAt: previous.generatedAt,
    score: previous.score,
    rulesChanged,
    comparableScore: rulesChanged ? rescore(outcomes(previous), checks, { empty: previous.empty }) : null,
  }
}

/** Scores an earlier audit as the current rules would, when its rules differ. */
function comparable(summary: AuditSummary, rulesetVersion: string, checks: readonly CheckDefinition[]) {
  if (summary.rulesetVersion === rulesetVersion) return { ...summary, rescored: false }
  const scored = rescoreResults(outcomes(summary), checks, { empty: summary.empty })
  const byId = new Map(scored.categories.map(({ id, score }) => [id, score]))
  return {
    ...summary,
    score: scored.score.value,
    categories: Object.fromEntries(
      categories.map(({ id }) => {
        const score = byId.get(id)
        return [id, score == null ? null : Math.round(score)]
      }),
    ) as Partial<Record<CategoryId, number | null>>,
    rescored: true,
  }
}

export function auditHistory(
  latest: AuditReport,
  history: readonly AuditSummary[],
  checks: readonly CheckDefinition[],
): AuditHistory {
  const audits = [...history, summarise(latest)].map((summary) =>
    comparable(summary, latest.rulesetVersion, checks),
  )
  const trends = categories
    .filter(({ scored }) => scored)
    .map(({ id, title }) => {
      const scores = audits.map((audit) => audit.categories[id] ?? null)
      const [before, after] = scores.slice(-2)
      return {
        id,
        title,
        scores,
        change: scores.length > 1 && before != null && after != null ? after - before : null,
      }
    })
  const now = audits.at(-1)?.outcomes ?? {}
  const completed = new Map<string, CompletedRecommendation>()
  for (let i = 1; i < audits.length; i += 1) {
    const before = audits[i - 1]?.outcomes ?? {}
    const after = audits[i]
    if (!after) continue
    for (const check of checks) {
      if (open(before[check.id]) && after.outcomes[check.id] === 'pass' && !open(now[check.id])) {
        completed.set(check.id, {
          checkId: check.id,
          title: check.recommendation.title,
          completedAt: after.generatedAt,
        })
      }
    }
  }
  return {
    points: audits.map(({ generatedAt, score, rescored }) => ({ generatedAt, score, rescored })),
    categories: trends,
    completed: [...completed.values()].sort((a, b) => b.completedAt.localeCompare(a.completedAt)),
  }
}
