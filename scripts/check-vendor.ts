import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { committedFiles, preactDir, preactFiles } from './vendor.ts'

const expected = preactFiles()
const problems: string[] = []
for (const [name, content] of expected) {
  let actual: string | null = null
  try {
    actual = readFileSync(join(preactDir, name), 'utf8')
  } catch {}
  if (actual !== content) problems.push(`${preactDir}/${name} differs from the pinned package`)
}
for (const name of committedFiles()) {
  if (!expected.has(name)) problems.push(`${preactDir}/${name} is not part of the vendored package`)
}
if (problems.length > 0) {
  console.error(`${problems.join('\n')}\nRun pnpm run vendor:preact.`)
  process.exit(1)
}
