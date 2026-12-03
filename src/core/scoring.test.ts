import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from './audit.ts'
import { emptySnapshot, fixtureNow, unavailable } from './fixtures.ts'
import { rescore, rulesetVersion } from './ruleset.ts'
import { runChecks } from './runner.ts'
import { scoreResults } from './scoring.ts'
import type { CheckException, Impact, ManualCheck, OutcomeStatus, SettingCheck } from './types.ts'

const snapshot = emptySnapshot()
const now = fixtureNow
const exception: CheckException = {
  checkId: 'ignored',
  kind: 'wont_fix',
  note: 'Handled elsewhere',
  createdAt: now.toISOString(),
}

function check(id: string, status: OutcomeStatus, impact: Impact = 'low'): ManualCheck {
  return {
    id,
    version: 1,
    title: id,
    category: 'documentation',
    description: 'Evaluation of a repository practice.',
    impact,
    effort: 'low',
    fix: 'manual',
    docs: [],
    recommendation: {
      title: `Fix ${id}`,
      why: 'Reduce contributor friction.',
      steps: ['Document the process.'],
    },
    evaluate: () => ({ status, evidence: [] }),
  }
}

const notVerified: ManualCheck['evaluate'] = (ctx) => ctx.need(unavailable('network'))
const passing = Array.from({ length: 8 }, (_, i) => check(`pass-${i}`, 'pass'))

test('reproduces the 23-check worked example with a verified exception', () => {
  const checks = [
    check('readme', 'pass', 'critical'),
    check('licence', 'pass', 'critical'),
    ...Array.from({ length: 4 }, (_, i) => check(`high-pass-${i}`, 'pass', 'high')),
    ...Array.from({ length: 4 }, (_, i) => check(`medium-pass-${i}`, 'pass', 'medium')),
    ...Array.from({ length: 3 }, (_, i) => check(`warn-${i}`, 'warn', 'medium')),
    ...Array.from({ length: 2 }, (_, i) => check(`high-fail-${i}`, 'fail', 'high')),
    ...Array.from({ length: 2 }, (_, i) => check(`medium-fail-${i}`, 'fail', 'medium')),
    check('low-fail', 'fail'),
    { ...check('offline', 'pass', 'medium'), evaluate: notVerified },
    check('ignored', 'fail'),
    check('release', 'not_applicable', 'medium'),
    check('changelog', 'not_applicable', 'medium'),
    check('recency', 'not_applicable'),
  ]
  const report = buildReport(checks, snapshot, { now, exceptions: [exception] })
  assert.equal(report.score.value, 70)
  assert.equal(report.score.coverage, 0.96)
  assert.equal(report.score.ignoredShare, 0.02)
  assert.equal(report.score.level, 'established')
  const gain = report.results.find(({ id }) => id === 'high-fail-0')?.gain ?? NaN
  assert.ok(Math.abs(gain - 300 / 47) < 1e-10)
})

test('uses inclusive coverage gates at 60% and 90%, and requires eight scored checks', () => {
  const withMissing = (totalWeight: number) =>
    scoreResults(
      runChecks(
        [
          ...passing,
          check('passing-low', 'pass'),
          ...Array.from({ length: totalWeight - 9 }, (_, i) => ({
            ...check(`missing-${i}`, 'pass'),
            evaluate: notVerified,
          })),
        ],
        snapshot,
        { now },
      ),
    ).score
  const full = withMissing(10)
  assert.equal(full.coverage, 0.9)
  assert.equal(full.level, 'exemplary')
  const partial = withMissing(15)
  assert.equal(partial.coverage, 0.6)
  assert.equal(partial.display, 'partial')
  assert.equal(partial.value, 100)
  assert.equal(partial.level, null)
  assert.equal(withMissing(16).value, null)
  assert.equal(withMissing(11).display, 'partial')
  assert.equal(scoreResults(runChecks(passing.slice(0, 7), snapshot, { now })).score.value, null)
  assert.equal(scoreResults(runChecks(passing, snapshot, { now })).score.value, 100)
})

test('a critical failure caps the total but not category scores; fixing the last lifts the cap', () => {
  const checks = [...passing, check('licence', 'fail', 'critical'), check('readme', 'fail', 'critical')]
  const two = buildReport(checks, snapshot, { now })
  assert.equal(two.score.value, 39)
  assert.equal(two.results.find(({ id }) => id === 'licence')?.gain, 0)
  const one = buildReport(checks.slice(0, -1), snapshot, { now })
  assert.equal(one.score.value, 39)
  assert.equal(one.categories[0]?.score, 800 / 13)
  assert.equal(one.results.find(({ id }) => id === 'licence')?.gain, 61)
})

