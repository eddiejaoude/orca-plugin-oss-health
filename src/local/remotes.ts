import type { Fact, RepoRef } from '../core/types.ts'
import { type GitReader, readGit } from './git.ts'

export type ParsedRemote =
  | { host: 'github'; hostname: 'github.com'; repo: RepoRef }
  | { host: 'enterprise' | 'other'; hostname: string }

const repoName = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/

export function parseRepoRef(fullName: string): RepoRef | null {
  const match = repoName.exec(fullName)
  const owner = match?.[1]
  const name = match?.[2]
  if (!owner || !name || name === '.' || name === '..') return null
  return { owner, name, fullName }
}

export function parseRemote(url: string): ParsedRemote | null {
  if (!url) return null
  for (const character of url) {
    if (character <= ' ' || character === '\\') return null
  }
  let hostname: string
  let path: string
  if (url.includes('://')) {
    const parsed = URL.parse(url)
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'ssh:')) return null
    if (parsed.search || parsed.hash || !parsed.hostname) return null
    hostname = parsed.hostname.toLowerCase()
    path = parsed.pathname.slice(1)
  } else {
    const scp = /^(?:[^@:/]+@)?([A-Za-z0-9._-]+):\/?([^?#]+)$/.exec(url)
    if (!scp?.[1] || !scp[2]) return null
    hostname = scp[1].toLowerCase()
    path = scp[2]
  }
  if (hostname === 'github.com') {
    const repo = parseRepoRef(path.replace(/\/$/, '').replace(/\.git$/i, ''))
    return repo ? { host: 'github', hostname, repo } : null
  }
  const enterprise = hostname === 'ghe.com' || hostname.endsWith('.ghe.com') || hostname.includes('github')
  return { host: enterprise ? 'enterprise' : 'other', hostname }
}

/** Prefer the fetch URL from origin, else the first remote. Credentials never leave this function. */
export async function readRemotes(
  root: string,
  git: GitReader = readGit,
): Promise<Fact<ParsedRemote | null>> {
  const remotes = await git(root, ['remote', '-v'])
  if (remotes === null) return { ok: false, reason: 'error', message: 'Could not read Git remotes.' }
  let first: string | undefined
  for (const line of remotes.split('\n')) {
    const match = /^([^\t]+)\t(.+) \(fetch\)$/.exec(line)
    const url = match?.[2]
    if (!url) continue
    if (match[1] === 'origin') return { ok: true, value: parseRemote(url) }
    first ??= url
  }
  return { ok: true, value: first ? parseRemote(first) : null }
}
