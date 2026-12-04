import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildReport } from '../core/audit.ts'
import { checks } from '../core/checks/index.ts'
import { emptySnapshot, signalValue } from '../core/fixtures.ts'
import { listSignals } from '../core/signals.ts'
import type { GitHubEvidence } from '../core/types.ts'
import { resolveAuth } from './auth.ts'
import { type CacheEntry, createClient } from './client.ts'
import { text } from './decode.ts'
import { collectGitHubEvidence } from './evidence.ts'

const repo = { owner: 'acme', name: 'widget', fullName: 'acme/widget' }
const route = '/repos/acme/widget'
const ownerTree = '/repos/acme/.github/git/trees/HEAD?recursive=1'
const branchRoute = `${route}/branches/main`
const treeRoute = `${route}/git/trees/main`
const issuesRoute = `${route}/issues?state=open&labels=good%20first%20issue&per_page=5`
const now = Date.parse('2026-05-30T12:00:00Z')
const repoMeta = {
  visibility: 'public',
  description: 'Untrusted project description.',
  homepage: 'https://example.org/',
  topics: ['health', 'git', 'orca'],
  license: { spdx_id: 'MIT' },
  default_branch: 'main',
  archived: false,
  fork: false,
  has_issues: true,
  has_discussions: false,
}
const branchMeta = {
  name: 'main',
  protected: true,
  commit: { commit: { committer: { date: '2026-05-29T12:00:00Z' } } },
}

function rate(remaining: number) {
  return Response.json({ resources: { core: { limit: 60, remaining, reset: now / 1000 + 3600 } } })
}

function harness() {
  const data = new Map<string, CacheEntry>()
  const calls: { url: URL; init: RequestInit | undefined }[] = []
  const routes = new Map<string, () => Response>([
    ['/rate_limit', () => rate(60)],
    [route, () => Response.json(repoMeta)],
    [ownerTree, () => new Response(null, { status: 404 })],
    [branchRoute, () => Response.json(branchMeta)],
    [`${route}/private-vulnerability-reporting`, () => Response.json({ enabled: true })],
    [issuesRoute, () => Response.json([{}, { pull_request: {} }])],
    [`${route}/releases/latest`, () => new Response(null, { status: 404 })],
  ])
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    calls.push({ url, init })
    return routes.get(url.pathname + url.search)?.() ?? new Response(null, { status: 404 })
  }
  const cache = {
    async get(key: string) {
      return data.get(key)
    },
    async set(key: string, entry: CacheEntry) {
      data.set(key, entry)
    },
  }
  return { data, calls, routes, cache, request }
}

test('anonymous audits request only GitHub GET endpoints and retain just narrowed evidence', async () => {
  const { request, cache, data, calls } = harness()
  const result = await collectGitHubEvidence(createClient({ cache, fetch: request }), repo)
  assert.equal(result.github.repo.ok && result.github.repo.value.topicCount, 3)
  assert.equal(result.github.repo.ok && result.github.repo.value.hasDescription, true)
  assert.equal(result.github.defaultBranch.ok && result.github.defaultBranch.value?.protected, true)
  assert.deepEqual(result.github.goodFirstIssues, { ok: true, value: 1 })
  assert.deepEqual(result.github.latestRelease, { ok: true, value: null, answered: true })
  assert.deepEqual(result.ownerDefaults.ok && result.ownerDefaults.value.files, [])
  assert.equal(calls[0]?.url.pathname, '/rate_limit')
  for (const { url, init } of calls) {
    assert.equal(url.origin, 'https://api.github.com')
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'manual')
    assert.equal(new Headers(init?.headers).has('authorization'), false)
  }
  assert.doesNotMatch(JSON.stringify([...data]), /Untrusted project description|https:\/\/example\.org/)
})

