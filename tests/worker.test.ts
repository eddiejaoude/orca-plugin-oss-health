import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { type TestContext, test } from 'node:test'
import { setTimeout as delay, setImmediate as nextTurn } from 'node:timers/promises'
import { hostError, mockHost, mountWorker, type TestWorker } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import type { AuditReport } from '../src/core/types.ts'
import { workspaceKey } from '../src/local/workspace.ts'
import { registerAuditWorker } from '../src/plugin/audit-worker.ts'
import type { PanelState } from '../src/plugin/protocol.ts'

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
    /** The OpenSSF Scorecard opt-in setting. */
    scorecard?: boolean
    /** The worker's clock; fixed at `iso` by default. */
    clock?: () => number
    cliEnabled?: boolean
    secondary?: boolean
    protection?: boolean
    cliAvailable?: () => Promise<boolean>
    cliToken?: () => Promise<string | null>
    projectId?: string | null
    kind?: 'worktree' | 'folder'
    create?: () => unknown
    /** An audit already stored for the workspace, in any format. */
    stored?: object
    /** A new-worktree start an earlier worker recorded and never cleared. */
    worktreeStartedAt?: number
  } = {},
) {
  const root = await realpath(await mkdtemp(`${tmpdir()}/oss-health-worker-`))
  t.after(() => rm(root, { recursive: true, force: true }))
  const hostId = options.remote ? 'ssh:fixture' : 'local'
  const row = {
    id: 'fixture-ws',
    path: root,
    kind: options.kind ?? 'worktree',
    hostId,
    projectId: options.projectId === undefined ? 'fixture-project' : options.projectId,
    name: 'Widget',
    branch: 'main',
  }
  const other = { ...row, id: 'fixture-other', path: `${root}/other`, name: 'Other' }
  if (options.secondary) await mkdir(other.path)
  let focus: string | undefined = row.id
  const key = workspaceKey(hostId, root)
  const host = mockHost({
    results: {
      'workspace.readContext': () =>
        focus ? { workspaceId: focus, branch: 'main', displayName: 'Widget', terminals: [] } : null,
      'workspace.list': { workspaces: options.secondary ? [row, other] : [row], truncated: false },
      'secrets.protection': { status: options.protection === false ? 'unavailable' : 'os-keyring' },
      'agents.list': { agents: [] },
      'agent.launch': { terminalId: 'handed-off-terminal' },
      'workspace.create': options.create ?? { workspaceId: 'fix-ws', terminalId: 'fix-terminal' },
    },
    settings: {
      autoAudit: options.autoAudit ?? false,
      agent: 'codex',
      scorecard: options.scorecard ?? false,
    },
    storage: {
      ...(options.cliEnabled ? { auth: { ghCli: true } } : {}),
      ...(options.stored ? { [`audit:${key}`]: JSON.parse(JSON.stringify(options.stored)) } : {}),
      ...(options.worktreeStartedAt ? { [`worktree:${key}`]: { startedAt: options.worktreeStartedAt } } : {}),
    },
    secrets: options.token ? { githubToken: options.token } : {},
  })
  let orcaApi: OrcaWorkerApi | undefined
  const worker = await mountWorker(
    {
      default: (orca) => {
        orcaApi = orca
        registerAuditWorker(orca, {
          now: options.clock ?? (() => Date.parse(iso)),
          fetch: options.fetch,
          cliAvailable: options.cliAvailable,
          cliToken: options.cliToken ?? (async () => 'ghp_cli_fixture'),
          git: async (cwd, args) => {
            if (options.remote) assert.fail('Remote workspaces must not read local Git')
            if (args[0] === 'rev-parse')
              return args[1] === '--show-toplevel'
                ? options.worktree === false
                  ? null
                  : `${cwd}\n`
                : `${'1'.repeat(40)}\n`
            if (args[0] === 'remote') {
              const url = cwd === other.path ? 'git@github.com:acme/other.git' : options.remoteUrl
              return url ? `origin\t${url} (fetch)\n` : ''
            }
            if (args[0] === 'symbolic-ref') return 'main\n'
            return ''
          },
        })
      },
    },
    { host },
  )
  t.after(() => worker.deactivate())
  return {
    worker,
    host,
    workspaceKey: key,
    otherWorkspaceKey: workspaceKey(hostId, other.path),
    changeFocus: (id?: string) => {
      focus = id
    },
    /** Changes a setting as the person would in Orca Settings, so the worker hears it. */
    changeSetting: async (key: string, value: boolean) => {
      assert.ok(orcaApi)
      await orcaApi.settings.set(key, value)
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

  headers.length = 0
  await worker.request('auth.useGhCli', { enabled: true })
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
  const { worker, host } = await setup(t, {
    remoteUrl: 'git@github.com:acme/widget.git',
    cliEnabled: true,
    fetch: async (_, init) => {
      seen.push(new Headers(init?.headers).get('Authorization'))
      return new Response(null, {
        status: 403,
        headers: { 'X-GitHub-SSO': `required; url=https://example.org/${token}` },
      })
    },
  })
  await worker.request('state.get', {})
  // A saved token still takes precedence if the CLI preference is already enabled.
  const auth = await worker.request('auth.saveToken', { token })
  assert.equal(auth.tokenSaved, true)
  assert.doesNotMatch(JSON.stringify(auth), /ghp_valid_fixture_for_test/)
  assert.ok(auth.ghCliEnabled)
  const complete = await finished(worker)
  assert.match(complete.auth.problem ?? '', /SAML SSO/)
  assert.ok(seen.includes(`Bearer ${token}`))
  assert.ok(!seen.includes('Bearer ghp_cli_fixture'))
  assert.doesNotMatch(
    JSON.stringify([host.data().storage, complete, worker.logs]),
    /ghp_valid_fixture_for_test/,
  )
})

for (const change of ['save token', 'clear token', 'disable CLI'] as const) {
  test(`changing authentication during an audit: ${change}`, { timeout: 3000 }, async (t) => {
    const token = 'ghp_valid_fixture_for_test'
    const beforeAuth =
      change === 'save token' ? null : `Bearer ${change === 'clear token' ? token : 'ghp_cli_fixture'}`
    const afterAuth = change === 'save token' ? `Bearer ${token}` : null
    const repos = change === 'save token' ? ['widget', 'other'] : ['widget']
    const seen: { path: string; auth: string | null }[] = []
    const obsolete: AbortSignal[] = []
    let allObsoleteStarted!: () => void
    const obsoleteStarted = new Promise<void>((resolve) => {
      allObsoleteStarted = resolve
    })
    let finishObsolete!: () => void
    const late = new Promise<void>((resolve) => {
      finishObsolete = resolve
    })
    let finishReplacement!: () => void
    const replacement = new Promise<void>((resolve) => {
      finishReplacement = resolve
    })
    t.after(() => {
      finishObsolete()
      finishReplacement()
    })
    const { worker, host, workspaceKey, otherWorkspaceKey, changeFocus } = await setup(t, {
      secondary: repos.length > 1,
      remoteUrl: 'git@github.com:acme/widget.git',
      token: change === 'clear token' ? token : undefined,
      cliEnabled: change === 'disable CLI',
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname
        const auth = new Headers(init?.headers).get('Authorization')
        seen.push({ path, auth })
        if (!repos.some((name) => path === `/repos/acme/${name}`)) return new Response(null, { status: 404 })
        if (auth === beforeAuth) {
          assert.ok(init?.signal)
          obsolete.push(init.signal)
          if (obsolete.length === repos.length) allObsoleteStarted()
          // Deliberately ignore cancellation to exercise the late-response boundary.
          await late
          return new Response(null, { status: 403 })
        }
        assert.equal(auth, afterAuth)
        await replacement
        return Response.json({
          visibility: 'public',
          default_branch: 'main',
          description: null,
          homepage: null,
          topics: [],
          archived: false,
          fork: false,
          has_issues: false,
          has_discussions: false,
        })
      },
    })
    await worker.request('state.get', {})
    assert.deepEqual(await worker.request('audit.run', { workspaceKey }), { started: true })
    if (repos.length > 1) {
      changeFocus('fixture-other')
      assert.deepEqual(await worker.request('audit.run', { workspaceKey: otherWorkspaceKey }), {
        started: true,
      })
    }
    await obsoleteStarted
    const requestsBeforeChange = seen.length
    const postIndex = worker.posts.length
    if (change === 'save token') await worker.request('auth.saveToken', { token })
    else if (change === 'clear token') await worker.request('auth.clearToken', {})
    else await worker.request('auth.useGhCli', { enabled: false })
    assert.ok(obsolete.every((signal) => signal.aborted))
    const activeKey = repos.length > 1 ? otherWorkspaceKey : workspaceKey
    assert.deepEqual(await worker.request('audit.run', { workspaceKey: activeKey }), { started: false })
    finishReplacement()
    const after = await finished(worker)
    const mode = change === 'save token' ? 'token' : 'anonymous'
    assert.equal(after.report?.sources.github.auth, mode)
    assert.equal(after.report?.repository.visibility, 'public')
    finishObsolete()
    await nextTurn()
    const settled = await finished(worker)
    assert.equal(settled.reportId, after.reportId)
    assert.equal(settled.auth.mode, mode)
    assert.equal(settled.auth.problem, null)
    if (repos.length > 1) {
      changeFocus('fixture-ws')
      assert.equal((await finished(worker)).report?.sources.github.auth, mode)
    }
    assert.equal(
      seen.slice(requestsBeforeChange).filter(({ path }) => path === '/rate_limit').length,
      repos.length,
    )
    assert.ok(
      seen
        .slice(requestsBeforeChange)
        .every(({ auth, path }) => auth === (path.startsWith('/repos/acme/.github/') ? null : afterAuth)),
    )
    for (const { event, payload } of worker.posts.slice(postIndex)) {
      const state = payload as typeof after
      if (event === 'state.changed' && state.report) assert.equal(state.report.sources.github.auth, mode)
    }
    assert.doesNotMatch(JSON.stringify(host.data().storage), /ghp_valid_fixture_for_test|ghp_cli_fixture/)
  })
}

