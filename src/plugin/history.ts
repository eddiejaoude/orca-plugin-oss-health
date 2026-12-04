// Turns a workspace's stored audits into the score history the panel shows (docs/mvp-spec.md §5).
import { categories } from '../core/categories.ts'
import { rescore, rescoreResults, rulesetVersion } from '../core/ruleset.ts'
import type { AuditReport, CategoryId, CheckDefinition } from '../core/types.ts'
import type { AuditHistory, CompletedRecommendation, PreviousAudit } from './protocol.ts'
import { type AuditSummary, type Outcome, outcomes, summarise } from './storage.ts'

/** What a check found, including underneath an exception; undefined when it was not verified. */
function verdict(outcome: Outcome | undefined): 'pass' | 'warn' | 'fail' | undefined {
  const found = outcome?.startsWith('ignored:') ? outcome.slice('ignored:'.length) : outcome
  return found === 'pass' || found === 'warn' || found === 'fail' ? found : undefined
}

/**
 * The change badge: the latest audit against the one before it. Across rule sets, the previous
 * score is re-scored with the current rules, which is a fair comparison only while the latest
 * audit was scored under them too; until the next audit after a rules change it is withheld.
 */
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
    comparableScore:
      rulesChanged && latest.rulesetVersion === rulesetVersion(checks)
        ? rescore(outcomes(previous), checks, { empty: previous.empty })
        : null,
  }
}

/** Scores an audit as the current rules would, when its rules differ. */
function comparable(summary: AuditSummary, current: string, checks: readonly CheckDefinition[]) {
  if (summary.rulesetVersion === current) return { ...summary, rescored: false }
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

/**
 * A recommendation is completed when a check passes after its last verified result under the same
 * rules was a fail or warning, and the latest audit does not find it open. Audits that could not
 * verify the check in between are skipped; a change of rules starts the comparison again, so a
 * relaxed rule is never credited as a fix.
 */
function completions(audits: readonly AuditSummary[], checks: readonly CheckDefinition[]) {
  const latest = audits.at(-1)?.outcomes ?? {}
  const completed = new Map<string, CompletedRecommendation>()
  let verified = new Map<string, 'pass' | 'warn' | 'fail'>()
  let rules: string | undefined
  for (const audit of audits) {
    if (audit.rulesetVersion !== rules) verified = new Map()
    rules = audit.rulesetVersion
    for (const check of checks) {
      const before = verified.get(check.id)
      const outcome = audit.outcomes[check.id]
      const after = verdict(outcome)
      const still = verdict(latest[check.id])
      if (
        (before === 'fail' || before === 'warn') &&
        outcome === 'pass' &&
        still !== 'fail' &&
        still !== 'warn'
      ) {
        completed.set(check.id, {
          checkId: check.id,
          title: check.recommendation.title,
          completedAt: audit.generatedAt,
        })
      }
      if (after) verified.set(check.id, after)
    }
  }
  return [...completed.values()].sort((a, b) => b.completedAt.localeCompare(a.completedAt))
}

/**
 * Every point is scored under the current catalogue's rules: audits under other rules, the latest
 * included before it is re-run after a plugin update, are re-scored and marked.
 */
export function auditHistory(
  latest: AuditReport,
  history: readonly AuditSummary[],
  checks: readonly CheckDefinition[],
): AuditHistory {
  const current = rulesetVersion(checks)
  const summaries = [...history, summarise(latest)]
  const audits = summaries.map((summary) => comparable(summary, current, checks))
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
  return {
    points: audits.map(({ generatedAt, score, rescored }) => ({ generatedAt, score, rescored })),
    categories: trends,
    completed: completions(summaries, checks),
  }
}