for (const [scenario, count, status, reason] of [
  ['issue on page two', 1, 'pass', null],
  ['only pull requests', 0, 'warn', null],
  ['budget exhausted', null, 'not_verified', 'rate_limited'],
  ['network interrupted', null, 'not_verified', 'network'],
  ['page limit reached', null, 'not_verified', 'error'],
] as const) {
  test(`good first issues: ${scenario}`, async () => {
    const { routes, request, cache, calls, data } = harness()
    const pullRequests = Array.from({ length: 5 }, () => ({ title: 'Do not cache this', pull_request: {} }))
    const next = { link: '<https://not-github.example/should-not-be-requested>; rel="next"' }
    routes.set(issuesRoute, () =>
      Response.json(pullRequests, {
        headers:
          scenario === 'budget exhausted'
            ? {
                ...next,
                'x-ratelimit-limit': '60',
                'x-ratelimit-remaining': '0',
                'x-ratelimit-reset': '1780146000',
              }
            : next,
      }),
    )
    for (let page = 2; page <= 4; page += 1) {
      routes.set(`${issuesRoute}&page=${page}`, () => {
        if (scenario === 'network interrupted') throw new Error('Offline')
        if (scenario === 'issue on page two') return Response.json([{ title: 'Do not cache this either' }])
        return Response.json(pullRequests, { headers: scenario === 'page limit reached' ? next : {} })
      })
    }
    const { github } = await collectGitHubEvidence(createClient({ cache, fetch: request }), repo)
    const report = buildReport(checks, emptySnapshot({ github }), { now: new Date(now) })
    assert.equal(signalValue(report.signals, 'good-first-issues'), count)
    assert.equal(report.results.find(({ id }) => id === 'contrib.good-first-issues')?.status, status)
    assert.equal(github.goodFirstIssues.ok ? null : github.goodFirstIssues.reason, reason)
    const pageRequests = calls.filter(({ url }) => url.pathname.endsWith('/issues'))
    assert.equal(
      pageRequests.length,
      scenario === 'budget exhausted' ? 1 : scenario === 'page limit reached' ? 4 : 2,
    )
    assert.ok(calls.every(({ url }) => url.hostname === 'api.github.com'))
    assert.doesNotMatch(JSON.stringify([...data]), /not-github\.example|Do not cache/)
  })
}

test('a repository 404 suppresses dependent requests, not the independent public owner listing', async () => {
  const { routes, request, calls, cache } = harness()
  routes.set(route, () => new Response(null, { status: 404 }))
  const result = await collectGitHubEvidence(
    createClient({ cache, fetch: request, token: 'ghp_fixture_secret' }),
    repo,
  )
  assert.equal(result.github.latestRelease.ok, false)
  assert.equal(result.github.defaultBranch.ok, false)
  assert.deepEqual(
    calls.map(({ url }) => url.pathname + url.search),
    ['/rate_limit', route, ownerTree],
  )
  const auth = calls.map(({ init }) => new Headers(init?.headers).get('authorization'))
  assert.deepEqual(auth, ['Bearer ghp_fixture_secret', 'Bearer ghp_fixture_secret', null])
})

const rulesRoute = `${route}/rules/branches/main?per_page=100`
const protectionRoute = `${branchRoute}/protection`
const eventsRoute = `${route}/events?per_page=100`
const adminRepoMeta = {
  ...repoMeta,
  permissions: { admin: true, push: true, pull: true },
  security_and_analysis: {
    secret_scanning: { status: 'enabled' },
    secret_scanning_push_protection: { status: 'disabled' },
    dependabot_security_updates: { status: 'disabled' },
  },
  delete_branch_on_merge: true,
  allow_merge_commit: false,
  allow_squash_merge: true,
  allow_rebase_merge: false,
  has_wiki: true,
  has_projects: false,
}

function adminItems(github: GitHubEvidence) {
  const report = buildReport(checks, emptySnapshot({ github }), { now: new Date(now) })
  return Object.fromEntries((report.besideScore?.[0]?.items ?? []).map(({ id, status }) => [id, status]))
}

test('admin settings are requested only with admin rights', async () => {
  for (const [token, meta] of [
    [undefined, repoMeta],
    ['ghp_fixture_secret', { ...repoMeta, permissions: { admin: false, push: true, pull: true } }],
    ['ghp_fixture_secret', { ...repoMeta, security_and_analysis: adminRepoMeta.security_and_analysis }],
  ] as const) {
    const { routes, request, cache, calls } = harness()
    routes.set(route, () => Response.json(meta))
    const { github } = await collectGitHubEvidence(createClient({ cache, fetch: request, token }), repo)
    assert.deepEqual(github.admin, { ok: true, value: null })
    assert.ok(calls.every(({ url }) => !/\/(rules|protection|events)\b/.test(url.pathname)))
  }
})

