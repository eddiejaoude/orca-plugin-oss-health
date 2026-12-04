import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from '../audit.ts'
import { impactWeight } from '../categories.ts'
import {
  available,
  emptyRepo,
  emptySnapshot,
  fixtureNow,
  listing,
  unavailable,
  worktree,
} from '../fixtures.ts'
import { runChecks } from '../runner.ts'
import type { CheckStatus, RepoSnapshot } from '../types.ts'
import { checks } from './index.ts'
import { checkThresholds } from './thresholds.ts'

const now = fixtureNow
const empty = emptySnapshot()
const withFiles = (files: Record<string, string>) => emptySnapshot({ files })
const project = withFiles({
  'README.md': `# Project\n\n${'A clear explanation of what the project does. '.repeat(10)}\n## Quick start\n## Usage\n`,
  'LICENSE-MIT': 'Licence',
  'CONTRIBUTING.md': 'Follow the contribution guide. '.repeat(10),
  'CODE_OF_CONDUCT.md': 'Please be respectful and report problems privately.',
  '.github/ISSUE_TEMPLATE/report.yml': 'name: Report a problem',
  'docs/PULL_REQUEST_TEMPLATE/change.md': 'Explain and verify the change.',
  'SECURITY.md': 'Report vulnerabilities to the maintainer privately.',
  'docs/SUPPORT.md': 'Ask questions in Discussions.',
  'package.json': '{"private": false}',
  'CHANGELOG-1.x.md': 'Notable changes',
  '.gitlab-ci.yml': 'CI runs tests',
  '.renovaterc': '{}',
  'CITATION.cff': 'cff-version: 1.2.0',
})
const release = { tagName: 'v1.0.0', publishedAt: '2026-01-01T12:00:00Z', bodyLength: 30 }
const healthy: RepoSnapshot = {
  ...project,
  github: {
    ...project.github,
    repo: available(emptyRepo({ hasDescription: true, topicCount: 3, hasHomepage: true, license: 'MIT' })),
    privateVulnerabilityReporting: available(true),
    goodFirstIssues: available(2),
    defaultBranch: available({ name: 'main', protected: true, lastCommitAt: '2026-05-29T12:00:00Z' }),
    latestRelease: available(release),
  },
}

function expectStatus(snapshot: RepoSnapshot, id: string, status: CheckStatus) {
  const check = checks.find((candidate) => candidate.id === id)
  if (!check) assert.fail(`No check ${id}`)
  const [result] = runChecks([check], snapshot, { now })
  assert.equal(result?.status, status, `${id}: ${result?.message ?? result?.evidence.join(' ')}`)
  return result
}

test('all 25 rules pass when their evidence is present', () => {
  assert.equal(new Set(checks.map(({ id }) => id)).size, 25)
  assert.equal(
    checks.reduce((total, check) => total + impactWeight[check.impact], 0),
    54,
  )
  for (const check of checks) expectStatus(healthy, check.id, 'pass')
})

test('missing practices have predictable outcomes; inapplicable checks do not fail', () => {
  const expected: [string, CheckStatus][] = [
    ['docs.readme', 'fail'],
    ['docs.readme-install', 'not_applicable'],
    ['docs.readme-usage', 'not_applicable'],
    ['docs.license-file', 'fail'],
    ['contrib.contributing', 'fail'],
    ['contrib.code-of-conduct', 'fail'],
    ['contrib.issue-templates', 'fail'],
    ['contrib.pr-template', 'fail'],
    ['contrib.good-first-issues', 'warn'],
    ['contrib.support', 'fail'],
    ['discover.description', 'fail'],
    ['discover.topics', 'fail'],
    ['discover.homepage', 'warn'],
    ['discover.license-detected', 'not_applicable'],
    ['discover.citation', 'not_applicable'],
    ['security.policy', 'fail'],
    ['security.private-reporting', 'fail'],
    ['security.dependency-updates', 'not_applicable'],
    ['security.ci', 'fail'],
    ['security.default-branch-protected', 'fail'],
    ['release.published', 'not_applicable'],
    ['release.changelog', 'not_applicable'],
    ['release.recency', 'not_applicable'],
  ]
  for (const [id, status] of expected) expectStatus(empty, id, status)
  const noFeedback: RepoSnapshot = {
    ...empty,
    github: { ...empty.github, repo: available(emptyRepo({ hasIssues: false })) },
  }
  expectStatus(noFeedback, 'contrib.feedback-channel', 'fail')
  expectStatus(noFeedback, 'contrib.issue-templates', 'not_applicable')
  expectStatus(noFeedback, 'contrib.good-first-issues', 'not_applicable')
})

