import { createHash, randomUUID } from 'node:crypto'
import type { HostErrorCode, OrcaWorkerApi } from 'orca/worker'
import { buildReport } from '../core/audit.ts'
import { checks } from '../core/checks/index.ts'
import { redactSecrets } from '../core/redaction.ts'
import { type EvaluatedCheck, runChecks } from '../core/runner.ts'
import { scorecardSectionId } from '../core/scorecard.ts'
import { prioritise, scoreResults } from '../core/scoring.ts'
import { collectSignals } from '../core/signals.ts'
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
import { readScorecard } from '../github/scorecard.ts'
import type { GitReader } from '../local/git.ts'
import { parseRepoRef } from '../local/remotes.ts'
import { collectWorktree } from '../local/worktree.ts'
import { reportFilename, toMarkdown } from '../report/markdown.ts'
import { buildPrompt, PromptError, type PromptFix, safeBranch } from '../report/prompt.ts'
import { auditHistory, previousAudit } from './history.ts'
import type {
  AuditProgress,
  AuditTarget,
  AuthStatus,
  PanelState,
  PromptPreview,
  WorkspaceRequest,
} from './protocol.ts'
import {
  AuditStore,
  appendHistory,
  type LegacyStoredAudit,
  migrateAudit,
  type Preferences,
  type StoredAudit,
  summarise,
} from './storage.ts'
import { preferenceKey, resolveWorkspace, sameRepo, selectTarget, type Workspace } from './workspace.ts'

const recentMs = 10 * 60 * 1000
/** How long a new-worktree start recorded in storage blocks another, after the worker restarted. */
const worktreeReservationMs = 10 * 60 * 1000
const saveError = 'Could not save this audit. It may be lost when Orca restarts.'
/** The opt-in setting for OpenSSF Scorecard results; off by default (orca-plugin.json). */
const scorecardSetting = 'scorecard'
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
  selection: Selection
  force: boolean
  controller: AbortController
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

/** Names the new worktree and its branch after the checks, which are constants, never repository text. */
function worktreeName(checkIds: readonly string[]): string {
  const [only] = checkIds
  const subject = checkIds.length === 1 && only ? only.replaceAll('.', '-') : `${checkIds.length}-fixes`
  return `oss-health-${subject}-${randomUUID().slice(0, 6)}`
}

function hostFailure(error: unknown, fallback: string): Error & { code: HostErrorCode } {
  const code =
    error && typeof error === 'object' && 'code' in error ? (error.code as HostErrorCode) : 'action_failed'
  const message = error instanceof Error ? redactSecrets(error.message) : fallback
  return Object.assign(new Error(message), { code })
}

function launchFailed(error: unknown): never {
  throw hostFailure(error, 'The coding agent did not start.')
}

/** Orca words `workspace.create` errors for plugin authors; say what the user can do in Orca instead. */
function worktreeFailure(error: unknown, name: string): Error & { code: HostErrorCode } {
  const message = error instanceof Error ? error.message : ''
  const failed = (text: string) => Object.assign(new Error(text), { code: 'action_failed' as const })
  if (/setup script needs a decision/i.test(message)) {
    return failed(
      'Orca needs you to decide whether this project’s setup script runs. Create a workspace for the project in Orca once, then try again.',
    )
  }
  if (/workspace was created/i.test(message)) {
    return failed(
      `Orca created the worktree ${name}, but the agent did not start. Open that workspace in Orca and start the agent there.`,
    )
  }
  // A host `timeout` is not the panel's own request timing out: Orca stopped waiting.
  if (error && typeof error === 'object' && 'code' in error && error.code === 'timeout') {
    return failed(
      `Orca did not finish creating the worktree ${name} in time. Check Orca for it before you try again.`,
    )
  }
  return hostFailure(error, 'The coding agent did not start.')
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
    admin: fact,
    engagement: fact,
  }
}

