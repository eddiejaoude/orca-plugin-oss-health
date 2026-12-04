import type { AuditReport, CheckException, PrioritisedRecommendation } from '../core/types.ts'
import type { AuthStatus, HandoffPlace, PromptPreview } from '../plugin/protocol.ts'
import { Icon } from './icons.tsx'
import { useEffect, useRef, useState } from './vendor/preact/hooks/src/index.js'
import type { ComponentChildren } from './vendor/preact/src/index.js'

export function Sheet({
  title,
  detail,
  close,
  children,
}: {
  title: string
  detail?: string
  close: () => void
  children: ComponentChildren
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      class="sheet"
      aria-labelledby="sheet-title"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <header>
        <div>
          <div class="eyebrow">Open Source Health</div>
          <h2 id="sheet-title">{title}</h2>
        </div>
        <button class="button icon-button" type="button" aria-label="Close" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      {detail ? <p class="sheet-detail">{detail}</p> : null}
      {children}
    </dialog>
  )
}

interface SettingsProps {
  auth: AuthStatus | null
  override: string | null
  problem: string
  close: () => void
  setTarget: (value: string | null) => void
  save: (token: string) => Promise<boolean>
  clear: () => Promise<boolean>
  cli: (enabled: boolean) => Promise<boolean>
  detectCli: () => Promise<{ available: boolean }>
}

export function Settings({
  auth,
  override,
  close,
  setTarget,
  save,
  clear,
  cli,
  detectCli,
  problem,
}: SettingsProps) {
  const [token, setToken] = useState('')
  const [target, setRepo] = useState(override ?? '')
  const [busy, setBusy] = useState(false)
  const [cliStatus, setCliStatus] = useState<'checking' | 'available' | 'missing' | 'unknown'>('checking')
  useEffect(() => {
    let listening = true
    void detectCli().then(
      ({ available }) => {
        if (listening) setCliStatus(available ? 'available' : 'missing')
      },
      () => {
        if (listening) setCliStatus('unknown')
      },
    )
    return () => {
      listening = false
    }
  }, [detectCli])
  async function change(callback: () => Promise<boolean>) {
    setBusy(true)
    try {
      if (await callback()) setToken('')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet
      title="Settings"
      detail="Your repository data stays in Orca. GitHub access is read-only."
      close={close}
    >
      {problem ? (
        <p class="inline-error" role="alert">
          {problem}
        </p>
      ) : null}
      <section class="sheet-section">
        <h3>GitHub connection</h3>
        <p class="hint">
          Public repositories need no sign-in. Connect for private repositories or higher API limits.
        </p>
        {auth?.problem ? <p class="inline-error">{auth.problem}</p> : null}
        {auth?.tokenSaved ? (
          <div class="action-row">
            <span class="chip positive">
              <Icon name="check" size={13} />
              Token saved
            </span>
            <button class="button" type="button" disabled={busy} onClick={() => void change(clear)}>
              Disconnect token
            </button>
          </div>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void change(() => save(token.trim()))
            }}
          >
            <label for="github-token">Personal access token</label>
            <input
              id="github-token"
              type="password"
              autocomplete="off"
              value={token}
              placeholder="github_pat_…"
              onInput={(event) => setToken(event.currentTarget.value)}
              disabled={!auth?.canSaveToken || busy}
            />
            <p class="hint">
              Use a fine-grained token with read-only Metadata, Contents and Issues access for the
              repositories you choose. Read-only Administration is optional: it is only needed to check
              classic branch protection under Repository settings.
            </p>
            {!auth?.canSaveToken ? (
              <p class="hint">
                {auth ? 'Orca’s OS keyring is unavailable.' : 'Open a Git repository to connect.'}
              </p>
            ) : null}
            <button
              type="submit"
              class="button primary"
              disabled={!auth?.canSaveToken || !token.trim() || busy}
            >
              Save token
            </button>
          </form>
        )}
        <label class="checkbox-line">
          <input
            type="checkbox"
            checked={auth?.ghCliEnabled ?? false}
            aria-describedby="github-cli-status github-cli-permissions"
            disabled={busy || !auth || (!auth.ghCliEnabled && cliStatus !== 'available')}
            onChange={(event) => {
              const checked = event.currentTarget.checked
              void change(() => cli(checked))
            }}
          />
          Use my GitHub CLI login
        </label>
        <p class="hint" id="github-cli-status" role="status">
          {cliStatus === 'checking'
            ? 'Checking for GitHub CLI…'
            : cliStatus === 'available'
              ? 'GitHub CLI found. We only check your login if you choose to use it.'
              : cliStatus === 'missing'
                ? 'GitHub CLI not found on the Orca host. Install gh or use a token.'
                : 'Could not check for GitHub CLI. Reopen Settings to try again.'}
        </p>
        <p class="hint" id="github-cli-permissions">
          Your CLI token may have write access. Open Source Health only makes read-only requests and prefers a
          saved token.
        </p>
      </section>
      <section class="sheet-section">
        <h3>Repository target</h3>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            setTarget(target.trim())
          }}
        >
          <label for="override-repository">Use a GitHub repository instead of the detected target</label>
          <input
            id="override-repository"
            value={target}
            placeholder="owner/name"
            onInput={(event) => setRepo(event.currentTarget.value)}
            disabled={!auth}
          />
          <div class="action-row">
            <button type="submit" class="button primary" disabled={!target.trim() || !auth}>
              Save target
            </button>
            {override ? (
              <button type="button" class="button" onClick={() => setTarget(null)}>
                Use detected target
              </button>
            ) : null}
          </div>
        </form>
      </section>
      <section class="sheet-section">
        <h3>Orca preferences</h3>
        <p class="hint">
          Change your coding agent and automatic audit preference in Orca Settings → Plugins → Open Source
          Health.
        </p>
      </section>
    </Sheet>
  )
}

