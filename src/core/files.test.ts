import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext, NotVerifiedError } from './context.ts'
import { findFile, findFilesIn, provenance, readContent, requireContent } from './files.ts'
import { available, emptySnapshot, fixtureNow, listing, unavailable, worktree } from './fixtures.ts'
import type { RepoSnapshot, UnavailableReason } from './types.ts'

const contextOf = (snapshot: RepoSnapshot) => createContext(snapshot, fixtureNow)
const local = (...paths: string[]) =>
  contextOf(emptySnapshot({ files: Object.fromEntries(paths.map((p) => [p, ''])) }))
const notVerified = (reason: UnavailableReason) => (error: unknown) =>
  error instanceof NotVerifiedError && error.reason === reason

test('matches names case-insensitively, with any extension and - or _', () => {
  const ctx = local('docs/Code-Of-Conduct.txt')
  assert.equal(findFile(ctx, ['CODE_OF_CONDUCT'], { inheritable: false })?.path, 'docs/Code-Of-Conduct.txt')
})

test('searches .github, then the root, then docs', () => {
  const ctx = local('docs/SECURITY.md', 'SECURITY.md', '.github/SECURITY.md')
  assert.equal(findFile(ctx, ['SECURITY'], { inheritable: false })?.path, '.github/SECURITY.md')
  assert.equal(
    findFile(local('docs/SECURITY.md', 'SECURITY.md'), ['SECURITY'], { inheritable: false })?.path,
    'SECURITY.md',
  )
})

test('prefers the plain name over translations, and breaks ties the same on every machine', () => {
  assert.equal(
    findFile(local('README.zh-CN.md', 'README.md'), ['README'], { inheritable: false })?.path,
    'README.md',
  )
  assert.equal(
    findFile(local('readme.md', 'README.md'), ['README'], { inheritable: false })?.path,
    'README.md',
  )
})

test('ignores files nested deeper than a location and names that only start with the stem', () => {
  const ctx = local('packages/a/README.md', 'READMEFIRST.md', 'docs/guide/SECURITY.md')
  assert.equal(findFile(ctx, ['README'], { inheritable: false }), null)
  assert.equal(findFile(ctx, ['SECURITY'], { inheritable: false }), null)
})

test('matches licence and changelog style names only in a prefix lookup', () => {
  // The usual Rust layout; `LICENSE.APACHE` would already match the stem with any extension.
  const licences = local('LICENSE-MIT', 'LICENSE-APACHE', 'LICENSEFOO')
  const lookup = { inheritable: false, locations: ['root'] } as const
  assert.equal(findFile(licences, ['LICENSE'], lookup), null)
  assert.equal(findFile(licences, ['LICENSE'], { ...lookup, prefix: true })?.path, 'LICENSE-MIT')
  assert.equal(
    findFile(local('LICENSE.APACHE'), ['LICENSE'], { ...lookup, prefix: true })?.path,
    'LICENSE.APACHE',
  )
  assert.equal(findFile(local('LICENSEFOO'), ['LICENSE'], { ...lookup, prefix: true }), null)
  assert.equal(
    findFile(local('docs/CHANGELOG-1.x.md'), ['CHANGELOG'], { inheritable: false, prefix: true })?.path,
    'docs/CHANGELOG-1.x.md',
  )
})

test('an extension list accepts only those endings after the stem', () => {
  const dependabot = { inheritable: false, locations: ['.github'], extensions: ['.yml', '.yaml'] } as const
  assert.equal(findFile(local('.github/dependabot.yml.disabled'), ['dependabot'], dependabot), null)
  assert.equal(
    findFile(local('.github/dependabot.yaml'), ['dependabot'], dependabot)?.path,
    '.github/dependabot.yaml',
  )
  const renovate = { inheritable: false, locations: ['root'], extensions: ['', '.json'] } as const
  assert.equal(findFile(local('.renovaterc'), ['.renovaterc'], renovate)?.path, '.renovaterc')
  assert.equal(findFile(local('.renovaterc.bak'), ['.renovaterc'], renovate), null)
})

test('lists the files directly in a directory, in the first location that has any', () => {
  const ctx = local(
    '.github/ISSUE_TEMPLATE/config.yml',
    '.github/ISSUE_TEMPLATE/bug.yml',
    '.github/ISSUE_TEMPLATE/old/x.md',
  )
  const templates = findFilesIn(ctx, 'ISSUE_TEMPLATE', { inheritable: true, locations: ['.github'] })
  assert.deepEqual(
    templates.map((file) => file.path),
    ['.github/ISSUE_TEMPLATE/bug.yml', '.github/ISSUE_TEMPLATE/config.yml'],
  )
  const pullRequests = local('docs/PULL_REQUEST_TEMPLATE/feature.md', 'PULL_REQUEST_TEMPLATE/notes.txt')
  const found = findFilesIn(pullRequests, 'PULL_REQUEST_TEMPLATE', { inheritable: true, extensions: ['.md'] })
  assert.deepEqual(
    found.map((file) => file.path),
    ['docs/PULL_REQUEST_TEMPLATE/feature.md'],
  )
})

