import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from './audit.ts'
import { checks } from './checks/index.ts'
import { available, emptyRepo, emptySnapshot, fixtureNow, unavailable } from './fixtures.ts'
import type {
  AdminEvidence,
  AuditReport,
  BesideScoreItem,
  BranchRules,
  GitHubEvidence,
  RepoSettings,
} from './types.ts'

const now = fixtureNow
const branchInfo = { name: 'main', protected: true, lastCommitAt: '2026-05-30T12:00:00Z' }
const protectedBranch = available(branchInfo)
const allRules: BranchRules = {
  pullRequest: true,
  approvals: 1,
  statusChecks: true,
  forcePushesBlocked: true,
  deletionsBlocked: true,
  complete: true,
}
const goodSettings: RepoSettings = {
  secretScanning: true,
  secretScanningPushProtection: true,
  dependabotSecurityUpdates: true,
  deleteBranchOnMerge: true,
  allowMergeCommit: false,
  allowSquashMerge: true,
  allowRebaseMerge: false,
  hasWiki: false,
  hasProjects: false,
}

function admin(overrides: Partial<AdminEvidence> = {}): GitHubEvidence['admin'] {
  return available({
    settings: goodSettings,
    rulesets: available(allRules),
    classic: null,
    activity: null,
    ...overrides,
  })
}

function report(github: Partial<GitHubEvidence>): AuditReport {
  return buildReport(
    checks,
    emptySnapshot({
      files: { 'README.md': '# Widget\n\nInstall it with npm.', LICENSE: 'MIT' },
      github: { defaultBranch: protectedBranch, ...github },
    }),
    { now },
  )
}

function item(result: AuditReport, id: string): BesideScoreItem {
  const found = result.besideScore?.[0]?.items.find((candidate) => candidate.id === id)
  if (!found) assert.fail(`No item ${id}`)
  return found
}

test('the score, coverage and ruleset are the same with any credential and any settings', () => {
  const anonymous = report({})
  const noAdmin = report({ auth: 'token' })
  const failing = report({
    auth: 'token',
    admin: admin({
      settings: { ...goodSettings, secretScanning: false, dependabotSecurityUpdates: false, hasWiki: true },
      rulesets: available({ ...allRules, statusChecks: false }),
      classic: unavailable('forbidden'),
      activity: unavailable('rate_limited'),
    }),
  })
  const passing = report({ auth: 'gh-cli', admin: admin() })
  for (const other of [noAdmin, failing, passing]) {
    assert.deepEqual(other.score, anonymous.score)
    assert.deepEqual(other.categories, anonymous.categories)
    assert.deepEqual(other.results, anonymous.results)
    assert.deepEqual(other.recommendations, anonymous.recommendations)
    assert.equal(other.rulesetVersion, anonymous.rulesetVersion)
  }
  assert.ok(passing.besideScore?.[0]?.items.every(({ status }) => status === 'pass'))
  assert.ok(failing.besideScore?.[0]?.items.some(({ status }) => status === 'fail'))
})

test('without admin rights the section says so and reads nothing', () => {
  const anonymous = report({}).besideScore?.[0]
  assert.equal(anonymous?.source.available, false)
  assert.equal(anonymous?.source.reason, 'unauthenticated')
  assert.match(anonymous?.source.message ?? '', /admin rights/)
  assert.deepEqual(anonymous?.items, [])
  const token = report({ auth: 'token' }).besideScore?.[0]
  assert.equal(token?.source.reason, 'forbidden')
  assert.match(token?.source.message ?? '', /Needs admin rights/)
  const offline = report({ repo: unavailable('network'), admin: unavailable('network') }).besideScore?.[0]
  assert.equal(offline?.source.reason, 'network')
  const local = buildReport(checks, { ...emptySnapshot(), repo: null }, { now })
  assert.deepEqual(local.besideScore, [])
})

