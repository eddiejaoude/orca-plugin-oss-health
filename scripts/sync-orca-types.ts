// Refreshes the committed Orca typings, manifest schema and licence in types/orca.
// Run this whenever the repository pins a new Orca snapshot.
// Everything is fetched and generated before types/orca is replaced, so a failure (offline, or no
// `v<version>` tag for a pre-release Orca) leaves the snapshot as it was.
import { execFileSync } from 'node:child_process'
import { cpSync, rmSync, writeFileSync } from 'node:fs'

const orcaVersion = execFileSync('orca', ['--version'], { encoding: 'utf8' }).trim()
const upstream = `https://raw.githubusercontent.com/stablyai/orca/v${orcaVersion}`
async function download(path: string): Promise<string> {
  const url = `${upstream}/${path}`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not fetch ${url}: ${response.status}`)
  return response.text()
}
const [schema, licence] = await Promise.all([
  download('docs/schemas/plugins/orca-plugin.v2.schema.json'),
  download('LICENSE'),
])
execFileSync('orca', ['plugin', 'types', '.'], { stdio: 'inherit' })
rmSync('types/orca', { recursive: true, force: true })
cpSync('.orca/types', 'types/orca', {
  recursive: true,
  filter: (source) => !source.endsWith('tsconfig.json'),
})
writeFileSync('types/orca/orca-plugin.v2.schema.json', schema)
writeFileSync('types/orca/LICENSE', licence)
writeFileSync('types/orca/VERSION', `${orcaVersion}\n`)
console.warn(`types/orca synced from Orca ${orcaVersion}`)
