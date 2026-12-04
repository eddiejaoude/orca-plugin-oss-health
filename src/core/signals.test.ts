import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from './audit.ts'
import { checks } from './checks/index.ts'
import {
  available,
  emptySnapshot,
  fixtureNow,
  linearTimeProblem,
  listing,
  signalValue,
  unavailable,
} from './fixtures.ts'
import { listSignals, namedFundingPlatforms } from './signals.ts'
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
lfx_crowdfunding: widget-fund
`

const build = (snapshot: RepoSnapshot) => buildReport(checks, snapshot, { now: fixtureNow })
const funding = (report: AuditReport) => signalValue(report.signals, 'funding')

test('a local FUNDING.yml reports where it is and only the recognised platforms it names', () => {
  const report = build(emptySnapshot({ files: { '.github/FUNDING.yml': fundingFile } }))
  assert.deepEqual(funding(report), {
    file: { path: '.github/FUNDING.yml', source: 'worktree', ref: 'main', repository: null, committed: true },
    platforms: ['github', 'open_collective', 'patreon', 'lfx_crowdfunding', 'custom'],
  })
  assert.doesNotMatch(
    JSON.stringify(report),
    /octocat|surftocat|octo-patron|paypal|attacker|evil|widget-collective|widget-fund/,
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

test('reads a hostile FUNDING.yml in linear time', () => {
  const files: ((size: number) => string)[] = [
    (size) => `github:\n  x${' #'.repeat(size / 2)}\r`,
    (size) => `github:\n  - x${'\t#'.repeat(size / 2)}\u2028`,
  ]
  for (const file of files) assert.equal(linearTimeProblem(file, namedFundingPlatforms), undefined)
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

test('FUNDING.yml is found in .github/, the root or docs/, here and in the owner’s .github repository', () => {
  const found = (snapshot: RepoSnapshot) => {
    const file = funding(build(snapshot))?.file
    return file && `${file.source}:${file.path}`
  }
  assert.equal(found(emptySnapshot({ repoTree: ['FUNDING.yml'] })), 'repo-tree:FUNDING.yml')
  assert.equal(found(emptySnapshot({ repoTree: ['docs/FUNDING.yml'] })), 'repo-tree:docs/FUNDING.yml')
  assert.equal(
    found(emptySnapshot({ files: { 'docs/FUNDING.yml': 'github: octocat' } })),
    'worktree:docs/FUNDING.yml',
  )
  assert.equal(found(emptySnapshot({ ownerDefaults: ['FUNDING.yml'] })), 'owner-defaults:FUNDING.yml')
  // `.github/` comes before the root, and the root before `docs/`, as for every community file.
  assert.equal(
    found(emptySnapshot({ repoTree: ['docs/FUNDING.yml', 'FUNDING.yml', '.github/FUNDING.yml'] })),
    'repo-tree:.github/FUNDING.yml',
  )
  assert.equal(
    found(emptySnapshot({ repoTree: ['docs/FUNDING.yml', 'FUNDING.yml'] })),
    'repo-tree:FUNDING.yml',
  )
  assert.equal(
    found(emptySnapshot({ ownerDefaults: ['FUNDING.yml', '.github/FUNDING.yml'] })),
    'owner-defaults:.github/FUNDING.yml',
  )
  // A file elsewhere, or under another name, is not GitHub's funding file.
  assert.equal(
    found(emptySnapshot({ files: { 'src/FUNDING.yml': 'github: octocat', 'FUNDING.json': '{}' } })),
    null,
  )
})

test('FUNDING.yaml counts too, and wins over FUNDING.yml in the same folder, as on GitHub', () => {
  const found = (snapshot: RepoSnapshot) => {
    const file = funding(build(snapshot))?.file
    return file && `${file.source}:${file.path}`
  }
  assert.equal(found(emptySnapshot({ repoTree: ['FUNDING.yaml'] })), 'repo-tree:FUNDING.yaml')
  assert.equal(found(emptySnapshot({ repoTree: ['.github/FUNDING.yaml'] })), 'repo-tree:.github/FUNDING.yaml')
  assert.equal(found(emptySnapshot({ repoTree: ['docs/funding.yaml'] })), 'repo-tree:docs/funding.yaml')
  assert.equal(found(emptySnapshot({ ownerDefaults: ['FUNDING.yaml'] })), 'owner-defaults:FUNDING.yaml')
  // krewire/krewire keeps different files under both names in `.github/`; GitHub shows FUNDING.yaml.
  assert.equal(
    found(emptySnapshot({ repoTree: ['.github/FUNDING.yml', '.github/FUNDING.yaml'] })),
    'repo-tree:.github/FUNDING.yaml',
  )
  assert.equal(found(emptySnapshot({ repoTree: ['FUNDING.yml', 'FUNDING.yaml'] })), 'repo-tree:FUNDING.yaml')
  assert.equal(
    found(emptySnapshot({ ownerDefaults: ['FUNDING.yml', 'FUNDING.yaml'] })),
    'owner-defaults:FUNDING.yaml',
  )
  // The folder order still comes first: `.github/` before the root, whatever the extension.
  assert.equal(
    found(emptySnapshot({ repoTree: ['FUNDING.yaml', '.github/FUNDING.yml'] })),
    'repo-tree:.github/FUNDING.yml',
  )
  assert.equal(
    found(emptySnapshot({ repoTree: ['FUNDING.yml', '.github/FUNDING.yaml'] })),
    'repo-tree:.github/FUNDING.yaml',
  )
  const local = funding(
    build(
      emptySnapshot({
        files: {
          '.github/FUNDING.yml': 'patreon: octocat',
          '.github/FUNDING.yaml': 'ko_fi: octocat\ngithub: [octocat]',
        },
      }),
    ),
  )
  assert.equal(local?.file?.path, '.github/FUNDING.yaml')
  assert.deepEqual(local?.platforms, ['github', 'ko_fi'])
})

test('funding is not verified, with the reason, when a listing it depends on is unavailable or incomplete', () => {
  const base = emptySnapshot()
  for (const [snapshot, reason] of [
    [{ ...base, worktree: unavailable<never>('error') }, 'error'],
    [{ ...base, ownerDefaults: unavailable<never>('rate_limited') }, 'rate_limited'],
    [{ ...base, ownerDefaults: available(listing('owner-defaults', [], { truncated: true })) }, 'truncated'],
  ] as const) {
    const signal = listSignals(build(snapshot).signals).find(({ id }) => id === 'funding')
    assert.deepEqual(signal, { id: 'funding', value: null, reason })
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

test('signals saved by a newer version are left out instead of breaking older readers', () => {
  const report = build(emptySnapshot())
  const stored = JSON.parse(JSON.stringify([...listSignals(report.signals), { id: 'issue-age', value: 4 }]))
  assert.deepEqual(
    listSignals(stored).map(({ id }) => id),
    [
      'good-first-issues',
      'days-since-last-commit',
      'funding',
      'time-to-first-response',
      'change-request-closure',
      'release-frequency',
      'contributor-absence',
    ],
  )
})