test('every rule distinguishes unavailable facts from a missing practice', () => {
  const missing = unavailable<never>('network')
  const offline: RepoSnapshot = {
    ...empty,
    worktree: missing,
    ownerDefaults: missing,
    github: {
      ...empty.github,
      repo: missing,
      defaultBranch: missing,
      privateVulnerabilityReporting: missing,
      goodFirstIssues: missing,
      latestRelease: missing,
    },
  }
  for (const check of checks) expectStatus(offline, check.id, 'not_verified')
})

test('Markdown headings in fences do not count, and non-Markdown and remote README are distinct', () => {
  const fenced = withFiles({ 'README.md': '~~~~markdown\n## Install\n~~~\n# Still fenced\n~~~~\n' })
  expectStatus(fenced, 'docs.readme-install', 'warn')
  expectStatus(fenced, 'docs.readme-usage', 'pass')
  expectStatus(withFiles({ 'README.md': 'Quick start\n-----------\n' }), 'docs.readme-install', 'pass')
  expectStatus(withFiles({ 'README.md': '# Hello' }), 'docs.readme-usage', 'warn')
  expectStatus(withFiles({ 'README.rst': '# Install' }), 'docs.readme-install', 'not_applicable')
  const remote = emptySnapshot({ repoTree: ['README.md'] })
  expectStatus(remote, 'docs.readme', 'pass')
  expectStatus(remote, 'docs.readme-install', 'not_verified')
  expectStatus(remote, 'docs.readme-usage', 'not_verified')
  expectStatus(remote, 'discover.citation', 'not_applicable')
})

test('community warnings require readable content and inheritable alternatives work offline', () => {
  const placeholder = withFiles({
    'CODE_OF_CONDUCT.md': '# Conduct\n<!-- guidance -->',
    'SECURITY.md': 'Send reports to {{email}}.',
  })
  expectStatus(placeholder, 'contrib.code-of-conduct', 'warn')
  expectStatus(placeholder, 'security.policy', 'warn')
  const inherited = emptySnapshot({ ownerDefaults: ['SECURITY.md', 'CONTRIBUTING.md'] })
  const result = expectStatus(inherited, 'security.policy', 'pass')
  assert.equal(result?.files[0]?.source, 'owner-defaults')
  assert.match(result?.evidence[0] ?? '', /content not checked/)
  const local = withFiles({
    '.github/ISSUE_TEMPLATE/config.yml': '',
    'ISSUE_TEMPLATE.md': '',
    'PULL_REQUEST_TEMPLATE/pr.md': '',
  })
  const offline: RepoSnapshot = { ...local, ownerDefaults: unavailable('network') }
  expectStatus(offline, 'contrib.issue-templates', 'pass')
  expectStatus(offline, 'contrib.pr-template', 'pass')
  expectStatus(withFiles({ '.github/ISSUE_TEMPLATE/config.yml': '' }), 'contrib.issue-templates', 'fail')

  const guide = 'Follow this setup and test guide before opening a pull request. '.repeat(10)
  expectStatus(
    withFiles({
      'CONTRIBUTING.md': `${guide}\n\`\`\`sh\ngit clone https://github.com/<your-username>/widget.git\n\`\`\`\n`,
    }),
    'contrib.contributing',
    'pass',
  )
  expectStatus(
    withFiles({
      'CONTRIBUTING.md': `${guide}\nReplace \`<your-username>\` with your GitHub username.\n`,
    }),
    'contrib.contributing',
    'pass',
  )
  expectStatus(
    withFiles({
      'CONTRIBUTING.md': `${guide}\nEmail <your email address> to report problems.\n`,
    }),
    'contrib.contributing',
    'warn',
  )
  expectStatus(
    withFiles({
      'CONTRIBUTING.md': `${guide}\n\`\`\`sh\ngit clone https://github.com/<your-username>/repo.git\n\`\`\`\n`,
    }),
    'contrib.contributing',
    'pass',
  )
  expectStatus(
    withFiles({
      'CONTRIBUTING.md': `${guide}\n~~~\ngit clone https://github.com/<your-username>/repo.git\n~~~\n`,
    }),
    'contrib.contributing',
    'pass',
  )
  expectStatus(
    withFiles({
      'CONTRIBUTING.md': `${guide}\n\`\`\`sh\nx\n\`\`\`\nEmail <your email address> to report problems.\n`,
    }),
    'contrib.contributing',
    'warn',
  )
  expectStatus(
    withFiles({
      'CONTRIBUTING.md': `${guide}\nTODO: \`fill in\`\n`,
    }),
    'contrib.contributing',
    'pass',
  )
  expectStatus(
    withFiles({
      'CONTRIBUTING.md': `${guide}\nEmail {{email}} to report problems.\n`,
    }),
    'contrib.contributing',
    'warn',
  )
})

