// The contract between the panel (src/ui) and the worker (src/plugin/worker.ts). Both sides
// type-check against these declarations; Orca carries the JSON between them. Requests answer
// quickly; an audit runs as a worker job and reports through `audit.progress` and `state.changed`.
import type { AuditReport, AuthMode, CheckException, CheckResult, RepoRef } from '../core/types.ts'

export interface WorkspaceInfo {
  /**
   * Identifies the workspace in storage and in requests: FNV-1a 64 of `hostId` and `path`
   * (docs/mvp-spec.md §2.5). Orca withholds path-embedding workspace ids from frames, so the panel
   * only ever compares keys.
   */
  key: string
  name: string
  branch: string | null
  /** Absolute path on the host that runs it, for display. */
  path: string
  /** `ssh:` and `runtime:` hosts: files are not on this machine (docs/mvp-spec.md §2.5). */
  remote: boolean
}

export interface AuthStatus {
  mode: AuthMode
  /** The user turned on "Use my GitHub CLI login". */
  ghCliEnabled: boolean
  /** A token is saved in Orca's secrets. */
  tokenSaved: boolean
  /** False when `secrets.protection` is `unavailable`: a token cannot be saved. */
  canSaveToken: boolean
  /** Why the chosen credential failed on the last audit, if it did. */
  problem: string | null
}

/** The workspace's Git remote, as the worker classified it (docs/mvp-spec.md §6). */
export interface RemoteInfo {
  /**
   * - `github`: github.com.
   * - `enterprise`: GitHub Enterprise or a `ghe.com` host: "GitHub Enterprise isn't supported yet",
   *   and no token is ever sent there.
   * - `other`: any other host, such as `gitlab.com` or an SSH host alias: "This repository isn't on GitHub".
   * - `none`: no remote, or one whose URL can't be parsed: shown as `other` is.
   */
  kind: 'github' | 'enterprise' | 'other' | 'none'
  /** The remote's host name; null for `none`. */
  host: string | null
}

/** What the panel audits: the repository behind the workspace's remote, or the user's override. */
export interface AuditTarget {
  /** Null when the remote is not on github.com and there is no override. */
  repo: RepoRef | null
  remote: RemoteInfo
  /** `owner/name` the user typed in place of the detected one. */
  override: string | null
  /** Set when the repository is a fork: its parent and the user's choice, if made. */
  fork: { parent: string; choice: 'fork' | 'parent' | null } | null
}

/** The previous audit, for the change badge (docs/mvp-spec.md §5 ruleset versions). */
export interface PreviousAudit {
  /** ISO 8601 */
  generatedAt: string
  score: number | null
  /** Previous score re-scored over the current ruleset's shared checks when the rules changed. */
  comparableScore: number | null
  rulesChanged: boolean
}

export interface AuditProgress {
  workspaceKey: string
  /** Short user-facing label, e.g. "Reading the working tree". */
  step: string
  done: number
  total: number
  /**
   * The checks evaluated so far, in catalogue order (docs/mvp-spec.md §6): the local checks
   * first, before any network request, then the GitHub checks as their evidence arrives. A check
   * missing from the list is still pending. Score gain is computed only after the audit ends;
   * the finished audit arrives as `state.changed` with the new `report`.
   */
  results: Omit<CheckResult, 'gain'>[]
}

export type PanelState =
  | { kind: 'no-workspace' }
  | { kind: 'not-git'; workspace: WorkspaceInfo }
  /** A remote (SSH or runtime) workspace: the user must say which GitHub repository it is. */
  | { kind: 'needs-target'; workspace: WorkspaceInfo }
  | {
      kind: 'repo'
      workspace: WorkspaceInfo
      target: AuditTarget
      /** Latest audit of this workspace's current target, null before the first. */
      report: AuditReport | null
      /** Names the exact report revision that can be exported. */
      reportId: string | null
      previous: PreviousAudit | null
      exceptions: CheckException[]
      running: boolean
      progress: AuditProgress | null
      /** Last audit failure as a user-facing sentence, if the latest attempt failed. */
      error: string | null
      /** Set when the audit could not be saved (storage refused the write). */
      saveError: string | null
      auth: AuthStatus
    }

/**
 * Where `agent.start` runs the agent: `workspace`, the focused workspace with `agent.launch`; or
 * `worktree`, a new branch and worktree of the same project with `workspace.create` (host API 1.8).
 */
export type HandoffPlace = 'workspace' | 'worktree'

