// Refreshes the committed Orca typings and manifest schema in types/orca from the Orca installed
// here. CI has no Orca install, so they are committed; run this whenever `engines.orca` changes.
// Everything is fetched and generated before types/orca is replaced, so a failure (offline, or no
// `v<version>` tag for a pre-release Orca) leaves the snapshot as it was.
import { execFileSync } from 'node:child_process'
import { cpSync, rmSync, writeFileSync } from 'node:fs'

const orcaVersion = execFileSync('orca', ['--version'], { encoding: 'utf8' }).trim()
const schemaUrl = `https://raw.githubusercontent.com/stablyai/orca/v${orcaVersion}/docs/schemas/plugins/orca-plugin.v2.schema.json`
const response = await fetch(schemaUrl)
if (!response.ok) throw new Error(`Could not fetch ${schemaUrl}: ${response.status}`)
const schema = await response.text()
execFileSync('orca', ['plugin', 'types', '.'], { stdio: 'inherit' })
rmSync('types/orca', { recursive: true, force: true })
cpSync('.orca/types', 'types/orca', {
  recursive: true,
  filter: (source) => !source.endsWith('tsconfig.json'),
})
writeFileSync('types/orca/orca-plugin.v2.schema.json', schema)
writeFileSync('types/orca/VERSION', `${orcaVersion}\n`)
console.warn(`types/orca synced from Orca ${orcaVersion}`)
