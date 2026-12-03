import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext, NotVerifiedError } from './context.ts'
import { type FileQuery, findFiles, provenance, readContent, requireContent } from './files.ts'
import { available, emptySnapshot, fixtureNow, listing, unavailable, worktree } from './fixtures.ts'
import type { CheckContext, RepoSnapshot, UnavailableReason } from './types.ts'

const contextOf = (snapshot: RepoSnapshot) => createContext(snapshot, fixtureNow)
const local = (...paths: string[]) =>
  contextOf(emptySnapshot({ files: Object.fromEntries(paths.map((p) => [p, ''])) }))
const notVerified = (reason: UnavailableReason) => (error: unknown) =>
  error instanceof NotVerifiedError && error.reason === reason
const community = (stem: string, inheritable = false): FileQuery => ({ communityStems: [stem], inheritable })
const paths = (ctx: CheckContext, ...queries: FileQuery[]) => findFiles(ctx, queries).map((file) => file.path)

test('matches names case-insensitively, with any extension and - or _', () => {
  const ctx = local('docs/Code-Of-Conduct.txt')
  assert.deepEqual(paths(ctx, community('CODE_OF_CONDUCT')), ['docs/Code-Of-Conduct.txt'])
})

test('searches .github, then the root, then docs', () => {
  const ctx = local('docs/SECURITY.md', 'SECURITY.md', '.github/SECURITY.md')
  assert.deepEqual(paths(ctx, community('SECURITY')), ['.github/SECURITY.md'])
  assert.deepEqual(paths(local('docs/SECURITY.md', 'SECURITY.md'), community('SECURITY')), ['SECURITY.md'])
})

test('prefers the plain name over translations, and breaks ties the same on every machine', () => {
  assert.deepEqual(paths(local('README.zh-CN.md', 'README.md'), community('README')), ['README.md'])
  assert.deepEqual(paths(local('readme.md', 'README.md'), community('README')), ['README.md'])
})

test('ignores files nested deeper than a location and names that only start with the stem', () => {
  const ctx = local('packages/a/README.md', 'READMEFIRST.md', 'docs/guide/SECURITY.md')
  assert.deepEqual(paths(ctx, community('README')), [])
  assert.deepEqual(paths(ctx, community('SECURITY')), [])
})

test('matches literal dotted names without admitting suffixed lookalikes', () => {
  for (const name of ['go.mod', 'Cargo.toml', '.gitlab-ci.yml', 'setup.py', '.renovaterc']) {
    const query = { names: [name], locations: ['root'] } as const
    assert.deepEqual(paths(local(`${name}.bak`, 'setup.json'), query), [])
    assert.deepEqual(paths(local(name.toUpperCase()), query), [name.toUpperCase()])
  }
})

test('matches manifest patterns and licence variants, not unrelated files', () => {
  const manifests = { names: ['*.gemspec', '*.csproj'], locations: ['root'] } as const
  assert.deepEqual(paths(local('widget.gemspec'), manifests), ['widget.gemspec'])
  assert.deepEqual(paths(local('Widget.csproj'), manifests), ['Widget.csproj'])
  assert.deepEqual(paths(local('widget.gemspec.bak', 'nested/Widget.csproj'), manifests), [])
  const licences = { names: ['LICENSE', 'LICENSE-*', 'LICENSE.*'], locations: ['root'] } as const
  assert.deepEqual(paths(local('LICENSEFOO', 'LICENSE-MIT'), licences), ['LICENSE-MIT'])
  assert.deepEqual(paths(local('LICENSE.APACHE'), licences), ['LICENSE.APACHE'])
})

test('matches only the supported config names', () => {
  const dependabot = { locations: ['.github'], names: ['dependabot.yml', 'dependabot.yaml'] } as const
  assert.deepEqual(paths(local('.github/dependabot.yml.disabled'), dependabot), [])
  assert.deepEqual(paths(local('.github/dependabot.yaml'), dependabot), ['.github/dependabot.yaml'])
})

const issueForms = {
  directory: 'ISSUE_TEMPLATE',
  names: ['*.md', '*.yaml', '*.yml'],
  locations: ['.github'],
  exclude: ['config.yml'],
  inheritable: true,
} as const

