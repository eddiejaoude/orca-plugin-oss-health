import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { buildReport } from '../audit.ts'
import { createContext, NotVerifiedError } from '../context.ts'
import {
  available,
  emptySnapshot,
  fixtureNow,
  linearTimeProblem,
  listing,
  unavailable,
  worktree,
} from '../fixtures.ts'
import type { RepoSnapshot } from '../types.ts'
import { citation } from './discover-citation.ts'
import { checks } from './index.ts'

const run = (snapshot = emptySnapshot()) => citation.evaluate(createContext(snapshot, fixtureNow))

test('passes with CITATION.cff at the root, locally or on GitHub', () => {
  const local = run(
    emptySnapshot({ files: { 'README.md': '# Tool', 'CITATION.cff': 'cff-version: 1.2.0\ntitle: Tool' } }),
  )
  assert.equal(local.status, 'pass')
  assert.equal(local.files?.[0]?.path, 'CITATION.cff')
  const remote = run(emptySnapshot({ repoTree: ['README.md', 'CITATION.cff'] }))
  assert.equal(remote.status, 'pass')
  assert.match(remote.evidence.join(' '), /content not checked/)
  const both = run(emptySnapshot({ repoTree: ['CITATION.CFF', 'CITATION.cff'] }))
  assert.equal(both.status, 'pass')
  assert.equal(both.files?.[0]?.path, 'CITATION.cff')
})

test('warns when a readable CITATION.cff is empty or still holds placeholders', () => {
  for (const text of [
    '',
    '# Generated skeleton\n',
    '#comment without a space\n#another\n',
    'cff-version: 1.2.0\nauthors:\n  - name: [INSERT AUTHOR]',
    [
      'cff-version: 1.2.0',
      'message: Cite it',
      'title: Widget',
      'authors:',
      '    # Replace with the real authors',
      '    - family-names: "{{ family_name }}"',
      '      given-names: "{{ given_name }}"',
    ].join('\n'),
    'cff-version: 1.2.0\npreferred-citation:\n\n    title: "{{ title }}"\n    type: article',
  ]) {
    const outcome = run(emptySnapshot({ files: { 'CITATION.cff': text } }))
    assert.equal(outcome.status, 'warn', JSON.stringify(text))
    assert.match(outcome.evidence.join(' '), /empty or still contains template placeholders/)
  }
})

test('passes a valid CITATION.cff that quotes a BibTeX title in YAML comments', () => {
  const spack = [
    '# If you use this software, cite it as below. BibTeX:',
    '# @inproceedings{Gamblin_The_Spack_Package_2015,',
    '#     title = {{The Spack Package Manager: Bringing Order to HPC Software Chaos}},',
    '# }',
    'cff-version: 1.2.0',
    'message: If you use this software, please cite it as below.',
    'title: The Spack Package Manager',
    'authors:',
    '  - family-names: Gamblin',
    '    given-names: Todd',
  ].join('\n')
  assert.equal(run(emptySnapshot({ files: { 'CITATION.cff': spack } })).status, 'pass')
})

test('matches hostile README headings in linear time', () => {
  const headings: ((size: number) => string)[] = [
    (size) => `# ${':1'.repeat(size / 2)}`,
    (size) => `${':1'.repeat(size / 2)}\n---`,
    (size) => `# :${'1'.repeat(size)}`,
    (size) => `# Citing A${'_'.repeat(size)}!`,
    (size) => `# Citing A${'.a'.repeat(size / 2)}!`,
    (size) => `# ${'*'.repeat(size)}x`,
  ]
  const readme = (text: string) => run(emptySnapshot({ files: { 'README.md': text } }))
  for (const heading of headings) assert.equal(linearTimeProblem(heading, readme), undefined)
})

test('warns on a root citation file GitHub does not read, even without README content', () => {
  for (const path of [
    'citation.cff',
    'CITATION.bib',
    'CITATION',
    'Citation.md',
    'CITATION.txt',
    'CITATION.rst',
  ]) {
    const outcome = run(emptySnapshot({ repoTree: ['README.md', path] }))
    assert.equal(outcome.status, 'warn', path)
    assert.match(
      outcome.evidence.join(' '),
      new RegExp(`Found ${path.replace('.', '\\.')}, but GitHub reads only`),
    )
    assert.deepEqual(outcome.suggestedPaths, ['CITATION.cff'])
  }
})

test('does not count source files or web pages named citation', () => {
  for (const path of ['citation.py', 'citation.js', 'citation.php', 'Citation.java', 'citation.html']) {
    for (const snapshot of [
      emptySnapshot({ repoTree: ['README.md', path] }),
      emptySnapshot({ files: { 'README.md': '# Tool', [path]: '' } }),
    ]) {
      assert.equal(run(snapshot).status, 'not_applicable', path)
    }
  }
})

