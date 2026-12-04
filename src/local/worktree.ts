import { constants } from 'node:fs'
import { open, opendir, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { supportQuery } from '../core/checks/evidence.ts'
import { type FileQuery, selectFiles } from '../core/files.ts'
import { isAuditDirectory, isAuditFile, maxListedFiles } from '../core/listing.ts'
import { fundingQueries } from '../core/signals.ts'
import type { Fact, FileListing, Worktree } from '../core/types.ts'
import { type GitReader, readGit } from './git.ts'
import { classifyWorkspace } from './workspace.ts'

const maxContentBytes = 256 * 1024
const contentQueries: readonly (readonly FileQuery[])[] = [
  [{ communityStems: ['README'] }],
  [{ communityStems: ['CONTRIBUTING'] }],
  [{ communityStems: ['CODE_OF_CONDUCT'] }],
  [{ communityStems: ['SECURITY'] }],
  [supportQuery],
  [{ names: ['CHANGELOG*', 'HISTORY*', 'RELEASES*', 'NEWS*'] }],
  fundingQueries,
  [{ names: ['package.json'], locations: ['root'] }],
  [{ names: ['CITATION.cff'], locations: ['root'] }],
]

async function readText(root: string, path: string): Promise<string | null> {
  const candidate = join(root, path)
  try {
    // Never follow a symlink out of the worktree or open a special file as a document.
    if ((await realpath(candidate)) !== candidate) return null
    const handle = await open(candidate, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.size > maxContentBytes) return null
      const buffer = Buffer.allocUnsafe(info.size + 1)
      let size = 0
      while (size < buffer.length) {
        const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size)
        if (!bytesRead) return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size))
        size += bytesRead
      }
      return null // File grew during the read; retry only on a subsequent audit.
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

async function fallbackListing(root: string): Promise<FileListing> {
  const listing: FileListing = { source: 'worktree', ref: null, tracked: false, truncated: false, files: [] }
  const dirs = ['']
  let entries = 0
  while (dirs.length) {
    const dir = dirs.pop() ?? ''
    for await (const entry of await opendir(join(root, dir))) {
      if (++entries > maxListedFiles) {
        listing.truncated = true
        return listing
      }
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory() && isAuditDirectory(path)) dirs.push(path)
      if (entry.isFile() && isAuditFile(path)) listing.files.push({ path, committed: false })
    }
  }
  return listing
}

export interface WorktreeOptions {
  hostId?: string | null
  git?: GitReader
}

export async function collectWorktree(root: string, options: WorktreeOptions = {}): Promise<Fact<Worktree>> {
  const { git = readGit, hostId = null } = options
  if (classifyWorkspace({ path: root, hostId }) === 'remote') {
    return { ok: false, reason: 'remote_workspace', message: 'This workspace is on another machine.' }
  }
  if (!isAbsolute(root)) return { ok: false, reason: 'error', message: 'The worktree path is unavailable.' }
  try {
    const canonical = await realpath(root)
    const [tracked, deleted, status, branch, head] = await Promise.all([
      git(canonical, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']),
      git(canonical, ['ls-files', '-z', '--deleted']),
      git(canonical, [
        'status',
        '--porcelain=v1',
        '-z',
        '--no-renames',
        '--untracked-files=all',
        '--ignore-submodules=all',
      ]),
      git(canonical, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
      git(canonical, ['rev-parse', '--verify', 'HEAD']),
    ])
    const ref = branch?.trim() || null
    let listing: FileListing
    if (tracked === null || deleted === null || status === null) {
      listing = await fallbackListing(canonical)
    } else {
      const removed = new Set(deleted.split('\0'))
      const changed = new Set(status.split('\0').map((record) => record.slice(3)))
      listing = { source: 'worktree', ref, tracked: true, truncated: false, files: [] }
      const seen = new Set<string>()
      for (const path of tracked.split('\0')) {
        if (!isAuditFile(path) || removed.has(path) || seen.has(path)) continue
        if (listing.files.length === maxListedFiles) {
          listing.truncated = true
          break
        }
        seen.add(path)
        listing.files.push({ path, committed: !changed.has(path) })
      }
    }
    const contents: Record<string, string> = Object.create(null)
    await Promise.all(
      contentQueries.map(async (queries) => {
        const [file] = selectFiles(listing, queries)
        if (!file) return
        const content = await readText(canonical, file.path)
        if (content !== null) contents[file.path] = content
      }),
    )
    return {
      ok: true,
      value: {
        root: canonical,
        branch: ref,
        headSha: head?.trim() || null,
        dirty: Boolean(status),
        listing,
        contents,
      },
    }
  } catch {
    return { ok: false, reason: 'error', message: 'Could not read the working tree.' }
  }
}