test('file alternatives work with truncated evidence and do not match lookalike filenames', () => {
  const files = ['LICENSES/MIT.txt', '.circleci/config.yml', '.github/renovate.json', 'go.mod']
  const partial: RepoSnapshot = {
    ...empty,
    worktree: available(worktree({}, { listing: listing('worktree', files, { truncated: true }) })),
  }
  expectStatus(partial, 'docs.license-file', 'pass')
  expectStatus(partial, 'security.ci', 'pass')
  expectStatus(partial, 'security.dependency-updates', 'pass')
  expectStatus(withFiles({ 'Jenkinsfile.yml': '', 'setup.json': '' }), 'security.ci', 'fail')
  expectStatus(
    withFiles({ 'Jenkinsfile.yml': '', 'setup.json': '' }),
    'security.dependency-updates',
    'not_applicable',
  )
  expectStatus(withFiles({ 'go.mod': '' }), 'security.dependency-updates', 'fail')
  expectStatus(withFiles({ 'LICENSE.APACHE': '' }), 'discover.license-detected', 'warn')
})

test('release checks distinguish private packages and release notes from missing evidence', () => {
  const privateNpm = withFiles({ 'package.json': '{"private":true}', 'CHANGELOG.md': '' })
  expectStatus(privateNpm, 'release.published', 'not_applicable')
  expectStatus(privateNpm, 'release.changelog', 'not_applicable')
  const mixed = withFiles({ 'package.json': '{"private":true}', 'library.gemspec': '' })
  expectStatus(mixed, 'release.published', 'fail')
  expectStatus(mixed, 'release.changelog', 'fail')
  expectStatus(emptySnapshot({ github: { latestRelease: available(release) } }), 'release.changelog', 'pass')
  const offGithub: RepoSnapshot = {
    ...mixed,
    github: { ...mixed.github, latestRelease: unavailable('not_github') },
  }
  expectStatus(offGithub, 'release.changelog', 'fail')
  expectStatus(offGithub, 'release.published', 'not_applicable')
})

test('private and archived repositories are not penalised by checks that do not apply', () => {
  const privateRepo = emptySnapshot({
    github: { repo: available(emptyRepo({ visibility: 'private', archived: true })) },
  })
  expectStatus(privateRepo, 'security.private-reporting', 'not_applicable')
  expectStatus(privateRepo, 'security.default-branch-protected', 'not_applicable')
  expectStatus(privateRepo, 'maintenance.recent-commit', 'not_applicable')
  expectStatus(privateRepo, 'contrib.good-first-issues', 'not_applicable')
})

