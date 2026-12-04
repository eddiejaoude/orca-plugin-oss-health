import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from './audit.ts'
import { checks } from './checks/index.ts'
import { available, emptySnapshot, engagement, fixtureNow, signalValue, unavailable } from './fixtures.ts'
import { listSignals } from './signals.ts'
import type { AuditReport, EngagementEvidence, EngagementItem, Fact } from './types.ts'

const item = (number: number, overrides: Partial<EngagementItem> = {}): EngagementItem => ({
  number,
  pullRequest: false,
  author: 100 + number,
  maintainer: false,
  firstTime: false,
  open: false,
  draft: false,
  createdAt: '2026-05-01T09:00:00Z',
  closedAt: '2026-05-03T09:00:00Z',
  mergedAt: null,
  ...overrides,
})

const open = { open: true, closedAt: null }
const evidence = engagement({
  items: available([
    item(1),
    item(2, {
      pullRequest: true,
      createdAt: '2026-05-10T00:00:00Z',
      closedAt: '2026-05-12T00:00:00Z',
      mergedAt: '2026-05-12T00:00:00Z',
    }),
    item(3, { ...open, pullRequest: true, firstTime: true, author: 103, createdAt: '2026-05-28T09:00:00Z' }),
    item(4, { ...open, firstTime: true, author: 103, createdAt: '2026-05-29T09:00:00Z' }),
    item(5, { ...open, createdAt: '2026-05-30T09:00:00Z' }),
    item(6, { ...open, maintainer: true, createdAt: '2026-05-30T09:00:00Z' }),
    item(8, { pullRequest: true, createdAt: '2026-01-10T00:00:00Z', closedAt: '2026-03-10T00:00:00Z' }),
    item(9, { createdAt: '2026-02-01T00:00:00Z', closedAt: '2026-04-01T00:00:00Z' }),
  ]),
  comments: available([
    { issue: 1, author: 101, createdAt: '2026-05-01T10:00:00Z' },
    { issue: 1, author: 1, createdAt: '2026-05-01T15:00:00Z' },
    { issue: 2, author: 1, createdAt: '2026-05-10T02:00:00Z' },
    { issue: 2, author: 7, createdAt: '2026-05-10T05:00:00Z' },
    { issue: 9, author: 1, createdAt: '2026-03-20T00:00:00Z' },
  ]),
  reviews: available([
    // The author's own review never counts; a maintainer's review of the first-time pull request does.
    { issue: 2, author: 102, createdAt: '2026-05-10T01:00:00Z' },
    { issue: 3, author: 1, createdAt: '2026-05-28T10:00:00Z' },
  ]),
  releases: available([
    '2026-04-12T12:00:00Z',
    '2026-01-10T12:00:00Z',
    '2025-09-01T12:00:00Z',
    '2025-05-01T12:00:00Z',
  ]),
  commits: available([64, 22, 9, 3]),
})

const report = (fact: Fact<EngagementEvidence>, auth: 'anonymous' | 'token' = 'token') =>
  buildReport(checks, emptySnapshot({ github: { auth, engagement: fact } }), { now: fixtureNow })
const signal = (built: AuditReport, id: string) => listSignals(built.signals).find((entry) => entry.id === id)
const window = { since: '2026-03-03', until: fixtureNow.toISOString() }
const year = { since: '2025-06-01', until: fixtureNow.toISOString() }

test('time to first response is the median over people’s items, answered by a comment or review from someone else', () => {
  const built = report(available(evidence))
  assert.deepEqual(signalValue(built.signals, 'time-to-first-response'), {
    ...window,
    opened: 6,
    pullRequests: 2,
    pullRequestsSampled: 2,
    responded: 3,
    medianMinutes: 120,
    waiting: 2,
    waitingFirstTime: 1,
  })
  assert.equal(
    signal(built, 'time-to-first-response')?.recommendation,
    '1 first-time contributor is waiting for feedback. A first reply helps them stay.',
  )
  // Without the review, the reviewed first-time pull request would wrongly count as waiting.
  const unreviewed = report(available({ ...evidence, reviews: available([]) }))
  assert.equal(signalValue(unreviewed.signals, 'time-to-first-response')?.waiting, 3)
})

test('unreadable reviews leave time to first response unverified, and closure unaffected', () => {
  const built = report(available({ ...evidence, reviews: unavailable('forbidden') }))
  assert.deepEqual(signal(built, 'time-to-first-response'), {
    id: 'time-to-first-response',
    value: null,
    reason: 'forbidden',
  })
  assert.equal(signalValue(built.signals, 'change-request-closure')?.opened, 2)
})

test('a deleted account’s comment on a deleted account’s item is not a response', () => {
  const deleted = report(
    available(
      engagement({
        items: available([item(1, { ...open, author: null })]),
        comments: available([{ issue: 1, author: null, createdAt: '2026-05-02T09:00:00Z' }]),
      }),
    ),
  )
  assert.equal(signalValue(deleted.signals, 'time-to-first-response')?.responded, 0)
})

