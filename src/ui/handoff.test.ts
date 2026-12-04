import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startTimedOut, worktreeOutcome } from './handoff.ts'

const timeout = Object.assign(new Error('Request timed out'), { code: 'timeout' })

test('a timed-out new-worktree start closes the sheet and waits for Orca, with no retry', () => {
  const outcome = startTimedOut('worktree', timeout)
  assert.equal(outcome?.close, true)
  assert.match(outcome?.text ?? '', /still creating the worktree/)
})

test('a timed-out start in this workspace stays in the sheet and never mentions a worktree', () => {
  const outcome = startTimedOut('workspace', timeout)
  assert.equal(outcome?.close, false)
  assert.doesNotMatch(outcome?.text ?? '', /worktree/)
  assert.match(outcome?.text ?? '', /terminals/)
})

test('other start errors are not treated as timeouts', () => {
  for (const error of [
    Object.assign(new Error('Busy'), { code: 'conflict' }),
    Object.assign(new Error('Failed'), { code: 'action_failed' }),
    new Error('No code'),
    null,
  ]) {
    assert.equal(startTimedOut('worktree', error), null)
  }
})

test('a start that ended after the timeout names the worktree, or says why it failed', () => {
  assert.match(
    worktreeOutcome({ workspaceKey: 'k', worktreeName: 'oss-health-docs-readme-a1b2c3', error: null }),
    /new worktree oss-health-docs-readme-a1b2c3/,
  )
  assert.equal(
    worktreeOutcome({ workspaceKey: 'k', worktreeName: 'x', error: 'Orca created the worktree x, but…' }),
    'Orca created the worktree x, but…',
  )
})
