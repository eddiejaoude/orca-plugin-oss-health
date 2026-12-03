import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { boundaryProblems } from './boundaries.ts'

// Files the probes import. A vendored file is only an import target: its bare import is not reported.
const tree: [string, string][] = [
  ['src/core/types.ts', 'export type Id = string\n'],
  ['src/plugin/protocol.ts', 'export type Request = string\n'],
  ['src/plugin/worker.ts', 'export default function activate(): void {}\n'],
  ['src/ui/vendor/preact/src/index.js', "export * from 'preact'\n"],
]

// One probe file per form; `problem` is what the check must report for it, or null for nothing.
const probes: { form: string; path: string; source: string; problem: RegExp | null }[] = [
  {
    form: 'a side-effect import',
    path: 'src/core/side-effect.ts',
    source: "import 'preact'\n",
    problem: /the package preact/,
  },
  {
    form: 'a multi-line import with a quote in a comment',
    path: 'src/core/comment.ts',
    source: "import {\n  pad, // it's here\n} from 'left-pad'\n",
    problem: /the package left-pad/,
  },
  {
    form: 'a template-literal dynamic import',
    path: 'src/core/template.ts',
    source: 'export const lazy = import(`preact`)\n',
    problem: /the package preact/,
  },
  {
    form: 'a computed dynamic import',
    path: 'src/core/computed.ts',
    source: "const name = 'preact'\nexport const lazy = import(name)\n",
    problem: /computed specifier/,
  },
  {
    form: 'export from a package',
    path: 'src/core/reexport.ts',
    source: "export { h } from 'preact'\n",
    problem: /the package preact/,
  },
  {
    form: 'an import after a regular expression and JSX text with quotes',
    path: 'src/ui/note.tsx',
    source:
      "const quote = /'/\nexport const note = <p>Don't {quote.source}</p>\nimport pad from 'left-pad'\n",
    problem: /the package left-pad/,
  },
  {
    form: 'an import-equals declaration',
    path: 'src/local/import-equals.cts',
    source: "import pad = require('left-pad')\n",
    problem: /the package left-pad/,
  },
  {
    form: 'a type import expression from orca in the engine',
    path: 'src/core/import-type.ts',
    source: "export type Worker = import('orca/worker').OrcaWorkerApi\n",
    problem: /core may not import orca\/worker/,
  },
  {
    form: 'a type re-export from orca in the panel',
    path: 'src/ui/export-type.ts',
    source: "export type { OrcaPanelApi } from 'orca/panel'\n",
    problem: null,
  },
  {
    form: 'ordinary call expressions and JSDoc imports',
    path: 'src/ui/ordinary.js',
    source: "/** @import { x } from 'left-pad' */\nconsole.log('left-pad')\n",
    problem: null,
  },
  {
    form: 'a package in a nested dynamic import',
    path: 'src/ui/nested.ts',
    source: "export const load = () => import('left-pad')\n",
    problem: /the package left-pad/,
  },
  {
    form: 'an import across layers',
    path: 'src/core/layer.ts',
    source: "export * from '../plugin/protocol.ts'\n",
    problem: /core may not import plugin/,
  },
  {
    form: 'node: in a portable layer',
    path: 'src/report/node.ts',
    source: "import { readFileSync } from 'node:fs'\n",
    problem: /report may not use node:fs/,
  },
  {
    form: 'node: in a test',
    path: 'src/core/node.test.ts',
    source: "import assert from 'node:assert/strict'\n",
    problem: null,
  },
  {
    form: 'a relative import without its extension',
    path: 'src/core/extensionless.ts',
    source: "export * from './types'\n",
    problem: /not a file under src/,
  },
  {
    form: 'a relative import from outside src',
    path: 'src/core/outside.ts',
    source: "import manifest from '../../orca-plugin.json' with { type: 'json' }\n",
    problem: /not a file under src/,
  },
  {
    form: 'a value import from orca',
    path: 'src/plugin/value.ts',
    source: "import { storage } from 'orca'\n",
    problem: /orca as a value/,
  },
  {
    form: 'an inline type import from orca, which still loads the module',
    path: 'src/plugin/inline-type.ts',
    source: "import { type OrcaWorkerApi } from 'orca/worker'\n",
    problem: /orca\/worker as a value/,
  },
  {
    form: 'import type from orca in the plugin',
    path: 'src/plugin/types.ts',
    source: "import type { OrcaWorkerApi } from 'orca/worker'\nexport type { OrcaWorkerApi }\n",
    problem: null,
  },
  {
    form: 'orca types in the engine',
    path: 'src/github/orca.ts',
    source: "import type { OrcaWorkerApi } from 'orca/worker'\n",
    problem: /github may not import orca\/worker/,
  },
  {
    form: 'a plugin file other than the protocol in the panel',
    path: 'src/ui/worker.ts',
    source: "import '../plugin/worker.ts'\n",
    problem: /ui may import only src\/plugin\/protocol\.ts/,
  },
  {
    form: 'the protocol and vendored Preact in the panel',
    path: 'src/ui/panel.ts',
    source:
      "import type { Request } from '../plugin/protocol.ts'\nimport { render } from './vendor/preact/src/index.js'\n",
    problem: null,
  },
  {
    form: 'a package in a .js file',
    path: 'src/github/client.js',
    source: "import pad from 'left-pad'\n",
    problem: /the package left-pad/,
  },
  {
    form: 'a package in a .mjs file',
    path: 'src/local/git.mjs',
    source: "export * from 'left-pad'\n",
    problem: /the package left-pad/,
  },
  {
    form: 'a package in a .jsx file',
    path: 'src/ui/view.jsx',
    source: "import pad from 'left-pad'\n",
    problem: /the package left-pad/,
  },
  {
    form: 'require in a .cjs file',
    path: 'src/local/legacy.cjs',
    source: "const pad = require('left-pad')\n",
    problem: /the package left-pad/,
  },
  {
    form: 'a file directly in src',
    path: 'src/x.ts',
    source: 'export const x = 1\n',
    problem: /outside the layer folders/,
  },
  {
    form: 'a file in an unknown folder',
    path: 'src/misc/x.ts',
    source: 'export const x = 1\n',
    problem: /outside the layer folders/,
  },
  {
    form: 'a .test.tsx file, which node --test never runs',
    path: 'src/ui/panel.test.tsx',
    source: "import { test } from 'node:test'\n",
    problem: /name tests \*\.test\.ts/,
  },
]

