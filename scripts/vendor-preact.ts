import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { preactDir, preactFiles } from './vendor.ts'

const files = preactFiles()
rmSync(preactDir, { recursive: true, force: true })
for (const [name, content] of files) {
  mkdirSync(dirname(join(preactDir, name)), { recursive: true })
  writeFileSync(join(preactDir, name), content)
}
console.warn(`Vendored ${files.get('VERSION')?.split('\n')[0]} (${files.size} files) into ${preactDir}`)
