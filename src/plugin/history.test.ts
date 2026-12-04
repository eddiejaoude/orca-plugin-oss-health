import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from '../core/audit.ts'
import { checks as catalogue } from '../core/checks/index.ts'
import { emptySnapshot, unavailable } from '../core/fixtures.ts'
import { rescore, rescoreResults } from '../core/ruleset.ts'
import type { CategoryId, CheckException, Impact, ManualCheck, OutcomeStatus } from '../core/types.ts'
import { auditHistory, previousAudit } from './history.ts'
import {
  type AuditSummary,
  appendHistory,
  historyLimit,
  type LegacyStoredAudit,
  migrateAudit,
  type StoredAudit,
  summarise,
} from './storage.ts'

function rule(
  id: string,
  status: OutcomeStatus,
  { impact = 'medium', category = 'documentation' }: { impact?: Impact; category?: CategoryId } = {},
): ManualCheck {
  return {
    id,
    version: 1,
    title: id,
    category,
    description: 'A repository practice.',
    impact,
    effort: 'low',
    fix: 'manual',
    docs: [],
    recommendation: { title: `Fix ${id}`, why: 'It helps contributors.', steps: ['Do it.'] },
    evaluate: () => ({ status, evidence: [] }),
  }
}

const passing = Array.from({ length: 8 }, (_, i) =>
  rule(`pass-${i}`, 'pass', { category: i % 2 ? 'contributors' : 'documentation' }),
)

function audit(definitions: ManualCheck[], day: number) {
  return buildReport(definitions, emptySnapshot(), { now: new Date(Date.UTC(2026, 4, day, 12)) })
}

test('history keeps at most the entry limit, dropping the oldest audits first', () => {
  const report = audit(passing, 1)
  let history: AuditSummary[] = []
  for (let day = 1; day <= historyLimit.entries + 12; day += 1) {
    // Each audit differs from the one before, so none is folded into its predecessor.
    history = appendHistory(history, { ...summarise(report), score: day, generatedAt: `2026-05-${day}` })
  }
  assert.equal(history.length, historyLimit.entries)
  assert.equal(history[0]?.generatedAt, '2026-05-13')
  assert.equal(history.at(-1)?.generatedAt, `2026-05-${historyLimit.entries + 12}`)
})

test('history stays within its storage budget when audits grow, keeping the newest', () => {
  // A catalogue far larger than today's makes each summary big enough for the byte bound to bite.
  const large = audit(
    Array.from({ length: 400 }, (_, i) => rule(`practice.with-a-long-identifier-${i}`, 'pass')),
    1,
  )
  let history: AuditSummary[] = []
  for (let day = 1; day <= 20; day += 1) {
    history = appendHistory(history, { ...summarise(large), score: day, generatedAt: `2026-05-${day}` })
    assert.ok(new TextEncoder().encode(JSON.stringify(history)).length <= historyLimit.bytes)
  }
  assert.ok(history.length > 1 && history.length < 20)
  assert.equal(history.at(-1)?.generatedAt, '2026-05-20')
})

test('a full history of real audits keeps the stored audit within the 256 KiB value limit', () => {
  const latest = buildReport(catalogue, emptySnapshot(), { now: new Date('2026-06-01T12:00:00Z') })
  let history: AuditSummary[] = []
  for (let i = 0; i < historyLimit.entries + 5; i += 1)
    history = appendHistory(history, { ...summarise(latest), score: i })
  const record: StoredAudit = { savedAt: latest.generatedAt, latest, history }
  assert.ok(new TextEncoder().encode(JSON.stringify(record)).length < 256 * 1024)
})

test('unchanged re-audits never push an earlier change out of the history', () => {
  const definitions = [...passing, rule('docs.fixed', 'pass')]
  const broken = audit([...passing, rule('docs.fixed', 'fail')], 1)
  const fixed = audit(definitions, 2)
  let history = appendHistory([], summarise(broken))
  let latest = fixed
  for (let day = 3; day <= historyLimit.entries + 10; day += 1) {
    history = appendHistory(history, summarise(latest))
    latest = audit(definitions, day)
  }
  assert.deepEqual(
    history.map(({ generatedAt }) => generatedAt),
    [broken.generatedAt, fixed.generatedAt],
  )
  const view = auditHistory(latest, history, definitions)
  assert.deepEqual(
    view.points.map(({ score }) => score),
    [broken.score.value, fixed.score.value, latest.score.value],
  )
  assert.deepEqual(view.completed, [
    { checkId: 'docs.fixed', title: 'Fix docs.fixed', completedAt: fixed.generatedAt },
  ])
})

