import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from '../core/audit.ts'
import { checks as catalogue } from '../core/checks/index.ts'
import { emptySnapshot } from '../core/fixtures.ts'
import { rescore } from '../core/ruleset.ts'
import type { CategoryId, Impact, ManualCheck, OutcomeStatus } from '../core/types.ts'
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
    history = appendHistory(history, { ...summarise(report), generatedAt: `2026-05-${day}` })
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
    history = appendHistory(history, { ...summarise(large), generatedAt: `2026-05-${day}` })
    assert.ok(new TextEncoder().encode(JSON.stringify(history)).length <= historyLimit.bytes)
  }
  assert.ok(history.length > 1 && history.length < 20)
  assert.equal(history.at(-1)?.generatedAt, '2026-05-20')
})

test('a full history of real audits keeps the stored audit within the 256 KiB value limit', () => {
  const latest = buildReport(catalogue, emptySnapshot(), { now: new Date('2026-06-01T12:00:00Z') })
  let history: AuditSummary[] = []
  for (let i = 0; i < historyLimit.entries + 5; i += 1) history = appendHistory(history, summarise(latest))
  const record: StoredAudit = { savedAt: latest.generatedAt, latest, history }
  assert.ok(new TextEncoder().encode(JSON.stringify(record)).length < 256 * 1024)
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