test('Markdown export rejects a changed workspace, target or report revision', async (t) => {
  const { worker, workspaceKey, changeFocus } = await setup(t)
  await worker.request('state.get', {})
  await worker.request('audit.run', { workspaceKey })
  const original = await finished(worker)
  assert.ok(original.reportId)
  const approval = { workspaceKey, reportId: original.reportId }
  const revised = await worker.request('exception.set', {
    workspaceKey,
    checkId: 'contrib.contributing',
    kind: 'wont_fix',
    note: 'We use external docs.',
  })
  assert.equal(revised.kind === 'repo' && revised.report?.generatedAt, original.report?.generatedAt)
  await assert.rejects(worker.request('report.markdown', approval), { code: 'conflict' })
  assert.ok(revised.kind === 'repo' && revised.reportId)
  const current = { workspaceKey, reportId: revised.reportId }
  assert.match((await worker.request('report.markdown', current)).markdown, /We use external docs/)
  changeFocus('missing-workspace')
  await assert.rejects(worker.request('report.markdown', current), { code: 'conflict' })
  changeFocus('fixture-ws')
  await worker.request('target.override', { workspaceKey, fullName: 'acme/other' })
  await assert.rejects(worker.request('report.markdown', current), { code: 'conflict' })
})

test('one preview can launch at most once and a moved workspace cannot launch', async (t) => {
  const { worker, host, workspaceKey, changeFocus } = await setup(t)
  await worker.request('state.get', {})
  await worker.request('audit.run', { workspaceKey })
  const complete = await finished(worker)
  assert.ok(complete.reportId)
  const report = await worker.request('report.markdown', { workspaceKey, reportId: complete.reportId })
  assert.match(report.markdown, /Open Source Health: Widget/)
  const preview = await worker.request('prompt.preview', {
    workspaceKey,
    checkIds: ['docs.readme'],
    place: 'workspace',
  })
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
  const blocked = await worker.request('prompt.preview', {
    workspaceKey,
    checkIds: ['docs.license-file'],
    place: 'workspace',
  })
  if (blocked.kind !== 'ready') assert.fail(blocked.reason)
  assert.match(blocked.startDisabledReason ?? '', /already running/)
  await assert.rejects(worker.request('agent.start', { workspaceKey, previewId: blocked.previewId }), {
    code: 'not_permitted',
  })
})

