// Enforces the layer rules in docs/architecture.md: the engine (core, github, local, report) never
// depends on Orca, so it can later run in a CLI or GitHub Action unchanged.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

type Layer = 'core' | 'github' | 'local' | 'report' | 'plugin' | 'ui'

// Layers each layer may import. Bare specifiers are checked separately below.
const allowed: Record<Layer, Layer[]> = {
  core: ['core'],
  report: ['report', 'core'],
  github: ['github', 'core'],
  local: ['local', 'core'],
  plugin: ['plugin', 'core', 'github', 'local', 'report'],
  ui: ['ui', 'core', 'report', 'plugin'],
}
// `node:` built-ins: engine layers that run in Node only; core and report stay portable.
const mayUseNode: Record<Layer, boolean> = {
  core: false,
  report: false,
  github: true,
  local: true,
  plugin: true,
  ui: false,
}

const root = resolve('src')
const problems: string[] = []

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'vendor' ? [] : walk(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

function layerOf(file: string): Layer | undefined {
  const first = relative(root, file).split(/[\\/]/)[0]
  return first && first in allowed ? (first as Layer) : undefined
}

const importPattern =
  /(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

for (const file of walk(root)) {
  const layer = layerOf(file)
  if (!layer) continue
  const source = readFileSync(file, 'utf8')
  for (const match of source.matchAll(importPattern)) {
    const specifier = match[1] ?? match[2]
    if (!specifier) continue
    const where = relative(process.cwd(), file)
    if (specifier.startsWith('.')) {
      const target = layerOf(resolve(dirname(file), specifier))
      if (!target) problems.push(`${where}: imports ${specifier}, outside src layers`)
      else if (!allowed[layer].includes(target)) problems.push(`${where}: ${layer} may not import ${target}`)
      // UI code may reach plugin only for the shared protocol types.
      if (layer === 'ui' && target === 'plugin' && !/protocol(\.ts)?$/.test(specifier)) {
        problems.push(`${where}: ui may import only plugin/protocol.ts`)
      }
    } else if (specifier.startsWith('node:')) {
      // Tests run in Node whatever layer they cover.
      if (!mayUseNode[layer] && !file.endsWith('.test.ts'))
        problems.push(`${where}: ${layer} may not use ${specifier}`)
    } else if (specifier === 'orca' || specifier.startsWith('orca/')) {
      if (layer !== 'plugin' && layer !== 'ui')
        problems.push(`${where}: ${layer} may not import ${specifier}`)
    } else {
      problems.push(`${where}: bare import ${specifier}; runtime code may import only relative files`)
    }
  }
}

if (problems.length > 0) {
  console.error(`Layer boundary violations:\n${problems.map((p) => `  ${p}`).join('\n')}`)
  process.exit(1)
}