test('an audit stored before history keeps its previous audit as the comparison', () => {
  const previous = audit([...passing, rule('docs.contributing', 'fail')], 1)
  const latest = audit([...passing, rule('docs.contributing', 'pass')], 8)
  const legacy: LegacyStoredAudit = { savedAt: latest.generatedAt, latest, previous }
  const migrated = migrateAudit(JSON.parse(JSON.stringify(legacy)))
  assert.equal(migrated.history.length, 1)
  assert.equal('previous' in migrated, false)
  const definitions = [...passing, rule('docs.contributing', 'pass')]
  assert.deepEqual(previousAudit(latest, migrated.history.at(-1), definitions), {
    generatedAt: previous.generatedAt,
    score: previous.score.value,
    rulesChanged: false,
    comparableScore: null,
  })
  const view = auditHistory(latest, migrated.history, definitions)
  assert.deepEqual(
    view.points.map(({ score }) => score),
    [previous.score.value, latest.score.value],
  )
  assert.deepEqual(migrateAudit({ savedAt: latest.generatedAt, latest, previous: null }).history, [])
})

test('audits under other scoring rules are re-scored over shared checks and labelled', () => {
  const older = [
    ...passing,
    rule('retired', 'fail', { impact: 'high' }),
    rule('kept', 'fail', { impact: 'low' }),
  ]
  const current = [...passing, rule('kept', 'fail', { impact: 'critical' })]
  const before = audit(older, 1)
  const middle = audit(current, 8)
  const latest = audit(current, 15)
  assert.notEqual(before.rulesetVersion, latest.rulesetVersion)
  const view = auditHistory(latest, [summarise(before), summarise(middle)], current)
  const expected = rescore(before.results, current)
  assert.notEqual(expected, before.score.value)
  assert.deepEqual(view.points, [
    { generatedAt: before.generatedAt, score: expected, rescored: true },
    { generatedAt: middle.generatedAt, score: middle.score.value, rescored: false },
    { generatedAt: latest.generatedAt, score: latest.score.value, rescored: false },
  ])
  const previous = previousAudit(latest, summarise(before), current)
  assert.equal(previous?.rulesChanged, true)
  assert.equal(previous?.comparableScore, expected)
})

test('after a rules update, every point including the not yet re-run latest is re-scored and marked', () => {
  const older = [...passing, rule('retired', 'fail', { impact: 'high' }), rule('kept', 'fail')]
  const audited = [...passing, rule('kept', 'fail')]
  // The plugin now ships rules the latest audit was not scored under.
  const shipped = [...passing, rule('kept', 'fail', { impact: 'critical' })]
  const before = audit(older, 1)
  const middle = audit(audited, 8)
  const latest = audit(audited, 15)
  assert.equal(middle.rulesetVersion, latest.rulesetVersion)
  const view = auditHistory(latest, [summarise(before), summarise(middle)], shipped)
  assert.deepEqual(
    view.points.map(({ score, rescored }) => ({ score, rescored })),
    [before, middle, latest].map(({ results }) => ({ score: rescore(results, shipped), rescored: true })),
  )
  const documentation = rescoreResults(latest.results, shipped).categories.find(
    ({ id }) => id === 'documentation',
  )
  assert.equal(view.categories[0]?.scores.at(-1), Math.round(documentation?.score ?? Number.NaN))
  // The badge's re-scored previous score would be under rules the latest score was not.
  const badge = previousAudit(latest, summarise(before), shipped)
  assert.equal(badge?.comparableScore, null)
  assert.equal(badge?.awaitingAudit, true)
})