test('a single or grouped fix starts once in its own new worktree, even while a hand-off runs here', async (t) => {
  const { worker, host, workspaceKey } = await setup(t)
  await worker.request('state.get', {})
  await worker.request('audit.run', { workspaceKey })
  await finished(worker)
  const here = await worker.request('prompt.preview', {
    workspaceKey,
    checkIds: ['docs.readme'],
    place: 'workspace',
  })
  if (here.kind !== 'ready') assert.fail(here.reason)
  await worker.request('agent.start', { workspaceKey, previewId: here.previewId })

  const single = await worker.request('prompt.preview', {
    workspaceKey,
    checkIds: ['docs.readme'],
    place: 'worktree',
  })
  if (single.kind !== 'ready') assert.fail(single.reason)
  assert.equal(single.startDisabledReason, undefined)
  assert.equal(single.baseBranch, 'main')
  assert.match(single.prompt, /^Branch: the current branch$/m)
  const outcomes = await Promise.allSettled([
    worker.request('agent.start', { workspaceKey, previewId: single.previewId }),
    worker.request('agent.start', { workspaceKey, previewId: single.previewId }),
  ])
  const started = outcomes.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  assert.equal(started.length, 1)
  assert.equal(started[0]?.terminalId, 'fix-terminal')

  const group = await worker.request('prompt.preview', {
    workspaceKey,
    checkIds: ['docs.readme', 'docs.license-file'],
    place: 'worktree',
  })
  if (group.kind !== 'ready') assert.fail(group.reason)
  assert.deepEqual(group.checkIds, ['docs.readme', 'docs.license-file'])
  assert.match(group.prompt, /passes `docs\.readme` and `docs\.license-file`\.$/)
  await worker.request('agent.start', { workspaceKey, previewId: group.previewId })

  const created = host.callsOf('workspace.create') as { name: string }[]
  assert.deepEqual(
    created.map(({ name: _, ...call }) => call),
    [single.prompt, group.prompt].map((prompt) => ({
      projectId: 'fixture-project',
      hostId: 'local',
      baseBranch: 'main',
      agent: 'codex',
      prompt,
    })),
  )
  assert.match(created[0]?.name ?? '', /^oss-health-docs-readme-[0-9a-f]{6}$/)
  assert.equal(started[0]?.place === 'worktree' && started[0].worktreeName, created[0]?.name)
  assert.match(created[1]?.name ?? '', /^oss-health-2-fixes-[0-9a-f]{6}$/)
  assert.equal(host.callsOf('agent.launch').length, 1)
})

