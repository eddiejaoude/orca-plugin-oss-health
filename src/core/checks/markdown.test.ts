import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext } from '../context.ts'
import { emptySnapshot, fixtureNow, linearTimeProblem } from '../fixtures.ts'
import { readmeInstall } from './docs-readme-install.ts'

const install = (readme: string) =>
  readmeInstall.evaluate(createContext(emptySnapshot({ files: { 'README.md': readme } }), fixtureNow)).status

test('finds installation headings in every ATX and setext form', () => {
  for (const readme of [
    '# Install',
    '   ## Installation ##',
    '###\tSetup\t#  ',
    '###### Getting started #',
    'Intro\n\n## Quick start ##   \n',
    'Installation\n============',
    '```js `inline`\n## Install',
  ]) {
    assert.equal(install(readme), 'pass', JSON.stringify(readme))
  }
})

test('does not take code, paragraphs or malformed headings for installation headings', () => {
  for (const readme of [
    'Install it with npm.',
    '#Install',
    '####### Install',
    '    # Install',
    '```\n# Install\n```',
    '~~~~\n# Install\n~~~\n## Setup\n~~~~',
  ]) {
    assert.equal(install(readme), 'warn', JSON.stringify(readme))
  }
})

test('reads hostile README headings and fences in linear time', () => {
  const readmes: ((size: number) => string)[] = [
    (size) => `# a${' '.repeat(size)}#x`,
    (size) => `# a${' '.repeat(size)}x\r`,
    (size) => `## a${' #'.repeat(size / 2)}`,
    (size) => `${'#'.repeat(size)} Install`,
    (size) => `${'`'.repeat(size)}\rx`,
    (size) => `${'~'.repeat(size)}\u2028`,
    (size) => `Install\n${'='.repeat(size)}\r`,
  ]
  for (const readme of readmes) assert.equal(linearTimeProblem(readme, install), undefined)
})