test('with admin rights, settings come after public evidence, within the budget, as GETs', async () => {
  const { routes, request, cache, calls, data } = harness()
  routes.set(route, () => Response.json(adminRepoMeta))
  routes.set(rulesRoute, () =>
    Response.json([
      { type: 'pull_request', parameters: { required_approving_review_count: 0 } },
      { type: 'deletion' },
      { type: 'non_fast_forward' },
    ]),
  )
  routes.set(protectionRoute, () => Response.json({ message: 'Branch not protected' }, { status: 404 }))
  routes.set(eventsRoute, () =>
    Response.json([
      { type: 'PushEvent', payload: { head: 'Do not cache this' } },
      { type: 'GollumEvent', payload: { pages: [{ title: 'Do not cache this either' }] } },
    ]),
  )
  const client = createClient({ cache, fetch: request, token: 'ghp_fixture_secret' })
  const { github, readEngagement } = await collectGitHubEvidence(client, repo)
  const paths = calls.map(({ url }) => url.pathname + url.search)
  assert.deepEqual(paths.slice(-3), [rulesRoute, protectionRoute, eventsRoute])
  assert.ok(paths.filter((path) => path !== '/rate_limit' && path !== ownerTree).length <= 8)
  // The community engagement evidence is left to the caller, after the report is saved.
  assert.equal(github.engagement, undefined)
  assert.ok(readEngagement)
  await readEngagement()
  assert.equal(calls[paths.length]?.url.pathname, `${route}/stats/contributors`)
  for (const { url, init } of calls) {
    assert.equal(url.origin, 'https://api.github.com')
    assert.equal(init?.method, 'GET')
  }
  assert.deepEqual(adminItems(github), {
    'branch-protection': 'not_verified',
    'secret-scanning': 'warn',
    'dependabot-security-updates': 'fail',
    'delete-branch-on-merge': 'pass',
    'merge-methods': 'pass',
    wiki: 'pass',
    discussions: 'pass',
    projects: 'pass',
  })
  assert.doesNotMatch(JSON.stringify([...data]), /Do not cache|ghp_fixture_secret/)
})

test('admin endpoints that refuse access leave settings not verified, never failed', async () => {
  const { routes, request, cache, calls } = harness()
  routes.set(route, () => Response.json(adminRepoMeta))
  routes.set(rulesRoute, () => Response.json([{ type: 'deletion' }]))
  for (const path of [protectionRoute, eventsRoute])
    routes.set(path, () => new Response(null, { status: 403 }))
  const { github } = await collectGitHubEvidence(
    createClient({ cache, fetch: request, token: 'ghp_fixture_secret' }),
    repo,
  )
  const items = adminItems(github)
  assert.equal(items['branch-protection'], 'not_verified')
  assert.equal(items.wiki, 'not_verified')
  routes.set(rulesRoute, () =>
    Response.json([
      { type: 'pull_request' },
      { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'check' }] } },
      { type: 'deletion' },
      { type: 'non_fast_forward' },
    ]),
  )
  const before = calls.length
  const covered = await collectGitHubEvidence(
    createClient({ cache, fetch: request, token: 'ghp_fixture_secret' }),
    repo,
  )
  assert.ok(calls.slice(before).every(({ url }) => !url.pathname.endsWith('/protection')))
  assert.equal(adminItems(covered.github)['branch-protection'], 'pass')
})