const problems = boundaryProblems(
  new Map([...tree, ...probes.map(({ path, source }) => [path, source] as const)]),
)

for (const { form, path, problem } of probes) {
  test(`${problem ? 'reports' : 'allows'} ${form}`, () => {
    const reported = problems.filter((line) => line.startsWith(`${path}: `))
    if (problem) {
      assert.equal(reported.length, 1, reported.join('\n'))
      assert.match(reported.join('\n'), problem)
    } else {
      assert.deepEqual(reported, [])
    }
  })
}

test('reports nothing for vendored files', () => {
  assert.deepEqual(
    problems.filter((line) => line.startsWith('src/ui/vendor/')),
    [],
  )
})

const policy = {
  core: { layers: ['core'], node: false, orca: false },
  report: { layers: ['report', 'core'], node: false, orca: false },
  github: { layers: ['github', 'core'], node: true, orca: false },
  local: { layers: ['local', 'core'], node: true, orca: false },
  plugin: { layers: ['plugin', 'core', 'github', 'local', 'report'], node: true, orca: true },
  ui: { layers: ['ui', 'core', 'report', 'plugin'], node: false, orca: true },
}

test('enforces the complete relative, Node and Orca import policy', () => {
  const layers = Object.keys(policy)
  const targets = new Map(layers.map((layer) => [layer, layer === 'plugin' ? 'protocol.ts' : 'module.ts']))
  const sources = new Map(layers.map((layer) => [`src/${layer}/${targets.get(layer)}`, 'export {}\n']))
  const denials = new Map<string, RegExp>()
  for (const [from, rule] of Object.entries(policy)) {
    for (const to of layers) {
      const path = `src/${from}/to-${to}.ts`
      sources.set(path, `import '../${to}/${targets.get(to)}'\n`)
      if (!rule.layers.includes(to)) denials.set(path, new RegExp(`${from} may not import ${to}`))
    }
    for (const [file, source, allowed, reason] of [
      ['node', "import 'node:fs'", rule.node, /may not use node:fs/],
      ['orca-type', "import type { X } from 'orca'", rule.orca, /may not import orca/],
      ['orca-value', "import 'orca'", false, rule.orca ? /orca as a value/ : /may not import orca/],
    ] as const) {
      const path = `src/${from}/${file}.ts`
      sources.set(path, source)
      if (!allowed) denials.set(path, reason)
    }
  }
  const reported = boundaryProblems(sources)
  for (const [path, reason] of denials) {
    assert.match(reported.filter((line) => line.startsWith(`${path}: `)).join('\n'), reason, path)
  }
  assert.equal(reported.length, denials.size, reported.join('\n'))
})

test('checks new source files but ignores worktree clutter', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'oss-health-boundaries-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const env = { ...process.env }
  const gitVariables = execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' })
  for (const key of gitVariables.trim().split('\n')) {
    delete env[key]
  }
  execFileSync('git', ['init', '-q'], { cwd, env })
  mkdirSync(join(cwd, 'src', 'core'), { recursive: true })
  writeFileSync(join(cwd, '.gitignore'), '.DS_Store\n')
  writeFileSync(join(cwd, 'src', '.DS_Store'), 'local metadata')
  const entry = fileURLToPath(new URL('./check-boundaries.ts', import.meta.url))
  const run = () => execFileSync(process.execPath, [entry], { cwd, env, stdio: 'pipe' })
  assert.equal(run().toString(), '')
  writeFileSync(join(cwd, 'src', 'core', 'bad.ts'), "import 'left-pad'\n")
  assert.throws(run, /src\/core\/bad\.ts: imports the package left-pad/)
})