test('a directory missing locally is inherited, and not verified in a truncated listing', () => {
  const inherited = emptySnapshot({ ownerDefaults: ['.github/ISSUE_TEMPLATE/bug.yml'] })
  const lookup = { inheritable: true, locations: ['.github'] } as const
  assert.equal(findFilesIn(contextOf(inherited), 'ISSUE_TEMPLATE', lookup)[0]?.source, 'owner-defaults')
  const tree = worktree(
    { 'README.md': '' },
    { listing: listing('worktree', ['README.md'], { truncated: true }) },
  )
  const truncated = contextOf({ ...emptySnapshot(), worktree: available(tree) })
  assert.throws(
    () => findFilesIn(truncated, 'workflows', { inheritable: false, locations: ['.github'] }),
    notVerified('truncated'),
  )
})

test('falls back to the owner .github repository only for inheritable files', () => {
  const ctx = contextOf(emptySnapshot({ ownerDefaults: ['CONTRIBUTING.md'] }))
  const found = findFile(ctx, ['CONTRIBUTING'], { inheritable: true })
  assert.deepEqual(found, {
    path: 'CONTRIBUTING.md',
    source: 'owner-defaults',
    ref: null,
    repository: 'acme/.github',
    committed: true,
  })
  assert.equal(provenance(found!), 'inherited from acme/.github')
  assert.equal(findFile(ctx, ['CONTRIBUTING'], { inheritable: false }), null)
})

test('an inheritable file missing locally is not verified when the owner defaults are unavailable', () => {
  const ctx = contextOf({ ...emptySnapshot(), ownerDefaults: unavailable('rate_limited') })
  assert.throws(() => findFile(ctx, ['CONTRIBUTING'], { inheritable: true }), notVerified('rate_limited'))
  assert.equal(
    findFile(local('CONTRIBUTING.md'), ['CONTRIBUTING'], { inheritable: true })?.source,
    'worktree',
  )
})

test('off GitHub there are no owner defaults, so a missing inheritable file is missing', () => {
  const ctx = contextOf({ ...emptySnapshot(), ownerDefaults: unavailable('not_github') })
  assert.equal(findFile(ctx, ['CONTRIBUTING'], { inheritable: true }), null)
})

test('a file missing from a truncated listing is not verified, unless the owner defaults have it', () => {
  const tree = worktree(
    { 'README.md': '' },
    { listing: listing('worktree', ['README.md'], { truncated: true }) },
  )
  const snapshot = { ...emptySnapshot({ ownerDefaults: ['SECURITY.md'] }), worktree: available(tree) }
  const ctx = contextOf(snapshot)
  assert.equal(findFile(ctx, ['README'], { inheritable: false })?.path, 'README.md')
  assert.equal(findFile(ctx, ['SECURITY'], { inheritable: true })?.source, 'owner-defaults')
  assert.throws(() => findFile(ctx, ['CONTRIBUTING'], { inheritable: true }), notVerified('truncated'))
  assert.throws(() => findFile(ctx, ['SECURITY'], { inheritable: false }), notVerified('truncated'))
})

test('reads the repository tree when the collector chose it, even with a local worktree', () => {
  // Auditing a fork's parent: its tree counts, not the fork's own files.
  const parent = {
    ...emptySnapshot({ repoTree: ['README.md'] }),
    worktree: available(worktree({ 'CONTRIBUTING.md': '' })),
  }
  const ctx = contextOf(parent)
  const readme = findFile(ctx, ['README'], { inheritable: false })
  assert.equal(readme && provenance(readme), 'on main')
  assert.equal(findFile(ctx, ['CONTRIBUTING'], { inheritable: false }), null)
  const unreachable = contextOf({
    ...emptySnapshot(),
    fileSource: 'repo-tree',
    repoTree: unavailable('network'),
  })
  assert.throws(() => findFile(unreachable, ['README'], { inheritable: false }), notVerified('network'))
})

test('inherited and repository-tree files are not read; only requireContent refuses them', () => {
  const remote = contextOf(emptySnapshot({ repoTree: ['README.md'] }))
  const readme = findFile(remote, ['README'], { inheritable: false })!
  assert.equal(readContent(remote, readme), null)
  assert.throws(() => requireContent(remote, readme), notVerified('remote_workspace'))
  const inherited = contextOf(emptySnapshot({ ownerDefaults: ['CONTRIBUTING.md'] }))
  assert.equal(readContent(inherited, findFile(inherited, ['CONTRIBUTING'], { inheritable: true })!), null)
})

test('requireContent refuses a worktree file that could not be read', () => {
  const tree = worktree({}, { listing: listing('worktree', ['README.md']) })
  const ctx = contextOf({ ...emptySnapshot(), worktree: available(tree) })
  const readme = findFile(ctx, ['README'], { inheritable: false })!
  assert.equal(readContent(ctx, readme), null)
  assert.throws(() => requireContent(ctx, readme), notVerified('error'))
})

test('labels uncommitted worktree files and reads them', () => {
  const tree = worktree({ 'SECURITY.md': '# Security' })
  tree.listing.files[0] = { path: 'SECURITY.md', committed: false }
  const ctx = contextOf({ ...emptySnapshot(), worktree: available(tree) })
  const found = findFile(ctx, ['SECURITY'], { inheritable: true })!
  assert.equal(found.committed, false)
  assert.equal(provenance(found), 'in your working tree, not committed')
  assert.equal(requireContent(ctx, found), '# Security')
})

test('describes files read without git as in the working tree', () => {
  const tree = worktree({ 'SECURITY.md': '# Security' })
  tree.listing.tracked = false
  const ctx = contextOf({ ...emptySnapshot(), worktree: available(tree) })
  const found = findFile(ctx, ['SECURITY'], { inheritable: false })!
  assert.equal(found.committed, null)
  assert.equal(provenance(found), 'in your working tree')
})