test('ignoring evaluated and unavailable checks preserves coverage', () => {
  const checks = [
    ...passing,
    check('ignored', 'fail'),
    { ...check('offline', 'pass'), evaluate: notVerified },
  ]
  const before = buildReport(checks, snapshot, { now })
  const after = buildReport(checks, snapshot, {
    now,
    exceptions: [exception, { ...exception, checkId: 'offline' }],
  })
  assert.equal(after.score.coverage, before.score.coverage)
  assert.equal(after.score.ignoredShare, 0.2)
  assert.equal(after.score.value, 100)
  assert.equal(after.results.find(({ id }) => id === 'offline')?.underlying, undefined)
})

test('no score falls when a failed or warned check becomes a pass', () => {
  const checks = [
    ...passing,
    check('warning', 'warn', 'high'),
    check('failure', 'fail', 'medium'),
    check('critical', 'fail', 'critical'),
  ]
  const evaluated = runChecks(checks, snapshot, { now })
  const baseline = scoreResults(evaluated).score.value ?? NaN
  for (const check of evaluated) {
    if (check.status === 'pass') continue
    const updated = scoreResults(
      evaluated.map((result) => (result === check ? { ...result, status: 'pass' } : result)),
    )
    const newScore = updated.score.value ?? NaN
    assert.ok(newScore >= baseline && newScore <= 100, check.id)
  }
  const allFail = evaluated.map((result) => ({ ...result, status: 'fail' as const }))
  assert.equal(scoreResults(allFail).score.value, 0)
})

test('unscored categories cannot affect the total or coverage and sparse categories have no score', () => {
  const results = runChecks(
    [
      ...passing,
      { ...check('community', 'fail', 'critical'), category: 'community' },
      { ...check('release', 'pass'), category: 'releases' },
    ],
    snapshot,
    { now },
  )
  const { score, categories } = scoreResults(results)
  assert.equal(score.value, 100)
  assert.equal(score.coverage, 1)
  assert.equal(categories.find(({ id }) => id === 'community')?.counts.fail, 1)
  assert.equal(categories.find(({ id }) => id === 'releases')?.score, null)
})

test('recommendations prioritise critical failures and then gain per effort', () => {
  const feedback: SettingCheck = {
    ...check('feedback', 'fail', 'high'),
    fix: 'setting',
    settingsUrl: 'https://github.com/{repo}/settings',
  }
  const report = buildReport(
    [
      ...passing,
      check('licence', 'fail', 'critical'),
      feedback,
      check('alpha', 'fail'),
      check('beta', 'fail'),
    ],
    snapshot,
    { now },
  )
  const { recommendations } = report
  assert.deepEqual(
    recommendations.map(({ checkId }) => checkId),
    ['licence', 'feedback', 'alpha', 'beta'],
  )
  assert.equal(recommendations[1]?.settingsUrl, 'https://github.com/acme/widget/settings')
  assert.equal(recommendations[1]?.quickWin, true)
  assert.equal(recommendations[1]?.delegable, false)
  const unblocked = buildReport(
    [...passing, { ...check('costly', 'fail', 'high'), effort: 'high' }, check('cheap', 'fail')],
    snapshot,
    { now },
  )
  assert.deepEqual(
    unblocked.recommendations.map(({ checkId }) => checkId),
    ['cheap', 'costly'],
  )
})

test('hashes rule changes but not ordering, and rescoring uses only shared checks at current weights', () => {
  const original = [...passing, check('failed', 'fail')]
  const previous = buildReport(original, snapshot, { now })
  const current = [...passing.slice(1), check('new', 'pass'), check('failed', 'fail', 'critical')]
  assert.equal(rulesetVersion(original), rulesetVersion(original.toReversed()))
  assert.notEqual(rulesetVersion(original), rulesetVersion([...passing, { ...original[8]!, version: 2 }]))
  assert.notEqual(previous.rulesetVersion, rulesetVersion(current))
  assert.equal(previous.score.value, 89)
  assert.equal(rescore(previous.results, current), 39)
  assert.equal(rescore(previous.results, current.slice(1)), null)
})

test('audit fingerprints change with a threshold but not with threshold key order', () => {
  const rule = check('recency', 'pass')
  const fingerprint = (thresholds: Readonly<Record<string, number>>) =>
    buildReport([{ ...rule, thresholds }], snapshot, { now }).rulesetVersion
  const original = fingerprint({ passWithinMonths: 6, warnWithinMonths: 12 })
  assert.equal(original, fingerprint({ warnWithinMonths: 12, passWithinMonths: 6 }))
  assert.notEqual(original, fingerprint({ passWithinMonths: 6, warnWithinMonths: 18 }))
})
