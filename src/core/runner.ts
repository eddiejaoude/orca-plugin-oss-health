import { impactWeight } from './categories.ts'
import { createContext, NotVerifiedError } from './context.ts'
import { redactSecrets } from './redaction.ts'
import type { CheckDefinition, CheckException, CheckResult, RepoSnapshot } from './types.ts'

/** Results for audit progress; score gain is available only after the whole audit. */
export type EvaluatedCheck = Omit<CheckResult, 'gain'>

export interface RunOptions {
  now: Date
  exceptions?: readonly CheckException[]
}

export function runChecks(
  checks: readonly CheckDefinition[],
  snapshot: RepoSnapshot,
  { now, exceptions }: RunOptions,
): EvaluatedCheck[] {
  const context = createContext(snapshot, now)
  const exclusions = new Map(exceptions?.map((exception) => [exception.checkId, exception]))
  return checks.map((check) => {
    const result: EvaluatedCheck = {
      id: check.id,
      version: check.version,
      title: check.title,
      category: check.category,
      impact: check.impact,
      effort: check.effort,
      fix: check.fix,
      weight: impactWeight[check.impact],
      status: 'error',
      evidence: [],
      files: [],
      suggestedPaths: [],
    }
    try {
      const outcome = check.evaluate(context)
      result.status = outcome.status
      result.evidence = outcome.evidence.map(redactSecrets)
      result.files = outcome.files?.map((file) => ({ ...file, path: redactSecrets(file.path) })) ?? []
      result.suggestedPaths = outcome.suggestedPaths ?? []
    } catch (error) {
      if (error instanceof NotVerifiedError) {
        result.status = error.reason === 'not_github' ? 'not_applicable' : 'not_verified'
        result.reason = error.reason
        result.message = redactSecrets(error.message)
      } else {
        result.message = 'This check could not finish because of an internal error.'
      }
    }
    const exception = exclusions.get(check.id)
    if (!exception || result.status === 'not_applicable') return result
    if (check.impact === 'critical') {
      result.evidence.push('Critical checks cannot be excluded.')
      return result
    }
    if (result.status === 'pass' || result.status === 'warn' || result.status === 'fail') {
      result.underlying = result.status
    }
    result.status = 'ignored'
    result.exception = { ...exception, note: redactSecrets(exception.note) }
    return result
  })
}
