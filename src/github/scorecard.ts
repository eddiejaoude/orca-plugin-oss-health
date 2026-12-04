// The OpenSSF Scorecard client: the plugin's second network host (AGENTS.md security rules). It is
// pinned to one origin and one path, sends only `GET`, never a token or any other credential, never
// follows a redirect, and asks nothing about a repository GitHub has not confirmed, during this audit,
// is public. The answer is untrusted: it is size-capped, validated and narrowed before it becomes a `Fact`.
import { confirmedPublic } from '../core/scorecard.ts'
import type {
  Fact,
  GitHubRepo,
  RepoRef,
  Scorecard,
  ScorecardCheck,
  UnavailableReason,
} from '../core/types.ts'

export const scorecardOrigin = 'https://api.securityscorecards.dev'
/** Caps on the untrusted answer: its bytes, its number of checks and each reason's length. */
export const scorecardLimits = { bytes: 512 * 1024, checks: 50, reason: 300 } as const
const defaultTimeoutMs = 8000
/** Scorecard rescans weekly, so a day-old answer is current enough; Re-audit reuses one for 10 minutes. */
const reuseMs = 24 * 60 * 60 * 1000
const forcedReuseMs = 10 * 60 * 1000
// GitHub's own rules: an owner is letters, digits and hyphens; a name may add `.` and `_`, but is never `.` or `..`.
const ownerPattern = /^[A-Za-z0-9-]{1,39}$/
const namePattern = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/
const checkName = /^[A-Za-z][A-Za-z0-9-]{0,63}$/
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it removes.
const control = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g

export interface ScorecardCacheEntry {
  fact: Fact<Scorecard>
  /** ISO 8601 of the request that produced `fact`. */
  fetchedAt: string
}

/** The cached answer for one repository. */
export interface ScorecardCache {
  get(): Promise<ScorecardCacheEntry | undefined>
  set(entry: ScorecardCacheEntry): Promise<void>
}

export interface ScorecardOptions {
  cache: ScorecardCache
  fetch?: typeof fetch
  now?: () => number
  signal?: AbortSignal
  /** The user chose Re-audit: reuse a cached answer for 10 minutes instead of a day. */
  force?: boolean
  /** How long the request may take; 8 seconds unless a test shortens it. */
  timeoutMs?: number
}

function failure(reason: UnavailableReason, message: string): Fact<never> {
  return { ok: false, reason, message }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected an object')
  return value as Record<string, unknown>
}

/** Plain text on one line: no control or direction characters, at most `scorecardLimits.reason`. */
function plainText(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('Expected text')
  const text = value.replace(control, ' ').replace(/\s+/g, ' ').trim()
  return text.length > scorecardLimits.reason
    ? `${text.slice(0, scorecardLimits.reason - 1).trimEnd()}…`
    : text
}

function check(value: unknown): ScorecardCheck {
  const { name, score, reason } = record(value)
  if (typeof name !== 'string' || !checkName.test(name)) throw new TypeError('Unexpected check name')
  if (typeof score !== 'number' || !Number.isInteger(score) || score < -1 || score > 10)
    throw new TypeError('Unexpected check score')
  return { name, score: score === -1 ? null : score, reason: reason == null ? '' : plainText(reason) }
}

/** Narrows Scorecard's answer, refusing anything for another repository or of an unexpected shape. */
export function decodeScorecard(value: unknown, repo: RepoRef): Scorecard {
  const body = record(value)
  const name = record(body.repo).name
  if (typeof name !== 'string' || name.toLowerCase() !== `github.com/${repo.fullName}`.toLowerCase())
    throw new TypeError('Answer for another repository')
  const ran =
    typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.date) ? Date.parse(body.date) : Number.NaN
  if (!Number.isFinite(ran)) throw new TypeError('Unexpected date')
  const { score, checks } = body
  if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 10)
    throw new TypeError('Unexpected score')
  if (!Array.isArray(checks) || checks.length > scorecardLimits.checks)
    throw new TypeError('Unexpected checks')
  const narrowed = checks.map(check).sort((a, b) => a.name.localeCompare(b.name))
  if (new Set(narrowed.map(({ name: id }) => id)).size !== narrowed.length)
    throw new TypeError('Repeated check')
  return { date: new Date(ran).toISOString(), score: Math.round(score * 10) / 10, checks: narrowed }
}

