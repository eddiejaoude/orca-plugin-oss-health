import type { OrcaWorkerApi } from 'orca/worker'
import type { RepoRef } from '../core/types.ts'
import type { GitReader } from '../local/git.ts'
import { parseRepoRef, readRemotes } from '../local/remotes.ts'
import { classifyWorkspace, findRepositoryRoot, workspaceKey } from '../local/workspace.ts'
import type { AuditTarget, RemoteInfo, WorkspaceInfo } from './protocol.ts'
import type { Preferences } from './storage.ts'

export interface Workspace {
  id: string
  /**
   * Orca's Git project for the workspace, which `workspace.create` takes. Null for a folder
   * workspace, even one in a folder project: Orca refuses worktrees for folder projects.
   */
  projectId: string | null
  hostId: string | null
  info: WorkspaceInfo
  root: string | null
  detected: RepoRef | null
  remote: RemoteInfo
}

export async function resolveWorkspace(orca: OrcaWorkerApi, git?: GitReader): Promise<Workspace | null> {
  const current = await orca.host.call('workspace.readContext')
  if (!current?.workspaceId) return null
  const { workspaces } = await orca.host.call('workspace.list')
  // In a truncated list, don't guess the root from the workspace's display name.
  const row = workspaces.find(({ id }) => id === current.workspaceId)
  if (!row) return null
  const remote = classifyWorkspace(row) === 'remote'
  const info: WorkspaceInfo = {
    key: workspaceKey(row.hostId, row.path),
    name: current.displayName || row.name,
    branch: current.branch || row.branch,
    path: row.path,
    remote,
  }
  const emptyRemote = { kind: 'none', host: null } as const
  const projectId = row.kind === 'worktree' ? (row.projectId ?? null) : null
  const place = { id: row.id, projectId, hostId: row.hostId }
  if (remote) return { ...place, info, root: null, detected: null, remote: emptyRemote }
  const fact = await findRepositoryRoot(row, git)
  const root = fact.ok ? fact.value : null
  const origins = root ? await readRemotes(root, git) : null
  const origin = origins?.ok ? origins.value : null
  return {
    ...place,
    info,
    root,
    detected: origin?.host === 'github' ? origin.repo : null,
    remote: origin ? { kind: origin.host, host: origin.hostname } : emptyRemote,
  }
}

export function selectTarget(workspace: Workspace, override: string | null, prefs: Preferences): AuditTarget {
  const base = (override && parseRepoRef(override)) || workspace.detected
  const parent = prefs.forkParent ? parseRepoRef(prefs.forkParent) : null
  const fork = parent ? { parent: parent.fullName, choice: prefs.forkChoice ?? null } : null
  return {
    repo: fork?.choice === 'parent' ? parent : base,
    override,
    remote: workspace.remote,
    fork,
  }
}

export function preferenceKey(repo: RepoRef | null, key: string): string {
  return `prefs:${repo?.fullName.toLowerCase() ?? key}`
}

export function sameRepo(left: RepoRef | null, right: RepoRef | null): boolean {
  return left?.fullName.toLowerCase() === right?.fullName.toLowerCase()
}
