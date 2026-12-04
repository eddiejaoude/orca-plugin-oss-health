import assert from 'node:assert/strict'
import { test } from 'node:test'
import { available, emptyRepo, unavailable } from '../core/fixtures.ts'
import type { Fact, GitHubRepo, RepoRef } from '../core/types.ts'
import {
  readScorecard,
  type ScorecardCacheEntry,
  type ScorecardOptions,
  scorecardLimits,
} from './scorecard.ts'

const repo = { owner: 'acme', name: 'widget', fullName: 'acme/widget' }
/** GitHub said "public" in this audit: the GitHub client marks such a fact `answered`. */
const publicRepo: Fact<GitHubRepo> = { ...available(emptyRepo()), answered: true }
/** The same "public" reused from storage without asking GitHub. */
const storedPublic = (cachedAt: string): Fact<GitHubRepo> => ({ ...available(emptyRepo()), cachedAt })
const now = Date.parse('2026-06-01T12:00:00Z')
const body = {
  date: '2026-05-25T01:39:13Z',
  repo: { name: 'github.com/acme/widget', commit: 'abc' },
  scorecard: { version: 'v5.7.0', commit: 'def' },
  score: 7.06,
  checks: [
    { name: 'Fuzzing', score: 0, reason: 'project is not fuzzed', details: null, documentation: {} },
    { name: 'Code-Review', score: 10, reason: 'all changesets reviewed', details: ['Info: x'] },
    { name: 'Signed-Releases', score: -1, reason: 'no releases found' },
  ],
}

interface Seen {
  url: string
  init: RequestInit | undefined
}

type ReadOptions = Partial<Pick<ScorecardOptions, 'force' | 'signal' | 'timeoutMs'>> & { target?: RepoRef }

function harness(
  answer: (url: URL, init?: RequestInit) => Response | Promise<Response>,
  stored?: ScorecardCacheEntry,
) {
  const seen: Seen[] = []
  const cache = {
    entry: stored,
    get: async () => cache.entry,
    set: async (entry: ScorecardCacheEntry) => {
      cache.entry = entry
    },
  }
  const fetch: typeof globalThis.fetch = async (input, init) => {
    seen.push({ url: String(input), init })
    return answer(new URL(String(input)), init)
  }
  const read = (details: Fact<GitHubRepo> = publicRepo, { target = repo, ...options }: ReadOptions = {}) =>
    readScorecard(target, details, { cache, fetch, now: () => now, ...options })
  return { seen, cache, read }
}

test('asks nothing about a repository GitHub has not said, in this audit, is public', async () => {
  for (const details of [
    { ...available(emptyRepo({ visibility: 'private' })), answered: true as const },
    { ...available(emptyRepo({ visibility: 'internal' })), answered: true as const },
    unavailable<GitHubRepo>('network'),
    unavailable<GitHubRepo>('not_found'),
    // Reused because GitHub was limiting requests or unreachable: it may be private by now.
    storedPublic('2026-05-02T12:00:00.000Z'),
    // Reused within the GitHub client's 10-minute window, without asking GitHub.
    storedPublic(new Date(now - 5 * 60 * 1000).toISOString()),
    // Stored while the clock was ahead: its time is after this audit began, yet GitHub wasn't asked.
    storedPublic(new Date(now + 24 * 60 * 60 * 1000).toISOString()),
  ]) {
    const { seen, read } = harness(() => assert.fail('No request may be made'))
    assert.equal(await read(details), null)
    assert.equal(seen.length, 0)
  }
})

test('GitHub revalidating its stored "public" in this audit (a 304) counts as confirmation', async () => {
  const { seen, read } = harness(() => Response.json(body))
  assert.equal((await read({ ...publicRepo, cachedAt: new Date(now).toISOString() }))?.ok, true)
  assert.equal(seen.length, 1)
})