test('category trends compare each scored category with the audit before', () => {
  const before = audit([...passing, rule('docs.fix', 'fail'), rule('docs.more', 'fail')], 1)
  const latest = audit([...passing, rule('docs.fix', 'pass'), rule('docs.more', 'fail')], 8)
  const definitions = [...passing, rule('docs.fix', 'pass'), rule('docs.more', 'fail')]
  const view = auditHistory(latest, [summarise(before)], definitions)
  const docs = view.categories.find(({ id }) => id === 'documentation')
  const contributors = view.categories.find(({ id }) => id === 'contributors')
  assert.deepEqual(docs?.scores, [67, 83])
  assert.equal(docs?.change, 16)
  assert.equal(contributors?.change, 0)
  assert.equal(
    view.categories.some(({ id }) => id === 'community'),
    false,
  )
})

test('completed recommendations list fixes made between audits that are still done', () => {
  const fixedThenKept = rule('docs.kept', 'pass')
  const fixedThenLost = rule('docs.lost', 'fail')
  const first = audit([...passing, rule('docs.kept', 'fail'), rule('docs.lost', 'warn')], 1)
  const second = audit([...passing, fixedThenKept, rule('docs.lost', 'pass')], 8)
  const latest = audit([...passing, fixedThenKept, fixedThenLost], 15)
  const view = auditHistory(
    latest,
    [summarise(first), summarise(second)],
    [...passing, fixedThenKept, fixedThenLost],
  )
  assert.deepEqual(view.completed, [
    { checkId: 'docs.kept', title: 'Fix docs.kept', completedAt: second.generatedAt },
  ])
})

test('a relaxed rule is not credited as a completed recommendation', () => {
  const strict = rule('docs.rule', 'fail')
  const relaxed = { ...rule('docs.rule', 'pass'), version: 2 }
  const before = audit([...passing, strict], 1)
  const latest = audit([...passing, relaxed], 8)
  assert.notEqual(before.rulesetVersion, latest.rulesetVersion)
  assert.deepEqual(auditHistory(latest, [summarise(before)], [...passing, relaxed]).completed, [])
})

test('a fix is credited across an audit that could not verify the check', () => {
  const definitions = [...passing, rule('docs.fixed', 'pass')]
  const offline: ManualCheck = {
    ...rule('docs.fixed', 'pass'),
    evaluate: (ctx) => ctx.need(unavailable('network')),
  }
  const first = audit([...passing, rule('docs.fixed', 'fail')], 1)
  const second = audit([...passing, offline], 8)
  const latest = audit(definitions, 15)
  assert.equal(second.results.find(({ id }) => id === 'docs.fixed')?.status, 'not_verified')
  assert.deepEqual(auditHistory(latest, [summarise(first), summarise(second)], definitions).completed, [
    { checkId: 'docs.fixed', title: 'Fix docs.fixed', completedAt: latest.generatedAt },
  ])
})

test('a fix the latest audit finds failing underneath an exception is not listed as completed', () => {
  const exception: CheckException = {
    checkId: 'docs.lost',
    kind: 'wont_fix',
    note: 'Not now.',
    createdAt: '2026-05-15T12:00:00Z',
  }
  const first = audit([...passing, rule('docs.lost', 'fail')], 1)
  const second = audit([...passing, rule('docs.lost', 'pass')], 8)
  const definitions = [...passing, rule('docs.lost', 'fail')]
  const latest = buildReport(definitions, emptySnapshot(), {
    now: new Date('2026-05-15T12:00:00Z'),
    exceptions: [exception],
  })
  assert.equal(latest.results.find(({ id }) => id === 'docs.lost')?.status, 'ignored')
  assert.deepEqual(auditHistory(latest, [summarise(first), summarise(second)], definitions).completed, [])
})

test('a fix that regressed stays off the completed list while the latest audit cannot verify it', () => {
  const offline: ManualCheck = {
    ...rule('docs.x', 'pass'),
    evaluate: (ctx) => ctx.need(unavailable('network')),
  }
  const fail = audit([...passing, rule('docs.x', 'fail')], 1)
  const pass = audit([...passing, rule('docs.x', 'pass')], 8)
  const again = audit([...passing, rule('docs.x', 'fail')], 15)
  const latest = audit([...passing, offline], 22)
  assert.equal(latest.results.find(({ id }) => id === 'docs.x')?.status, 'not_verified')
  const history = [fail, pass, again].map(summarise)
  assert.deepEqual(auditHistory(latest, history, [...passing, offline]).completed, [])
})
