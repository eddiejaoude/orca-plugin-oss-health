// `pnpm run boundaries`: check tracked files and non-ignored additions under src, as shipped.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { boundaryProblems } from './boundaries.ts'

const paths = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'src'],
  {
    encoding: 'utf8',
  },
)
const files = new Map<string, string>()
for (const path of paths.split('\0')) {
  if (!path || files.has(path)) continue
  try {
    files.set(path, readFileSync(path, 'utf8'))
  } catch (error) {
    // A tracked file removed in the working tree is not a valid import target.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}
const problems = boundaryProblems(files)
if (problems.length > 0) {
  console.error(`Layer boundary violations:\n${problems.map((problem) => `  ${problem}`).join('\n')}`)
  process.exit(1)
}
