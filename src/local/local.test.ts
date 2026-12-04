import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { type ParsedRemote, parseRemote, readRemotes } from './remotes.ts'
import { classifyWorkspace, findRepositoryRoot, workspaceKey } from './workspace.ts'
import { collectWorktree } from './worktree.ts'

const repo = { owner: 'acme', name: 'widget', fullName: 'acme/widget' }
const github = { host: 'github', hostname: 'github.com', repo } as const
const hasGit = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0
const skipWithoutGit = hasGit ? false : 'Git is not available on PATH'
const noGit = async (): Promise<null> => null

const remoteCases: [string, ParsedRemote | null][] = [
  ['https://github.com/acme/widget.git', github],
  ['https://example-user:example-secret@GITHUB.COM/acme/widget', github],
  ['ssh://git@github.com:22/acme/widget.git', github],
  ['git@github.com:acme/widget.git', github],
  ['github.com:acme/widget', github],
  ['git@company.ghe.com:acme/widget.git', { host: 'enterprise', hostname: 'company.ghe.com' }],
  ['https://github.company.example/acme/widget', { host: 'enterprise', hostname: 'github.company.example' }],
  ['https://gitlab.com/acme/widget', { host: 'other', hostname: 'gitlab.com' }],
  ['my-git-alias:acme/widget', { host: 'other', hostname: 'my-git-alias' }],
  ['https://github.com@other.example/acme/widget', { host: 'other', hostname: 'other.example' }],
  ['https://github.com/acme/widget/tree/main', null],
  ['https://github.com/acme/widget?token=example', null],
  ['https://github.com/acme/wid\nget', null],
  ['https://github.com/acme%2Fwidget', null],
  ['invalid remote', null],
]

test('classifies GitHub remotes without keeping URL userinfo', () => {
  for (const [input, expected] of remoteCases) assert.deepEqual(parseRemote(input), expected, input)
})

test('prefers origin and otherwise reads the first fetch URL', async () => {
  const upstream = 'upstream\thttps://gitlab.com/acme/widget (fetch)\n'
  assert.deepEqual(
    await readRemotes('/unused', async () => `${upstream}origin\tgit@github.com:acme/widget.git (fetch)\n`),
    { ok: true, value: github },
  )
  assert.deepEqual(await readRemotes('/unused', async () => upstream), {
    ok: true,
    value: { host: 'other', hostname: 'gitlab.com' },
  })
})

test('recognises WSL and does not read from remote workspaces', async () => {
  assert.equal(classifyWorkspace({ path: '\\\\wsl.localhost\\Ubuntu\\home\\repo', hostId: 'local' }), 'wsl')
  assert.equal(classifyWorkspace({ path: '//wsl$/Ubuntu/home/repo', hostId: null }), 'wsl')
  assert.equal(classifyWorkspace({ path: '/some/folder', hostId: null }), 'local')
  const path = '/some/remote/folder'
  for (const hostId of ['ssh:example', 'runtime:example']) {
    const git = async () => assert.fail('Must not call git in a remote workspace')
    for (const result of [
      await findRepositoryRoot({ path, hostId }, git),
      await collectWorktree(path, { hostId, git }),
    ]) {
      assert.equal(result.ok ? null : result.reason, 'remote_workspace')
    }
  }
  assert.match(workspaceKey('local', path), /^[a-f0-9]{16}$/)
  assert.notEqual(workspaceKey('local', path), workspaceKey('ssh:example', path))
})

test('distinguishes committed, edited, untracked and deleted files', { skip: skipWithoutGit }, async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'oss-health-worktree-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  // Git exports repository variables to hooks. Never let them point the fixture at this checkout.
  const env = { ...process.env }
  const gitVariables = execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' })
  for (const key of gitVariables.trim().split('\n')) {
    delete env[key]
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env, stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  await mkdir(join(root, 'docs', 'PULL_REQUEST_TEMPLATE'), { recursive: true })
  await writeFile(join(root, '.gitignore'), 'SECURITY.md\n')
  await writeFile(join(root, 'README.md'), 'Read me\n')
  await writeFile(join(root, 'LICENSE'), 'Licence\n')
  await writeFile(join(root, 'CONTRIBUTING.md'), 'Contributor guide\n')
  git('add', '.')
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'Initial',
  )
  await writeFile(join(root, 'CONTRIBUTING.md'), 'Edited contributor guide\n')
  await writeFile(join(root, 'docs', 'PULL_REQUEST_TEMPLATE', 'change.md'), 'Explain the change\n')
  await writeFile(join(root, 'SECURITY.md'), 'Ignored security note\n')
  await rm(join(root, 'README.md'))

  assert.deepEqual(await findRepositoryRoot({ path: join(root, 'docs'), hostId: 'local' }), {
    ok: true,
    value: root,
  })
  const evidence = await collectWorktree(root)
  if (!evidence.ok) assert.fail(evidence.message)
  const { headSha, branch, dirty, listing, contents } = evidence.value
  const files = new Map(listing.files.map(({ path, committed }) => [path, committed]))
  assert.match(headSha ?? '', /^[a-f0-9]{40,64}$/)
  assert.equal(branch, 'main')
  assert.equal(dirty, true)
  assert.equal(files.get('LICENSE'), true)
  assert.equal(files.get('CONTRIBUTING.md'), false)
  assert.equal(files.get('docs/PULL_REQUEST_TEMPLATE/change.md'), false)
  assert.equal(files.has('README.md'), false)
  assert.equal(files.has('SECURITY.md'), false)
  assert.equal(contents['CONTRIBUTING.md'], 'Edited contributor guide\n')
})

test('falls back without git, refuses oversized or linked document contents', async (t) => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'oss-health-fallback-')))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const root = join(temp, 'repo')
  await mkdir(root)
  assert.deepEqual(await findRepositoryRoot({ path: root, hostId: null }, noGit), { ok: true, value: null })
  await writeFile(join(root, '.git'), 'gitdir: another-worktree')
  await writeFile(join(root, 'README.md'), 'Readdir sees my README.')
  await writeFile(join(root, 'SECURITY.md'), Buffer.alloc(256 * 1024 + 1, 'a'))
  await writeFile(join(temp, 'outside.md'), 'File outside the workspace')
  if (process.platform !== 'win32') await symlink(join(temp, 'outside.md'), join(root, 'CONTRIBUTING.md'))
  await writeFile(join(root, 'SUPPORT.md'), 'Ask in Discussions.')
  await mkdir(join(root, '.github'))
  await writeFile(join(root, '.github/support.yml'), 'supportLabel: question')
  await writeFile(join(root, 'CITATION.cff'), 'cff-version: 1.2.0')
  await writeFile(join(root, '.github/FUNDING.yaml'), 'github: octocat')

  assert.deepEqual(await findRepositoryRoot({ path: root, hostId: null }, noGit), { ok: true, value: root })
  const evidence = await collectWorktree(root, { git: noGit })
  if (!evidence.ok) assert.fail(evidence.message)
  assert.equal(evidence.value.listing.tracked, false)
  assert.equal(evidence.value.contents['README.md'], 'Readdir sees my README.')
  assert.equal(evidence.value.contents['SECURITY.md'], undefined)
  assert.equal(evidence.value.contents['CONTRIBUTING.md'], undefined)
  assert.equal(evidence.value.contents['SUPPORT.md'], 'Ask in Discussions.')
  assert.equal(evidence.value.contents['.github/support.yml'], undefined)
  assert.equal(evidence.value.contents['CITATION.cff'], 'cff-version: 1.2.0')
  assert.equal(evidence.value.contents['.github/FUNDING.yaml'], 'github: octocat')
})
