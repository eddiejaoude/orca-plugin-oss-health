import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext, NotVerifiedError } from '../context.ts'
import { emptySnapshot, fixtureNow, unavailable } from '../fixtures.ts'
import { support } from './contrib-support.ts'

const run = (snapshot = emptySnapshot()) => support.evaluate(createContext(snapshot, fixtureNow))

test('passes with a support file in .github/, the root or docs/', () => {
  for (const path of ['.github/SUPPORT.md', 'SUPPORT.md', 'docs/support.rst']) {
    const outcome = run(emptySnapshot({ files: { [path]: 'Ask in Discussions.' } }))
    assert.equal(outcome.status, 'pass', path)
    assert.equal(outcome.files?.[0]?.path, path)
  }
})

test('passes with a file inherited from the owner’s .github repository', () => {
  const outcome = run(emptySnapshot({ ownerDefaults: ['SUPPORT.md'] }))
  assert.equal(outcome.status, 'pass')
  assert.equal(outcome.files?.[0]?.source, 'owner-defaults')
})

test('fails without one and suggests SUPPORT.md', () => {
  const outcome = run(emptySnapshot({ files: { 'src/SUPPORT.md': 'Not a community location.' } }))
  assert.equal(outcome.status, 'fail')
  assert.deepEqual(outcome.suggestedPaths, ['SUPPORT.md'])
})

test('is not verified when the owner defaults could not be read', () => {
  assert.throws(
    () => run({ ...emptySnapshot(), ownerDefaults: unavailable('rate_limited') }),
    NotVerifiedError,
  )
})