for (const [label, options] of [
  ['a workspace with no project', { projectId: null }],
  ['a folder in a folder project', { kind: 'folder', projectId: 'folder-project' }],
] as const) {
  test(`a worktree hand-off is disabled for ${label}`, async (t) => {
    const { worker, host, workspaceKey } = await setup(t, options)
    await worker.request('state.get', {})
    await worker.request('audit.run', { workspaceKey })
    await finished(worker)
    const preview = await worker.request('prompt.preview', {
      workspaceKey,
      checkIds: ['docs.readme'],
      place: 'worktree',
    })
    if (preview.kind !== 'ready') assert.fail(preview.reason)
    assert.match(preview.startDisabledReason ?? '', /no Git project/)
    await assert.rejects(worker.request('agent.start', { workspaceKey, previewId: preview.previewId }), {
      code: 'not_permitted',
    })
    assert.equal(host.callsOf('workspace.create').length, 0)
  })
}

test('a stale or empty selection is refused', async (t) => {
  const { worker, workspaceKey } = await setup(t)
  await worker.request('state.get', {})
  await worker.request('audit.run', { workspaceKey })
  await finished(worker)
  const stale = await worker.request('prompt.preview', {
    workspaceKey,
    checkIds: ['docs.readme', 'retired.check'],
    place: 'worktree',
  })
  assert.equal(stale.kind, 'refused')
  await assert.rejects(worker.request('prompt.preview', { workspaceKey, checkIds: [], place: 'worktree' }), {
    code: 'invalid_params',
  })
})

async function audited(t: TestContext, options: Parameters<typeof setup>[1] = {}) {
  const context = await setup(t, options)
  await context.worker.request('state.get', {})
  await context.worker.request('audit.run', { workspaceKey: context.workspaceKey })
  await finished(context.worker)
  const preview = async (checkId: string) => {
    const result = await context.worker.request('prompt.preview', {
      workspaceKey: context.workspaceKey,
      checkIds: [checkId],
      place: 'worktree',
    })
    if (result.kind !== 'ready') assert.fail(result.reason)
    return result
  }
  return { ...context, preview }
}

test('while Orca is still creating a worktree, even after the panel gave up, no second one starts', async (t) => {
  let called = false
  let storedWhileCreating: unknown
  const context = await audited(t, {
    // Orca waits for setup and the agent; this stands for a create that outlasts the panel's request.
    create: async () => {
      called = true
      // The reservation is stored too, so a worker that Orca stops while it waits still refuses.
      storedWhileCreating = context.host.data().storage[`worktree:${context.workspaceKey}`]
      await delay(200)
      return { workspaceId: 'fix-ws', terminalId: 'fix-terminal' }
    },
  })
  const { worker, host, workspaceKey, preview } = context
  const first = await preview('docs.readme')
  const pending = worker.request('agent.start', { workspaceKey, previewId: first.previewId })
  // Bounded wait for the worker to reach workspace.create; a new preview before then replaces the first.
  for (let attempt = 0; attempt < 100 && !called; attempt += 1) await nextTurn()
  assert.ok(called)
  const second = await preview('docs.license-file')
  assert.match(second.startDisabledReason ?? '', /still creating the worktree/)
  await assert.rejects(worker.request('agent.start', { workspaceKey, previewId: second.previewId }), {
    code: 'not_permitted',
  })
  assert.match(JSON.stringify(storedWhileCreating), /^\{"startedAt":\d+\}$/)
  await pending
  assert.equal(host.data().storage[`worktree:${workspaceKey}`], null)
  assert.equal((await preview('docs.license-file')).startDisabledReason, undefined)
  // The mock host records the params the worker sent, typed as unknown.
  const created = host.callsOf('workspace.create') as { name: string }[]
  assert.equal(created.length, 1)
  assert.deepEqual(
    worker.posts.filter(({ event }) => event === 'handoff.worktree').map(({ payload }) => payload),
    [{ workspaceKey, worktreeName: created[0]?.name, error: null }],
  )
})

