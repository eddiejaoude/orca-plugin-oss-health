import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from './audit.ts'
import { checks } from './checks/index.ts'
import { emptySnapshot, fixtureNow, listing, unavailable } from './fixtures.ts'
import { namedFundingPlatforms, signalValue } from './signals.ts'
import type { AuditReport, RepoSnapshot } from './types.ts'

const fundingFile = `# Funding for widget
github: [octocat, surftocat]
patreon: octo-patron # monthly
custom: ["https://www.paypal.me/octocat", octocat.example]
evil_platform: https://attacker.example/pay
ko_fi:
liberapay: ~
open_collective:
  - widget-collective
tidelift: # Replace with npm/package-name
`

const build = (snapshot: RepoSnapshot) => buildReport(checks, snapshot, { now: fixtureNow })
const funding = (report: AuditReport) => signalValue(report.signals, 'funding')

test('a local FUNDING.yml reports where it is and only the documented platforms it names', () => {
  const report = build(emptySnapshot({ files: { '.github/FUNDING.yml': fundingFile } }))
  assert.deepEqual(funding(report), {
    file: { path: '.github/FUNDING.yml', source: 'worktree', ref: 'main', repository: null, committed: true },
    platforms: ['github', 'open_collective', 'patreon', 'custom'],
  })
  assert.doesNotMatch(
    JSON.stringify(report),
    /octocat|surftocat|octo-patron|paypal|attacker|evil|widget-collective/,
  )
})

test('GitHub’s untouched FUNDING.yml template names no platform', () => {
  const template = [
    '# These are supported funding model platforms',
    '',
    'github: # Replace with up to 4 GitHub Sponsors-enabled usernames e.g., [user1, user2]',
    'patreon: # Replace with a single Patreon username',
    "custom: # Replace with up to 4 custom sponsorship URLs e.g., ['link1', 'link2']",
    'polar: []',
  ].join('\r\n')
  assert.deepEqual(namedFundingPlatforms(template), [])
  assert.deepEqual(namedFundingPlatforms('github:\n  octocat\nthanks_dev: u/gh/octocat\n'), [
    'github',
    'thanks_dev',
  ])
})

test('FUNDING.yml is found on GitHub and inherited from the owner, without reading its content', () => {
  const remote = funding(build(emptySnapshot({ repoTree: ['.github/FUNDING.yml'] })))
  assert.deepEqual(remote, {
    file: {
      path: '.github/FUNDING.yml',
      source: 'repo-tree',
      ref: 'main',
      repository: null,
      committed: true,
    },
    platforms: null,
  })
  const inherited = funding(build(emptySnapshot({ ownerDefaults: ['.github/FUNDING.yml'] })))
  assert.deepEqual(inherited, {
    file: {
      path: '.github/FUNDING.yml',
      source: 'owner-defaults',
      ref: null,
      repository: 'acme/.github',
      committed: true,
    },
    platforms: null,
  })
  // The repository's own file wins over the owner's.
  const own = funding(
    build(
      emptySnapshot({
        files: { '.github/FUNDING.yml': 'github: octocat' },
        ownerDefaults: ['.github/FUNDING.yml'],
      }),
    ),
  )
  assert.equal(own?.file?.source, 'worktree')
})

test('FUNDING.yml outside the .github folder is absent, as GitHub ignores it', () => {
  const report = build(
    emptySnapshot({ files: { 'FUNDING.yml': 'github: octocat', 'docs/FUNDING.yml': 'github: octocat' } }),
  )
  assert.deepEqual(funding(report), { file: null, platforms: null })
})

test('funding is not verified when a listing it depends on is unavailable or incomplete', () => {
  const base = emptySnapshot()
  for (const snapshot of [
    { ...base, worktree: unavailable<never>('error') },
    { ...base, ownerDefaults: unavailable<never>('rate_limited') },
    {
      ...base,
      ownerDefaults: { ok: true as const, value: listing('owner-defaults', [], { truncated: true }) },
    },
  ]) {
    assert.equal(funding(build(snapshot)), null)
  }
  // Off GitHub there are no owner defaults: the local listing decides.
  assert.deepEqual(funding(build({ ...base, ownerDefaults: unavailable<never>('not_github') })), {
    file: null,
    platforms: null,
  })
})

test('a funding file changes neither the score, the coverage nor the ruleset version', () => {
  const without = build(emptySnapshot({ files: { 'README.md': '# Widget' } }))
  for (const snapshot of [
    emptySnapshot({ files: { 'README.md': '# Widget', '.github/FUNDING.yml': fundingFile } }),
    emptySnapshot({ files: { 'README.md': '# Widget' }, ownerDefaults: ['.github/FUNDING.yml'] }),
  ]) {
    const report = build(snapshot)
    assert.notDeepEqual(funding(report), funding(without))
    assert.deepEqual(report.score, without.score)
    assert.deepEqual(report.categories, without.categories)
    assert.deepEqual(report.results, without.results)
    assert.equal(report.rulesetVersion, without.rulesetVersion)
  }
})

test('reports saved before signals became a list keep their signals', () => {
  const legacy = { goodFirstIssues: 3, daysSinceLastCommit: 2 }
  assert.equal(signalValue(legacy, 'good-first-issues'), 3)
  assert.equal(signalValue(legacy, 'days-since-last-commit'), 2)
  assert.equal(signalValue(legacy, 'funding'), undefined)
})
