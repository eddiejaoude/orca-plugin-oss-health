// Validates orca-plugin.json against Orca's published manifest schema (snapshot in types/orca),
// so CI catches a broken manifest without an Orca install. `orca plugin validate .` remains the
// full check before a release.
import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'

const schema = JSON.parse(readFileSync('types/orca/orca-plugin.v2.schema.json', 'utf8')) as object
const manifest = JSON.parse(readFileSync('orca-plugin.json', 'utf8')) as unknown
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema)
if (!validate(manifest)) {
  for (const error of validate.errors ?? [])
    console.error(`orca-plugin.json${error.instancePath}: ${error.message}`)
  process.exit(1)
}