function reportId(record: StoredAudit): string {
  return (
    record.reportId ??
    createHash('sha256')
      .update(JSON.stringify([record.latest, record.history]))
      .digest('hex')
  )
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

/** A report made while Scorecard was on keeps its section in storage; the panel and export get it only while the setting is on. */
function shownReport(report: AuditReport, scorecardOn: boolean): AuditReport {
  return scorecardOn
    ? report
    : { ...report, besideScore: report.besideScore?.filter(({ id }) => id !== scorecardSectionId) }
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
  /** Workspaces whose `workspace.create` is still running, even after the panel's request timed out. */
  const creating = new Set<string>()
  /** The latest `prompt.preview` per workspace key; only the latest may store its preview. */
  const previewTurns = new Map<string, number>()
  let focusedKey: string | null = null
  let authQueue = Promise.resolve()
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

  function serialAuth<T>(operation: () => Promise<T>): Promise<T> {
    const result = authQueue.then(operation)
    authQueue = result.then(
      () => {},
      () => {},
    )
    return result
  }

  async function changeAuth(write: () => Promise<void>): Promise<AuthStatus> {
    // The job and its signal identify one credential generation. Reserve each replacement before
    // yielding so concurrent audit requests cannot start another job in that workspace.
    for (const [key, job] of [...jobs]) {
      if (!job.selection.target.repo) continue
      cancel(key)
      start(job.selection, job.force)
    }
    await write()
    auth = { ...auth, mode: 'anonymous', problem: null }
    await refreshAuth()
    const sel = await focused()
    if (sel?.target.repo) start(sel, true)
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
    const record = memory.get(key) ?? (await storage.read<StoredAudit | LegacyStoredAudit>(`audit:${key}`))
    return record && migrateAudit(record)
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
    const progress = active && sameRepo(active.selection.target.repo, target.repo) ? active.progress : null
    const scorecardOn = (await orca.settings.get(scorecardSetting)) === true
    return {
      kind: 'repo',
      workspace: workspace.info,
      target,
      report: report && shownReport(report, scorecardOn),
      reportId: report && record ? reportId(record) : null,
      previous: report ? previousAudit(report, record?.history.at(-1), checks) : null,
      history: report && record ? auditHistory(report, record.history, checks) : null,
      exceptions: sel.prefs.exceptions,
      running: Boolean(progress),
      progress,
      error: failures.get(key) ?? null,
      saveError: unsaved.has(key) ? saveError : null,
      auth,
      scorecard: scorecardOn,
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

  async function postState(sel: Selection, job?: Job): Promise<void> {
    if (sel.workspace.info.key === focusedKey) {
      const value = await state(sel)
      if (sel.workspace.info.key === focusedKey && !job?.controller.signal.aborted)
        orca.panels.post('state.changed', value)
    }
  }

  function update(job: Job, step: string, results: EvaluatedCheck[] = []): void {
    job.progress = { ...job.progress, step, done: results.length, results }
    if (jobs.get(job.progress.workspaceKey) === job && focusedKey === job.progress.workspaceKey) {
      orca.panels.post('audit.progress', job.progress)
    }
  }

  async function audit(job: Job): Promise<void> {
    const {
      selection: sel,
      force,
      controller: { signal },
    } = job
    const { workspace, target } = sel
    const key = workspace.info.key
    let auditAuth: Pick<AuthStatus, 'mode' | 'problem'> | undefined
    try {
      if (target.repo) await authQueue
      signal.throwIfAborted()
      const collectedAt = new Date(now())
      await postState(sel, job)
      signal.throwIfAborted()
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
      let readEngagement: (() => Promise<Pick<GitHubEvidence, 'engagement' | 'rateLimit'>>) | undefined
      if (target.repo) {
        const token = await orca.secrets.get(githubToken).catch(() => null)
        signal.throwIfAborted()
        const useGhCli = auth.ghCliEnabled
        const cliToken = !token && useGhCli ? await (options.cliToken ?? ghCliToken)() : null
        signal.throwIfAborted()
        const credential = resolveAuth({ savedToken: token, useGhCli, cliToken })
        const client = createClient({
          ...(credential.mode === 'anonymous' ? {} : { auth: credential.mode, token: credential.token }),
          fetch: options.fetch,
          now,
          signal,
          cache: storage.githubCache(target.repo.fullName, () => unsaved.add(key)),
        })
        const collected = await collectGitHubEvidence(client, target.repo, {
          needRepoTree: treeOnly,
          force,
          now: collectedAt,
        })
        if (jobs.get(key) !== job) return
        const read = collected.readEngagement
        if (read) readEngagement = async () => ({ engagement: await read(), rateLimit: client.rateLimit })
        const details = collected.github.repo
        if (sameRepo(sel.base, target.repo) && details.ok) {
          const parent = details.value.fork ? (details.value.parent ?? undefined) : undefined
          if (sel.basePrefs.forkParent !== parent) {
            const baseKey = preferenceKey(sel.base, key)
            const { forkParent: _parent, forkChoice: _choice, ...other } = await prefs(baseKey)
            signal.throwIfAborted()
            await setPrefs(baseKey, { ...other, ...(parent ? { forkParent: parent } : {}) }, key)
          }
        }
        auditAuth = {
          mode: credential.mode,
          problem:
            credential.problem ??
            (!details.ok &&
            credential.mode !== 'anonymous' &&
            (details.reason === 'forbidden' || details.reason === 'not_found')
              ? details.message
              : null),
        }
        // A second host: only while the user has opted in, and only for a repository GitHub's answer
        // during this audit confirmed is public (readScorecard checks that before any request).
        const scorecard =
          (await orca.settings.get(scorecardSetting)) === true
            ? await readScorecard(target.repo, details, {
                cache: storage.scorecardCache(target.repo.fullName, () => unsaved.add(key)),
                fetch: options.fetch,
                now,
                signal,
                force,
              })
            : undefined
        if (jobs.get(key) !== job) return
        const facts = {
          ...base,
          github: collected.github,
          ownerDefaults: collected.ownerDefaults,
          ...(scorecard === undefined ? {} : { scorecard }),
        }
        snapshot = treeOnly
          ? { ...facts, fileSource: 'repo-tree', repoTree: collected.repoTree ?? remoteFiles }
          : { ...facts, fileSource: 'worktree' }
      }
      if (jobs.get(key) !== job) return
      const current = await stored(key)
      const exceptions = (await prefs(preferenceKey(target.repo, key))).exceptions
      const latest = buildReport(checks, snapshot, { now: collectedAt, exceptions })
      const history =
        current?.latest && sameRepo(current.latest.repo, target.repo)
          ? appendHistory(current.history, summarise(current.latest))
          : []
      if (jobs.get(key) !== job) return
      update(
        job,
        'Finishing audit',
        latest.results.map(({ gain: _, ...result }) => result),
      )
      if (auditAuth) auth = { ...auth, ...auditAuth }
      await saveAudit(key, {
        reportId: randomUUID(),
        latest,
        history,
        savedAt: new Date(now()).toISOString(),
        ...(current?.handoff ? { handoff: current.handoff } : {}),
      })
      failures.delete(key)
      if (readEngagement && jobs.get(key) === job) {
        // The score is saved and shown; the engagement signals follow with their own request budget.
        update(
          job,
          'Reading community engagement',
          latest.results.map(({ gain: _, ...result }) => result),
        )
        // A fresh selection, so the exceptions sent beside the report are current.
        await postState(await selection(workspace), job)
        const github = { ...snapshot.github, ...(await readEngagement()) }
        const signals = collectSignals({ ...snapshot, github }, collectedAt)
        // Read, patch and write the stored report with no await between, so an exception set or
        // cleared while the evidence was read is kept: only the signals and the rate limit change.
        const saved = memory.get(key)
        if (jobs.get(key) !== job || !saved || saved.latest.generatedAt !== latest.generatedAt) return
        const sources = saved.latest.sources
        await saveAudit(key, {
          ...saved,
          reportId: randomUUID(),
          latest: {
            ...saved.latest,
            signals,
            sources: { ...sources, github: { ...sources.github, rateLimit: github.rateLimit } },
          },
          savedAt: new Date(now()).toISOString(),
        })
      }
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

  function cancel(key: string): void {
    const job = jobs.get(key)
    jobs.delete(key)
    job?.controller.abort()
  }

  function start(sel: Selection, force: boolean): boolean {
    const { workspace, target } = sel
    const key = workspace.info.key
    if ((!workspace.root && (!workspace.info.remote || !target.repo)) || jobs.has(key)) return false
    const job: Job = {
      selection: sel,
      force,
      controller: new AbortController(),
      progress: { workspaceKey: key, step: 'Reading repository', done: 0, total: checks.length, results: [] },
    }
    jobs.set(key, job)
    unsaved.delete(key)
    failures.delete(key)
    previews.delete(key)
    void audit(job)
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
      await saveAudit(key, {
        ...record,
        reportId: randomUUID(),
        latest: applyExceptions(record.latest, exceptions),
      })
    }
    return state(next)
  }

  async function changedTarget(sel: Selection): Promise<PanelState> {
    const next = await selection(sel.workspace)
    const key = next.workspace.info.key
    if (!sameRepo(sel.target.repo, next.target.repo)) {
      cancel(key)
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

  /**
   * Disables a new-worktree start, with the reason. A start in progress is kept in storage as well
   * as memory: Orca can stop an idle worker while `workspace.create` is still running.
   */
  async function worktreeUnavailable(sel: Selection): Promise<string | undefined> {
    if (orca.api.minor < 8)
      return 'This version of Orca cannot start an agent in a new worktree. Update Orca, or use this workspace.'
    if (!sel.workspace.projectId)
      return 'Orca has no Git project for this workspace, so it cannot create a worktree for it.'
    const key = sel.workspace.info.key
    const reserved = creating.has(key) ? null : await storage.read<{ startedAt: number }>(`worktree:${key}`)
    if (
      creating.has(key) ||
      (typeof reserved?.startedAt === 'number' && now() - reserved.startedAt < worktreeReservationMs)
    )
      return 'Orca is still creating the worktree for your last hand-off. Wait for it to appear in Orca, then preview again.'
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
    await serialAuth(refreshAuth)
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
  orca.settings.onDidChange(({ key }) => {
    if (key !== scorecardSetting) return
    void focused()
      .then((sel) => sel && postState(sel))
      .catch(() => {})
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
  orca.panels.handle('auth.saveToken', ({ token }) =>
    serialAuth(async () => {
      if (
        typeof token !== 'string' ||
        !/^(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{10,200}$/.test(token.trim())
      ) {
        refuse('invalid_params', 'Enter a GitHub personal access token.')
      }
      if (!(await refreshAuth()).canSaveToken)
        refuse('not_permitted', 'Orca cannot use the OS keyring to protect this token.')
      return changeAuth(() => orca.secrets.set(githubToken, token.trim()))
    }),
  )
  orca.panels.handle('auth.clearToken', () =>
    serialAuth(() => changeAuth(() => orca.secrets.delete(githubToken))),
  )
  orca.panels.handle('auth.useGhCli', ({ enabled }) => {
    if (typeof enabled !== 'boolean') refuse('invalid_params', 'Choose whether to use your GitHub CLI login.')
    return serialAuth(() => changeAuth(() => storage.save('auth', { ghCli: enabled })))
  })
  orca.panels.handle('report.markdown', async (input) => {
    const sel = await guarded(input)
    const record = await stored(sel.workspace.info.key)
    if (!record || !sameRepo(record.latest.repo, sel.target.repo) || input.reportId !== reportId(record))
      refuse('conflict', 'The report has changed. Choose Export Markdown again.')
    const { name } = sel.workspace.info
    const { latest } = record
    const shown = shownReport(latest, (await orca.settings.get(scorecardSetting)) === true)
    return {
      markdown: toMarkdown(shown, {
        workspaceName: name,
        previous: previousAudit(latest, record.history.at(-1), checks),
      }),
      suggestedName: reportFilename(record.latest, name),
    }
  })
  orca.panels.handle('prompt.preview', async (input, { panel }): Promise<PromptPreview> => {
    const { checkIds, place } = input
    if (
      !Array.isArray(checkIds) ||
      checkIds.length < 1 ||
      checkIds.length > definitions.size ||
      checkIds.some((id) => typeof id !== 'string') ||
      (place !== 'workspace' && place !== 'worktree')
    ) {
      refuse('invalid_params', 'Choose the recommendations to hand to an agent.')
    }
    // Take the turn before any await, so a slower, older request cannot replace a newer preview.
    const turn = (previewTurns.get(input.workspaceKey) ?? 0) + 1
    previewTurns.set(input.workspaceKey, turn)
    previews.delete(input.workspaceKey)
    const sel = await guarded(input)
    const key = sel.workspace.info.key
    const record = await stored(key)
    const current = record && sameRepo(record.latest.repo, sel.target.repo) ? record : null
    const fixes: PromptFix[] = []
    for (const id of checkIds) {
      const check = definitions.get(id)
      const result = current?.latest.results.find((item) => item.id === id)
      if (!check || !result) break
      fixes.push({ check, result })
    }
    if (!current || fixes.length !== checkIds.length) {
      return {
        kind: 'refused',
        checkIds,
        reason: 'A recommendation you chose is no longer in the current audit.',
      }
    }
    let prompt: string
    try {
      prompt = buildPrompt(fixes, {
        repo: sel.target.repo,
        // A new worktree is on a branch Orca creates, so its prompt names no branch.
        branch: place === 'workspace' ? sel.workspace.info.branch : null,
      }).prompt
    } catch (error) {
      return {
        kind: 'refused',
        checkIds,
        reason: error instanceof PromptError ? error.message : 'Could not prepare this recommendation.',
      }
    }
    const chosen = await orca.settings.get('agent')
    const agent = typeof chosen === 'string' ? chosen : 'claude'
    const startDisabledReason =
      sel.target.fork?.choice === 'parent' ||
      (sel.workspace.detected && !sameRepo(sel.workspace.detected, sel.target.repo))
        ? 'This audit uses a different repository from the current worktree. Copy the prompt to use it there.'
        : place === 'worktree'
          ? await worktreeUnavailable(sel)
          : (await agentBusy(sel, current))
            ? 'A hand-off is already running in this workspace.'
            : undefined
    const ready: ReadyPreview = {
      kind: 'ready',
      previewId: randomUUID(),
      checkIds,
      place,
      prompt,
      length: prompt.length,
      agent,
      workspaceName: sel.workspace.info.name,
      baseBranch: place === 'worktree' ? safeBranch(sel.workspace.info.branch) : null,
      ...(startDisabledReason ? { startDisabledReason } : {}),
    }
    if (previewTurns.get(key) === turn) {
      previews.set(key, {
        panel: panel.id,
        workspaceId: sel.workspace.id,
        repo: sel.target.repo,
        audit: current.latest,
        ready,
      })
    }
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
    const { place, agent, prompt, checkIds, baseBranch, startDisabledReason } = preview.ready
    if (startDisabledReason) refuse('not_permitted', startDisabledReason)
    if (place === 'worktree') {
      // Each fix gets its own branch, so a hand-off in this workspace does not block it.
      const { projectId, hostId } = sel.workspace
      const unavailable = await worktreeUnavailable(sel)
      // Check and reserve with no await between them, so overlapping starts cannot both create.
      if (!projectId || unavailable || creating.has(key) || previews.get(key) !== preview)
        refuse('conflict', 'Preview this recommendation again before starting an agent.')
      previews.delete(key)
      creating.add(key)
      const name = worktreeName(checkIds)
      const reservation = `worktree:${key}`
      try {
        await storage.save(reservation, { startedAt: now() }).catch(() => {})
        const created = await orca.host.call('workspace.create', {
          projectId,
          ...(hostId ? { hostId } : {}),
          name,
          ...(baseBranch ? { baseBranch } : {}),
          agent,
          prompt,
        })
        // The panel's request may have timed out by now; this tells it how the start ended.
        orca.panels.post('handoff.worktree', { workspaceKey: key, worktreeName: name, error: null })
        return { place, terminalId: created.terminalId ?? null, worktreeName: name }
      } catch (error) {
        const failure = worktreeFailure(error, name)
        orca.panels.post('handoff.worktree', {
          workspaceKey: key,
          worktreeName: name,
          error: failure.message,
        })
        throw failure
      } finally {
        creating.delete(key)
        await storage.save(reservation, null).catch(() => {})
      }
    }
    if ((await agentBusy(sel, record)) || starting.has(key) || previews.get(key) !== preview) {
      refuse('conflict', 'A hand-off is already running or the preview has changed.')
    }
    previews.delete(key)
    starting.add(key)
    try {
      const { terminalId } = await orca.host.call('agent.launch', {
        workspaceId: sel.workspace.id,
        agent,
        prompt,
      })
      const current = (await stored(key)) ?? record
      await saveAudit(key, { ...current, handoff: { terminalId, startedAt: now() } })
      return { place, terminalId }
    } catch (error) {
      launchFailed(error)
    } finally {
      starting.delete(key)
    }
  })
}