test('warns when the README asks to be cited and there is no citation file', () => {
  const signals = [
    'Archived at https://doi.org/10.5281/zenodo.1234567.',
    'DOI: 10.1000/xyz123',
    'doi 10.1000/xyz123',
    '[![DOI](https://zenodo.org/badge/latestdoi/123456)](https://zenodo.org/badge/latestdoi/123456)',
    'Preprint: https://arxiv.org/abs/2101.00001',
    'See arXiv:2101.00001 for details.',
    '```bibtex\n@software{tool2026,\n  title = {Tool}\n}\n```',
    '@dataset{tool_data,\n  title = {Data}\n}',
    '@unpublished{draft,\n  title = {Draft}\n}',
    '@conference{talk,\n  title = {Talk}\n}',
    '# Tool\n\n## Citation\n\nSee below.',
    '## 📖 Citation',
    '## 5. Citation',
    '## Citing JAX',
    '## Citing `napari`',
    '## **Citation**',
    '## :books: Citation',
    '## CITATION',
    '## How to cite this software',
    '## Cite us',
    'How to cite\n-----------\n',
    'If you use this in research, please cite it.',
    'If you use it, please cite:',
    'When citing this software, use the release DOI.',
    'You can cite this\npaper as follows.',
    'If it helps, consider citing:',
  ]
  for (const text of signals) {
    const outcome = run(emptySnapshot({ files: { 'README.md': text } }))
    assert.equal(outcome.status, 'warn', text)
    assert.deepEqual(outcome.suggestedPaths, ['CITATION.cff'])
  }
  const heading = run(emptySnapshot({ files: { 'README.md': '## Citation' } }))
  assert.match(heading.evidence.join(' '), /citation heading/)
})

test('does not count a citation file outside the root', () => {
  for (const path of ['docs/CITATION.cff', '.github/CITATION.cff']) {
    const outcome = run(emptySnapshot({ files: { 'README.md': 'Please cite our paper.', [path]: '' } }))
    assert.equal(outcome.status, 'warn', path)
    assert.match(outcome.evidence.join(' '), /The README has a request to cite/)
  }
})

test('does not apply to a README without citation signals, or without a README', () => {
  const plain = [
    '# Tool\n\nA command-line tool. Run `tool --help` to get started.',
    'Cite sources in your issue reports.',
    'When adding an entry, please cite a source.',
    'In your pull request, please cite the issue number.',
    'This plugin teaches students how to cite sources in Markdown.',
    '## Citation styles',
    '## Citing sources in your notes',
    '## Citing sources',
    '## How to cite sources',
    '## Cite your sources',
    'When you report a regression, please cite this issue.',
    'Please cite it in the pull request.',
    'Contributors should consider citing sources for every claim.',
    '```\n## Citation\n```',
    'Version 10.1234/beta of the paper theme.',
  ]
  for (const text of plain) {
    const outcome = run(emptySnapshot({ files: { 'README.md': text } }))
    assert.equal(outcome.status, 'not_applicable', text)
    assert.match(
      outcome.evidence.join(' '),
      /no DOI, arXiv reference, BibTeX entry, citation heading or request to cite/,
    )
  }
  assert.equal(run().status, 'not_applicable')
})

test('does not apply when the README content was not checked, remotely or locally', () => {
  const unreadable: RepoSnapshot = {
    ...emptySnapshot(),
    worktree: available(worktree({}, { listing: listing('worktree', ['README.md']) })),
  }
  for (const snapshot of [emptySnapshot({ repoTree: ['README.md'] }), unreadable]) {
    const outcome = run(snapshot)
    assert.equal(outcome.status, 'not_applicable')
    assert.match(outcome.evidence.join(' '), /README content not checked/)
  }
})

test('costs no coverage on the recorded remote audit of golang/go', () => {
  const recorded = JSON.parse(
    readFileSync(new URL('../__fixtures__/public-audits.json', import.meta.url), 'utf8'),
  ) as RepoSnapshot[]
  const go = recorded.find((snapshot) => snapshot.repo?.fullName === 'golang/go')
  assert.ok(go)
  const { score } = buildReport(checks, go, { now: new Date(go.collectedAt) })
  assert.equal(score.display, 'full')
})

test('is not verified when the file listing could not be read', () => {
  assert.throws(() => run({ ...emptySnapshot(), worktree: unavailable('network') }), NotVerifiedError)
})
