import { isAuditDirectory, isAuditFile, maxListedFiles } from '../core/listing.ts'
import type { Fact, FileListing } from '../core/types.ts'
import { type Decode, type GitHubClient, object } from './client.ts'
import { text } from './decode.ts'

export interface Tree {
  files: string[]
  folders: { path: string; sha: string }[]
  truncated: boolean
  empty: boolean
}

const emptyTree: Tree = { files: [], folders: [], truncated: false, empty: true }

function decodeTree(prefix: string, includeFolders: boolean): Decode<Tree> {
  return (value) => {
    const fields = object(value)
    if (!Array.isArray(fields.tree) || typeof fields.truncated !== 'boolean') {
      throw new Error('Invalid GitHub listing')
    }
    const tree: Tree = { files: [], folders: [], truncated: fields.truncated, empty: false }
    for (const value of fields.tree) {
      const entry = object(value)
      const path = `${prefix}${text(entry.path)}`
      if (entry.type === 'blob' && isAuditFile(path)) {
        if (tree.files.length < maxListedFiles) tree.files.push(path)
        else tree.truncated = true
      }
      if (includeFolders && entry.type === 'tree' && !path.includes('/') && isAuditDirectory(path)) {
        const sha = text(entry.sha)
        if (!/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('Invalid GitHub tree identifier')
        tree.folders.push({ path, sha })
      }
    }
    return tree
  }
}

export async function readRootTree(client: GitHubClient, route: string, branch: string): Promise<Fact<Tree>> {
  return client.get(`${route}/git/trees/${encodeURIComponent(branch)}`, decodeTree('', true), {
    conflict: emptyTree,
  })
}

export async function readRepositoryTree(
  client: GitHubClient,
  route: string,
  branch: string,
  root: Fact<Tree>,
): Promise<Fact<FileListing>> {
  if (!root.ok) return root
  const listing: FileListing = {
    source: 'repo-tree',
    ref: branch,
    tracked: true,
    files: root.value.files.map((path) => ({ path, committed: true })),
    truncated: root.value.truncated,
  }
  let cachedAt = root.cachedAt
  const searched = new Set<string>()
  for (const { path, sha } of root.value.folders) {
    const lower = path.toLowerCase()
    if (searched.has(lower)) {
      listing.truncated = true
      continue
    }
    searched.add(lower)
    const recurse = lower === '.github' || lower === 'docs'
    const tree = await client.get(
      `${route}/git/trees/${sha}${recurse ? '?recursive=1' : ''}`,
      decodeTree(`${path}/`, false),
      { cacheVariant: path },
    )
    if (!tree.ok) {
      // Positive root/subtree evidence is still useful, but absence can no longer be verified.
      listing.truncated = true
      continue
    }
    if (tree.cachedAt && (!cachedAt || tree.cachedAt < cachedAt)) cachedAt = tree.cachedAt
    listing.truncated ||= tree.value.truncated
    for (const file of tree.value.files) {
      if (listing.files.length < maxListedFiles) listing.files.push({ path: file, committed: true })
      else listing.truncated = true
    }
  }
  return { ok: true, value: listing, ...(cachedAt ? { cachedAt } : {}) }
}

export async function readOwnerDefaults(client: GitHubClient, owner: string): Promise<Fact<FileListing>> {
  const tree = await client.get(
    `/repos/${encodeURIComponent(owner)}/.github/git/trees/HEAD?recursive=1`,
    decodeTree('', false),
    { notFound: emptyTree, conflict: emptyTree, publicOnly: true },
  )
  if (!tree.ok) return tree
  return {
    ok: true,
    cachedAt: tree.cachedAt,
    value: {
      source: 'owner-defaults',
      repository: `${owner}/.github`,
      ref: null,
      tracked: true,
      files: tree.value.files.map((path) => ({ path, committed: true })),
      truncated: tree.value.truncated,
    },
  }
}
