import { randomUUID } from 'node:crypto'
import type { HostErrorCode, OrcaWorkerApi } from 'orca/worker'
import { buildReport } from '../core/audit.ts'
import { checks } from '../core/checks/index.ts'
import { redactSecrets } from '../core/redaction.ts'
import { rescore } from '../core/ruleset.ts'
import { type EvaluatedCheck, runChecks } from '../core/runner.ts'
import { prioritise, scoreResults } from '../core/scoring.ts'
import type {
  AuditReport,
  CheckException,
  Fact,
  GitHubEvidence,
  RepoRef,
  RepoSnapshot,
} from '../core/types.ts'
import { ghCliToken, hasGhCli, resolveAuth } from '../github/auth.ts'
import { createClient } from '../github/client.ts'
import { collectGitHubEvidence } from '../github/evidence.ts'
import type { GitReader } from '../local/git.ts'
import { parseRepoRef } from '../local/remotes.ts'
import { collectWorktree } from '../local/worktree.ts'
import { reportFilename, toMarkdown } from '../report/markdown.ts'
import { buildPrompt, PromptError } from '../report/prompt.ts'
import type {
  AuditProgress,
  AuditTarget,
  AuthStatus,
  PanelState,
  PreviousAudit,
  PromptPreview,
  WorkspaceRequest,
} from './protocol.ts'
import { AuditStore, type Preferences, type StoredAudit } from './storage.ts'
import { preferenceKey, resolveWorkspace, sameRepo, selectTarget, type Workspace } from './workspace.ts'

const recentMs = 10 * 60 * 1000
const saveError = 'Could not save this audit. It may be lost when Orca restarts.'
const githubToken = 'githubToken'
const noGithub: Fact<never> = {
  ok: false,
  reason: 'not_github',
  message: 'This repository is not on GitHub.',
}
const pending: Fact<never> = { ok: false, reason: 'error', message: 'Waiting for GitHub evidence.' }
const remoteFiles: Fact<never> = {
  ok: false,
  reason: 'remote_workspace',
  message: 'Files are on another machine.',
}
const definitions = new Map(checks.map((check) => [check.id, check]))

interface Selection {
  workspace: Workspace
  target: AuditTarget
  base: RepoRef | null
  basePrefs: Preferences
  prefs: Preferences
}

interface Job {
  repo: RepoRef | null
  progress: AuditProgress
}

type ReadyPreview = Extract<PromptPreview, { kind: 'ready' }>
interface Preview {
  panel: string
  workspaceId: string
  repo: RepoRef | null
  audit: AuditReport
  ready: ReadyPreview
}

interface WorkerOptions {
  git?: GitReader
  fetch?: typeof fetch
  now?: () => number
  cliToken?: () => Promise<string | null>
  cliAvailable?: () => Promise<boolean>
}

function refuse(code: HostErrorCode, message: string): never {
  throw Object.assign(new Error(message), { code })
}

function noEvidence(fact: Fact<never>, auth: AuthStatus['mode'] = 'anonymous'): GitHubEvidence {
  return {
    auth,
    repo: fact,
    defaultBranch: fact,
    latestRelease: fact,
    privateVulnerabilityReporting: fact,
    goodFirstIssues: fact,
    rateLimit: null,
  }
}

function previousAudit(latest: AuditReport, previous: AuditReport | null): PreviousAudit | null {
  if (!previous) return null
  const rulesChanged = latest.rulesetVersion !== previous.rulesetVersion
  return {
    generatedAt: previous.generatedAt,
    score: previous.score.value,
    rulesChanged,
    comparableScore: rulesChanged
      ? rescore(previous.results, checks, { empty: previous.repository.empty })
      : null,
  }
}