test('with GitHub’s "public" reused from storage, stored results from the last day show, and nothing is sent', async () => {
  const stored = (hoursAgo: number): ScorecardCacheEntry => ({
    fact: { ok: true, value: { date: '2026-05-25T01:39:13.000Z', score: 5, checks: [] } },
    fetchedAt: new Date(now - hoursAgo * 60 * 60 * 1000).toISOString(),
  })
  const recent = harness(() => assert.fail('No request may be made'), stored(3))
  const shown = await recent.read(storedPublic('2026-06-01T11:55:00.000Z'), { force: true })
  assert.equal(shown?.ok && shown.cachedAt, stored(3).fetchedAt)
  const old = harness(() => assert.fail('No request may be made'), stored(25))
  assert.equal(await old.read(storedPublic('2026-06-01T11:55:00.000Z')), null)
  const privateNow = harness(() => assert.fail('No request may be made'), stored(3))
  assert.equal(await privateNow.read(available(emptyRepo({ visibility: 'private' }))), null)
  // Stored while the clock was ahead: dated in the future, so not "from the last day".
  const ahead = harness(() => assert.fail('No request may be made'), stored(-3))
  assert.equal(await ahead.read(storedPublic('2026-06-01T11:55:00.000Z')), null)
  // With this audit's confirmation, a future-dated answer is not reused: Scorecard is asked again.
  const refreshed = harness(() => Response.json(body), stored(-3))
  const fresh = await refreshed.read()
  assert.equal(refreshed.seen.length, 1)
  assert.equal(fresh?.ok && fresh.cachedAt, undefined)
})

test('refuses names outside GitHub’s rules, so the request never leaves the pinned path', async () => {
  for (const [owner, name] of [
    ['..', 'widget'],
    ['.', 'widget'],
    ['ac.me', 'widget'],
    ['acme', '..'],
    ['acme', '.'],
    ['acme', 'wid/get'],
    ['acme', 'wid?get'],
    ['', 'widget'],
    ['a'.repeat(40), 'widget'],
  ] as const) {
    const { seen, read } = harness(() => assert.fail('No request may be made'))
    const fact = await read(publicRepo, { target: { owner, name, fullName: `${owner}/${name}` } })
    assert.equal(fact?.ok === false && fact.reason, 'error', `${owner}/${name}`)
    assert.equal(seen.length, 0, `${owner}/${name}`)
  }
  const dotted = harness(() => Response.json({ ...body, repo: { name: 'github.com/acme/.github' } }))
  assert.equal(
    (await dotted.read(publicRepo, { target: { owner: 'acme', name: '.github', fullName: 'acme/.github' } }))
      ?.ok,
    true,
  )
  assert.equal(dotted.seen[0]?.url, 'https://api.securityscorecards.dev/projects/github.com/acme/.github')
})

test('the timeout applies on the worker’s path, where the audit passes its own signal', {
  timeout: 3000,
}, async () => {
  const audit = new AbortController()
  // Settles only when the request's signal aborts. `Promise.withResolvers` is newer than the ES2023 lib.
  const hang = (_: URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    })
  const fresh = harness(hang)
  const fact = await fresh.read(publicRepo, { signal: audit.signal, timeoutMs: 20 })
  assert.equal(fact?.ok === false && fact.reason, 'network')
  assert.equal(audit.signal.aborted, false)

  const fetchedAt = new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString()
  const stored: ScorecardCacheEntry = {
    fact: { ok: true, value: { date: '2026-05-25T01:39:13.000Z', score: 5, checks: [] } },
    fetchedAt,
  }
  const fallback = harness(hang, stored)
  const reused = await fallback.read(publicRepo, { signal: audit.signal, timeoutMs: 20 })
  assert.equal(reused?.ok && reused.cachedAt, fetchedAt)
})

test('sends one credential-free GET to the pinned host and narrows the answer', async () => {
  const { seen, read } = harness(() => Response.json(body))
  const fact = await read()
  assert.equal(seen.length, 1)
  const [{ url, init }] = seen as [Seen]
  assert.equal(url, 'https://api.securityscorecards.dev/projects/github.com/acme/widget')
  assert.equal(init?.method, 'GET')
  assert.equal(init?.redirect, 'manual')
  assert.equal(init?.credentials, 'omit')
  assert.ok(init?.signal, 'a request without a timeout can hang the audit')
  const headers = new Headers(init?.headers)
  assert.equal(headers.has('Authorization'), false)
  assert.equal(headers.has('Cookie'), false)
  assert.deepEqual(fact, {
    ok: true,
    value: {
      date: '2026-05-25T01:39:13.000Z',
      score: 7.1,
      checks: [
        { name: 'Code-Review', score: 10, reason: 'all changesets reviewed' },
        { name: 'Fuzzing', score: 0, reason: 'project is not fuzzed' },
        { name: 'Signed-Releases', score: null, reason: 'no releases found' },
      ],
    },
  })
})

test('a 404 is "not scanned", cached so the next audit asks nothing', async () => {
  const { seen, read } = harness(() => new Response(null, { status: 404 }))
  const first = await read()
  assert.equal(first?.ok === false && first.reason, 'not_found')
  const second = await read()
  assert.equal(second?.ok === false && second.reason, 'not_found')
  assert.equal(second?.cachedAt, new Date(now).toISOString())
  assert.equal(seen.length, 1)
})

