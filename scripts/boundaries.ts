// The layer rules in AGENTS.md (docs/mvp-spec.md §2.3). The engine (core, github, local, report)
// never depends on Orca, core and report stay portable, and no runtime file imports a package:
// Orca installs the plugin without `node_modules`, so a bare import that resolves here breaks on
// install. `pnpm run boundaries` applies them to every file under src.
import { posix } from 'node:path'
import { type ModuleReference, moduleReferences } from './imports.ts'

type Layer = 'core' | 'github' | 'local' | 'report' | 'plugin' | 'ui'

// Layers each layer may import.
const allowed: Record<Layer, readonly Layer[]> = {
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

/** Every extension Orca or Node loads as a module. */
const script = /\.(?:[cm]?[jt]s|[jt]sx)$/
/** Vendored Preact: `pnpm run vendor:check` guards it, so it only counts as an import target. */
const vendor = 'src/ui/vendor/'
/** The one plugin file the panel may import. */
const protocol = 'src/plugin/protocol.ts'

function layerOf(path: string): Layer | undefined {
  const [top, layer, ...rest] = path.split('/')
  if (top !== 'src' || rest.length === 0 || layer === undefined || !Object.hasOwn(allowed, layer))
    return undefined
  return layer as Layer
}

function referenceProblem(
  path: string,
  layer: Layer,
  { specifier, typeOnly }: ModuleReference,
  files: ReadonlyMap<string, string>,
): string | undefined {
  if (specifier === null) return 'imports a computed specifier, which this check cannot follow'
  if (specifier.startsWith('.')) {
    const target = posix.join(posix.dirname(path), specifier)
    const targetLayer = layerOf(target)
    if (!files.has(target)) {
      return `imports ${specifier}, which is not a file under src (relative imports name the file, extension included)`
    }
    if (!targetLayer) return `imports ${specifier}, outside the layer folders`
    if (!allowed[layer].includes(targetLayer)) return `${layer} may not import ${targetLayer} (${specifier})`
    if (layer === 'ui' && targetLayer === 'plugin' && target !== protocol) {
      return `ui may import only ${protocol} from plugin (${specifier})`
    }
    return undefined
  }
  if (specifier.startsWith('node:')) {
    // Tests run in Node whatever layer they cover.
    return mayUseNode[layer] || path.endsWith('.test.ts') ? undefined : `${layer} may not use ${specifier}`
  }
  if (specifier === 'orca' || specifier.startsWith('orca/')) {
    if (layer !== 'plugin' && layer !== 'ui') return `${layer} may not import ${specifier}`
    return typeOnly
      ? undefined
      : `imports ${specifier} as a value; Orca provides types only, so use import type`
  }
  return `imports the package ${specifier}; runtime code imports only relative files, node: built-ins and orca types`
}

/**
 * Every rule broken among `files`: repository-relative POSIX paths under `src/`, each with its
 * text. A file outside the six layer folders, and a test file `node --test` would never run, are
 * problems in themselves.
 */
export function boundaryProblems(files: ReadonlyMap<string, string>): string[] {
  const problems: string[] = []
  const layers = new Map<string, Layer>()
  const sources = new Map<string, string>()
  for (const [path, text] of files) {
    if (path.startsWith(vendor)) continue
    const layer = layerOf(path)
    if (!layer) {
      problems.push(`${path}: is outside the layer folders (core, report, github, local, plugin, ui)`)
    } else if (script.test(path) && /\.test\.[^./]+$/.test(path) && !path.endsWith('.test.ts')) {
      problems.push(`${path}: name tests *.test.ts, the only test files node --test runs`)
    } else if (script.test(path)) {
      layers.set(path, layer)
      sources.set(path, text)
    }
  }
  const references = moduleReferences(sources)
  for (const [path, layer] of layers) {
    for (const reference of references.get(path) ?? []) {
      const problem = referenceProblem(path, layer, reference, files)
      if (problem) problems.push(`${path}: ${problem}`)
    }
  }
  return problems
}
