import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from './audit.ts'
import { available, emptyRepo, emptySnapshot, fixtureNow, unavailable } from './fixtures.ts'
import { runChecks } from './runner.ts'
import { signalValue } from './signals.ts'
import type { CheckException, FileCheck } from './types.ts'

const now = fixtureNow
const readme: FileCheck = {
  id: 'docs.readme',
  version: 1,
  title: 'Readme',
  description: 'Document what this project does.',
  category: 'documentation',
  impact: 'critical',
  effort: 'low',
  fix: 'file',
  docs: [],
  recommendation: { title: 'Write a README', why: 'Explain the project.', steps: ['Describe its purpose.'] },
  agentTask: 'Write {paths}.',
  agentPaths: ['README.md'],
  evaluate: () => ({ status: 'fail', evidence: ['No readme found.'], suggestedPaths: ['README.md'] }),
}
const checkException: CheckException = {
  checkId: readme.id,
  kind: 'not_applicable',
  note: 'Not for this project.',
  createdAt: now.toISOString(),
}

test('critical checks cannot be excluded; a rule-derived N/A beats an exception', () => {
  const checks = [
    readme,
    {
      ...readme,
      id: 'docs.usage',
      impact: 'medium' as const,
      evaluate: () => ({ status: 'not_applicable' as const, evidence: ['No Markdown README.'] }),
    },
  ]
  const [critical, notApplicable] = runChecks(checks, emptySnapshot(), {
    now,
    exceptions: [checkException, { ...checkException, checkId: 'docs.usage' }],
  })
  assert.equal(critical?.status, 'fail')
  assert.match(critical?.evidence.join(' ') ?? '', /Critical checks cannot be excluded/)
  assert.equal(notApplicable?.status, 'not_applicable')
  assert.equal(notApplicable?.exception, undefined)
})

test('unavailable and off-GitHub evidence differ, and unexpected exceptions cannot leak inputs', () => {
  const fakeToken = 'github_pat_fixture_do_not_log'
  const results = runChecks(
    [
      { ...readme, id: 'off-github', evaluate: (ctx) => ctx.need(unavailable('not_github')) },
      {
        ...readme,
        id: 'offline',
        evaluate: (ctx) => ctx.need(unavailable('network', `Could not use ${fakeToken}`)),
      },
      {
        ...readme,
        id: 'crash',
        evaluate() {
          throw new Error(`/private/worktree with ${fakeToken}`)
        },
      },
    ],
    emptySnapshot(),
    { now },
  )
  assert.deepEqual(
    results.map(({ status }) => status),
    ['not_applicable', 'not_verified', 'error'],
  )
  assert.equal(results[1]?.reason, 'network')
  assert.match(results[1]?.message ?? '', /\[redacted\]/)
  assert.doesNotMatch(JSON.stringify(results), /github_pat_fixture_do_not_log|\/private\/worktree/)
})

test('only confirmed empty repositories hide an otherwise verified score', () => {
  const checks = Array.from({ length: 8 }, (_, i) => ({
    ...readme,
    id: `local.${i}`,
    impact: 'low' as const,
  }))
  const unknown = buildReport(
    checks,
    emptySnapshot({ github: { defaultBranch: unavailable('not_found') } }),
    { now },
  )
  const empty = buildReport(checks, emptySnapshot({ github: { defaultBranch: available(null) } }), { now })
  assert.equal(unknown.repository.empty, false)
  assert.equal(unknown.score.value, 0)
  assert.equal(empty.repository.empty, true)
  assert.equal(empty.score.value, null)
  assert.equal(signalValue(empty.signals, 'days-since-last-commit'), null)
})

test('auth mode does not affect identical evidence; oldest cached evidence remains visible', () => {
  const repo = { ...available(emptyRepo()), cachedAt: '2026-05-31T12:00:00Z' }
  const goodFirstIssues = { ...available(3), cachedAt: '2026-05-31T10:00:00Z' }
  const checks = Array.from({ length: 8 }, (_, i) => ({
    ...readme,
    id: `local.${i}`,
    impact: 'low' as const,
  }))
  const anonymous = buildReport(checks, emptySnapshot({ github: { repo, goodFirstIssues } }), { now })
  const authenticated = buildReport(
    checks,
    emptySnapshot({ github: { repo, goodFirstIssues, auth: 'token' } }),
    { now },
  )
  assert.deepEqual(anonymous.score, authenticated.score)
  assert.equal(anonymous.sources.github.cachedAt, goodFirstIssues.cachedAt)
  assert.equal(signalValue(anonymous.signals, 'good-first-issues'), 3)
  assert.ok(anonymous.recommendations.every(({ delegable }) => delegable))
})