test('when the rulesets cover every rule, classic reviews are not requested and not claimed absent', async () => {
  const { routes, request, cache, calls } = harness()
  routes.set(route, () => Response.json(adminRepoMeta))
  routes.set(rulesRoute, () =>
    Response.json([
      { type: 'pull_request', parameters: { required_approving_review_count: 0 } },
      { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'check' }] } },
      { type: 'deletion' },
      { type: 'non_fast_forward' },
    ]),
  )
  routes.set(protectionRoute, () =>
    Response.json({ required_pull_request_reviews: { required_approving_review_count: 2 } }),
  )
  const { github } = await collectGitHubEvidence(
    createClient({ cache, fetch: request, token: 'ghp_fixture_secret' }),
    repo,
  )
  assert.ok(calls.every(({ url }) => !url.pathname.endsWith('/protection')))
  const report = buildReport(checks, emptySnapshot({ github }), { now: new Date(now) })
  const protection = report.besideScore?.[0]?.items.find(({ id }) => id === 'branch-protection')
  assert.equal(protection?.status, 'pass')
  assert.match(protection?.evidence.join(' ') ?? '', /The rulesets require no approving review\./)
  assert.doesNotMatch(protection?.evidence.join(' ') ?? '', /No approving review is required/)
})

test('a ruleset status check rule that names no check does not count', async () => {
  const { routes, request, cache, calls } = harness()
  routes.set(route, () => Response.json(adminRepoMeta))
  routes.set(rulesRoute, () =>
    Response.json([
      { type: 'pull_request' },
      { type: 'required_status_checks', parameters: { required_status_checks: [] } },
      { type: 'deletion' },
      { type: 'non_fast_forward' },
    ]),
  )
  routes.set(protectionRoute, () => new Response(null, { status: 404 }))
  const { github } = await collectGitHubEvidence(
    createClient({ cache, fetch: request, token: 'ghp_fixture_secret' }),
    repo,
  )
  assert.ok(calls.some(({ url }) => url.pathname.endsWith('/protection')))
  const rulesets = github.admin.ok ? github.admin.value?.rulesets : null
  assert.equal(rulesets?.ok && rulesets.value.statusChecks, false)
  const report = buildReport(checks, emptySnapshot({ github }), { now: new Date(now) })
  const protection = report.besideScore?.[0]?.items.find(({ id }) => id === 'branch-protection')
  assert.match(protection?.evidence.join(' ') ?? '', /Status check requirement not verified\./)
})

test('the collected score is the same for an anonymous audit and an admin, whatever the admin endpoints answer', async () => {
  const scored = async (token: string | undefined, meta: object, admin: number) => {
    const { routes, request, cache, calls } = harness()
    routes.set(route, () => Response.json(meta))
    for (const path of [rulesRoute, protectionRoute, eventsRoute]) {
      routes.set(path, () => (admin === 200 ? Response.json([]) : new Response(null, { status: admin })))
    }
    const { github } = await collectGitHubEvidence(createClient({ cache, fetch: request, token }), repo)
    const { score, categories, results, recommendations, rulesetVersion, signals } = buildReport(
      checks,
      emptySnapshot({ github }),
      { now: new Date(now) },
    )
    // The engagement metrics need a credential by design; every other signal is the same.
    const shared = listSignals(signals).filter(({ id }) =>
      ['good-first-issues', 'days-since-last-commit', 'funding'].includes(id),
    )
    return {
      report: { score, categories, results, recommendations, rulesetVersion, signals: shared },
      calls: calls.length,
    }
  }
  const anonymous = await scored(undefined, repoMeta, 404)
  for (const status of [200, 403, 404, 500]) {
    const admin = await scored('ghp_fixture_secret', adminRepoMeta, status)
    assert.deepEqual(admin.report, anonymous.report, `admin endpoints answer ${status}`)
    assert.ok(admin.calls > anonymous.calls, `admin endpoints answer ${status}`)
  }
})

test('a branch 404 is not empty unless the root tree confirms it', async () => {
  for (const rootStatus of [404, 409]) {
    const { routes, request, cache } = harness()
    routes.set(branchRoute, () => new Response(null, { status: 404 }))
    routes.set(treeRoute, () => new Response(null, { status: rootStatus }))
    const { github } = await collectGitHubEvidence(createClient({ cache, fetch: request }), repo)
    if (rootStatus === 409) assert.equal(github.defaultBranch.ok && github.defaultBranch.value, null)
    else assert.equal(github.defaultBranch.ok ? null : github.defaultBranch.reason, 'not_found')
  }
})

