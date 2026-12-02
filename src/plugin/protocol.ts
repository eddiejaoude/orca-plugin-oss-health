// The contract between the panel (src/ui) and the worker (src/plugin/worker.ts). Both sides
// type-check against these declarations; Orca carries the JSON between them. Requests answer
// quickly; an audit runs as a worker job and reports through `audit.progress` and `state.changed`.
import type { AuditReport, AuthMode, CheckException, RepoRef } from '../core/types.ts'

export interface WorkspaceInfo {
  /** Storage key for this workspace: FNV-1a 64 of `hostId` and `path` (docs/mvp-spec.md §2.5). */
  key: string
  workspaceId: string
  name: string
  branch: string | null
  /** Absolute path on the host that runs it. */
  path: string
  /** `ssh:` and `runtime:` hosts: files are not on this machine (docs/mvp-spec.md §2.5). */
  remote: boolean
}

export interface AuthStatus {
  mode: AuthMode
  /** GitHub login the credential belongs to, when known. */
  login: string | null
  /** The user turned on "Use my GitHub CLI login". */
  ghCliEnabled: boolean
  /** A token is saved in Orca's secrets. */
  tokenSaved: boolean
  /** False when `secrets.protection` is `unavailable`: a token cannot be saved. */
  canSaveToken: boolean
  /** Why the chosen credential failed on the last audit, if it did. */
  problem: string | null
}

/** What the panel audits: the repository behind the workspace's remote, or the user's override. */
export interface AuditTarget {
  /** Null when the remote is not on github.com and there is no override. */
  repo: RepoRef | null
  /** Remote host when it is not github.com (e.g. `gitlab.com`), else null. */
  otherHost: string | null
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
  workspaceId: string
  /** Short user-facing label, e.g. "Reading the working tree". */
  step: string
  done: number
  total: number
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
      /** Latest audit of this workspace, null before the first. */
      report: AuditReport | null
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

export interface PromptPreview {
  checkId: string
  prompt: string
  /** Characters, at most 4,096. */
  length: number
  /** Agent id from the `agent` setting. */
  agent: string
  workspaceName: string
}

declare module 'orca' {
  interface PluginRequests {
    /** Current state for the focused workspace; never starts an audit. */
    'state.get': { input: Record<string, never>; output: PanelState }
    /** Starts an audit of the focused workspace; `started` is false when one is already running. */
    'audit.run': { input: Record<string, never>; output: { started: boolean } }
    /** Excludes a check for this repository; refused for critical checks. */
    'exception.set': {
      input: { checkId: string; kind: CheckException['kind']; note: string }
      output: PanelState
    }
    'exception.clear': { input: { checkId: string }; output: PanelState }
    /** `owner/name` to audit instead of the detected repository; null clears it. */
    'target.override': { input: { fullName: string | null }; output: PanelState }
    'target.fork': { input: { choice: 'fork' | 'parent' }; output: PanelState }
    /** Builds the agent prompt for one `file` recommendation of the current report. */
    'prompt.preview': { input: { checkId: string }; output: PromptPreview }
    /** Launches the agent with the previewed prompt in the focused workspace. */
    'agent.start': { input: { checkId: string }; output: { terminalId: string } }
    'report.markdown': { input: Record<string, never>; output: { markdown: string; suggestedName: string } }
    'auth.saveToken': { input: { token: string }; output: AuthStatus }
    'auth.clearToken': { input: Record<string, never>; output: AuthStatus }
    'auth.useGhCli': { input: { enabled: boolean }; output: AuthStatus }
  }
  interface PluginPanelEvents {
    /** The focused workspace changed, or an audit started, progressed or finished. */
    'state.changed': PanelState
    'audit.progress': AuditProgress
  }
}