for (const [label, startedAgo, disabled] of [
  ['a minute ago blocks another', 60_000, true],
  ['over ten minutes ago no longer blocks', 11 * 60_000, false],
] as const) {
  test(`a worktree start a stopped worker recorded ${label}`, async (t) => {
    const { preview } = await audited(t, { worktreeStartedAt: Date.parse(iso) - startedAgo })
    const ready = await preview('docs.readme')
    assert.equal(/still creating the worktree/.test(ready.startDisabledReason ?? ''), disabled)
  })
}

for (const [label, thrown, expected] of [
  [
    'an agent that failed after the worktree exists',
    hostError('action_failed', 'agent exited before it was ready; the workspace was created: ws-9'),
    /^Orca created the worktree oss-health-docs-readme-[0-9a-f]{6}, but the agent did not start/,
  ],
  [
    'Orca timing out itself',
    hostError('timeout', 'workspace.create timed out'),
    /^Orca did not finish creating the worktree oss-health-docs-readme-[0-9a-f]{6} in time/,
  ],
] as const) {
  test(`a failed worktree start (${label}) says what to do in Orca and needs a fresh preview`, async (t) => {
    const { worker, workspaceKey, preview } = await audited(t, {
      create: () => {
        throw thrown
      },
    })
    const ready = await preview('docs.readme')
    // Never `timeout`: the panel reads that as its own request timing out with Orca still working.
    await assert.rejects(worker.request('agent.start', { workspaceKey, previewId: ready.previewId }), {
      code: 'action_failed',
      message: expected,
    })
    const outcomes = worker.posts.filter(({ event }) => event === 'handoff.worktree')
    assert.equal(outcomes.length, 1)
    assert.match(JSON.stringify(outcomes[0]?.payload), new RegExp(`"error":"${expected.source.slice(1)}`))
    await assert.rejects(worker.request('agent.start', { workspaceKey, previewId: ready.previewId }), {
      code: 'conflict',
    })
    assert.equal((await preview('docs.readme')).startDisabledReason, undefined)
  })
}