test('remote listings scope identical subtrees separately and preserve partial evidence', async () => {
  const { routes, request, cache } = harness()
  const shared = 'a'.repeat(40)
  const unavailable = 'b'.repeat(40)
  routes.set(treeRoute, () =>
    Response.json({
      truncated: false,
      tree: [
        { path: 'README.md', type: 'blob' },
        { path: 'docs', type: 'tree', sha: shared },
        { path: '.github', type: 'tree', sha: shared },
        { path: 'LICENSES', type: 'tree', sha: unavailable },
      ],
    }),
  )
  routes.set(`${route}/git/trees/${shared}?recursive=1`, () =>
    Response.json({
      truncated: false,
      tree: [
        { path: 'CONTRIBUTING.md', type: 'blob' },
        { path: 'workflows/check.yml', type: 'blob' },
      ],
    }),
  )
  const client = createClient({ cache, fetch: request })
  const { repoTree } = await collectGitHubEvidence(client, repo, { needRepoTree: true })
  assert.equal(repoTree?.ok && repoTree.value.truncated, true)
  assert.deepEqual(repoTree?.ok && repoTree.value.files.map(({ path }) => path), [
    'README.md',
    'docs/CONTRIBUTING.md',
    '.github/CONTRIBUTING.md',
    '.github/workflows/check.yml',
  ])
})

test('anonymous TTL, manual refresh, ETag and authenticated cache scope', async () => {
  const { routes, request, cache, data, calls } = harness()
  let timestamp = now
  let code = 200
  const path = `${route}/probe`
  routes.set(path, () =>
    code === 304
      ? new Response(null, { status: 304 })
      : Response.json('read-only fact', { headers: { etag: '"v1"' } }),
  )
  const anonymous = createClient({ cache, fetch: request, now: () => timestamp })
  await anonymous.plan(1, false)
  await anonymous.get(path, text)
  timestamp += 120_000
  const reuse = await anonymous.get(path, text)
  assert.equal(reuse.cachedAt, new Date(now).toISOString())
  assert.equal(calls.filter(({ url }) => url.pathname === path).length, 1)
  await anonymous.plan(1, true)
  code = 304
  const revalidated = await anonymous.get(path, text)
  assert.equal(revalidated.ok && revalidated.value, 'read-only fact')
  const refreshedAt = new Date(timestamp).toISOString()
  assert.equal(revalidated.cachedAt, refreshedAt)
  assert.equal(data.get(`anonymous:${path}`)?.fetchedAt, refreshedAt)
  assert.equal(new Headers(calls.at(-1)?.init?.headers).get('if-none-match'), '"v1"')
  timestamp += 120_000
  routes.set(path, () => {
    throw new Error('Offline')
  })
  assert.equal((await anonymous.get(path, text)).cachedAt, refreshedAt)
  routes.set('/rate_limit', () => rate(0))
  const authenticated = createClient({
    cache,
    fetch: request,
    token: 'ghp_another_fixture',
    now: () => timestamp,
  })
  await authenticated.plan(1, false)
  const exhausted = await authenticated.get(path, text)
  assert.equal(exhausted.ok ? null : exhausted.reason, 'rate_limited')
  await anonymous.plan(1, false)
  const fallback = await anonymous.get(path, text)
  assert.equal(fallback.ok && fallback.value, 'read-only fact')
  assert.equal(fallback.cachedAt, refreshedAt)
  assert.doesNotMatch(JSON.stringify([...data]), /ghp_another_fixture/)
})