/** The body as text, or null when it is larger than `scorecardLimits.bytes`. */
async function cappedText(response: Response): Promise<string | null> {
  if (Number(response.headers.get('content-length')) > scorecardLimits.bytes) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > scorecardLimits.bytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
}

/**
 * Reads Scorecard's results for `repo`. Returns null, without any request, unless GitHub's latest
 * answer (`details`) says the repository is public. Asks Scorecard only when GitHub said so in this
 * audit (`confirmedPublic`); when GitHub's answer was reused from storage it sends nothing and hands
 * back Scorecard results stored in the last day, if any. A 404 is cached as `not_found`; a network
 * failure or an unreadable answer falls back to a cached answer of any age.
 */
export async function readScorecard(
  repo: RepoRef,
  details: Fact<GitHubRepo>,
  {
    cache,
    fetch: request = fetch,
    now = Date.now,
    signal,
    force = false,
    timeoutMs = defaultTimeoutMs,
  }: ScorecardOptions,
): Promise<Fact<Scorecard> | null> {
  if (!details.ok || details.value.visibility !== 'public') return null
  const path = `/projects/github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`
  const url = new URL(path, scorecardOrigin)
  if (!ownerPattern.test(repo.owner) || !namePattern.test(repo.name) || url.pathname !== path)
    return failure('error', 'This repository name cannot be sent to OpenSSF Scorecard.')
  const saved = await cache.get().catch(() => undefined)
  signal?.throwIfAborted()
  const cached = saved ? { ...saved.fact, cachedAt: saved.fetchedAt } : null
  // A stored answer dated in the future (the clock was set back) is never "from the last day".
  const age = now() - Date.parse(saved?.fetchedAt ?? '')
  const within = (limit: number) => cached !== null && age >= 0 && age < limit
  // Reading storage contacts no host; only a request needs this audit's confirmation.
  if (!confirmedPublic(details)) return within(reuseMs) ? cached : null
  if (within(force ? forcedReuseMs : reuseMs)) return cached
  const fallback = (reason: UnavailableReason, message: string) => cached ?? failure(reason, message)
  let response: Response
  try {
    const timeout = AbortSignal.timeout(timeoutMs)
    response = await request(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'Orca-Open-Source-Health' },
      credentials: 'omit',
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
  } catch {
    signal?.throwIfAborted()
    return fallback('network', 'Can’t reach api.securityscorecards.dev.')
  }
  signal?.throwIfAborted()
  const code = response.status
  if (code === 404) {
    await response.body?.cancel().catch(() => {})
    const fact = failure('not_found', 'OpenSSF Scorecard has not scanned this repository.')
    await cache.set({ fact, fetchedAt: new Date(now()).toISOString() }).catch(() => {})
    return fact
  }
  if (code !== 200 || (response.url && response.url !== url.href)) {
    await response.body?.cancel().catch(() => {})
    return code === 429
      ? fallback('rate_limited', 'OpenSSF Scorecard is limiting requests.')
      : fallback('error', `OpenSSF Scorecard answered HTTP ${code}.`)
  }
  let fact: Fact<Scorecard>
  try {
    const text = await cappedText(response)
    signal?.throwIfAborted()
    if (text === null) return fallback('error', 'OpenSSF Scorecard’s answer is too large.')
    fact = { ok: true, value: decodeScorecard(JSON.parse(text), repo) }
  } catch {
    signal?.throwIfAborted()
    return fallback('error', 'OpenSSF Scorecard’s answer is in an unexpected format.')
  }
  await cache.set({ fact, fetchedAt: new Date(now()).toISOString() }).catch(() => {})
  signal?.throwIfAborted()
  return fact
}
