import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { Fact } from '../core/types.ts'
import { type GitReader, readGit } from './git.ts'

export interface WorkspaceLocation {
  path: string
  hostId: string | null
}

export function classifyWorkspace({ path, hostId }: WorkspaceLocation): 'local' | 'wsl' | 'remote' {
  if (hostId?.startsWith('ssh:') || hostId?.startsWith('runtime:')) return 'remote'
  return /^(?:\\\\|\/\/)(?:wsl\.localhost|wsl\$)[\\/]/i.test(path) ? 'wsl' : 'local'
}

export function workspaceKey(hostId: string | null, path: string): string {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(`${hostId ?? 'local'}\n${path}`)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  }
  return hash.toString(16).padStart(16, '0')
}

/** Resolve the repository root, distinguishing a non-Git folder from an unreadable workspace. */
export async function findRepositoryRoot(
  workspace: WorkspaceLocation,
  git: GitReader = readGit,
): Promise<Fact<string | null>> {
  if (classifyWorkspace(workspace) === 'remote') {
    return { ok: false, reason: 'remote_workspace', message: 'This workspace is on another machine.' }
  }
  if (!isAbsolute(workspace.path)) {
    return { ok: false, reason: 'error', message: 'The workspace path is unavailable.' }
  }
  try {
    const root = await realpath(workspace.path)
    const discovered = (await git(root, ['rev-parse', '--show-toplevel']))?.replace(/\r?\n$/, '')
    if (discovered && isAbsolute(discovered)) return { ok: true, value: discovered }
    // Without git, accept a worktree directory or a linked worktree's .git file at the workspace root.
    const marker = await lstat(join(root, '.git')).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    return { ok: true, value: marker && (marker.isFile() || marker.isDirectory()) ? root : null }
  } catch {
    return { ok: false, reason: 'error', message: 'Could not access the workspace folder.' }
  }
}
