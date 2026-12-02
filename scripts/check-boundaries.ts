// `pnpm run boundaries`: checks every file under src against the layer rules in boundaries.ts.
import { readdirSync, readFileSync } from 'node:fs'
import { boundaryProblems } from './boundaries.ts'

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`
    return entry.isDirectory() ? walk(path) : [path]
  })
}

const problems = boundaryProblems(new Map(walk('src').map((path) => [path, readFileSync(path, 'utf8')])))
if (problems.length > 0) {
  console.error(`Layer boundary violations:\n${problems.map((problem) => `  ${problem}`).join('\n')}`)
  process.exit(1)
}
