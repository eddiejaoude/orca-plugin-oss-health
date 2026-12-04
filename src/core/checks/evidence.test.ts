import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext } from '../context.ts'
import { emptySnapshot, fixtureNow, linearTimeProblem } from '../fixtures.ts'
import { citation } from './discover-citation.ts'
import { securityPolicy } from './security-policy.ts'

const policy = (text: string) =>
  securityPolicy.evaluate(createContext(emptySnapshot({ files: { 'SECURITY.md': text } }), fixtureNow))
/** A GitHub Actions expression, as a workflow quoted in a community file writes it. */
const secret = `$${'{{ secrets.TOKEN }}'}`

test('warns on every placeholder pattern and on a body of only comments and headings', () => {
  for (const text of [
    '',
    '# Security\n<!-- Say how to report. -->',
    '<!-- one --> <!-- two -->\n## Reporting\n',
    'Report to [INSERT EMAIL].',
    'Report to [insert email].',
    'Report to <your email>.',
    'See <project-name>/issues.',
    'Report to {{email}}.',
    'Email {{ project name }} maintainers.',
    'Report it here.\n\n{{ maintainer\nemail }}',
    'Report it here.\nTODO:\n',
    'Report it here.\n  todo:  \r\nMore.',
    'Report it here.\n\n\t\nTODO:',
    '```\ncode\n```\n\nReport to {{ email }}.',
    '- Run `npm test`\n- Run `lint\n- Email {{ maintainer }} about `flaky tests',
    '## Run `tests\nEmail {{ maintainer }} about `flaky tests',
    '| Step | `run |\n| Contact | {{ maintainer }} `soon |',
    'Use \\`{{ name }}\\` here.',
    'Report to\n    {{ email }}',
    '- Report\n\n    to {{ email }}',
  ]) {
    const outcome = policy(text)
    assert.equal(outcome.status, 'warn', JSON.stringify(text))
    assert.match(outcome.evidence.join(' '), /empty or still contains template placeholders/)
  }
})

test('passes complete text that quotes template syntax as code or as a GitHub Actions expression', () => {
  for (const text of [
    `Our release workflow reads ${secret} and never prints it.`,
    `The workflow uses:\n\n\`\`\`yaml\nenv:\n  TOKEN: ${secret}\n  NAME: {{ name }}\n\`\`\`\n`,
    '~~~\n{{ placeholder }}\n~~~\nReport privately.',
    'Templates render `{{ name }}` from the config.',
    'Use ``{{ `name` }}`` in a template.',
    'Report privately. TODO: add a PGP key.',
    'Report privately. <!-- a note --> Thanks.',
    'Report to {{ email } today.',
    'Example:\n\n    {{ name }}\n\n    {{ more }}\nReport privately.',
    '## Use `{{ name }}`\nReport privately.',
    'Use \\\\`{{ name }}` here.',
  ]) {
    assert.equal(policy(text).status, 'pass', JSON.stringify(text))
  }
})

test('reads hostile community files in linear time', () => {
  const inputs: ((size: number) => string)[] = [
    (size) => '<!--'.repeat(size / 4),
    (size) => `Report.\n${'\n'.repeat(size)}`,
    (size) => `Report.\n${' \t\n'.repeat(size / 3)}`,
    (size) => `Report.\n${' '.repeat(size)}TODO`,
    (size) => `Report.\n${'   # '.repeat(size / 5)}`,
    (size) => `Report ${'{{'.repeat(size / 2)}`,
    (size) => `Report ${'{{'.repeat(size / 2)}} `,
    (size) => `Report ${'{{ }'.repeat(size / 4)}`,
    (size) => `Report ${'${{'.repeat(size / 3)}`,
    (size) => `Report {{ ${'` '.repeat(size / 2)}`,
    (size) => {
      let text = 'Report {{ '
      for (let run = 1; text.length < size; run += 1) text += `${'`'.repeat(run)} `
      return text
    },
    (size) => `Report {{ ${'\\\\`'.repeat(size / 3)}`,
    (size) => `Report {{ ${'\\'.repeat(size)}\``,
    (size) => `Report {{\n${'```\n'.repeat(size / 4)}`,
    (size) => `Report {{\n${'- `\n'.repeat(size / 4)}`,
    (size) => `Report {{\n${'| `\n'.repeat(size / 4)}`,
    (size) => `Report {{\n\n${'    `{{\n'.repeat(size / 8)}`,
  ]
  for (const input of inputs) assert.equal(linearTimeProblem(input, policy), undefined)
})

test('reads a CITATION.cff of comment lines alone in linear time', () => {
  const cff = (text: string) =>
    citation.evaluate(createContext(emptySnapshot({ files: { 'CITATION.cff': text } }), fixtureNow))
  assert.equal(cff(`cff-version: 1.2.0\n${'#\n'.repeat(64)}`).status, 'pass')
  assert.equal(
    linearTimeProblem((size) => `cff-version: 1.2.0\n${'#\n'.repeat(size / 2)}`, cff),
    undefined,
  )
})