test('lists the files directly in a directory, in the first location that has any', () => {
  const ctx = local(
    '.github/ISSUE_TEMPLATE/config.yml',
    '.github/ISSUE_TEMPLATE/bug.yml',
    '.github/ISSUE_TEMPLATE/old/x.md',
  )
  assert.deepEqual(paths(ctx, issueForms), ['.github/ISSUE_TEMPLATE/bug.yml'])
  const pullRequests = local('docs/PULL_REQUEST_TEMPLATE/feature.md', 'PULL_REQUEST_TEMPLATE/notes.txt')
  assert.deepEqual(paths(pullRequests, { directory: 'PULL_REQUEST_TEMPLATE', names: ['*.md'] }), [
    'docs/PULL_REQUEST_TEMPLATE/feature.md',
  ])
})

test('a directory missing locally is inherited, and not verified in a truncated listing', () => {
  const inherited = emptySnapshot({ ownerDefaults: ['.github/ISSUE_TEMPLATE/bug.yml'] })
  assert.equal(findFiles(contextOf(inherited), [issueForms])[0]?.source, 'owner-defaults')
  const tree = worktree(
    { 'README.md': '' },
    { listing: listing('worktree', ['README.md'], { truncated: true }) },
  )
  const truncated = contextOf({ ...emptySnapshot(), worktree: available(tree) })
  assert.throws(
    () => findFiles(truncated, [{ directory: 'workflows', names: ['*.yml'], locations: ['.github'] }]),
    notVerified('truncated'),
  )
})

test('all primary alternatives precede inheritance and incomplete-listing errors', () => {
  const legacy = { names: ['ISSUE_TEMPLATE.md'], inheritable: true }
  const prs = { directory: 'PULL_REQUEST_TEMPLATE', names: ['*'], inheritable: true }
  const ci = [
    { directory: 'workflows', names: ['*.yml'], locations: ['.github'] },
    { names: ['.gitlab-ci.yml'], locations: ['root'] },
  ] as const
  const localPaths = ['ISSUE_TEMPLATE.md', 'docs/PULL_REQUEST_TEMPLATE/pr.md', '.gitlab-ci.yml']
  const tree = worktree({}, { listing: listing('worktree', localPaths, { truncated: true }) })
  const snapshot = emptySnapshot({ ownerDefaults: ['.github/ISSUE_TEMPLATE/bug.yml'] })
  const truncated = contextOf({ ...snapshot, worktree: available(tree) })
  const offline = contextOf({ ...snapshot, worktree: available(tree), ownerDefaults: unavailable('network') })
  for (const ctx of [truncated, offline]) {
    assert.deepEqual(paths(ctx, issueForms, legacy), ['ISSUE_TEMPLATE.md'])
    assert.deepEqual(paths(ctx, { names: ['PULL_REQUEST_TEMPLATE*'], inheritable: true }, prs), [
      'docs/PULL_REQUEST_TEMPLATE/pr.md',
    ])
    assert.deepEqual(paths(ctx, ...ci), ['.gitlab-ci.yml'])
  }
  assert.throws(() => paths(offline, issueForms), notVerified('network'))
  assert.throws(() => paths(offline, { names: ['LICENSE'], locations: ['root'] }), notVerified('truncated'))
})

test('owner defaults are searched only for inheritable alternatives', () => {
  const ctx = contextOf(
    emptySnapshot({ ownerDefaults: ['.github/ISSUE_TEMPLATE/bug.yml', 'NOT_A_TEMPLATE.md'] }),
  )
  assert.deepEqual(paths(ctx, { names: ['NOT_A_TEMPLATE.md'] }, issueForms), [
    '.github/ISSUE_TEMPLATE/bug.yml',
  ])
})

test('falls back to the owner .github repository only for inheritable files', () => {
  const ctx = contextOf(emptySnapshot({ ownerDefaults: ['CONTRIBUTING.md'] }))
  const [found] = findFiles(ctx, [community('CONTRIBUTING', true)])
  assert.deepEqual(found, {
    path: 'CONTRIBUTING.md',
    source: 'owner-defaults',
    ref: null,
    repository: 'acme/.github',
    committed: true,
  })
  assert.equal(provenance(found!), 'inherited from acme/.github')
  assert.deepEqual(paths(ctx, community('CONTRIBUTING')), [])
})

