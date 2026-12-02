import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext, NotVerifiedError } from './context.ts'
import { findFile, matchFile, provenance, readContent } from './files.ts'
import { available, emptySnapshot, fixtureNow, listing, unavailable, worktree } from './fixtures.ts'

test('matches names case-insensitively, with any extension and - or _', () => {
  const files = listing('worktree', ['docs/Code-Of-Conduct.txt'])
  assert.equal(matchFile(files, ['CODE_OF_CONDUCT'])?.path, 'docs/Code-Of-Conduct.txt')
})

test('searches .github, then the root, then docs', () => {
  const files = listing('worktree', ['docs/SECURITY.md', 'SECURITY.md', '.github/SECURITY.md'])
  assert.equal(matchFile(files, ['SECURITY'])?.path, '.github/SECURITY.md')
  assert.equal(
    matchFile(listing('worktree', ['docs/SECURITY.md', 'SECURITY.md']), ['SECURITY'])?.path,
    'SECURITY.md',
  )
})

test('prefers the plain name over translations', () => {
  const files = listing('worktree', ['README.zh-CN.md', 'README.md'])
  assert.equal(matchFile(files, ['README'])?.path, 'README.md')
})

test('ignores files nested deeper than a location and names that only start with the stem', () => {
  const files = listing('worktree', ['packages/a/README.md', 'READMEFIRST.md', 'docs/guide/SECURITY.md'])
  assert.equal(matchFile(files, ['README']), undefined)
  assert.equal(matchFile(files, ['SECURITY']), undefined)
})

test('falls back to the owner .github repository only for inheritable files', () => {
  const snapshot = emptySnapshot({ ownerDefaults: ['CONTRIBUTING.md'] })
  const ctx = createContext(snapshot, fixtureNow)
  const found = findFile(ctx, ['CONTRIBUTING'], { inheritable: true })
  assert.equal(found?.path, 'CONTRIBUTING.md')
  assert.equal(provenance(found!), 'inherited from acme/.github')
  assert.equal(findFile(ctx, ['CONTRIBUTING'], { inheritable: false }), null)
})

test('an inheritable file missing locally is not verified when owner defaults are unavailable', () => {
  const snapshot = { ...emptySnapshot(), ownerDefaults: unavailable<never>('rate_limited') }
  const ctx = createContext(snapshot, fixtureNow)
  assert.throws(() => findFile(ctx, ['CONTRIBUTING'], { inheritable: true }), NotVerifiedError)
})

test('uses the repository tree when there is no local checkout, and cannot read contents there', () => {
  const snapshot = {
    ...emptySnapshot(),
    worktree: unavailable<never>('remote_workspace'),
    repoTree: available(listing('repo-tree', ['README.md'])),
  }
  const ctx = createContext(snapshot, fixtureNow)
  const found = findFile(ctx, ['README'], { inheritable: false })
  assert.equal(found && provenance(found), 'on main')
  assert.throws(() => readContent(ctx, found!), NotVerifiedError)
})

test('labels uncommitted worktree files', () => {
  const tree = worktree({ 'SECURITY.md': '# Security' })
  tree.listing.files[0] = { path: 'SECURITY.md', committed: false }
  const ctx = createContext({ ...emptySnapshot(), worktree: available(tree) }, fixtureNow)
  const found = findFile(ctx, ['SECURITY'], { inheritable: true })
  assert.equal(found && provenance(found), 'in your working tree, not committed')
  assert.equal(readContent(ctx, found!), '# Security')
})

test('a file missing from a truncated listing is not verified, not absent', () => {
  const tree = worktree({ 'README.md': '# Widget' })
  tree.listing.truncated = true
  const ctx = createContext({ ...emptySnapshot(), worktree: available(tree) }, fixtureNow)
  assert.equal(findFile(ctx, ['README'], { inheritable: false })?.path, 'README.md')
  assert.throws(() => findFile(ctx, ['SECURITY'], { inheritable: false }), NotVerifiedError)
})

test('describes files read without git as in the working tree', () => {
  const tree = worktree({ 'SECURITY.md': '# Security' })
  tree.listing.tracked = false
  const ctx = createContext({ ...emptySnapshot(), worktree: available(tree) }, fixtureNow)
  const found = findFile(ctx, ['SECURITY'], { inheritable: false })
  assert.equal(found && provenance(found), 'in your working tree')
})