test('only a fact GitHub answered in this call is marked answered, whatever the clock says', async () => {
  const { routes, request, cache, data } = harness()
  let timestamp = now
  const path = `${route}/probe`
  const key = `anonymous:${path}`
  const offline = () => {
    throw new Error('Offline')
  }
  routes.set(path, () => Response.json('read-only fact', { headers: { etag: '"v1"' } }))
  const client = createClient({ cache, fetch: request, now: () => timestamp })
  await client.plan(1, false)
  assert.equal((await client.get(path, text)).answered, true, 'a 200')
  assert.equal(data.get(key)?.fact.answered, undefined, 'the mark is never stored')
  assert.equal((await client.get(path, text)).answered, undefined, 'reused within 10 minutes')
  // The clock goes back a day: the stored answer now looks newer than the audit, and is still reused.
  timestamp -= 24 * 60 * 60 * 1000
  assert.equal((await client.get(path, text)).answered, undefined, 'reused after the clock went back')
  routes.set(path, offline)
  timestamp = now + 60 * 60 * 1000
  assert.equal((await client.get(path, text)).answered, undefined, 'reused while GitHub is unreachable')
  routes.set(path, () => new Response(null, { status: 304 }))
  await client.plan(1, true)
  assert.equal((await client.get(path, text)).answered, true, 'a 304 revalidating the stored fact')
  const stored = data.get(key)
  assert.ok(stored)
  data.set(key, { ...stored, fact: { ok: true, value: 'forged', answered: true } })
  routes.set(path, offline)
  timestamp += 60 * 60 * 1000
  assert.equal((await client.get(path, text)).answered, undefined, 'a stored value cannot claim it')
  // GitHub's budget is spent: the stored fact is reused without a request.
  routes.set('/rate_limit', () => rate(0))
  routes.set(path, () => assert.fail('No request may be made with the budget spent'))
  await client.plan(1, false)
  timestamp += 60 * 60 * 1000
  const spent = await client.get(path, text)
  assert.equal(spent.ok, true, 'the stored fact is reused')
  assert.equal(spent.answered, undefined, 'reused with the budget spent')
  // GitHub answers 429: the stored fact stands in for the answer it refused.
  routes.set('/rate_limit', () => rate(60))
  routes.set(path, () => new Response(null, { status: 429, headers: { 'retry-after': '60' } }))
  await client.plan(1, true)
  timestamp += 60 * 60 * 1000
  const limited = await client.get(path, text)
  assert.equal(limited.ok, true, 'the stored fact is reused')
  assert.equal(limited.answered, undefined, 'reused after a 429')
})

test('GitHub failure reasons preserve privacy and rejections are not redirects or failures of a check', async () => {
  const { routes, request, cache, calls } = harness()
  const path = `${route}/probe`
  const secret = 'ghp_fixture_secret'
  const client = createClient({ cache, fetch: request, token: secret, now: () => now })
  const cases: [number, HeadersInit, string][] = [
    [302, { location: `https://other.example/${secret}` }, 'error'],
    [401, {}, 'forbidden'],
    [403, { 'x-github-sso': `required; url=https://github.com/${secret}` }, 'forbidden'],
    [403, { 'x-ratelimit-remaining': '0' }, 'rate_limited'],
    [429, { 'retry-after': '2' }, 'rate_limited'],
  ]
  for (const [status, headers, reason] of cases) {
    await client.plan(1, false)
    routes.set(path, () => new Response(null, { status, headers }))
    const result = await client.get(path, text)
    if (result.ok) assert.fail('Expected unavailable evidence')
    assert.equal(result.reason, reason)
    if (status === 429) assert.equal(result.retryAfter, new Date(now + 2000).toISOString())
    assert.doesNotMatch(result.message, /ghp_fixture_secret|https:\/\/other\.example/)
  }
  assert.ok(calls.every(({ url }) => url.hostname === 'api.github.com'))
  const offline = createClient({
    cache,
    fetch: async () => {
      throw new Error(secret)
    },
    token: secret,
  })
  const result = await offline.get(path, text)
  assert.equal(result.ok ? null : result.reason, 'network')
  assert.doesNotMatch(JSON.stringify(result), /ghp_fixture_secret/)
})

test('CLI auth is explicit and lower priority than a saved token', () => {
  assert.deepEqual(resolveAuth({ useGhCli: false, cliToken: 'cli' }), { mode: 'anonymous', problem: null })
  assert.deepEqual(resolveAuth({ useGhCli: true, cliToken: 'cli' }), {
    mode: 'gh-cli',
    token: 'cli',
    problem: null,
  })
  assert.equal(resolveAuth({ useGhCli: true, cliToken: 'cli', savedToken: 'saved' }).mode, 'token')
  assert.match(resolveAuth({ useGhCli: true }).problem ?? '', /not logged in/)
})
