// Search all file alternatives in the primary listing before looking in the owner's defaults
// or treating a truncated listing as inconclusive (docs/mvp-spec.md §3).
import { NotVerifiedError } from './context.ts'
import type { CheckContext, FileEntry, FileEvidence, FileListing } from './types.ts'

/** A folder the listings hold files of; `root` is the repository root. */
export type Location = '.github' | 'root' | 'docs' | '.circleci'

const pathPrefix: Readonly<Record<Location, string>> = {
  '.github': '.github/',
  root: '',
  docs: 'docs/',
  '.circleci': '.circleci/',
}

const communityLocations: readonly Location[] = ['.github', 'root', 'docs']

/** An alternative file shape. Inheritance is opt-in for each shape. */
export type FileQuery = {
  inheritable?: boolean
  /** Where to look, in order. Defaults to `.github/`, root, then `docs/`. */
  locations?: readonly Location[]
  /** Optional directory within each location; only direct children count. */
  directory?: string
  /** Return every matching basename at this location, instead of just the best match. */
  all?: true
  /** File names to skip, e.g. `config.yml` in `.github/ISSUE_TEMPLATE/`. */
  exclude?: readonly string[]
} & (
  | {
      /** Case-insensitive exact names or patterns with `*` (within a basename only). */
      names: readonly string[]
    }
  | {
      /** GitHub community names: `-` and `_` are equivalent, with or without extensions. */
      communityStems: readonly string[]
    }
)

/** `Code-Of-Conduct` and `code_of_conduct` compare equal. */
function normalise(name: string): string {
  return name.toLowerCase().replaceAll('-', '_')
}

function nameMatcher(query: FileQuery): (name: string) => boolean {
  const excluded = new Set(query.exclude?.map((name) => name.toLowerCase()))
  if ('communityStems' in query) {
    const stems = new Set(query.communityStems.map(normalise))
    return (name) => {
      const dot = name.indexOf('.', 1)
      return !excluded.has(name.toLowerCase()) && stems.has(normalise(dot < 0 ? name : name.slice(0, dot)))
    }
  }
  const patterns = query.names.map((name) => {
    const source = name
      .split('*')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')
    return new RegExp(`^${source}$`, 'is')
  })
  return (name) => !excluded.has(name.toLowerCase()) && patterns.some((pattern) => pattern.test(name))
}

/** Deterministic everywhere: shortest first (`README.md` before `README.zh-CN.md`), then by code unit. */
function byPath(a: FileEntry, b: FileEntry): number {
  return a.path.length - b.path.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
}

/** Select paths from one listing, without resolving inheritance or reading contents. */
export function selectFiles(listing: FileListing, queries: readonly FileQuery[]): FileEntry[] {
  for (const query of queries) {
    if (listing.source === 'owner-defaults' && !query.inheritable) continue
    const matches = nameMatcher(query)
    for (const location of query.locations ?? communityLocations) {
      const prefix = `${pathPrefix[location]}${query.directory ? `${query.directory}/` : ''}`.toLowerCase()
      let best: FileEntry | undefined
      const children: FileEntry[] | undefined = query.directory || query.all ? [] : undefined
      for (const file of listing.files) {
        if (!file.path.toLowerCase().startsWith(prefix)) continue
        const name = file.path.slice(prefix.length)
        if (name.includes('/') || !matches(name)) continue
        if (children) children.push(file)
        else if (!best || byPath(file, best) < 0) best = file
      }
      if (best) return [best]
      if (children?.length) return children.sort(byPath)
    }
  }
  return []
}

/**
 * Return the first matching alternative, looking through every primary alternative before trying
 * inheritable ones in the owner's defaults. A directory returns all its matching direct children;
 * a standalone name returns the best match. A definitive miss returns an empty list.
 */
export function findFiles(ctx: CheckContext, queries: readonly FileQuery[]): FileEvidence[] {
  const { snapshot } = ctx
  const primary =
    snapshot.fileSource === 'repo-tree' ? ctx.need(snapshot.repoTree) : ctx.need(snapshot.worktree).listing
  let listing = primary
  let found = selectFiles(primary, queries)
  const defaults =
    found.length === 0 && queries.some((query) => query.inheritable)
      ? ctx.optional(snapshot.ownerDefaults)
      : undefined
  if (defaults) {
    listing = defaults
    found = selectFiles(defaults, queries)
  }
  if (found.length === 0 && (primary.truncated || defaults?.truncated)) {
    throw new NotVerifiedError('truncated', 'The file listing was too large to search completely.')
  }
  return found.map((file) => ({
    path: file.path,
    source: listing.source,
    ref: listing.ref,
    repository: listing.repository ?? null,
    committed: listing.tracked ? file.committed : null,
  }))
}

/** Where a found file lives, as the user should read it (docs/mvp-spec.md §3). */
export function provenance(file: FileEvidence): string {
  if (file.source === 'owner-defaults') return `inherited from ${file.repository ?? 'the owner'}`
  if (file.source === 'repo-tree') return file.ref ? `on ${file.ref}` : 'on GitHub'
  if (file.committed === null) return 'in your working tree'
  if (!file.committed) return 'in your working tree, not committed'
  return file.ref ? `committed on ${file.ref}` : 'committed'
}

/**
 * The text of a found file, or null when its content isn't checked: inherited and repository-tree
 * files are never read, and a worktree file can be unreadable. The check then decides on existence
 * alone and says "content not checked" (docs/mvp-spec.md §4).
 */
export function readContent(ctx: CheckContext, file: FileEvidence): string | null {
  if (file.source !== 'worktree') return null
  return ctx.need(ctx.snapshot.worktree).contents[file.path] ?? null
}

/**
 * The text of a found file, for checks 2, 3 and 16 only, which can't decide without it: throws
 * `NotVerifiedError` when the content wasn't read (docs/mvp-spec.md §4).
 */
export function requireContent(ctx: CheckContext, file: FileEvidence): string {
  const text = readContent(ctx, file)
  if (text !== null) return text
  if (file.source === 'worktree') throw new NotVerifiedError('error', `${file.path} could not be read.`)
  throw new NotVerifiedError('remote_workspace', 'File contents are read only from a local worktree.')
}