test('time to first response covers every issue and the latest 10 pull requests opened', () => {
  // Pull request n opens on day n of May; each is answered by a review after n hours.
  const pulls = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      item(index + 1, {
        ...open,
        pullRequest: true,
        createdAt: `2026-05-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
      }),
    )
  const reviews = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      issue: index + 1,
      author: 1,
      createdAt: `2026-05-${String(index + 1).padStart(2, '0')}T${String(index + 1).padStart(2, '0')}:00:00Z`,
    }))
  const issue = item(99, { ...open, createdAt: '2026-04-01T00:00:00Z' })
  const measured = (count: number) =>
    signalValue(
      report(
        available(
          engagement({ items: available([issue, ...pulls(count)]), reviews: available(reviews(count)) }),
        ),
      ).signals,
      'time-to-first-response',
    )
  // 12 opened: the oldest two, outside the sample, are neither answered nor waiting.
  const twelve = measured(12)
  assert.deepEqual(
    [twelve?.opened, twelve?.pullRequests, twelve?.pullRequestsSampled, twelve?.responded, twelve?.waiting],
    [11, 12, 10, 10, 1],
  )
  assert.equal(twelve?.medianMinutes, 7.5 * 60)
  const ten = measured(10)
  assert.deepEqual([ten?.opened, ten?.pullRequests, ten?.pullRequestsSampled], [11, 10, 10])
  const three = measured(3)
  assert.deepEqual(
    [three?.opened, three?.pullRequests, three?.pullRequestsSampled, three?.responded],
    [4, 3, 3, 3],
  )
})

test('a draft pull request never counts as waiting', () => {
  const draft = report(
    available(
      engagement({
        items: available([item(1, { ...open, pullRequest: true, firstTime: true, draft: true })]),
      }),
    ),
  )
  assert.deepEqual(
    [
      signalValue(draft.signals, 'time-to-first-response')?.waiting,
      signal(draft, 'time-to-first-response')?.recommendation,
    ],
    [0, undefined],
  )
})

test('change request closure counts people’s pull requests closed against opened in the window', () => {
  const built = report(available(evidence))
  assert.deepEqual(signalValue(built.signals, 'change-request-closure'), {
    ...window,
    opened: 2,
    closed: 2,
    merged: 1,
  })
  assert.equal(signal(built, 'change-request-closure')?.recommendation, undefined)
  const behind = report(
    available(
      engagement({
        items: available([1, 2, 3, 4].map((number) => item(number, { ...open, pullRequest: true }))),
      }),
    ),
  )
  assert.equal(
    signal(behind, 'change-request-closure')?.recommendation,
    '4 more pull requests were opened than closed in the last 90 days. Review or close the oldest ones.',
  )
})

test('release frequency counts releases in the last 12 months and their median interval', () => {
  assert.deepEqual(signalValue(report(available(evidence)).signals, 'release-frequency'), {
    ...year,
    releases: 3,
    medianIntervalDays: 112,
  })
  assert.deepEqual(
    signalValue(
      report(available(engagement({ releases: available(['2026-04-12T12:00:00Z']) }))).signals,
      'release-frequency',
    ),
    { ...year, releases: 1, medianIntervalDays: null },
  )
})

test('contributor absence factor is the fewest people who made at least half of the commits', () => {
  const built = report(available(evidence))
  assert.deepEqual(signalValue(built.signals, 'contributor-absence'), {
    ...year,
    factor: 1,
    contributors: 4,
    commits: 98,
  })
  assert.match(signal(built, 'contributor-absence')?.recommendation ?? '', /^One person made at least half/)
  const shared = report(available(engagement({ commits: available([10, 10, 10, 10]) })))
  assert.equal(signalValue(shared.signals, 'contributor-absence')?.factor, 2)
  assert.equal(signal(shared, 'contributor-absence')?.recommendation, undefined)
  const none = report(available(engagement()))
  assert.deepEqual(signalValue(none.signals, 'contributor-absence'), {
    ...year,
    factor: 0,
    contributors: 0,
    commits: 0,
  })
})

test('an audit without a credential gives every engagement metric null with unauthenticated', () => {
  const built = report(unavailable('unauthenticated'), 'anonymous')
  for (const id of [
    'time-to-first-response',
    'change-request-closure',
    'release-frequency',
    'contributor-absence',
  ]) {
    assert.deepEqual(signal(built, id), { id, value: null, reason: 'unauthenticated' })
  }
})

test('a list cut at the budget leaves its metrics unverified, never a partial value', () => {
  const built = report(
    available({ ...evidence, comments: unavailable('truncated', 'More comments than the budget reads.') }),
  )
  assert.deepEqual(signal(built, 'time-to-first-response'), {
    id: 'time-to-first-response',
    value: null,
    reason: 'truncated',
  })
  // The closure ratio needs only the items, which were complete.
  assert.equal(signalValue(built.signals, 'change-request-closure')?.opened, 2)
})

test('the score, coverage, categories, results, recommendations and ruleset are the same with or without the metrics', () => {
  const scored = ({ score, categories, results, recommendations, rulesetVersion }: AuditReport) => ({
    score,
    categories,
    results,
    recommendations,
    rulesetVersion,
  })
  const baseline = scored(report(unavailable('unauthenticated'), 'anonymous'))
  for (const fact of [
    available(evidence),
    available(engagement()),
    unavailable<EngagementEvidence>('truncated'),
    unavailable<EngagementEvidence>('rate_limited'),
  ]) {
    assert.deepEqual(scored(report(fact, 'anonymous')), baseline)
    assert.deepEqual(scored(report(fact, 'token')), baseline)
  }
})
