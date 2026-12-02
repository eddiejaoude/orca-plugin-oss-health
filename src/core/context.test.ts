import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext, NotVerifiedError } from './context.ts'
import { available, emptySnapshot, fixtureNow, unavailable } from './fixtures.ts'

const ctx = createContext(emptySnapshot(), fixtureNow)

test('need returns a value and throws the reason of an unavailable fact', () => {
  assert.equal(ctx.need(available(3)), 3)
  assert.throws(
    () => ctx.need(unavailable('rate_limited')),
    (error) => error instanceof NotVerifiedError && error.reason === 'rate_limited',
  )
})

test('optional skips facts for repositories not on GitHub, and only those', () => {
  assert.equal(ctx.optional(unavailable('not_github')), undefined)
  assert.equal(ctx.optional(available(false)), false)
  assert.throws(() => ctx.optional(unavailable('network')), NotVerifiedError)
})
