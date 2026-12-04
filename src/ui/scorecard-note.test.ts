import assert from 'node:assert/strict'
import { test } from 'node:test'
import { examples } from './fixtures.ts'
import { scorecardNote } from './scorecard-note.ts'

function example(label: string) {
  const state = examples.find((candidate) => candidate.label === label)?.state
  if (state?.kind !== 'repo' || !state.report) throw new Error(`Missing fixture ${label}`)
  return { ...state, report: state.report }
}

test('the footer says once where to turn Scorecard on, or to re-audit, and nothing otherwise', () => {
  const off = example('Public repository')
  assert.match(scorecardNote(off) ?? '', /results are off\. .*Orca Settings → Plugins → Open Source Health/)
  const on = example('OpenSSF Scorecard')
  assert.equal(scorecardNote(on), null)
  assert.equal(scorecardNote({ ...off, scorecard: true }), 'Re-audit to read OpenSSF Scorecard results.')
  for (const visibility of ['private', 'internal', null] as const) {
    const hidden = { ...off, report: { ...off.report, repository: { ...off.report.repository, visibility } } }
    assert.equal(scorecardNote(hidden), null, `${visibility}`)
  }
})
