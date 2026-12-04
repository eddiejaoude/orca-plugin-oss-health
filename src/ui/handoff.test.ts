import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startTimedOut, worktreeOutcome } from './handoff.ts'

const timeout = Object.assign(new Error('Request timed out'), { code: 'timeout' })

test('a timed-out new-worktree start closes the sheet and waits for Orca, with no retry', () => {
  const outcome = startTimedOut('worktree', timeout)
  assert.equal(outcome?.close, true)
  assert.match(outcome?.text ?? '', /still creating the worktree/)
  // The worker may be stopped or the panel reloaded, so the copy also says where to look in Orca.
  assert.match(outcome?.text ?? '', /appears in Orca’s sidebar/)
  assert.doesNotMatch(outcome?.text ?? '', /tells you when/)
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

test('a late success names the worktree and may clear itself; a late failure stays until dismissed', () => {
  const started = worktreeOutcome({
    workspaceKey: 'k',
    worktreeName: 'oss-health-docs-readme-a1b2c3',
    error: null,
  })
  assert.match(started.text, /new worktree oss-health-docs-readme-a1b2c3/)
  assert.equal(started.persist, false)
  const failed = worktreeOutcome({
    workspaceKey: 'k',
    worktreeName: 'x',
    error: 'Orca created the worktree x, but…',
  })
  assert.deepEqual(failed, { text: 'Orca created the worktree x, but…', persist: true })
})