test('an override to another repository disables a worktree start as well', async (t) => {
  const { worker, host, workspaceKey } = await setup(t, {
    remoteUrl: 'git@github.com:acme/widget.git',
    fetch: async (input) => {
      const { pathname } = new URL(String(input))
      if (pathname === '/repos/acme/other')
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
      if (pathname === '/repos/acme/other/git/trees/main')
        return Response.json({ tree: [{ path: 'index.js', type: 'blob' }], truncated: false })
      return new Response(null, { status: 404 })
    },
  })
  await worker.request('state.get', {})
  await worker.request('target.override', { workspaceKey, fullName: 'acme/other' })
  await worker.request('audit.run', { workspaceKey })
  await finished(worker)
  const preview = await worker.request('prompt.preview', {
    workspaceKey,
    checkIds: ['docs.readme'],
    place: 'worktree',
  })
  if (preview.kind !== 'ready') assert.fail(preview.reason)
  assert.match(preview.startDisabledReason ?? '', /different repository/)
  await assert.rejects(worker.request('agent.start', { workspaceKey, previewId: preview.previewId }), {
    code: 'not_permitted',
  })
  assert.equal(host.callsOf('workspace.create').length, 0)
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

test('an audit stored before history keeps its comparison and starts the history', async (t) => {
  const first = await setup(t)
  await first.worker.request('audit.run', { workspaceKey: first.workspaceKey })
  const { report } = await finished(first.worker)
  assert.ok(report)
  const previous = { ...report, generatedAt: '2026-05-20T12:00:00Z', score: { ...report.score, value: 12 } }
  const { worker, host, workspaceKey } = await setup(t, {
    stored: { savedAt: iso, latest: report, previous },
  })
  const migrated = await worker.request('state.get', {})
  assert.equal(migrated.kind === 'repo' && migrated.previous?.score, 12)
  assert.deepEqual(
    migrated.kind === 'repo' && migrated.history?.points.map(({ generatedAt }) => generatedAt),
    [previous.generatedAt, report.generatedAt],
  )
  await worker.request('audit.run', { workspaceKey })
  const next = await finished(worker)
  assert.equal(next.history?.points.length, 3)
  const saved = host.data().storage[`audit:${workspaceKey}`] as { history?: unknown[] } | undefined
  assert.equal(saved && 'previous' in saved, false)
  assert.equal(saved?.history?.length, 2)
})

test('a change of target repository starts a new history', async (t) => {
  const { worker, host, workspaceKey } = await setup(t, {
    remoteUrl: 'git@github.com:acme/widget.git',
    fetch: async () => new Response(null, { status: 404 }),
  })
  await worker.request('state.get', {})
  for (let audit = 0; audit < 2; audit += 1) {
    await worker.request('audit.run', { workspaceKey })
    await finished(worker)
  }
  const widget = await finished(worker)
  assert.equal(widget.history?.points.length, 2)
  await worker.request('target.override', { workspaceKey, fullName: 'acme/other' })
  await worker.request('audit.run', { workspaceKey })
  const other = await finished(worker)
  assert.equal(other.report?.repo?.fullName, 'acme/other')
  assert.equal(other.history?.points.length, 1)
  const saved = host.data().storage[`audit:${workspaceKey}`] as { history?: unknown[] } | undefined
  assert.deepEqual(saved?.history, [])
})

const scorecardOrigin = 'https://api.securityscorecards.dev'

/** What the fixture GitHub answers for acme/widget; tests change it between audits. */
interface FixtureGitHub {
  visibility: 'public' | 'private'
  /** api.github.com can't be reached. */
  offline?: boolean
  /** Scorecard answers with this status and no results; 200 with results by default. */
  scorecardStatus?: number
}

/** acme/widget on GitHub as `github` says, with Scorecard results for it. */
function scorecardFetch(github: FixtureGitHub) {
  const requests: { origin: string; path: string; method?: string; auth: string | null }[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    requests.push({
      origin: url.origin,
      path: url.pathname,
      method: init?.method,
      auth: new Headers(init?.headers).get('Authorization'),
    })
    if (url.origin === scorecardOrigin && github.scorecardStatus)
      return new Response(null, { status: github.scorecardStatus })
    if (url.origin === scorecardOrigin)
      return Response.json({
        date: '2026-05-25T01:39:13Z',
        repo: { name: 'github.com/acme/widget' },
        score: 7.1,
        checks: [{ name: 'Code-Review', score: 10, reason: 'all changesets reviewed' }],
      })
    if (github.offline) throw new TypeError('fetch failed')
    if (url.pathname === '/repos/acme/widget')
      return Response.json({
        visibility: github.visibility,
        default_branch: 'main',
        description: null,
        homepage: null,
        topics: [],
        archived: false,
        fork: false,
        has_issues: true,
        has_discussions: false,
      })
    return new Response(null, { status: 404 })
  }
  return { requests, fetch }
}

async function auditWithScorecard(
  t: TestContext,
  scorecard: boolean,
  github: FixtureGitHub | FixtureGitHub['visibility'],
  clock?: () => number,
) {
  const token = 'ghp_valid_fixture_for_test'
  const { requests, fetch } = scorecardFetch(typeof github === 'string' ? { visibility: github } : github)
  const { worker, host, workspaceKey, changeSetting } = await setup(t, {
    remoteUrl: 'git@github.com:acme/widget.git',
    token,
    scorecard,
    fetch,
    clock,
  })
  await worker.request('state.get', {})
  const audit = async () => {
    await worker.request('audit.run', { workspaceKey })
    const state = await finished(worker)
    assert.ok(state.reportId)
    const { markdown } = await worker.request('report.markdown', { workspaceKey, reportId: state.reportId })
    return { state, markdown }
  }
  return { ...(await audit()), audit, requests, token, worker, host, workspaceKey, changeSetting }
}

function scorecardSection(state: { report: AuditReport | null }) {
  return state.report?.besideScore?.find(({ id }) => id === 'openssf-scorecard')
}

test('OpenSSF Scorecard is never asked while the setting is off', async (t) => {
  const { state, markdown, requests } = await auditWithScorecard(t, false, 'public')
  assert.equal(state.scorecard, false)
  assert.ok(requests.length > 0)
  assert.deepEqual([...new Set(requests.map(({ origin }) => origin))], ['https://api.github.com'])
  assert.equal(
    state.report?.besideScore?.some(({ id }) => id === 'openssf-scorecard'),
    false,
  )
  assert.doesNotMatch(markdown, /OpenSSF Scorecard/)
})

test('with the setting on, a public repository gets one credential-free Scorecard GET, shown apart', async (t) => {
  const off = await auditWithScorecard(t, false, 'public')
  const { state, markdown, requests, token } = await auditWithScorecard(t, true, 'public')
  assert.equal(state.scorecard, true)
  assert.deepEqual([...new Set(requests.map(({ origin }) => origin))].sort(), [
    'https://api.github.com',
    scorecardOrigin,
  ])
  assert.deepEqual(
    requests.filter(({ origin }) => origin === scorecardOrigin),
    [{ origin: scorecardOrigin, path: '/projects/github.com/acme/widget', method: 'GET', auth: null }],
  )
  assert.ok(
    requests.some(({ auth }) => auth === `Bearer ${token}`),
    'GitHub still gets the token',
  )
  const section = state.report?.besideScore?.find(({ id }) => id === 'openssf-scorecard')
  assert.deepEqual(section?.score, { value: 7.1, outOf: 10 })
  assert.equal(section?.source.ranAt, '2026-05-25T01:39:13.000Z')
  assert.match(markdown, /### OpenSSF Scorecard[\s\S]*Score 7\.1 of 10\.[\s\S]*Code-Review/)
  const { score, results, recommendations, rulesetVersion } = state.report ?? {}
  assert.deepEqual(
    { score, results, recommendations, rulesetVersion },
    {
      score: off.state.report?.score,
      results: off.state.report?.results,
      recommendations: off.state.report?.recommendations,
      rulesetVersion: off.state.report?.rulesetVersion,
    },
  )
})

test('with the setting on, a private repository sends nothing to Scorecard', async (t) => {
  const { state, requests } = await auditWithScorecard(t, true, 'private')
  assert.ok(requests.every(({ origin }) => origin === 'https://api.github.com'))
  const section = state.report?.besideScore?.find(({ id }) => id === 'openssf-scorecard')
  assert.equal(section?.source.available, false)
  assert.match(section?.source.message ?? '', /public repositories only/)
})

test('a stored "public" reused while GitHub is unreachable never names the repository to Scorecard', async (t) => {
  let time = Date.parse(iso)
  const github: FixtureGitHub = { visibility: 'public' }
  const { requests, audit } = await auditWithScorecard(t, true, github, () => time)
  const scorecardRequests = () => requests.filter(({ origin }) => origin === scorecardOrigin).length
  assert.equal(scorecardRequests(), 1)
  // A month later the repository may have gone private, and GitHub can't be asked.
  time += 30 * 24 * 60 * 60 * 1000
  github.offline = true
  const { state, markdown } = await audit()
  assert.equal(state.report?.repository.visibility, 'public', 'the stored GitHub answer was reused')
  assert.equal(scorecardRequests(), 1)
  assert.equal(scorecardSection(state)?.source.available, false)
  assert.match(scorecardSection(state)?.source.message ?? '', /came from the cache, not this audit/)
  assert.doesNotMatch(markdown, /Score 7\.1/)
})

test('a stored "public" dated after the audit began (the clock went back) never names the repository to Scorecard', async (t) => {
  let time = Date.parse('2026-06-02T12:00:00Z')
  // Scorecard fails the first time, so no stored Scorecard answer hides a second request.
  const github: FixtureGitHub = { visibility: 'public', scorecardStatus: 503 }
  const { requests, audit } = await auditWithScorecard(t, true, github, () => time)
  const scorecardRequests = () => requests.filter(({ origin }) => origin === scorecardOrigin).length
  assert.equal(scorecardRequests(), 1)
  time = Date.parse('2026-06-01T12:30:00Z')
  github.offline = true
  const { state } = await audit()
  assert.equal(state.report?.sources.github.cachedAt, '2026-06-02T12:00:00.000Z')
  assert.equal(scorecardRequests(), 1)
  assert.match(scorecardSection(state)?.source.message ?? '', /came from the cache, not this audit/)
})

test('with GitHub’s "public" reused, Scorecard results stored in the last day still show, dated, with no request', async (t) => {
  let time = Date.parse(iso)
  const github: FixtureGitHub = { visibility: 'public' }
  const { requests, audit } = await auditWithScorecard(t, true, github, () => time)
  time += 60 * 60 * 1000
  github.offline = true
  const { state, markdown } = await audit()
  assert.equal(requests.filter(({ origin }) => origin === scorecardOrigin).length, 1)
  const section = scorecardSection(state)
  assert.deepEqual(section?.score, { value: 7.1, outOf: 10 })
  assert.equal(section?.source.cachedAt, new Date(Date.parse(iso)).toISOString())
  assert.match(markdown, /read 2026-06-01 12:00 UTC from the cache/)
})

test('with GitHub unreachable and nothing stored, Scorecard is not asked', async (t) => {
  const { state, requests } = await auditWithScorecard(t, true, { visibility: 'public', offline: true })
  assert.ok(requests.every(({ origin }) => origin === 'https://api.github.com'))
  assert.match(scorecardSection(state)?.source.message ?? '', /could not confirm/)
})

test('turning the setting off hides a stored Scorecard section from the panel at once, and from the export', async (t) => {
  const { state, markdown, host, worker, workspaceKey, changeSetting } = await auditWithScorecard(
    t,
    true,
    'public',
  )
  assert.ok(scorecardSection(state))
  assert.match(markdown, /OpenSSF Scorecard/)
  const before = worker.posts.length
  await changeSetting('scorecard', false)
  for (let attempt = 0; attempt < 50 && worker.posts.length === before; attempt += 1) await delay(10)
  const pushed = worker.posts.slice(before).findLast(({ event }) => event === 'state.changed')
  assert.ok(pushed, 'the open panel hears the change without asking')
  const panel = pushed.payload as Extract<PanelState, { kind: 'repo' }>
  assert.equal(panel.scorecard, false)
  assert.equal(scorecardSection(panel), undefined)
  const hidden = await worker.request('state.get', {})
  assert.ok(hidden.kind === 'repo' && hidden.report && hidden.reportId)
  assert.equal(scorecardSection(hidden), undefined)
  const { markdown: exported } = await worker.request('report.markdown', {
    workspaceKey,
    reportId: hidden.reportId,
  })
  assert.doesNotMatch(exported, /OpenSSF Scorecard/)
  assert.match(JSON.stringify(host.data().storage[`audit:${workspaceKey}`]), /openssf-scorecard/)
})

/**
 * An audit with a credential whose engagement reads wait: the nth request for contributor statistics
 * waits until `release(n)`. The project's lib target predates Promise.withResolvers.
 */
async function heldEngagement(t: TestContext) {
  const { fetch: github } = scorecardFetch({ visibility: 'public' })
  const releases: (() => void)[] = []
  const gates: Promise<void>[] = []
  for (let index = 0; index < 3; index += 1)
    gates.push(
      new Promise<void>((resolve) => {
        releases.push(resolve)
      }),
    )
  let asked = 0
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (new URL(String(input)).pathname === '/repos/acme/widget/stats/contributors') {
      asked += 1
      await gates[asked - 1]
    }
    return github(input, init)
  }
  const { worker, workspaceKey } = await setup(t, {
    remoteUrl: 'git@github.com:acme/widget.git',
    token: 'ghp_valid_fixture_for_test',
    fetch,
  })
  await worker.request('state.get', {})
  /** The panel's state once the nth engagement read has started. */
  const reading = async (count: number) => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const state = await worker.request('state.get', {})
      if (asked >= count && state.kind === 'repo' && state.report && state.running) return state
      await delay(10)
    }
    assert.fail('The engagement read did not start')
  }
  return { worker, workspaceKey, reading, release: (count: number) => releases[count - 1]?.() }
}