function applyExceptions(report: AuditReport, exceptions: CheckException[]): AuditReport {
  const byId = new Map(exceptions.map((exception) => [exception.checkId, exception]))
  const evaluated: EvaluatedCheck[] = report.results.map(
    ({ gain: _, underlying, exception: _old, ...result }) => {
      const status =
        result.status === 'ignored'
          ? (underlying ?? (result.reason ? 'not_verified' : 'error'))
          : result.status
      const exception = byId.get(result.id)
      if (!exception || status === 'not_applicable' || result.impact === 'critical')
        return { ...result, status }
      const earned = status === 'pass' || status === 'fail' || status === 'warn'
      return { ...result, status: 'ignored', exception, ...(earned ? { underlying: status } : {}) }
    },
  )
  const scored = scoreResults(evaluated, { empty: report.repository.empty })
  return { ...report, ...scored, recommendations: prioritise(scored.results, checks, report.repo) }
}

export function registerAuditWorker(orca: OrcaWorkerApi, options: WorkerOptions = {}): void {
  const now = options.now ?? Date.now
  const storage = new AuditStore(orca.storage)
  const memory = new Map<string, StoredAudit>()
  const preferences = new Map<string, Preferences>()
  const jobs = new Map<string, Job>()
  const failures = new Map<string, string>()
  const unsaved = new Set<string>()
  const panelFocus = new Map<string, string | null>()
  const previews = new Map<string, Preview>()
  const starting = new Set<string>()
  let focusedKey: string | null = null
  let auth: AuthStatus = {
    mode: 'anonymous',
    ghCliEnabled: false,
    tokenSaved: false,
    canSaveToken: false,
    problem: null,
  }

  async function refreshAuth(): Promise<AuthStatus> {
    const [pref, token, protection] = await Promise.all([
      storage.read<{ ghCli: boolean }>('auth'),
      orca.secrets.get(githubToken).catch(() => null),
      orca.host.call('secrets.protection').catch(() => ({ status: 'unavailable' as const })),
    ])
    const ghCliEnabled = pref?.ghCli === true
    auth = {
      mode: token ? 'token' : ghCliEnabled && auth.mode === 'gh-cli' ? 'gh-cli' : 'anonymous',
      ghCliEnabled,
      tokenSaved: Boolean(token),
      canSaveToken: protection.status === 'os-keyring',
      problem: auth.problem,
    }
    return auth
  }

  async function prefs(key: string): Promise<Preferences> {
    return preferences.get(key) ?? (await storage.read<Preferences>(key)) ?? { exceptions: [] }
  }

  async function setPrefs(key: string, value: Preferences, workspace: string): Promise<void> {
    preferences.set(key, value)
    try {
      await storage.save(key, value)
    } catch {
      unsaved.add(workspace)
    }
  }

  async function selection(workspace: Workspace): Promise<Selection> {
    const override = await storage.read<string>(`target:${workspace.info.key}`)
    const base = (override && parseRepoRef(override)) || workspace.detected
    const baseKey = preferenceKey(base, workspace.info.key)
    const basePrefs = await prefs(baseKey)
    const target = selectTarget(workspace, override, basePrefs)
    const key = preferenceKey(target.repo, workspace.info.key)
    return { workspace, target, base, basePrefs, prefs: key === baseKey ? basePrefs : await prefs(key) }
  }

  async function stored(key: string): Promise<StoredAudit | null> {
    return memory.get(key) ?? storage.read<StoredAudit>(`audit:${key}`)
  }

  async function saveAudit(key: string, record: StoredAudit): Promise<void> {
    memory.set(key, record)
    try {
      await storage.save(`audit:${key}`, record)
    } catch {
      unsaved.add(key)
    }
  }

  async function state(sel: Selection): Promise<PanelState> {
    const { workspace, target } = sel
    const key = workspace.info.key
    if (!workspace.root && !workspace.info.remote) return { kind: 'not-git', workspace: workspace.info }
    if (workspace.info.remote && !target.repo) return { kind: 'needs-target', workspace: workspace.info }
    const record = await stored(key)
    const report = record?.latest && sameRepo(record.latest.repo, target.repo) ? record.latest : null
    const active = jobs.get(key)
    const progress = active && sameRepo(active.repo, target.repo) ? active.progress : null
    return {
      kind: 'repo',
      workspace: workspace.info,
      target,
      report,
      previous: report ? previousAudit(report, record?.previous ?? null) : null,
      exceptions: sel.prefs.exceptions,
      running: Boolean(progress),
      progress,
      error: failures.get(key) ?? null,
      saveError: unsaved.has(key) ? saveError : null,
      auth,
    }
  }

  async function focused(): Promise<Selection | null> {
    const workspace = await resolveWorkspace(orca, options.git)
    focusedKey = workspace?.info.key ?? null
    return workspace ? selection(workspace) : null
  }

  async function guarded({ workspaceKey }: WorkspaceRequest): Promise<Selection> {
    const active = await focused()
    if (!active || active.workspace.info.key !== workspaceKey)
      refuse('conflict', 'The focused workspace changed.')
    return active
  }

  async function postState(sel: Selection): Promise<void> {
    if (sel.workspace.info.key === focusedKey) {
      const value = await state(sel)
      if (sel.workspace.info.key === focusedKey) orca.panels.post('state.changed', value)
    }
  }

  function update(job: Job, step: string, results: EvaluatedCheck[] = []): void {
    job.progress = { ...job.progress, step, done: results.length, results }
    if (jobs.get(job.progress.workspaceKey) === job && focusedKey === job.progress.workspaceKey) {
      orca.panels.post('audit.progress', job.progress)
    }
  }

  async function audit(sel: Selection, job: Job, force: boolean): Promise<void> {
    const { workspace, target } = sel
    const key = workspace.info.key
    const collectedAt = new Date(now())
    try {
      await postState(sel)
      const treeOnly =
        workspace.info.remote ||
        target.fork?.choice === 'parent' ||
        (workspace.detected !== null && !sameRepo(workspace.detected, target.repo))
      const worktree =
        workspace.root && !treeOnly
          ? await collectWorktree(workspace.root, { git: options.git })
          : remoteFiles
      const waiting = target.repo ? pending : noGithub
      const base = { repo: target.repo, collectedAt: collectedAt.toISOString(), worktree }
      const provisional: RepoSnapshot = {
        ...base,
        fileSource: 'worktree',
        github: noEvidence(waiting, auth.mode),
        ownerDefaults: waiting,
      }
      if (jobs.get(key) !== job) return
      const first = treeOnly
        ? []
        : runChecks(checks, provisional, { now: collectedAt, exceptions: sel.prefs.exceptions }).filter(
            ({ status }) => status === 'pass' || status === 'warn' || status === 'fail',
          )
      update(job, target.repo ? 'Checking GitHub' : 'Scoring local evidence', first)
      let snapshot: RepoSnapshot = provisional
      if (target.repo) {
        const token = await orca.secrets.get(githubToken).catch(() => null)
        const credential = resolveAuth({
          savedToken: token,
          useGhCli: auth.ghCliEnabled,
          cliToken: !token && auth.ghCliEnabled ? await (options.cliToken ?? ghCliToken)() : null,
        })
        const client = createClient({
          ...(credential.mode === 'anonymous' ? {} : { auth: credential.mode, token: credential.token }),
          fetch: options.fetch,
          now,
          cache: storage.githubCache(target.repo.fullName, () => unsaved.add(key)),
        })
        const collected = await collectGitHubEvidence(client, target.repo, { needRepoTree: treeOnly, force })
        if (jobs.get(key) !== job) return
        const details = collected.github.repo
        if (sameRepo(sel.base, target.repo) && details.ok) {
          const parent = details.value.fork ? (details.value.parent ?? undefined) : undefined
          if (sel.basePrefs.forkParent !== parent) {
            const baseKey = preferenceKey(sel.base, key)
            const { forkParent: _parent, forkChoice: _choice, ...other } = await prefs(baseKey)
            await setPrefs(baseKey, { ...other, ...(parent ? { forkParent: parent } : {}) }, key)
          }
        }
        auth = {
          ...auth,
          mode: credential.mode,
          problem:
            credential.problem ??
            (!details.ok &&
            credential.mode !== 'anonymous' &&
            (details.reason === 'forbidden' || details.reason === 'not_found')
              ? details.message
              : null),
        }
        const facts = { ...base, github: collected.github, ownerDefaults: collected.ownerDefaults }
        snapshot = treeOnly
          ? { ...facts, fileSource: 'repo-tree', repoTree: collected.repoTree ?? remoteFiles }
          : { ...facts, fileSource: 'worktree' }
      }
      if (jobs.get(key) !== job) return
      const current = await stored(key)
      const exceptions = (await prefs(preferenceKey(target.repo, key))).exceptions
      const latest = buildReport(checks, snapshot, { now: collectedAt, exceptions })
      const previous = current?.latest && sameRepo(current.latest.repo, target.repo) ? current.latest : null
      if (jobs.get(key) !== job) return
      update(
        job,
        'Finishing audit',
        latest.results.map(({ gain: _, ...result }) => result),
      )
      await saveAudit(key, {
        latest,
        previous,
        savedAt: new Date(now()).toISOString(),
        ...(current?.handoff ? { handoff: current.handoff } : {}),
      })
      failures.delete(key)
    } catch {
      if (jobs.get(key) === job) {
        failures.set(key, 'The audit could not finish. Try Re-audit to collect the evidence again.')
      }
    } finally {
      if (jobs.get(key) === job) {
        jobs.delete(key)
        await postState(await selection(workspace)).catch(() => {})
      }
    }
  }

  function start(sel: Selection, force: boolean): boolean {
    const { workspace, target } = sel
    const key = workspace.info.key
    if ((!workspace.root && (!workspace.info.remote || !target.repo)) || jobs.has(key)) return false
    const job = {
      repo: target.repo,
      progress: { workspaceKey: key, step: 'Reading repository', done: 0, total: checks.length, results: [] },
    }
    jobs.set(key, job)
    unsaved.delete(key)
    failures.delete(key)
    previews.delete(key)
    void audit(sel, job, force)
    return true
  }

  async function setException(
    sel: Selection,
    id: string,
    exception: CheckException | null,
  ): Promise<PanelState> {
    const check = definitions.get(id)
    if (!check || check.impact === 'critical') refuse('invalid_params', 'This check cannot be excluded.')
    const key = sel.workspace.info.key
    previews.delete(key)
    const exceptions = sel.prefs.exceptions.filter(({ checkId }) => checkId !== id)
    if (exception) exceptions.push(exception)
    const next = { ...sel, prefs: { ...sel.prefs, exceptions } }
    await setPrefs(preferenceKey(sel.target.repo, key), next.prefs, key)
    const record = await stored(key)
    if (record && sameRepo(record.latest.repo, sel.target.repo)) {
      await saveAudit(key, { ...record, latest: applyExceptions(record.latest, exceptions) })
    }
    return state(next)
  }

  async function changedTarget(sel: Selection): Promise<PanelState> {
    const next = await selection(sel.workspace)
    const key = next.workspace.info.key
    if (!sameRepo(sel.target.repo, next.target.repo)) {
      jobs.delete(key)
      previews.delete(key)
      failures.delete(key)
      if ((await orca.settings.get('autoAudit')) !== false) start(next, false)
    }
    return state(next)
  }

  // A just-launched agent can take a moment to appear in agents.list. Keep the reservation through that window.
  async function agentBusy(sel: Selection, record: StoredAudit): Promise<boolean> {
    if (starting.has(sel.workspace.info.key)) return true
    if (!record.handoff) return false
    const { agents } = await orca.host.call(
      'agents.list',
      orca.api.minor >= 10 ? { workspaceId: sel.workspace.id } : undefined,
    )
    const agent = agents.find(({ terminalId }) => terminalId === record.handoff?.terminalId)
    return agent ? agent.state !== 'done' : now() - record.handoff.startedAt < 10_000
  }

  orca.panels.handle('state.get', async (_, { panel }): Promise<PanelState> => {
    const sel = await focused()
    const key = sel?.workspace.info.key ?? null
    const previousKey = panelFocus.get(panel.id)
    if (panelFocus.size >= 64 && previousKey === undefined) {
      const first = panelFocus.keys().next().value
      if (first) panelFocus.delete(first)
    }
    panelFocus.set(panel.id, key)
    if (!sel) return { kind: 'no-workspace' }
    await refreshAuth()
    if ((await orca.settings.get('autoAudit')) !== false && previousKey !== key) {
      const record = key ? await stored(key) : null
      const matching = record && sameRepo(record.latest.repo, sel.target.repo)
      if (
        previousKey !== undefined ||
        !matching ||
        now() - Date.parse(record.latest.generatedAt) > recentMs
      ) {
        start(sel, false)
      }
    }
    return state(sel)
  })
  orca.panels.handle('audit.run', async (input) => ({ started: start(await guarded(input), true) }))
  orca.panels.handle('target.override', async (input) => {
    const sel = await guarded(input)
    const name = input.fullName
    if (name !== null && (typeof name !== 'string' || !parseRepoRef(name))) {
      refuse('invalid_params', 'Enter a GitHub repository as owner/name.')
    }
    await storage.save(`target:${sel.workspace.info.key}`, name)
    return changedTarget(sel)
  })
  orca.panels.handle('target.fork', async (input) => {
    const sel = await guarded(input)
    if (!sel.target.fork || (input.choice !== 'fork' && input.choice !== 'parent')) {
      refuse('invalid_params', 'No fork choice is available for this repository.')
    }
    const key = sel.workspace.info.key
    await setPrefs(preferenceKey(sel.base, key), { ...sel.basePrefs, forkChoice: input.choice }, key)
    return changedTarget(sel)
  })
  orca.panels.handle('exception.set', async (input) => {
    const sel = await guarded(input)
    if (
      (input.kind !== 'not_applicable' && input.kind !== 'wont_fix') ||
      typeof input.note !== 'string' ||
      !input.note.trim() ||
      input.note.length > 300
    ) {
      refuse('invalid_params', 'Choose a reason and enter a note of up to 300 characters.')
    }
    return setException(sel, input.checkId, {
      checkId: input.checkId,
      kind: input.kind,
      note: redactSecrets(input.note.trim()),
      createdAt: new Date(now()).toISOString(),
    })
  })
  orca.panels.handle('exception.clear', async (input) =>
    setException(await guarded(input), input.checkId, null),
  )
  orca.panels.handle('auth.checkGhCli', async () => ({
    available: await (options.cliAvailable ?? hasGhCli)(),
  }))
  orca.panels.handle('auth.saveToken', async ({ token }) => {
    await refreshAuth()
    if (!auth.canSaveToken) refuse('not_permitted', 'Orca cannot use the OS keyring to protect this token.')
    if (typeof token !== 'string' || !/^(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{10,200}$/.test(token.trim())) {
      refuse('invalid_params', 'Enter a GitHub personal access token.')
    }
    await orca.secrets.set(githubToken, token.trim())
    auth = { ...auth, problem: null }
    return refreshAuth()
  })
  orca.panels.handle('auth.clearToken', async () => {
    await orca.secrets.delete(githubToken)
    auth = { ...auth, problem: null }
    return refreshAuth()
  })
  orca.panels.handle('auth.useGhCli', async ({ enabled }) => {
    if (typeof enabled !== 'boolean') refuse('invalid_params', 'Choose whether to use your GitHub CLI login.')
    await storage.save('auth', { ghCli: enabled })
    auth = { ...auth, problem: null }
    return refreshAuth()
  })
  orca.panels.handle('report.markdown', async (input) => {
    const sel = await guarded(input)
    const record = await stored(sel.workspace.info.key)
    if (!record || !sameRepo(record.latest.repo, sel.target.repo))
      refuse('conflict', 'Run an audit before exporting its report.')
    const { name } = sel.workspace.info
    return {
      markdown: toMarkdown(record.latest, {
        workspaceName: name,
        previous: previousAudit(record.latest, record.previous),
      }),
      suggestedName: reportFilename(record.latest, name),
    }
  })
  orca.panels.handle('prompt.preview', async (input, { panel }): Promise<PromptPreview> => {
    const sel = await guarded(input)
    const key = sel.workspace.info.key
    const record = await stored(key)
    const check = definitions.get(input.checkId)
    const result = record?.latest.results.find(({ id }) => id === input.checkId)
    previews.delete(key)
    if (!record || !sameRepo(record.latest.repo, sel.target.repo) || !check || !result) {
      return {
        kind: 'refused',
        checkId: input.checkId,
        reason: 'This recommendation is not in the current audit.',
      }
    }
    let prompt: string
    try {
      prompt = buildPrompt(check, result, { repo: sel.target.repo, branch: sel.workspace.info.branch }).prompt
    } catch (error) {
      return {
        kind: 'refused',
        checkId: input.checkId,
        reason: error instanceof PromptError ? error.message : 'Could not prepare this recommendation.',
      }
    }
    const chosen = await orca.settings.get('agent')
    const agent = typeof chosen === 'string' ? chosen : 'claude'
    const startDisabledReason =
      sel.target.fork?.choice === 'parent' ||
      (sel.workspace.detected && !sameRepo(sel.workspace.detected, sel.target.repo))
        ? 'This audit uses a different repository from the current worktree. Copy the prompt to use it there.'
        : (await agentBusy(sel, record))
          ? 'A hand-off is already running in this workspace.'
          : undefined
    const ready: ReadyPreview = {
      kind: 'ready',
      previewId: randomUUID(),
      checkId: check.id,
      prompt,
      length: prompt.length,
      agent,
      workspaceName: sel.workspace.info.name,
      ...(startDisabledReason ? { startDisabledReason } : {}),
    }
    previews.set(key, {
      panel: panel.id,
      workspaceId: sel.workspace.id,
      repo: sel.target.repo,
      audit: record.latest,
      ready,
    })
    return ready
  })
  orca.panels.handle('agent.start', async (input, { panel }) => {
    const sel = await guarded(input)
    const key = sel.workspace.info.key
    const record = await stored(key)
    const preview = previews.get(key)
    if (
      !record ||
      !preview ||
      preview.ready.previewId !== input.previewId ||
      preview.panel !== panel.id ||
      preview.workspaceId !== sel.workspace.id ||
      !sameRepo(preview.repo, sel.target.repo) ||
      preview.audit.generatedAt !== record.latest.generatedAt ||
      preview.audit.rulesetVersion !== record.latest.rulesetVersion
    ) {
      refuse('conflict', 'Preview this recommendation again before starting an agent.')
    }
    if (preview.ready.startDisabledReason) refuse('not_permitted', preview.ready.startDisabledReason)
    if ((await agentBusy(sel, record)) || starting.has(key) || previews.get(key) !== preview) {
      refuse('conflict', 'A hand-off is already running or the preview has changed.')
    }
    previews.delete(key)
    starting.add(key)
    try {
      const response = await orca.host.call('agent.launch', {
        workspaceId: sel.workspace.id,
        agent: preview.ready.agent,
        prompt: preview.ready.prompt,
      })
      const current = (await stored(key)) ?? record
      await saveAudit(key, { ...current, handoff: { terminalId: response.terminalId, startedAt: now() } })
      return response
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error
          ? (error.code as HostErrorCode)
          : 'action_failed'
      refuse(code, error instanceof Error ? redactSecrets(error.message) : 'The coding agent did not start.')
    } finally {
      starting.delete(key)
    }
  })
}