test('branch protection combines rulesets and classic protection; a 403 or 404 is never a failure', () => {
  const partial = available({ ...allRules, statusChecks: false, deletionsBlocked: false })
  const cases: [string, Partial<GitHubEvidence>, BesideScoreItem['status'], RegExp][] = [
    [
      'unprotected',
      { defaultBranch: available({ ...branchInfo, protected: false }), admin: admin({ rulesets: null }) },
      'fail',
      /no branch protection/,
    ],
    ['rulesets cover every rule', { admin: admin() }, 'pass', /1 approving review is required/],
    [
      'classic protection adds the rest',
      { admin: admin({ rulesets: partial, classic: available({ ...allRules, approvals: 2 }) }) },
      'pass',
      /2 approving reviews are required/,
    ],
    [
      'neither has status checks',
      { admin: admin({ rulesets: partial, classic: available({ ...allRules, statusChecks: false }) }) },
      'warn',
      /Status checks are not required/,
    ],
    [
      'classic protection answers 404',
      { admin: admin({ rulesets: partial, classic: unavailable('not_found') }) },
      'not_verified',
      /Status check requirement not verified/,
    ],
    [
      'classic protection answers 403',
      { admin: admin({ rulesets: partial, classic: unavailable('forbidden') }) },
      'not_verified',
      /Deletion protection not verified/,
    ],
    [
      'more rules than one page',
      { admin: admin({ rulesets: available({ ...allRules, statusChecks: false, complete: false }) }) },
      'not_verified',
      /Status check requirement not verified/,
    ],
    [
      'rulesets read whole, classic protection refused',
      {
        admin: admin({
          rulesets: available({ ...allRules, approvals: 0, statusChecks: false }),
          classic: unavailable('forbidden'),
        }),
      },
      'not_verified',
      /Changes need a pull request\. The rulesets require no approving review\./,
    ],
    [
      'no approval count from an incomplete rule page',
      { admin: admin({ rulesets: available({ ...allRules, approvals: 0, complete: false }) }) },
      'pass',
      /Approving reviews not verified\./,
    ],
    [
      'no approval count when the rulesets were refused',
      {
        admin: admin({
          rulesets: unavailable('forbidden'),
          classic: available({ ...allRules, approvals: 0 }),
        }),
      },
      'pass',
      /Approving reviews not verified\./,
    ],
    [
      'rulesets read whole, classic protection not requested',
      { admin: admin({ rulesets: available({ ...allRules, approvals: 0 }), classic: null }) },
      'pass',
      /Changes need a pull request\. The rulesets require no approving review\./,
    ],
    [
      'rulesets and classic protection both read',
      {
        admin: admin({
          rulesets: available({ ...allRules, approvals: 0, statusChecks: false }),
          classic: available({ ...allRules, approvals: 0 }),
        }),
      },
      'pass',
      /Changes need a pull request\. No approving review is required\./,
    ],
    [
      'no commits',
      { defaultBranch: available(null), admin: admin({ rulesets: null }) },
      'not_applicable',
      /no commits/,
    ],
  ]
  for (const [scenario, github, status, evidence] of cases) {
    const result = item(report({ auth: 'token', ...github }), 'branch-protection')
    assert.equal(result.status, status, scenario)
    assert.match(result.evidence.join(' '), evidence, scenario)
  }
  const classicRefused = (classic: AdminEvidence['classic']) =>
    item(report({ auth: 'token', admin: admin({ rulesets: partial, classic }) }), 'branch-protection')
  assert.match(classicRefused(unavailable('forbidden')).message ?? '', /Administration/)
  assert.match(classicRefused(unavailable('not_found')).message ?? '', /No classic branch protection/)
})

test('security and merge settings', () => {
  const cases: [Partial<RepoSettings>, string, BesideScoreItem['status']][] = [
    [{ secretScanning: false }, 'secret-scanning', 'fail'],
    [{ secretScanningPushProtection: false }, 'secret-scanning', 'warn'],
    [{ secretScanning: null }, 'secret-scanning', 'not_verified'],
    [{ secretScanningPushProtection: null }, 'secret-scanning', 'not_verified'],
    [{ dependabotSecurityUpdates: false }, 'dependabot-security-updates', 'fail'],
    [{ dependabotSecurityUpdates: null }, 'dependabot-security-updates', 'not_verified'],
    [{ deleteBranchOnMerge: false }, 'delete-branch-on-merge', 'warn'],
    [{ allowMergeCommit: true, allowRebaseMerge: true }, 'merge-methods', 'warn'],
    [{ allowMergeCommit: true }, 'merge-methods', 'pass'],
    [{ allowRebaseMerge: null }, 'merge-methods', 'not_verified'],
  ]
  for (const [settings, id, status] of cases) {
    const result = item(
      report({ auth: 'token', admin: admin({ settings: { ...goodSettings, ...settings } }) }),
      id,
    )
    assert.equal(result.status, status, `${id} ${JSON.stringify(settings)}`)
    if (status === 'warn' || status === 'fail') assert.ok(result.advice, id)
  }
  const merge = item(
    report({ auth: 'token', admin: admin({ settings: { ...goodSettings, allowMergeCommit: true } }) }),
    'merge-methods',
  )
  assert.deepEqual(merge.evidence, ['Allowed: merge commits and squash merging.'])
  assert.deepEqual(merge.link, { label: 'Open settings', url: 'https://github.com/acme/widget/settings' })
})

test('features that are on but unused in the last 30 days', () => {
  const wikiOn = { ...goodSettings, hasWiki: true }
  const discussions = available(emptyRepo({ hasDiscussions: true }))
  const quiet = { discussionStarted: false, wikiEdited: false, complete: true }
  const idle = available(quiet)
  const cases: [Partial<GitHubEvidence>, string, BesideScoreItem['status']][] = [
    [{ admin: admin({ settings: wikiOn, activity: idle }) }, 'wiki', 'warn'],
    [
      { admin: admin({ settings: wikiOn, activity: available({ ...quiet, wikiEdited: true }) }) },
      'wiki',
      'pass',
    ],
    [
      { admin: admin({ settings: wikiOn, activity: available({ ...quiet, complete: false }) }) },
      'wiki',
      'not_verified',
    ],
    [{ admin: admin({ settings: wikiOn, activity: unavailable('forbidden') }) }, 'wiki', 'not_verified'],
    [{ admin: admin() }, 'wiki', 'pass'],
    [{ repo: discussions, admin: admin({ activity: idle }) }, 'discussions', 'warn'],
    [
      { repo: discussions, admin: admin({ activity: available({ ...quiet, discussionStarted: true }) }) },
      'discussions',
      'pass',
    ],
    [{ admin: admin({ settings: { ...goodSettings, hasProjects: true } }) }, 'projects', 'not_verified'],
    [{ admin: admin() }, 'projects', 'pass'],
  ]
  for (const [github, id, status] of cases) {
    assert.equal(
      item(report({ auth: 'token', ...github }), id).status,
      status,
      `${id} ${JSON.stringify(github)}`,
    )
  }
})