export function ExportConfirmation({
  name,
  visibility,
  close,
  confirm,
}: {
  name: string
  visibility: AuditReport['repository']['visibility']
  close: () => void
  confirm: () => void
}) {
  const detail =
    visibility === 'private'
      ? `${name} is a private repository.`
      : visibility === 'internal'
        ? `${name} is an internal repository.`
        : `Visibility for ${name} could not be verified.`
  return (
    <Sheet title="Export this report?" detail={detail} close={close}>
      <p class="hint">Markdown can include the repository name, file paths and exclusion notes.</p>
      <div class="action-row">
        <button class="button" type="button" autofocus onClick={close}>
          Cancel
        </button>
        <button class="button primary" type="button" onClick={confirm}>
          Export Markdown
        </button>
      </div>
    </Sheet>
  )
}

export function Exclusion({
  close,
  save,
  problem,
}: {
  close: () => void
  save: (kind: CheckException['kind'], note: string) => void
  problem: string
}) {
  const [kind, setKind] = useState<CheckException['kind']>('not_applicable')
  const [note, setNote] = useState('')
  return (
    <Sheet
      title="Exclude a check"
      detail="The check stays visible but no longer affects the score for this repository."
      close={close}
    >
      {problem ? (
        <p class="inline-error" role="alert">
          {problem}
        </p>
      ) : null}
      <form
        class="sheet-section"
        onSubmit={(event) => {
          event.preventDefault()
          save(kind, note.trim())
        }}
      >
        <label for="exclude-reason">Reason</label>
        <select
          id="exclude-reason"
          value={kind}
          onChange={(event) => setKind(event.currentTarget.value as CheckException['kind'])}
        >
          <option value="not_applicable">Does not apply to this project</option>
          <option value="wont_fix">We have decided not to do this</option>
        </select>
        <label for="exclude-note">Note</label>
        <textarea
          id="exclude-note"
          rows={3}
          value={note}
          maxLength={300}
          placeholder="Explain the decision for future maintainers"
          onInput={(event) => setNote(event.currentTarget.value)}
        />
        <div class="action-row">
          <button type="button" class="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" class="button primary" disabled={!note.trim()}>
            Exclude check
          </button>
        </div>
      </form>
    </Sheet>
  )
}

const agentNames: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  cursor: 'Cursor',
  devin: 'Devin',
  opencode: 'OpenCode',
  omp: 'omp',
  pi: 'Pi',
}

