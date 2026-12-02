// Vendored runtime code (docs/mvp-spec.md §12). Panel frames can import only relative files, so
// Preact's unminified ES module sources are copied into src/ui/vendor/preact from the pinned
// devDependency, with two mechanical changes: the bare `preact` import becomes relative, and
// extensionless relative imports get `.js` or `/index.js`. `pnpm run vendor:preact` writes them;
// `pnpm run vendor:check` regenerates them in memory and fails on any difference.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, posix, relative } from 'node:path'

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

/** Rewrites one module's imports so a browser can load it from the vendored folder. */
function rewrite(path: string, code: string): string {
  return code.replaceAll(
    /(from\s*)(['"])([^'"]+)\2/g,
    (_match, keyword: string, quote: string, spec: string) => {
      let target = spec
      if (spec === 'preact') {
        target = posix.relative(posix.dirname(path), 'src/index.js')
        if (!target.startsWith('.')) target = `./${target}`
      } else if (spec.startsWith('.') && !spec.endsWith('.js')) {
        const base = join(from, dirname(path), spec)
        if (existsSync(`${base}.js`)) target = `${spec}.js`
        else if (existsSync(join(base, 'index.js'))) target = `${spec}/index.js`
        else throw new Error(`${path}: cannot resolve ${spec}`)
      } else if (!spec.startsWith('.')) {
        throw new Error(`${path}: unexpected bare import ${spec}`)
      }
      return `${keyword}${quote}${target}${quote}`
    },
  )
}

/** The vendored files, by path relative to `preactDir`. */
export function preactFiles(): Map<string, string> {
  const { version } = JSON.parse(readFileSync(`${from}/package.json`, 'utf8')) as { version: string }
  const files = new Map<string, string>()
  for (const dir of sourceDirs) {
    for (const path of sourceFiles(dir))
      files.set(path, rewrite(path, readFileSync(join(from, path), 'utf8')))
  }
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