test('an inheritable file missing locally is not verified when the owner defaults are unavailable', () => {
  const ctx = contextOf({ ...emptySnapshot(), ownerDefaults: unavailable('rate_limited') })
  assert.throws(() => paths(ctx, community('CONTRIBUTING', true)), notVerified('rate_limited'))
  assert.equal(findFiles(local('CONTRIBUTING.md'), [community('CONTRIBUTING', true)])[0]?.source, 'worktree')
})

test('off GitHub there are no owner defaults, so a missing inheritable file is missing', () => {
  const ctx = contextOf({ ...emptySnapshot(), ownerDefaults: unavailable('not_github') })
  assert.deepEqual(paths(ctx, community('CONTRIBUTING', true)), [])
})

test('a file missing from a truncated listing is not verified, unless the owner defaults have it', () => {
  const tree = worktree(
    { 'README.md': '' },
    { listing: listing('worktree', ['README.md'], { truncated: true }) },
  )
  const snapshot = { ...emptySnapshot({ ownerDefaults: ['SECURITY.md'] }), worktree: available(tree) }
  const ctx = contextOf(snapshot)
  assert.deepEqual(paths(ctx, community('README')), ['README.md'])
  assert.equal(findFiles(ctx, [community('SECURITY', true)])[0]?.source, 'owner-defaults')
  assert.throws(() => paths(ctx, community('CONTRIBUTING', true)), notVerified('truncated'))
  assert.throws(() => paths(ctx, community('SECURITY')), notVerified('truncated'))
})

test('reads the repository tree when the collector chose it, even with a local worktree', () => {
  // Auditing a fork's parent: its tree counts, not the fork's own files.
  const parent = {
    ...emptySnapshot({ repoTree: ['README.md'] }),
    worktree: available(worktree({ 'CONTRIBUTING.md': '' })),
  }
  const ctx = contextOf(parent)
  const [readme] = findFiles(ctx, [community('README')])
  assert.equal(readme && provenance(readme), 'on main')
  assert.deepEqual(paths(ctx, community('CONTRIBUTING')), [])
  const unreachable = contextOf({
    ...emptySnapshot(),
    fileSource: 'repo-tree',
    repoTree: unavailable('network'),
  })
  assert.throws(() => paths(unreachable, community('README')), notVerified('network'))
})

test('inherited and repository-tree files are not read; only requireContent refuses them', () => {
  const remote = contextOf(emptySnapshot({ repoTree: ['README.md'] }))
  const readme = findFiles(remote, [community('README')])[0]!
  assert.equal(readContent(remote, readme), null)
  assert.throws(() => requireContent(remote, readme), notVerified('remote_workspace'))
  const inherited = contextOf(emptySnapshot({ ownerDefaults: ['CONTRIBUTING.md'] }))
  assert.equal(readContent(inherited, findFiles(inherited, [community('CONTRIBUTING', true)])[0]!), null)
})

test('requireContent refuses a worktree file that could not be read', () => {
  const tree = worktree({}, { listing: listing('worktree', ['README.md']) })
  const ctx = contextOf({ ...emptySnapshot(), worktree: available(tree) })
  const readme = findFiles(ctx, [community('README')])[0]!
  assert.equal(readContent(ctx, readme), null)
  assert.throws(() => requireContent(ctx, readme), notVerified('error'))
})

test('labels uncommitted worktree files and reads them', () => {
  const tree = worktree({ 'SECURITY.md': '# Security' })
  tree.listing.files[0] = { path: 'SECURITY.md', committed: false }
  const ctx = contextOf({ ...emptySnapshot(), worktree: available(tree) })
  const found = findFiles(ctx, [community('SECURITY', true)])[0]!
  assert.equal(found.committed, false)
  assert.equal(provenance(found), 'in your working tree, not committed')
  assert.equal(requireContent(ctx, found), '# Security')
})

test('describes files read without git as in the working tree', () => {
  const tree = worktree({ 'SECURITY.md': '# Security' })
  tree.listing.tracked = false
  const ctx = contextOf({ ...emptySnapshot(), worktree: available(tree) })
  const found = findFiles(ctx, [community('SECURITY')])[0]!
  assert.equal(found.committed, null)
  assert.equal(provenance(found), 'in your working tree')
})