test('short documentation warns only below its trimmed length cutoff', () => {
  const documents = [
    ['docs.readme', 'README.md', checkThresholds.readme.minCharacters],
    ['contrib.contributing', 'CONTRIBUTING.md', checkThresholds.contributing.minCharacters],
  ] as const
  for (const [id, path, minimum] of documents) {
    const short = expectStatus(withFiles({ [path]: ` ${'x'.repeat(minimum - 1)} ` }), id, 'warn')
    assert.match(short?.evidence[0] ?? '', new RegExp(`under ${minimum} characters`))
    expectStatus(withFiles({ [path]: 'x'.repeat(minimum) }), id, 'pass')
    expectStatus(withFiles({ [path]: 'x'.repeat(minimum + 1) }), id, 'pass')
  }
})

test('the topic threshold controls both the result and its recommendation', () => {
  const { minTopics } = checkThresholds.topics
  const snapshot = (topicCount: number) =>
    emptySnapshot({ github: { repo: available(emptyRepo({ topicCount })) } })
  const report = buildReport(checks, snapshot(minTopics - 1), { now })
  const recommendation = report.recommendations.find(({ checkId }) => checkId === 'discover.topics')
  assert.equal(recommendation?.status, 'warn')
  assert.deepEqual(recommendation.evidence, [`${minTopics - 1} of ${minTopics} suggested topics set.`])
  assert.match(recommendation.steps.join(' '), new RegExp(`Pick ${minTopics} or more topics`))
  expectStatus(snapshot(minTopics), 'discover.topics', 'pass')
  expectStatus(snapshot(minTopics + 1), 'discover.topics', 'pass')
})

// The audit fixture is noon UTC on the first day of a month.
const cutoff = (months: number) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1, 12)

test('commit recency includes each cutoff in the better status', () => {
  const { passWithinMonths, warnWithinMonths } = checkThresholds.recentCommit
  const evaluate = (at: number, status: CheckStatus) =>
    expectStatus(
      emptySnapshot({
        github: {
          defaultBranch: available({
            name: 'main',
            protected: true,
            lastCommitAt: new Date(at).toISOString(),
          }),
        },
      }),
      'maintenance.recent-commit',
      status,
    )
  const passCutoff = cutoff(passWithinMonths)
  const warnCutoff = cutoff(warnWithinMonths)
  evaluate(passCutoff + 1, 'pass')
  assert.match(
    evaluate(passCutoff, 'pass')?.evidence[0] ?? '',
    new RegExp(`within ${passWithinMonths} months?`),
  )
  evaluate(passCutoff - 1, 'warn')
  evaluate(warnCutoff + 1, 'warn')
  evaluate(warnCutoff, 'warn')
  assert.match(
    evaluate(warnCutoff - 1, 'fail')?.evidence[0] ?? '',
    new RegExp(`more than ${warnWithinMonths} months?`),
  )
})

test('a release warns only past its age cutoff and with a newer default-branch commit', () => {
  const { warnAfterMonths } = checkThresholds.releaseRecency
  const evaluate = (at: number, status: CheckStatus, lastCommitAt = now.toISOString()) =>
    expectStatus(
      emptySnapshot({
        github: {
          defaultBranch: available({ name: 'main', protected: true, lastCommitAt }),
          latestRelease: available({ ...release, publishedAt: new Date(at).toISOString() }),
        },
      }),
      'release.recency',
      status,
    )
  const releaseCutoff = cutoff(warnAfterMonths)
  evaluate(releaseCutoff + 1, 'pass')
  evaluate(releaseCutoff, 'pass')
  assert.match(
    evaluate(releaseCutoff - 1, 'warn')?.evidence[0] ?? '',
    new RegExp(`over ${warnAfterMonths} months?`),
  )
  evaluate(releaseCutoff - 1, 'pass', new Date(releaseCutoff - 1).toISOString())
})
