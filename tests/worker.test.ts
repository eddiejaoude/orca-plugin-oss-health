import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { type TestContext, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { mockHost, mountWorker, type TestWorker } from 'orca/testing'
import { workspaceKey } from '../src/local/workspace.ts'
import { registerAuditWorker } from '../src/plugin/audit-worker.ts'

const iso = '2026-06-01T12:00:00Z'

async function finished(worker: TestWorker) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const state = await worker.request('state.get', {})
    if (state.kind === 'repo' && !state.running && state.report) return state
    if (state.kind === 'repo' && state.error) assert.fail(state.error)
    await delay(10)
  }
  assert.fail('Audit did not finish')
}

async function setup(
  t: TestContext,
  options: {
    remote?: boolean
    worktree?: boolean
    autoAudit?: boolean
    remoteUrl?: string
    fetch?: typeof fetch
    token?: string
    protection?: boolean
    cliAvailable?: () => Promise<boolean>
    cliToken?: () => Promise<string | null>
  } = {},
) {
  const root = await realpath(await mkdtemp(`${tmpdir()}/oss-health-worker-`))
  t.after(() => rm(root, { recursive: true, force: true }))
  const hostId = options.remote ? 'ssh:fixture' : 'local'
  const row = { id: 'fixture-ws', path: root, kind: 'folder', hostId, name: 'Widget', branch: 'main' }
  let focus: string | undefined = row.id
  const key = workspaceKey(hostId, root)
  const host = mockHost({
    results: {
      'workspace.readContext': () =>
        focus ? { workspaceId: focus, branch: 'main', displayName: 'Widget', terminals: [] } : null,
      'workspace.list': { workspaces: [row], truncated: false },
      'secrets.protection': { status: options.protection === false ? 'unavailable' : 'os-keyring' },
      'agents.list': { agents: [] },
      'agent.launch': { terminalId: 'handed-off-terminal' },
    },
    settings: { autoAudit: options.autoAudit ?? false, agent: 'codex' },
    secrets: options.token ? { githubToken: options.token } : {},
  })
  const worker = await mountWorker(
    {
      default: (orca) =>
        registerAuditWorker(orca, {
          now: () => Date.parse(iso),
          fetch: options.fetch,
          cliAvailable: options.cliAvailable,
          cliToken: options.cliToken ?? (async () => 'ghp_cli_fixture'),
          git: async (_, args) => {
            if (options.remote) assert.fail('Remote workspaces must not read local Git')
            if (args[0] === 'rev-parse')
              return args[1] === '--show-toplevel'
                ? options.worktree === false
                  ? null
                  : `${root}\n`
                : `${'1'.repeat(40)}\n`
            if (args[0] === 'remote') return options.remoteUrl ? `origin\t${options.remoteUrl} (fetch)\n` : ''
            if (args[0] === 'symbolic-ref') return 'main\n'
            return ''
          },
        }),
    },
    { host },
  )
  t.after(() => worker.deactivate())
  return {
    worker,
    host,
    workspaceKey: key,
    changeFocus: (id?: string) => {
      focus = id
    },
  }
}

test('resolves empty focus and a non-Git folder without starting an audit', async (t) => {
  const { worker, changeFocus, workspaceKey } = await setup(t, { worktree: false, autoAudit: true })
  assert.equal((await worker.request('state.get', {})).kind, 'not-git')
  assert.deepEqual(await worker.request('audit.run', { workspaceKey }), { started: false })
  changeFocus()
  assert.equal((await worker.request('state.get', {})).kind, 'no-workspace')
})

