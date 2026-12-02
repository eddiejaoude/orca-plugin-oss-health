// The one file matcher every file check uses (docs/mvp-spec.md §3). Every lookup searches the
// primary listing (the worktree or the repository tree, as the collector chose), then, for
// inheritable files, the owner's `.github` repository, and only then treats a truncated listing as
// inconclusive. Names follow GitHub's rules: case-insensitive, `-` and `_` alike, any extension
// unless the lookup lists them, in `.github/`, then the root, then `docs/`.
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

/** GitHub's lookup order for community health files. */
export const communityLocations: readonly Location[] = ['.github', 'root', 'docs']

export interface Lookup {
  /** Search the owner's `.github` repository when the primary listing has no match. */
  inheritable: boolean
  /** Where to look, in order. Default: `communityLocations`. */
  locations?: readonly Location[]
  /**
   * Allowed endings, compared case-insensitively, e.g. `['.yml', '.yaml']`. In a stem lookup only
   * these may follow the stem (`''` allows the bare stem); otherwise the name must end with one.
   * Default: any extension.
   */
  extensions?: readonly string[]
}

export interface FileLookup extends Lookup {
  /**
   * Also match a stem followed by `-`, `_` or `.` and any suffix, for licence and changelog style
   * names: `LICENSE-MIT`, `LICENSE.APACHE`, `CHANGELOG-1.x.md`.
   */
  prefix?: boolean
}

/** `Code-Of-Conduct` and `code_of_conduct` compare equal. */
function normalise(name: string): string {
  return name.toLowerCase().replaceAll('-', '_')
}

/** Names of the files directly in `directory` (case-insensitive), with their entries. */
function filesIn(listing: FileListing, directory: string): { name: string; file: FileEntry }[] {
  const prefix = directory.toLowerCase()
  return listing.files.flatMap((file) => {
    if (!file.path.toLowerCase().startsWith(prefix)) return []
    const name = file.path.slice(prefix.length)
    return name.includes('/') ? [] : [{ name, file }]
  })
}

function matchesStem(name: string, stems: readonly string[], lookup: FileLookup): boolean {
  const normalised = normalise(name)
  const { extensions } = lookup
  if (lookup.prefix) {
    const hasStem = stems.some((stem) => {
      const wanted = normalise(stem)
      const next = normalised.charAt(wanted.length)
      return normalised.startsWith(wanted) && (next === '' || next === '_' || next === '.')
    })
    const lower = name.toLowerCase()
    return hasStem && (!extensions || extensions.some((extension) => lower.endsWith(extension.toLowerCase())))
  }
  // The stem is everything before the first dot, so `README.zh-CN.md` has the stem `README`.
  const dot = name.indexOf('.', 1)
  const stem = dot === -1 ? normalised : normalised.slice(0, dot)
  if (!stems.some((wanted) => normalise(wanted) === stem)) return false
  const rest = dot === -1 ? '' : name.slice(dot).toLowerCase()
  return !extensions || extensions.some((extension) => extension.toLowerCase() === rest)
}

/** Deterministic everywhere: shortest first (`README.md` before `README.zh-CN.md`), then by code unit. */
function byPath(a: FileEntry, b: FileEntry): number {
  return a.path.length - b.path.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
}

/**
 * The search every lookup shares. The primary listing is the worktree's or the repository tree's,
 * as the collector chose (`RepoSnapshot.fileSource`). An inheritable file found in the owner
 * defaults counts even when the primary listing is truncated. A file found nowhere is
 * `not_verified` when a listing searched was truncated or the owner defaults are unavailable. Off
 * GitHub there are no owner defaults, so a missing file is simply missing.
 */
function search(
  ctx: CheckContext,
  inheritable: boolean,
  match: (listing: FileListing) => FileEntry[],
): FileEvidence[] {
  const { snapshot } = ctx
  const primary =
    snapshot.fileSource === 'repo-tree' ? ctx.need(snapshot.repoTree) : ctx.need(snapshot.worktree).listing
  let listing = primary
  let found = match(primary)
  const defaults = found.length === 0 && inheritable ? ctx.optional(snapshot.ownerDefaults) : undefined
  if (defaults) {
    listing = defaults
    found = match(defaults)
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

/**
 * The first file directly in one of `lookup.locations` whose name has one of `stems`, searching
 * the locations in order, or null when there is none.
 */
export function findFile(
  ctx: CheckContext,
  stems: readonly string[],
  lookup: FileLookup,
): FileEvidence | null {
  const locations = lookup.locations ?? communityLocations
  const [found] = search(ctx, lookup.inheritable, (listing) => {
    for (const location of locations) {
      const matches = filesIn(listing, pathPrefix[location]).filter(({ name }) =>
        matchesStem(name, stems, lookup),
      )
      if (matches.length > 0) return [matches.map(({ file }) => file).sort(byPath)[0] as FileEntry]
    }
    return []
  })
  return found ?? null
}

/**
 * The files directly in `directory` inside the first of `lookup.locations` that has any, e.g.
 * `.github/ISSUE_TEMPLATE/` for `findFilesIn(ctx, 'ISSUE_TEMPLATE', { locations: ['.github'], … })`.
 * Empty when there are none. Same search and truncation rules as `findFile`.
 */
export function findFilesIn(ctx: CheckContext, directory: string, lookup: Lookup): FileEvidence[] {
  const locations = lookup.locations ?? communityLocations
  const { extensions } = lookup
  return search(ctx, lookup.inheritable, (listing) => {
    for (const location of locations) {
      const matches = filesIn(listing, `${pathPrefix[location]}${directory}/`).filter(({ name }) => {
        const lower = name.toLowerCase()
        return !extensions || extensions.some((extension) => lower.endsWith(extension.toLowerCase()))
      })
      if (matches.length > 0) return matches.map(({ file }) => file).sort(byPath)
    }
    return []
  })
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
 * The text of a found file, for checks 2 and 3 only, which can't decide without it: throws
 * `NotVerifiedError` when the content wasn't read (docs/mvp-spec.md §4).
 */
export function requireContent(ctx: CheckContext, file: FileEvidence): string {
  const text = readContent(ctx, file)
  if (text !== null) return text
  if (file.source === 'worktree') throw new NotVerifiedError('error', `${file.path} could not be read.`)
  throw new NotVerifiedError('remote_workspace', 'File contents are read only from a local worktree.')
}