test('never follows a redirect, even to the same host', async () => {
  for (const location of ['https://evil.example/steal', 'https://api.securityscorecards.dev/other']) {
    const { seen, read } = harness(() => new Response(null, { status: 302, headers: { location } }))
    const fact = await read()
    assert.equal(fact?.ok === false && fact.reason, 'error')
    assert.equal(seen.length, 1)
  }
})

test('malformed, mismatched and oversized answers are unavailable, never results', async () => {
  const huge = 'x'.repeat(scorecardLimits.bytes + 1)
  const stream = () =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (let sent = 0; sent <= scorecardLimits.bytes; sent += 64 * 1024)
            controller.enqueue(new TextEncoder().encode(' '.repeat(64 * 1024)))
          controller.close()
        },
      }),
    )
  const cases: [string, () => Response][] = [
    ['not JSON', () => new Response('<html>maintenance</html>')],
    ['no checks', () => Response.json({ ...body, checks: 'none' })],
    ['score out of range', () => Response.json({ ...body, score: 11 })],
    [
      'check score out of range',
      () => Response.json({ ...body, checks: [{ name: 'Fuzzing', score: 12, reason: '' }] }),
    ],
    [
      'markup in a check name',
      () => Response.json({ ...body, checks: [{ name: '<img src=x>', score: 1, reason: '' }] }),
    ],
    ['another repository', () => Response.json({ ...body, repo: { name: 'github.com/acme/other' } })],
    ['no date', () => Response.json({ ...body, date: 'yesterday' })],
    [
      'a repeated check',
      () =>
        Response.json({
          ...body,
          checks: [
            { name: 'Fuzzing', score: 10, reason: '' },
            { name: 'Fuzzing', score: 0, reason: '' },
          ],
        }),
    ],
    [
      'an answer from another URL',
      () =>
        Object.defineProperty(Response.json(body), 'url', { value: 'https://api.securityscorecards.dev/x' }),
    ],
    [
      'too many checks',
      () =>
        Response.json({
          ...body,
          checks: Array.from({ length: scorecardLimits.checks + 1 }, (_, i) => ({
            name: `C${i}`,
            score: 1,
            reason: '',
          })),
        }),
    ],
    ['declared too large', () => new Response(huge, { headers: { 'content-length': String(huge.length) } })],
    ['streamed too large', stream],
    ['server error', () => new Response('{}', { status: 503 })],
  ]
  for (const [label, answer] of cases) {
    const { read, cache } = harness(answer)
    const fact = await read()
    assert.equal(fact?.ok, false, label)
    assert.equal(fact?.ok === false && fact.reason, 'error', label)
    assert.equal(cache.entry, undefined, `${label} must not be cached`)
  }
})

test('reasons become one capped line of plain text', async () => {
  const reason = `line one\u0000\u001b[31m\nline two\u202e ${'y'.repeat(500)}`
  const { read } = harness(() => Response.json({ ...body, checks: [{ name: 'Fuzzing', score: 3, reason }] }))
  const fact = await read()
  assert.ok(fact?.ok)
  const [check] = fact.value.checks
  assert.ok(check)
  assert.ok(check.reason.length <= scorecardLimits.reason)
  assert.match(check.reason, /^line one \[31m line two y+…$/)
})

test('reuses an answer for a day, or 10 minutes on Re-audit, and falls back to it offline', async () => {
  const fetchedAt = new Date(now - 60 * 60 * 1000).toISOString()
  const stored: ScorecardCacheEntry = {
    fact: { ok: true, value: { date: '2026-05-25T01:39:13.000Z', score: 5, checks: [] } },
    fetchedAt,
  }
  const reused = harness(() => assert.fail('A fresh answer must be reused'), stored)
  assert.equal((await reused.read())?.cachedAt, fetchedAt)

  const refreshed = harness(() => Response.json(body), stored)
  const fresh = await refreshed.read(publicRepo, { force: true })
  assert.equal(refreshed.seen.length, 1)
  assert.equal(fresh?.ok && fresh.value.score, 7.1)
  assert.equal(fresh?.cachedAt, undefined)

  const offline = harness(() => Promise.reject(new TypeError('fetch failed')), stored)
  const fallback = await offline.read(publicRepo, { force: true })
  assert.equal(fallback?.ok && fallback.cachedAt, fetchedAt)

  const nothing = harness(() => Promise.reject(new TypeError('fetch failed')))
  const failed = await nothing.read()
  assert.equal(failed?.ok === false && failed.reason, 'network')
})