test('audit reports progress and persists exceptions without auditing again', async (t) => {
  const { worker, host, workspaceKey } = await setup(t)
  const before = await worker.request('state.get', {})
  assert.equal(before.kind === 'repo' && before.report, null)
  assert.deepEqual(await worker.request('audit.run', { workspaceKey }), { started: true })
  const complete = await finished(worker)
  assert.equal(complete.report?.results.find(({ id }) => id === 'docs.readme')?.status, 'fail')
  assert.equal(
    complete.report?.results.find(({ id }) => id === 'discover.description')?.status,
    'not_applicable',
  )
  assert.ok(worker.posts.some(({ event }) => event === 'audit.progress'))
  await assert.rejects(
    worker.request('exception.set', {
      workspaceKey,
      checkId: 'docs.readme',
      kind: 'wont_fix',
      note: 'Excluded',
    }),
    { code: 'invalid_params' },
  )
  const next = await worker.request('exception.set', {
    workspaceKey,
    checkId: 'contrib.contributing',
    kind: 'wont_fix',
    note: 'We use external docs.',
  })
  assert.equal(
    next.kind === 'repo' && next.report?.results.find(({ id }) => id === 'contrib.contributing')?.status,
    'ignored',
  )
  assert.match(JSON.stringify(host.data().storage), /We use external docs/)
  const clear = await worker.request('exception.clear', { workspaceKey, checkId: 'contrib.contributing' })
  assert.equal(
    clear.kind === 'repo' && clear.report?.results.find(({ id }) => id === 'contrib.contributing')?.status,
    'fail',
  )
})

test('remote workspace requests its repository and never treats a 404 as confirmed absence', async (t) => {
  const seen: string[] = []
  const { worker, workspaceKey } = await setup(t, {
    remote: true,
    fetch: async (input) => {
      const url = new URL(String(input))
      seen.push(url.pathname)
      if (url.pathname === '/rate_limit')
        return Response.json({ resources: { core: { limit: 60, remaining: 50, reset: 1_785_000_000 } } })
      return new Response(null, { status: 404 })
    },
  })
  assert.equal((await worker.request('state.get', {})).kind, 'needs-target')
  await assert.rejects(
    worker.request('target.override', { workspaceKey, fullName: 'https://github.com/acme/widget' }),
    { code: 'invalid_params' },
  )
  assert.equal(
    (await worker.request('target.override', { workspaceKey, fullName: 'acme/widget' })).kind,
    'repo',
  )
  assert.deepEqual(await worker.request('audit.run', { workspaceKey }), { started: true })
  const complete = await finished(worker)
  assert.equal(complete.report?.repository.empty, false)
  assert.equal(complete.report?.results.find(({ id }) => id === 'docs.readme')?.status, 'not_verified')
  assert.deepEqual(seen, ['/rate_limit', '/repos/acme/widget', '/repos/acme/.github/git/trees/HEAD'])
})

test('CLI detection neither reads a credential nor opts public audits into authentication', async (t) => {
  let installed = false
  let tokenReads = 0
  const headers: (string | null)[] = []
  const { worker, workspaceKey } = await setup(t, {
    remoteUrl: 'git@github.com:acme/widget.git',
    cliAvailable: async () => installed,
    cliToken: async () => {
      tokenReads += 1
      return 'ghp_cli_fixture'
    },
    fetch: async (input, init) => {
      headers.push(new Headers(init?.headers).get('Authorization'))
      if (new URL(String(input)).pathname === '/repos/acme/widget') {
        return Response.json({
          visibility: 'public',
          default_branch: 'main',
          description: null,
          homepage: null,
          topics: [],
          archived: false,
          fork: false,
          has_issues: true,
          has_discussions: false,
        })
      }
      return new Response(null, { status: 404 })
    },
  })
  assert.deepEqual(await worker.request('auth.checkGhCli', {}), { available: false })
  installed = true
  assert.deepEqual(await worker.request('auth.checkGhCli', {}), { available: true })
  await worker.request('audit.run', { workspaceKey })
  const audit = await finished(worker)
  assert.equal(audit.report?.repository.visibility, 'public')
  assert.equal(audit.report?.sources.github.auth, 'anonymous')
  assert.deepEqual([...new Set(headers)], [null])
  assert.equal(tokenReads, 0)

  await worker.request('auth.useGhCli', { enabled: true })
  await worker.request('audit.run', { workspaceKey })
  assert.equal((await finished(worker)).report?.sources.github.auth, 'gh-cli')
  assert.equal(tokenReads, 1)
  assert.ok(headers.includes('Bearer ghp_cli_fixture'))
})