const signalIds = (state: PanelState) =>
  state.kind === 'repo' && state.report && Array.isArray(state.report.signals)
    ? state.report.signals.map(({ id }) => id)
    : []
const statusOf = (state: PanelState, id: string) =>
  state.kind === 'repo' ? state.report?.results.find((result) => result.id === id)?.status : undefined

test('with a credential, the score is saved and shown before the engagement signals are read', async (t) => {
  const { worker, workspaceKey, reading, release } = await heldEngagement(t)
  await worker.request('audit.run', { workspaceKey })
  const waiting = await reading(1)
  assert.ok(waiting.kind === 'repo' && waiting.report?.score)
  assert.equal(waiting.progress?.step, 'Reading community engagement')
  assert.ok(!signalIds(waiting).includes('time-to-first-response'))
  release(1)
  const done = await finished(worker)
  assert.ok(signalIds(done).includes('time-to-first-response'))
  assert.deepEqual(done.report?.score, waiting.report?.score)
})

test('an exception set or cleared while the engagement signals are read is kept', async (t) => {
  const { worker, workspaceKey, reading, release } = await heldEngagement(t)
  const checkId = 'contrib.contributing'
  await worker.request('audit.run', { workspaceKey })
  assert.equal(statusOf(await reading(1), checkId), 'fail')
  const note = {
    workspaceKey,
    checkId,
    kind: 'not_applicable' as const,
    note: 'Contributions go through the mailing list.',
  }
  assert.equal(statusOf(await worker.request('exception.set', note), checkId), 'ignored')
  release(1)
  const set = await finished(worker)
  assert.equal(statusOf(set, checkId), 'ignored')
  assert.ok(set.kind === 'repo' && set.exceptions.some((exception) => exception.checkId === checkId))
  assert.ok(signalIds(set).includes('time-to-first-response'))

  await worker.request('audit.run', { workspaceKey })
  assert.equal(statusOf(await reading(2), checkId), 'ignored')
  await worker.request('exception.clear', { workspaceKey, checkId })
  release(2)
  const cleared = await finished(worker)
  assert.equal(statusOf(cleared, checkId), 'fail')
  assert.ok(signalIds(cleared).includes('time-to-first-response'))
})

test('an audit replaced while its engagement signals are read never writes them over the new one', async (t) => {
  const { worker, workspaceKey, reading, release } = await heldEngagement(t)
  await worker.request('audit.run', { workspaceKey })
  await reading(1)
  // Changing the credential cancels the audit and starts another.
  await worker.request('auth.saveToken', { token: 'ghp_other_valid_fixture' })
  await reading(2)
  release(1)
  await delay(20)
  const replaced = await worker.request('state.get', {})
  assert.ok(replaced.kind === 'repo' && replaced.running)
  assert.ok(!signalIds(replaced).includes('time-to-first-response'))
  release(2)
  assert.ok(signalIds(await finished(worker)).includes('time-to-first-response'))
})
