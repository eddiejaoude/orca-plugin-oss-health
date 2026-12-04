import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext, NotVerifiedError } from '../context.ts'
import { emptySnapshot, fixtureNow, unavailable } from '../fixtures.ts'
import { citation } from './discover-citation.ts'

const run = (snapshot = emptySnapshot()) => citation.evaluate(createContext(snapshot, fixtureNow))

test('passes with CITATION.cff at the root, locally or on GitHub', () => {
  const local = run(emptySnapshot({ files: { 'README.md': '# Tool', 'CITATION.cff': 'cff-version: 1.2.0' } }))
  assert.equal(local.status, 'pass')
  assert.equal(local.files?.[0]?.path, 'CITATION.cff')
  assert.equal(run(emptySnapshot({ repoTree: ['README.md', 'CITATION.cff'] })).status, 'pass')
})

test('warns when the README asks to be cited and there is no citation file', () => {
  const signals = [
    'Archived at https://doi.org/10.5281/zenodo.1234567.',
    'DOI: 10.1000/xyz123',
    'Preprint: https://arxiv.org/abs/2101.00001',
    'See arXiv:2101.00001 for details.',
    '```bibtex\n@software{tool2026,\n  title = {Tool}\n}\n```',
    '# Tool\n\n## Citation\n\nSee below.',
    'How to cite\n-----------\n',
    'If you use this in research, please cite it.',
    'When citing this software, use the release DOI.',
  ]
  for (const text of signals) {
    const outcome = run(emptySnapshot({ files: { 'README.md': text } }))
    assert.equal(outcome.status, 'warn', text)
    assert.deepEqual(outcome.suggestedPaths, ['CITATION.cff'])
  }
})

test('does not count a citation file anywhere but the root, or with another case', () => {
  for (const path of ['docs/CITATION.cff', '.github/CITATION.cff', 'citation.cff']) {
    const outcome = run(emptySnapshot({ files: { 'README.md': 'Please cite our paper.', [path]: '' } }))
    assert.equal(outcome.status, 'warn', path)
  }
})

test('does not apply to a README without citation signals, or without a README', () => {
  const plain = [
    '# Tool\n\nA command-line tool. Run `tool --help` to get started.',
    'Cite sources in your issue reports.',
    '```\n## Citation\n```',
    'Version 10.1234/beta of the paper theme.',
  ]
  for (const text of plain) {
    const outcome = run(emptySnapshot({ files: { 'README.md': text } }))
    assert.equal(outcome.status, 'not_applicable', text)
    assert.match(outcome.evidence.join(' '), /no DOI, arXiv reference, BibTeX entry or request to cite/)
  }
  assert.equal(run().status, 'not_applicable')
})

test('is not verified when the README could not be read', () => {
  assert.throws(() => run(emptySnapshot({ repoTree: ['README.md'] })), NotVerifiedError)
  assert.throws(() => run({ ...emptySnapshot(), worktree: unavailable('network') }), NotVerifiedError)
})
