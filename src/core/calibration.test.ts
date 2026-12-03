import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { buildReport } from './audit.ts'
import { checks } from './checks/index.ts'
import { available, emptyRepo, emptySnapshot, fixtureNow } from './fixtures.ts'
import type { RepoSnapshot } from './types.ts'

const recorded = JSON.parse(
  readFileSync(new URL('./__fixtures__/public-audits.json', import.meta.url), 'utf8'),
) as RepoSnapshot[]

test('public calibration distinguishes mature projects and acknowledges limited archived evidence', () => {
  const audits = new Map(
    recorded.map((snapshot) => [
      snapshot.repo?.fullName,
      buildReport(checks, snapshot, { now: new Date(snapshot.collectedAt) }),
    ]),
  )
  assert.equal(audits.size, 20)
  for (const [name, report] of audits) {
    assert.equal(report.repository.visibility, 'public', name)
    assert.ok(report.score.value !== null && report.score.value >= 0 && report.score.value <= 100, name)
  }
  for (const name of ['astral-sh/uv', 'cli/cli', 'curl/curl', 'preactjs/preact']) {
    const report = audits.get(name)
    assert.equal(report?.score.display, 'full', name)
    assert.ok((report?.score.value ?? 0) > 85, name)
  }
  for (const name of ['atom/atom', 'facebookarchive/flux']) {
    const report = audits.get(name)
    assert.equal(report?.repository.archived, true, name)
    assert.equal(
      report?.results.find(({ id }) => id === 'maintenance.recent-commit')?.status,
      'not_applicable',
    )
  }
  // A recognized licence using the MIT-LICENSE spelling must not trigger the critical cap.
  const rails = audits.get('rails/rails')
  assert.equal(rails?.results.find(({ id }) => id === 'docs.license-file')?.files[0]?.path, 'MIT-LICENSE')
  assert.equal(rails?.results.find(({ id }) => id === 'discover.license-detected')?.status, 'pass')
  assert.equal(rails?.score.capped, false)
})

test('a brand-new project with only a README and licence does not score as established', () => {
  const snapshot = emptySnapshot({
    files: {
      'README.md': `# New library\n\n${'A new project with only an overview. '.repeat(10)}`,
      LICENSE: 'MIT',
    },
    github: { repo: available(emptyRepo({ license: 'MIT' })) },
  })
  const { score } = buildReport(checks, snapshot, { now: fixtureNow })
  assert.ok(score.value !== null && score.value < 40)
  assert.equal(score.level, 'getting-started')
})
