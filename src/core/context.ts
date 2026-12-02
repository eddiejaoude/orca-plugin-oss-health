import type { CheckContext, Fact, RepoSnapshot, UnavailableReason } from './types.ts'

/**
 * Thrown by `ctx.need` when a fact is unavailable. The runner reports the check as
 * `not_applicable` for `not_github` and `not_verified` for every other reason.
 */
export class NotVerifiedError extends Error {
  readonly reason: UnavailableReason

  constructor(reason: UnavailableReason, message: string) {
    super(message)
    this.name = 'NotVerifiedError'
    this.reason = reason
  }
}

export function createContext(snapshot: RepoSnapshot, now: Date): CheckContext {
  return {
    snapshot,
    now,
    need<T>(fact: Fact<T>): T {
      if (fact.ok) return fact.value
      throw new NotVerifiedError(fact.reason, fact.message)
    },
    optional<T>(fact: Fact<T>): T | undefined {
      if (fact.ok) return fact.value
      if (fact.reason === 'not_github') return undefined
      throw new NotVerifiedError(fact.reason, fact.message)
    },
  }
}