export function Handoff({
  preview,
  fixes,
  selected,
  place,
  choose,
  remote,
  close,
  copy,
  start,
  error,
  retry,
}: {
  preview: PromptPreview | null
  /** The current report's `file` recommendations, in priority order. */
  fixes: readonly Pick<PrioritisedRecommendation, 'checkId' | 'title'>[]
  selected: readonly string[]
  place: HandoffPlace
  /** Previews a new prompt for these recommendations and place. */
  choose: (ids: string[], place: HandoffPlace) => void
  remote: boolean
  close: () => void
  copy: (text: string) => boolean
  start: (id: string, place: HandoffPlace) => Promise<boolean>
  error?: string
  retry: () => void
}) {
  const [starting, setStarting] = useState(false)
  // Names the preview whose prompt was copied, so a new preview offers Copy prompt again.
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const ready = preview?.kind === 'ready' ? preview : null
  const copied = Boolean(ready) && copiedId === ready?.previewId
  function toggle(id: string) {
    const chosen = selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]
    choose(
      fixes.map(({ checkId }) => checkId).filter((item) => chosen.includes(item)),
      place,
    )
  }
  return (
    <Sheet
      title="Review implementation prompt"
      detail="Nothing starts until you choose Start agent. Review the agent’s changes before keeping them."
      close={close}
    >
      {fixes.length > 1 ? (
        <fieldset class="handoff-group">
          <legend>Fixes in this prompt</legend>
          <div class="handoff-fixes">
            {fixes.map(({ checkId, title }) => {
              const checked = selected.includes(checkId)
              return (
                <label class="checkbox-line" key={checkId}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={starting || (checked && selected.length === 1)}
                    onChange={() => toggle(checkId)}
                  />
                  {title}
                </label>
              )
            })}
          </div>
          <p class="hint">Group related fixes into one prompt of up to 4,096 characters.</p>
        </fieldset>
      ) : null}
      <fieldset class="handoff-group">
        <legend>Start the agent in</legend>
        <div class="segments">
          <button
            type="button"
            aria-pressed={place === 'workspace'}
            disabled={starting}
            onClick={() => place !== 'workspace' && choose([...selected], 'workspace')}
          >
            This workspace
          </button>
          <button
            type="button"
            aria-pressed={place === 'worktree'}
            disabled={starting}
            onClick={() => place !== 'worktree' && choose([...selected], 'worktree')}
          >
            New worktree
          </button>
        </div>
      </fieldset>
      {ready ? (
        <>
          <div class="preview-meta">
            <span>{agentNames[ready.agent] ?? ready.agent}</span>
            <span>{ready.place === 'worktree' ? 'New worktree' : ready.workspaceName}</span>
            {ready.checkIds.length > 1 ? <span>{ready.checkIds.length} fixes</span> : null}
            <span>{ready.length.toLocaleString('en-GB')} characters</span>
          </div>
          <textarea class="prompt" readOnly aria-label="Implementation prompt" value={ready.prompt} />
        </>
      ) : preview?.kind === 'refused' ? (
        <p class="inline-error">{preview.reason}</p>
      ) : (
        <div class="skeleton" aria-busy="true">
          <span class="sr-only">Preparing prompt</span>
        </div>
      )}
      {ready?.startDisabledReason ? (
        <p class="hint">{ready.startDisabledReason}</p>
      ) : ready?.place === 'worktree' ? (
        <p class="hint">
          Orca creates a new branch from{' '}
          {ready.baseBranch
            ? ready.baseBranch.replace(/^refs\/heads\//, '')
            : 'the project’s default base branch'}{' '}
          in a new worktree, and the agent works there in the background. Uncommitted changes here are not
          included.{' '}
          {remote
            ? 'Changes appear in the next audit after they reach the default branch.'
            : 'Audit that workspace to see its changes.'}
        </p>
      ) : remote && ready ? (
        <p class="hint">Changes appear in the next audit after they reach the default branch.</p>
      ) : null}
      {starting && ready?.place === 'worktree' ? (
        <p class="hint" role="status">
          Orca is creating the worktree and running the project’s setup. This can take a minute.
        </p>
      ) : null}
      {error ? (
        <p class="inline-error" role="alert">
          {error}
        </p>
      ) : null}
      <div class="action-row">
        <button
          class="button"
          type="button"
          disabled={!ready}
          onClick={() => {
            if (ready && copy(ready.prompt)) setCopiedId(ready.previewId)
          }}
        >
          <Icon name={copied ? 'check' : 'copy'} size={14} />
          {copied ? 'Copied' : 'Copy prompt'}
        </button>
        {error ? (
          <button class="button" type="button" onClick={retry}>
            Preview again
          </button>
        ) : (
          <button
            class="button primary"
            type="button"
            disabled={!ready || Boolean(ready.startDisabledReason) || starting}
            onClick={async () => {
              if (ready) {
                setStarting(true)
                try {
                  await start(ready.previewId, ready.place)
                } finally {
                  setStarting(false)
                }
              }
            }}
          >
            Start agent <Icon name="arrow" size={13} />
          </button>
        )}
      </div>
    </Sheet>
  )
}
