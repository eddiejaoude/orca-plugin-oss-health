// Vendored runtime code (docs/mvp-spec.md §12). Panel frames can import only relative files, so
// Preact's unminified ES module sources are copied into src/ui/vendor/preact from the pinned
// devDependency, with two mechanical changes: the bare `preact` import becomes relative, and
// extensionless relative imports get `.js` or `/index.js`. Every import form is found by parsing
// (scripts/imports.ts), so a side-effect or dynamic import is rewritten too, and one that can't be
// is an error. `pnpm run vendor:preact` writes them; `pnpm run vendor:check` regenerates them in
// memory and fails on any difference.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, posix, relative } from 'node:path'
import { type ModuleReference, moduleReferences } from './imports.ts'

export const preactDir = 'src/ui/vendor/preact'
const from = 'node_modules/preact'
const sourceDirs = ['src', 'hooks/src', 'jsx-runtime/src']

/** Integrity hash of the installed version, as recorded in pnpm-lock.yaml. */
function lockIntegrity(name: string, version: string): string {
  const lock = readFileSync('pnpm-lock.yaml', 'utf8')
  const entry = lock.indexOf(`\n  ${name}@${version}:\n`)
  const match = entry === -1 ? null : /integrity: ([^}\s]+)/.exec(lock.slice(entry))
  if (!match?.[1]) throw new Error(`No integrity for ${name}@${version} in pnpm-lock.yaml`)
  return match[1]
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(from, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = posix.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith('.js') ? [path] : []
  })
}

/** Where one import of a vendored module must point so a browser can load it from the vendored folder. */
function vendoredSpecifier(path: string, spec: string): string {
  if (spec === 'preact') {
    const target = posix.relative(posix.dirname(path), 'src/index.js')
    return target.startsWith('.') ? target : `./${target}`
  }
  if (!spec.startsWith('.')) throw new Error(`${path}: unexpected bare import ${spec}`)
  if (spec.endsWith('.js')) return spec
  const base = join(from, dirname(path), spec)
  if (existsSync(`${base}.js`)) return `${spec}.js`
  if (existsSync(join(base, 'index.js'))) return `${spec}/index.js`
  throw new Error(`${path}: cannot resolve ${spec}`)
}

/** Rewrites every import of one module, from the last, so earlier offsets stay valid. */
function rewrite(path: string, code: string, references: readonly ModuleReference[]): string {
  let result = code
  for (const { specifier, start, end } of references.toSorted((a, b) => b.start - a.start)) {
    if (specifier === null) throw new Error(`${path}: an import with a computed specifier can't be vendored`)
    result = `${result.slice(0, start)}${vendoredSpecifier(path, specifier)}${result.slice(end)}`
  }
  return result
}

/** The vendored files, by path relative to `preactDir`. */
export function preactFiles(): Map<string, string> {
  const { version } = JSON.parse(readFileSync(`${from}/package.json`, 'utf8')) as { version: string }
  const sources = new Map<string, string>()
  for (const dir of sourceDirs) {
    for (const path of sourceFiles(dir)) sources.set(path, readFileSync(join(from, path), 'utf8'))
  }
  const references = moduleReferences(sources)
  const files = new Map<string, string>()
  for (const [path, code] of sources) files.set(path, rewrite(path, code, references.get(path) ?? []))
  // Type shims so UI code imports the vendored entry points with the devDependency's types.
  files.set('src/index.d.ts', "export * from 'preact'\n")
  files.set('hooks/src/index.d.ts', "export * from 'preact/hooks'\n")
  files.set('LICENSE', readFileSync(`${from}/LICENSE`, 'utf8'))
  files.set('VERSION', `preact@${version}\n${lockIntegrity('preact', version)}\n`)
  return files
}

/** Every file under `preactDir`, relative to it. */
export function committedFiles(dir = preactDir): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? committedFiles(path) : [relative(preactDir, path).split('\\').join('/')]
  })
}