/** The hand-off sheet's content for one `file` recommendation, or several in one prompt (docs/mvp-spec.md §8). */
export type PromptPreview =
  | {
      kind: 'ready'
      /** Names this exact prompt, agent, place and workspace; `agent.start` launches only a previewed prompt. */
      previewId: string
      /** The recommendations in the prompt, in the order it lists them. */
      checkIds: string[]
      place: HandoffPlace
      prompt: string
      /** Characters, at most 4,096. */
      length: number
      /** Agent id from the `agent` setting. */
      agent: string
      /** The focused workspace, in whose Orca project a new worktree is created. */
      workspaceName: string
      /**
       * For `worktree`: the focused workspace's branch, which the new branch starts from, when it
       * passes the §8 branch pattern. Null: Orca's default base for the project. Uncommitted
       * changes in the focused workspace are not in it.
       */
      baseBranch: string | null
      /**
       * Set when **Start agent** is disabled, with the reason the sheet shows: the audit is of a
       * fork's parent, an agent from an earlier hand-off still works in this workspace, Orca
       * cannot create a worktree for this workspace, or it is still creating one for an earlier
       * hand-off. **Copy prompt** stays available.
       */
      startDisabledReason?: string
    }
  | {
      /**
       * No prompt was built: the repository fails its pattern, a recommendation is not in the
       * current audit, or the prompt would exceed 4,096 characters. **Start agent** and **Copy
       * prompt** are disabled with `reason`.
       */
      kind: 'refused'
      checkIds: string[]
      reason: string
    }

/**
 * Every request that acts on a workspace names the one the panel shows. When the focused
 * workspace has changed since, the worker changes nothing and rejects the request with the host
 * error code `conflict`; the panel then asks for state again.
 */
export interface WorkspaceRequest {
  /** `WorkspaceInfo.key` of the workspace the panel shows. */
  workspaceKey: string
}

declare module 'orca' {
  interface PluginRequests {
    /**
     * Current state for the focused workspace. With `autoAudit` on, the worker applies the
     * triggers in docs/mvp-spec.md §6 here, so this may start an audit (the answer then has
     * `running: true`):
     * - the request comes from a panel that just opened (a `panel.id` the worker hasn't answered
     *   yet), and the stored audit is missing or older than 10 minutes;
     * - the focused workspace's key differs from the one the worker last answered for.
     */
    'state.get': { input: Record<string, never>; output: PanelState }
    /**
     * The **Re-audit** the user pressed: always audits, whatever `autoAudit` says, and ignores the
     * 10-minute reuse when the budget allows (docs/mvp-spec.md §3). `started` is false when an
     * audit is already running.
     */
    'audit.run': { input: WorkspaceRequest; output: { started: boolean } }
    /** Excludes a check for this repository; rejected with `invalid_params` for critical checks. */
    'exception.set': {
      input: WorkspaceRequest & { checkId: string; kind: CheckException['kind']; note: string }
      output: PanelState
    }
    'exception.clear': { input: WorkspaceRequest & { checkId: string }; output: PanelState }
    /**
     * `owner/name` to audit instead of the detected repository; null clears it. Rejected with
     * `invalid_params` when it fails the patterns in docs/mvp-spec.md §8. With `autoAudit` on, a
     * changed target starts an audit, as does `target.fork`.
     */
    'target.override': { input: WorkspaceRequest & { fullName: string | null }; output: PanelState }
    'target.fork': { input: WorkspaceRequest & { choice: 'fork' | 'parent' }; output: PanelState }
    /**
     * Builds one agent prompt for the given `file` recommendations of the current report, to run
     * in `place`. Rejected with `invalid_params` when `checkIds` is empty or not a list of ids.
     */
    'prompt.preview': {
      input: WorkspaceRequest & { checkIds: string[]; place: HandoffPlace }
      output: PromptPreview
    }
    /**
     * Starts exactly one agent with the previewed prompt, where the preview said. Rejects a
     * disabled preview with `not_permitted`, and a changed focus, an unknown, replaced or used
     * preview, an active hand-off in the workspace, or a worktree still being created for it with
     * `conflict`. Consume the preview and reserve the workspace before awaiting `agent.launch` or
     * `workspace.create`, so overlapping requests cannot launch twice. A worktree reservation
     * lasts until `workspace.create` settles, even when the panel's request has timed out, so a
     * retry cannot create a second worktree. If launch rejects, release the reservation, show the
     * error, and keep **Copy prompt** available. A retry needs a fresh preview. `terminalId` is the
     * agent's terminal when Orca names it; `worktreeName` is the name given to a new worktree.
     */
    'agent.start': {
      input: WorkspaceRequest & { previewId: string }
      output:
        | { place: 'workspace'; terminalId: string }
        | { place: 'worktree'; terminalId: string | null; worktreeName: string }
    }
    'report.markdown': {
      input: WorkspaceRequest & { reportId: string }
      output: { markdown: string; suggestedName: string }
    }
    'auth.saveToken': { input: { token: string }; output: AuthStatus }
    'auth.clearToken': { input: Record<string, never>; output: AuthStatus }
    /** Detects the executable on the Orca host without checking or loading credentials. */
    'auth.checkGhCli': { input: Record<string, never>; output: { available: boolean } }
    'auth.useGhCli': { input: { enabled: boolean }; output: AuthStatus }
  }
  interface PluginPanelEvents {
    /**
     * The state changed outside a request's answer: an audit started, finished or failed. The
     * worker hears no Orca events; the panel subscribes to `workspace.changed` and asks for state.
     */
    'state.changed': PanelState
    'audit.progress': AuditProgress
  }
}
