import type {} from 'orca/frame'
import { redactSecrets } from '../core/redaction.ts'
import type { CheckException, PrioritisedRecommendation } from '../core/types.ts'
import type { AuthStatus, HandoffPlace, PanelState, PromptPreview } from '../plugin/protocol.ts'
import { Dashboard, type DashboardActions } from './dashboard.tsx'
import { type ExportSelection, ReportExport } from './export.ts'
import { startTimedOut, worktreeOutcome } from './handoff.ts'
import { Exclusion, ExportConfirmation, Handoff, Settings } from './sheets.tsx'
import { useEffect, useRef, useState } from './vendor/preact/hooks/src/index.js'
import { render } from './vendor/preact/src/index.js'

type Modal =
  | { kind: 'settings' }
  | { kind: 'exclude'; id: string }
  | { kind: 'handoff'; ids: string[]; place: HandoffPlace }
  | { kind: 'export'; selection: ExportSelection }

function keyFor(state: PanelState | null): string | null {
  return state && 'workspace' in state ? state.workspace.key : null
}

function problemText(error: unknown): string {
  return error instanceof Error ? redactSecrets(error.message) : 'Please try again.'
}

const detectCli = () => orca.plugin.request('auth.checkGhCli', {})

function App() {
  const [state, setState] = useState<PanelState | null>(null)
  const [modal, setModal] = useState<Modal | null>(null)
  const [preview, setPreview] = useState<PromptPreview | null>(null)
  const [problem, setProblem] = useState('')
  const [handoffError, setHandoffError] = useState('')
  const [notice, setNotice] = useState('')
  /** A message the user must read, such as a late hand-off failure: it stays until dismissed. */
  const [alert, setAlert] = useState('')
  const [reportExport] = useState(() => new ReportExport())
  const live = useRef<PanelState | null>(null)
  const sequence = useRef(0)
  const previewSequence = useRef(0)
  const terminal = useRef<string | null>(null)
  const place = useRef<HandoffPlace>('workspace')
  /** The workspace whose new-worktree start timed out in the panel and is still running in Orca. */
  const awaitingWorktree = useRef<string | null>(null)

  function apply(next: PanelState) {
    if (reportExport.update(next)) setModal((current) => (current?.kind === 'export' ? null : current))
    if (keyFor(live.current) !== keyFor(next)) {
      setModal(null)
      setPreview(null)
      setHandoffError('')
      previewSequence.current += 1
    }
    live.current = next
    setState(next)
  }

  async function refresh() {
    const turn = ++sequence.current
    try {
      const next = await orca.plugin.request('state.get', {})
      if (turn === sequence.current) {
        const current = live.current
        // A very short local audit can post its result before the state.get answer paints.
        if (
          next.kind !== 'repo' ||
          !next.running ||
          current?.kind !== 'repo' ||
          next.workspace.key !== current.workspace.key ||
          next.target.repo?.fullName !== current.target.repo?.fullName ||
          !current.report ||
          current.running ||
          current.reportId === next.reportId
        )
          apply(next)
        setProblem('')
      }
    } catch (error) {
      if (turn === sequence.current) setProblem(problemText(error))
    }
  }

  useEffect(() => {
    const subscriptions = [
      orca.plugin.on('state.changed', (value) => {
        if (keyFor(live.current) === keyFor(value) || live.current === null) apply(value)
      }),
      orca.plugin.on('audit.progress', (progress) => {
        const current = live.current
        if (current?.kind === 'repo' && current.workspace.key === progress.workspaceKey) {
          apply({ ...current, progress, running: true })
        }
      }),
      orca.on('workspace.changed', () => {
        reportExport.cancel()
        setModal((current) => (current?.kind === 'export' ? null : current))
        void refresh()
      }),
      orca.on('agent.status.changed', ({ terminalId, state }) => {
        if (state === 'done' && terminalId && terminalId === terminal.current) {
          terminal.current = null
          setNotice('Agent finished. Review its changes, then Re-audit.')
        }
      }),
      orca.plugin.on('handoff.worktree', (outcome) => {
        // Only a start whose request timed out is still waiting to hear how it ended.
        if (outcome.workspaceKey !== awaitingWorktree.current) return
        awaitingWorktree.current = null
        const { text, persist } = worktreeOutcome(outcome)
        if (persist) setAlert(text)
        else setNotice(text)
      }),
    ]
    void refresh()
    return () => {
      sequence.current += 1
      for (const subscription of subscriptions) subscription.dispose()
      reportExport.cancel()
    }
  }, [])

  useEffect(() => {
    if (!notice) return
    const timeout = setTimeout(() => setNotice(''), 4500)
    return () => clearTimeout(timeout)
  }, [notice])

  async function action(run: () => Promise<void>): Promise<boolean> {
    setProblem('')
    try {
      await run()
      return true
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'conflict') await refresh()
      setProblem(problemText(error))
      return false
    }
  }

  function copy(text: string): boolean {
    const input = document.createElement('textarea')
    input.className = 'clipboard-buffer'
    input.value = text
    input.readOnly = true
    const focused = document.activeElement
    ;(document.querySelector('dialog[open]') ?? document.body).append(input)
    input.select()
    let copied = false
    try {
      copied = document.execCommand('copy')
    } finally {
      input.remove()
      if (focused instanceof HTMLElement) focused.focus()
    }
    setNotice(copied ? 'Copied to clipboard' : 'Could not copy. Select the prompt text to copy it manually.')
    return copied
  }

  async function openPreview(ids: string[], at: HandoffPlace) {
    const workspaceKey = keyFor(live.current)
    if (!workspaceKey) return
    const turn = ++previewSequence.current
    place.current = at
    setPreview(null)
    setHandoffError('')
    setModal({ kind: 'handoff', ids, place: at })
    try {
      const result = await orca.plugin.request('prompt.preview', { workspaceKey, checkIds: ids, place: at })
      if (previewSequence.current === turn) setPreview(result)
    } catch (error) {
      if (previewSequence.current === turn)
        setPreview({ kind: 'refused', checkIds: ids, reason: problemText(error) })
    }
  }

  function closeModal() {
    previewSequence.current += 1
    reportExport.cancel()
    setModal(null)
  }

  async function launch(previewId: string, place: HandoffPlace): Promise<boolean> {
    const workspaceKey = keyFor(live.current)
    if (!workspaceKey) return false
    try {
      // A new worktree waits for the project's setup script and the agent: allow the longest request.
      const result = await orca.plugin.request(
        'agent.start',
        { workspaceKey, previewId },
        { timeoutMs: 120_000 },
      )
      if (result.place === 'workspace') {
        terminal.current = result.terminalId
        setNotice('Agent started. Review its changes before keeping them.')
      } else {
        setNotice(worktreeOutcome({ workspaceKey, worktreeName: result.worktreeName, error: null }).text)
      }
      closeModal()
      return true
    } catch (error) {
      const timedOut = startTimedOut(place, error)
      if (timedOut?.close) {
        // The worker is still waiting for Orca, refuses another worktree until it answers, then posts the outcome.
        awaitingWorktree.current = workspaceKey
        setNotice(timedOut.text)
        closeModal()
        return false
      }
      setHandoffError(timedOut?.text ?? problemText(error))
      return false
    }
  }

  function setTarget(fullName: string | null) {
    const workspaceKey = keyFor(live.current)
    if (!workspaceKey) return
    void action(async () => {
      const next = await orca.plugin.request('target.override', { workspaceKey, fullName })
      if (workspaceKey === keyFor(live.current)) {
        apply(next)
        closeModal()
      }
    })
  }

  function exclusion(id: string, kind: CheckException['kind'], note: string) {
    const workspaceKey = keyFor(live.current)
    if (!workspaceKey) return
    void action(async () => {
      const next = await orca.plugin.request('exception.set', { workspaceKey, checkId: id, kind, note })
      if (workspaceKey === keyFor(live.current)) {
        apply(next)
        closeModal()
      }
    })
  }

  function updateAuth(run: () => Promise<AuthStatus>) {
    return action(async () => {
      await run()
      await refresh()
    })
  }

  function saveReport(selection: ExportSelection) {
    void action(() =>
      reportExport.save(
        selection,
        (input) => orca.plugin.request('report.markdown', input),
        async ({ markdown, suggestedName }) => {
          if (!orca.files) throw new Error('File export is only available in Orca desktop.')
          const saved = await orca.files.saveAs({ data: markdown, suggestedName, mimeType: 'text/markdown' })
          if (saved.status === 'saved') setNotice('Markdown report saved')
        },
      ),
    )
  }

  const actions: DashboardActions = {
    refresh: () => void refresh(),
    audit: () =>
      void action(async () => {
        const workspaceKey = keyFor(live.current)
        if (workspaceKey) await orca.plugin.request('audit.run', { workspaceKey })
      }),
    settings: () => setModal({ kind: 'settings' }),
    target: setTarget,
    fork: (choice) =>
      void action(async () => {
        const workspaceKey = keyFor(live.current)
        if (!workspaceKey) return
        const value = await orca.plugin.request('target.fork', { workspaceKey, choice })
        if (keyFor(live.current) === workspaceKey) apply(value)
      }),
    review: (item: PrioritisedRecommendation) => void openPreview([item.checkId], place.current),
    exclude: (id) => setModal({ kind: 'exclude', id }),
    restore: (checkId) =>
      void action(async () => {
        const workspaceKey = keyFor(live.current)
        if (!workspaceKey) return
        const value = await orca.plugin.request('exception.clear', { workspaceKey, checkId })
        if (keyFor(live.current) === workspaceKey) apply(value)
      }),
    external: (url) =>
      void action(async () => {
        if (!orca.shell) throw new Error('Opening links is only available in Orca desktop.')
        await orca.shell.openExternal(url)
      }),
    copy,
    exportReport: () => {
      const selection = reportExport.select(live.current)
      if (!selection) return
      if (selection.requiresConfirmation) setModal({ kind: 'export', selection })
      else saveReport(selection)
    },
  }

  return (
    <>
      <Dashboard state={state} actions={actions} problem={modal ? undefined : problem || undefined} />
      {modal?.kind === 'settings' ? (
        <Settings
          auth={state?.kind === 'repo' ? state.auth : null}
          override={state?.kind === 'repo' ? state.target.override : null}
          close={closeModal}
          setTarget={setTarget}
          problem={problem}
          save={(token) => updateAuth(() => orca.plugin.request('auth.saveToken', { token }))}
          clear={() => updateAuth(() => orca.plugin.request('auth.clearToken', {}))}
          cli={(enabled) => updateAuth(() => orca.plugin.request('auth.useGhCli', { enabled }))}
          detectCli={detectCli}
        />
      ) : null}
      {modal?.kind === 'exclude' ? (
        <Exclusion
          close={closeModal}
          problem={problem}
          save={(kind, note) => exclusion(modal.id, kind, note)}
        />
      ) : null}
      {modal?.kind === 'handoff' ? (
        <Handoff
          preview={preview}
          fixes={
            state?.kind === 'repo'
              ? (state.report?.recommendations.filter(({ delegable }) => delegable) ?? [])
              : []
          }
          selected={modal.ids}
          place={modal.place}
          choose={(ids, at) => void openPreview(ids, at)}
          close={closeModal}
          copy={copy}
          start={launch}
          error={handoffError || undefined}
          retry={() => void openPreview(modal.ids, modal.place)}
          remote={state?.kind === 'repo' && state.workspace.remote}
        />
      ) : null}
      {modal?.kind === 'export' ? (
        <ExportConfirmation
          name={modal.selection.name}
          visibility={modal.selection.visibility}
          close={closeModal}
          confirm={() => {
            setModal(null)
            saveReport(modal.selection)
          }}
        />
      ) : null}
      {alert || notice ? (
        <div class="toasts">
          {alert ? (
            <div class="toast" role="alert">
              <span>{alert}</span>
              <button class="button" type="button" onClick={() => setAlert('')}>
                Dismiss
              </button>
            </div>
          ) : null}
          {notice ? (
            <div class="toast" role="status">
              {notice}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

const root = document.getElementById('root')
if (root) render(<App />, root)