test('auth requires a protected secret and refused credentials never fall through', async (t) => {
  const token = 'ghp_valid_fixture_for_test'
  const locked = await setup(t, { protection: false })
  await locked.worker.request('state.get', {})
  await assert.rejects(locked.worker.request('auth.saveToken', { token }), { code: 'not_permitted' })
  const seen: (string | null)[] = []
  const { worker, host, workspaceKey } = await setup(t, {
    remoteUrl: 'git@github.com:acme/widget.git',
    fetch: async (_, init) => {
      seen.push(new Headers(init?.headers).get('Authorization'))
      return new Response(null, {
        status: 403,
        headers: { 'X-GitHub-SSO': `required; url=https://example.org/${token}` },
      })
    },
  })
  await worker.request('state.get', {})
  await worker.request('auth.useGhCli', { enabled: true })
  const auth = await worker.request('auth.saveToken', { token })
  assert.equal(auth.tokenSaved, true)
  assert.doesNotMatch(JSON.stringify(auth), /ghp_valid_fixture_for_test/)
  await worker.request('audit.run', { workspaceKey })
  const complete = await finished(worker)
  assert.match(complete.auth.problem ?? '', /SAML SSO/)
  assert.ok(seen.includes(`Bearer ${token}`))
  assert.ok(!seen.includes('Bearer ghp_cli_fixture'))
  assert.doesNotMatch(
    JSON.stringify([host.data().storage, complete, worker.logs]),
    /ghp_valid_fixture_for_test/,
  )
})

test('one preview can launch at most once and a moved workspace cannot launch', async (t) => {
  const { worker, host, workspaceKey, changeFocus } = await setup(t)
  await worker.request('state.get', {})
  await worker.request('audit.run', { workspaceKey })
  await finished(worker)
  const report = await worker.request('report.markdown', { workspaceKey })
  assert.match(report.markdown, /Open Source Health: Widget/)
  const preview = await worker.request('prompt.preview', { workspaceKey, checkId: 'docs.readme' })
  if (preview.kind !== 'ready') assert.fail(preview.reason)
  changeFocus('missing-workspace')
  await assert.rejects(worker.request('agent.start', { workspaceKey, previewId: preview.previewId }), {
    code: 'conflict',
  })
  changeFocus('fixture-ws')
  const outcomes = await Promise.allSettled([
    worker.request('agent.start', { workspaceKey, previewId: preview.previewId }),
    worker.request('agent.start', { workspaceKey, previewId: preview.previewId }),
  ])
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1)
  assert.deepEqual(host.callsOf('agent.launch'), [
    { workspaceId: 'fixture-ws', agent: 'codex', prompt: preview.prompt },
  ])
  const blocked = await worker.request('prompt.preview', { workspaceKey, checkId: 'docs.license-file' })
  if (blocked.kind !== 'ready') assert.fail(blocked.reason)
  assert.match(blocked.startDisabledReason ?? '', /already running/)
  await assert.rejects(worker.request('agent.start', { workspaceKey, previewId: blocked.previewId }), {
    code: 'not_permitted',
  })
})

test('only one audit runs while GitHub is in flight', async (t) => {
  const release = new AbortController()
  t.after(() => release.abort())
  const { worker, workspaceKey } = await setup(t, {
    remoteUrl: 'git@github.com:acme/widget.git',
    fetch: async (input) => {
      if (new URL(String(input)).pathname === '/rate_limit') {
        await delay(10_000, undefined, { signal: release.signal }).catch(() => {})
      }
      return new Response(null, { status: 404 })
    },
  })
  await worker.request('state.get', {})
  const requests = await Promise.all([
    worker.request('audit.run', { workspaceKey }),
    worker.request('audit.run', { workspaceKey }),
  ])
  assert.equal(requests.filter(({ started }) => started).length, 1)
  release.abort()
  await finished(worker)
})
