import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from './audit.ts'
import { checks } from './checks/index.ts'
import { available, emptyRepo, emptySnapshot, fixtureNow, unavailable } from './fixtures.ts'
import { scorecardSectionId } from './scorecard.ts'
import type { AuditReport, BesideScoreSection, RepoSnapshot, Scorecard } from './types.ts'

const now = fixtureNow
const results: Scorecard = {
  date: '2026-05-25T01:39:13.000Z',
  score: 2.5,
  checks: [
    { name: 'Code-Review', score: 10, reason: 'all changesets reviewed' },
    { name: 'Fuzzing', score: 0, reason: 'project is not fuzzed' },
    { name: 'Pinned-Dependencies', score: 4, reason: '' },
    { name: 'Signed-Releases', score: null, reason: 'no releases found' },
  ],
}

function section(snapshot: RepoSnapshot): BesideScoreSection | undefined {
  return buildReport(checks, snapshot, { now }).besideScore?.find(({ id }) => id === scorecardSectionId)
}

/** Everything the score and the hand-off read. */
function scored({ score, categories, results, recommendations, rulesetVersion, signals }: AuditReport) {
  return { score, categories, results, recommendations, rulesetVersion, signals }
}

test('Scorecard never changes the score, coverage, results, recommendations or ruleset version', () => {
  const base = emptySnapshot({ files: { 'README.md': '# Widget' } })
  const without = scored(buildReport(checks, base, { now }))
  for (const scorecard of [
    available(results),
    available({ ...results, score: 10, checks: results.checks.map((check) => ({ ...check, score: 10 })) }),
    unavailable<Scorecard>('not_found'),
    null,
  ]) {
    assert.deepEqual(scored(buildReport(checks, { ...base, scorecard }, { now })), without)
  }
})

test('no section while the setting is off or the repository is not on GitHub', () => {
  assert.equal(section(emptySnapshot()), undefined)
  assert.equal(section({ ...emptySnapshot(), repo: null, scorecard: available(results) }), undefined)
})

test('shows Scorecard’s score, run date, checks and reasons, dated and apart from the score', () => {
  const shown = section({
    ...emptySnapshot(),
    scorecard: { ...available(results), cachedAt: '2026-06-01T09:00:00Z' },
  })
  assert.ok(shown)
  assert.deepEqual(shown.score, { value: 2.5, outOf: 10 })
  assert.deepEqual(shown.source, { available: true, ranAt: results.date, cachedAt: '2026-06-01T09:00:00Z' })
  assert.deepEqual(
    shown.items.map(({ title, status, evidence }) => [title, status, evidence]),
    [
      ['Code-Review', 'pass', ['Scored 10 of 10.', 'all changesets reviewed']],
      ['Fuzzing', 'fail', ['Scored 0 of 10.', 'project is not fuzzed']],
      ['Pinned-Dependencies', 'warn', ['Scored 4 of 10.']],
      ['Signed-Releases', 'not_verified', ['no releases found']],
    ],
  )
  assert.equal(
    shown.items[0]?.link?.url,
    'https://github.com/ossf/scorecard/blob/main/docs/checks.md#code-review',
  )
})

test('not scanned, unreachable, private, unconfirmed and stale-confirmed repositories say so in one sentence', () => {
  const cases: [RepoSnapshot, RegExp][] = [
    [{ ...emptySnapshot(), scorecard: unavailable('not_found') }, /has not scanned this repository/],
    [{ ...emptySnapshot(), scorecard: unavailable('network') }, /Can’t reach api\.securityscorecards\.dev/],
    [{ ...emptySnapshot(), scorecard: unavailable('error') }, /answer could not be read/],
    [
      {
        ...emptySnapshot({ github: { repo: available(emptyRepo({ visibility: 'private' })) } }),
        scorecard: null,
      },
      /public repositories only/,
    ],
    [
      {
        ...emptySnapshot({ github: { repo: available(emptyRepo({ visibility: 'private' })) } }),
        scorecard: available(results),
      },
      /public repositories only/,
    ],
    [
      { ...emptySnapshot({ github: { repo: unavailable('network') } }), scorecard: null },
      /could not confirm/,
    ],
    [
      {
        ...emptySnapshot({
          github: { repo: { ...available(emptyRepo()), cachedAt: '2026-05-02T12:00:00.000Z' } },
        }),
        scorecard: available(results),
      },
      /came from the cache, not this audit, so nothing was sent/,
    ],
  ]
  for (const [snapshot, message] of cases) {
    const shown = section(snapshot)
    assert.equal(shown?.source.available, false)
    assert.match(shown?.source.message ?? '', message)
    assert.equal(shown?.source.message?.split('. ').length, 1)
    assert.deepEqual(shown?.items, [])
    assert.equal(shown?.score, undefined)
  }
})
