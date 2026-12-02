// The one file matcher every file check uses (docs/mvp-spec.md §3). It searches the worktree, or
// the repository tree when there is no local checkout, then (for inheritable files) the owner's
// `.github` repository, following GitHub's rules: case-insensitive names, any extension, `-` and
// `_` interchangeable, in `.github/`, then the root, then `docs/`.
import { NotVerifiedError } from './context.ts'
import type { CheckContext, FileEntry, FileListing } from './types.ts'

export type Location = '.github' | 'root' | 'docs'

/** GitHub's lookup order for community health files. */
export const communityLocations: readonly Location[] = ['.github', 'root', 'docs']

export interface FoundFile extends FileEntry {
  listing: FileListing
}

/** The listing file checks search first: the worktree, else GitHub's tree of the default branch. */
export function primaryListing(ctx: CheckContext): FileListing {
  const { worktree, repoTree } = ctx.snapshot
  if (worktree.ok) return worktree.value.listing
  if (repoTree) return ctx.need(repoTree)
  return ctx.need(ctx.snapshot.worktree).listing
}

/** `CODE-OF-CONDUCT.md` and `code_of_conduct.txt` both normalise to `code_of_conduct`. */
function stemOf(fileName: string): string {
  const dot = fileName.indexOf('.', 1)
  return (dot === -1 ? fileName : fileName.slice(0, dot)).toLowerCase().replaceAll('-', '_')
}

function directoryOf(location: Location): string {
  return location === 'root' ? '' : `${location}/`
}

/**
 * The first file in `listing` whose name's stem is one of `stems` (compared case-insensitively,
 * `-` and `_` alike), searching `locations` in order. Only direct children of a location match.
 */
export function matchFile(
  listing: FileListing,
  stems: readonly string[],
  locations: readonly Location[] = communityLocations,
): FileEntry | undefined {
  const wanted = new Set(stems.map(stemOf))
  for (const location of locations) {
    const dir = directoryOf(location)
    const candidates = listing.files
      .filter((file) => {
        if (!file.path.toLowerCase().startsWith(dir.toLowerCase())) return false
        const rest = file.path.slice(dir.length)
        return !rest.includes('/') && wanted.has(stemOf(rest))
      })
      // Prefer the shortest name: README.md over README.zh-CN.md.
      .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))
    if (candidates[0]) return candidates[0]
  }
  return undefined
}

/** Files under `directory` (case-insensitive prefix, any depth), e.g. `.github/ISSUE_TEMPLATE`. */
export function filesUnder(listing: FileListing, directory: string): FileEntry[] {
  const prefix = `${directory.replace(/\/$/, '').toLowerCase()}/`
  return listing.files.filter((file) => file.path.toLowerCase().startsWith(prefix))
}

/** A file not found in a truncated listing may exist: the check cannot conclude. */
function assertComplete(listing: FileListing): void {
  if (listing.truncated) {
    throw new NotVerifiedError('error', 'The file listing was too large to search completely.')
  }
}

/**
 * Finds a community file. Searches the primary listing; when `inheritable` and nothing is found,
 * the owner's `.github` repository. Unavailable or truncated listings make the check
 * `not_verified` rather than report the file as absent.
 */
export function findFile(
  ctx: CheckContext,
  stems: readonly string[],
  options: { inheritable: boolean; locations?: readonly Location[] },
): FoundFile | null {
  const primary = primaryListing(ctx)
  const local = matchFile(primary, stems, options.locations)
  if (local) return { ...local, listing: primary }
  assertComplete(primary)
  if (!options.inheritable) return null
  const defaults = ctx.need(ctx.snapshot.ownerDefaults)
  const inherited = matchFile(defaults, stems, options.locations)
  if (inherited) return { ...inherited, listing: defaults }
  assertComplete(defaults)
  return null
}

/** Where a found file lives, as the user should read it. */
export function provenance(file: FoundFile): string {
  const { listing } = file
  if (listing.source === 'owner-defaults') return `inherited from ${listing.repository ?? 'the owner'}`
  if (listing.source === 'repo-tree') return listing.ref ? `on ${listing.ref}` : 'on GitHub'
  if (!listing.tracked) return 'in your working tree'
  if (!file.committed) return 'in your working tree, not committed'
  return listing.ref ? `committed on ${listing.ref}` : 'committed'
}

/**
 * The text of a found file, or null when it was not read: contents exist only for worktree files,
 * and inherited files are never read. A file found on GitHub's tree (a remote workspace) makes the
 * check `not_verified`.
 */
export function readContent(ctx: CheckContext, file: FoundFile): string | null {
  if (file.listing.source === 'owner-defaults') return null
  if (file.listing.source === 'repo-tree') {
    throw new NotVerifiedError('remote_workspace', 'File contents are only read from a local checkout.')
  }
  return ctx.need(ctx.snapshot.worktree).contents[file.path] ?? null
}
