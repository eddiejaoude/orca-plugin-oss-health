import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext } from '../context.ts'
import { emptySnapshot, fixtureNow } from '../fixtures.ts'
import { citation } from './discover-citation.ts'
import { securityPolicy } from './security-policy.ts'

const policy = (text: string) =>
  securityPolicy.evaluate(createContext(emptySnapshot({ files: { 'SECURITY.md': text } }), fixtureNow))
const size = 256 * 1024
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
  ]) {
    assert.equal(policy(text).status, 'pass', JSON.stringify(text))
  }
})

test('reads hostile community files in linear time', () => {
  const files = [
    '<!--'.repeat(size / 4),
    `Report.\n${'\n'.repeat(size)}`,
    `Report.\n${' \t\n'.repeat(size / 3)}`,
    `Report.\n${' '.repeat(size)}TODO`,
    `Report.\n${'   # '.repeat(size / 5)}`,
    `Report ${'{{'.repeat(size / 2)}`,
    `Report ${'{{ }'.repeat(size / 4)}`,
    `Report ${'${{'.repeat(size / 3)}`,
    `Report {{ ${'` '.repeat(size / 2)}`,
    `Report {{ ${Array.from({ length: 720 }, (_, index) => `${'`'.repeat(index + 1)} `).join('')}`,
    `Report {{\n${'```\n'.repeat(size / 4)}`,
  ]
  for (const text of files) {
    const start = performance.now()
    policy(text)
    const elapsed = performance.now() - start
    assert.ok(elapsed < 100, `${JSON.stringify(text.slice(0, 12))}…: ${elapsed.toFixed(0)} ms`)
  }
})

test('reads a CITATION.cff of comment lines alone in linear time', () => {
  const text = `cff-version: 1.2.0\n${'#\n'.repeat(size / 2)}`
  const start = performance.now()
  const outcome = citation.evaluate(
    createContext(emptySnapshot({ files: { 'CITATION.cff': text } }), fixtureNow),
  )
  const elapsed = performance.now() - start
  assert.equal(outcome.status, 'pass')
  assert.ok(elapsed < 100, `${elapsed.toFixed(0)} ms`)
})
