import { createHash } from 'node:crypto'
import type { AuthMode, Fact, RateLimit, UnavailableReason } from '../core/types.ts'

const origin = 'https://api.github.com'
const reuseMs = 10 * 60 * 1000
const reserve = 10

export interface CacheEntry {
  fact: Fact<unknown>
  fetchedAt: string
  etag: string | null
}

export interface GitHubCache {
  get(key: string): Promise<CacheEntry | undefined>
  set(key: string, entry: CacheEntry): Promise<void>
}

export type Decode<T> = (value: unknown, headers: Headers) => T

interface RequestOptions<T> {
  notFound?: T
  conflict?: T
  publicOnly?: boolean
  /** Two listing queries can share a Git tree SHA but narrow different repository paths. */
  cacheVariant?: string
}

export interface GitHubClient {
  readonly auth: AuthMode
  readonly rateLimit: RateLimit | null
  plan(requests: number, force: boolean): Promise<void>
  get<T>(path: string, decode: Decode<T>, options?: RequestOptions<T>): Promise<Fact<T>>
}

export interface ClientOptions {
  token?: string
  auth?: Exclude<AuthMode, 'anonymous'>
  cache: GitHubCache
  fetch?: typeof fetch
  now?: () => number
  signal?: AbortSignal
}

function failure(reason: UnavailableReason, message: string, retryAfter?: string): Fact<never> {
  return { ok: false, reason, message, ...(retryAfter ? { retryAfter } : {}) }
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid GitHub object')
  return value as Record<string, unknown>
}

export function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Invalid GitHub count')
  }
  return value
}

function limit(limit: unknown, remaining: unknown, reset: unknown): RateLimit {
  return {
    limit: number(limit),
    remaining: number(remaining),
    resetAt: new Date(number(reset) * 1000).toISOString(),
  }
}

function headerLimit(headers: Headers): RateLimit | null {
  const fields = ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'].map((key) =>
    headers.get(key),
  )
  if (!fields.every((field) => field && /^\d+$/.test(field))) return null
  try {
    return limit(Number(fields[0]), Number(fields[1]), Number(fields[2]))
  } catch {
    return null
  }
}

function retryTime(headers: Headers, now: number, rate: RateLimit | null): string | undefined {
  const value = headers.get('retry-after')
  const time = value && /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value ?? '')
  if (Number.isFinite(time) && time >= now && time <= 8.64e15) return new Date(time).toISOString()
  return rate?.resetAt
}

export function createClient({
  token,
  auth,
  cache,
  fetch: request = fetch,
  now = Date.now,
  signal,
}: ClientOptions): GitHubClient {
  const mode = token ? (auth ?? 'token') : 'anonymous'
  // Make a disconnected or replaced credential unable to read the previous credential's cache.
  const scope = token ? createHash('sha256').update(token).digest('hex') : 'anonymous'
  let rate: RateLimit | null = null
  let cacheOnly = false
  let preferFresh = false

  async function send(
    url: URL,
    etag: string | null,
    credential: string | undefined,
  ): Promise<Response | null> {
    signal?.throwIfAborted()
    const headers = new Headers({
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Orca-Open-Source-Health',
    })
    if (credential) headers.set('Authorization', `Bearer ${credential}`)
    if (etag) headers.set('If-None-Match', etag)
    const timeout = AbortSignal.timeout(8000)
    try {
      return await request(url, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
    } catch {
      signal?.throwIfAborted()
      return null
    }
  }

  async function plan(requests: number, force: boolean): Promise<void> {
    const response = await send(new URL('/rate_limit', origin), null, token)
    signal?.throwIfAborted()
    rate = null
    if (response) {
      rate = headerLimit(response.headers)
      if (response.ok) {
        try {
          const core = object(object(object(await response.json()).resources).core)
          rate = limit(core.limit, core.remaining, core.reset)
        } catch {
          // If the response body is unavailable, the rate headers still apply.
        }
      }
    }
    signal?.throwIfAborted()
    cacheOnly = rate !== null && rate.remaining < requests
    preferFresh = force && (rate === null || rate.remaining >= requests + reserve)
  }

  async function get<T>(path: string, decode: Decode<T>, options: RequestOptions<T> = {}): Promise<Fact<T>> {
    signal?.throwIfAborted()
    const url = URL.parse(path, origin)
    if (!path.startsWith('/') || !url || url.origin !== origin || url.username || url.password) {
      return failure('error', 'This request is outside the GitHub API.')
    }
    const credential = options.publicOnly ? undefined : token
    const separateBudget = Boolean(token && options.publicOnly)
    const current = now()
    const key = `${credential ? scope : 'anonymous'}:${path}${options.cacheVariant ? `:${options.cacheVariant}` : ''}`
    const saved = await cache.get(key).catch(() => undefined)
    signal?.throwIfAborted()
    // A cache key names exactly one narrowed response shape and credential scope. A stored fact
    // never counts as answered in this call, even if a stored value claims it.
    let cached: Fact<T> | null = null
    if (saved) {
      const { answered: _stored, ...fact } = saved.fact
      cached = { ...fact, cachedAt: saved.fetchedAt } as Fact<T>
    }
    if (!separateBudget && (cacheOnly || rate?.remaining === 0)) {
      return (
        cached ??
        failure('rate_limited', 'The GitHub request budget is too low for this audit.', rate?.resetAt)
      )
    }
    if (!credential && !preferFresh && cached && current - Date.parse(cached.cachedAt ?? '') < reuseMs) {
      return cached
    }
    const response = await send(url, saved?.etag ?? null, credential)
    signal?.throwIfAborted()
    if (!response) return cached ?? failure('network', "Can't reach api.github.com.")
    const rateHeaders = headerLimit(response.headers)
    const code = response.status
    if (!separateBudget) {
      if (rateHeaders) rate = rateHeaders
      else if (rate && (code !== 304 || !credential))
        rate = { ...rate, remaining: Math.max(0, rate.remaining - 1) }
    }
    const when = new Date(now()).toISOString()
    const etag = response.headers.get('etag')
    if (code === 304 && saved && cached) {
      await cache.set(key, { ...saved, etag: etag ?? saved.etag, fetchedAt: when }).catch(() => {})
      signal?.throwIfAborted()
      return { ...cached, cachedAt: when, answered: true }
    }
    // GitHub answers 202 while it computes statistics in the background, as it does after each push
    // to the default branch. Nothing is stored, so a later audit asks again.
    if (code === 202)
      return (
        cached ??
        failure(
          'not_ready',
          'GitHub is still computing these statistics, as it does after each push. Re-audit in a few minutes.',
        )
      )
    if (code >= 300 && code < 400)
      return failure('error', 'GitHub redirected the request. Check the repository name.')
    if (
      code === 429 ||
      (code === 403 &&
        (response.headers.has('retry-after') || response.headers.get('x-ratelimit-remaining') === '0'))
    ) {
      if (!separateBudget) cacheOnly = true
      return (
        cached ??
        failure(
          'rate_limited',
          'GitHub is limiting requests.',
          retryTime(response.headers, current, rateHeaders),
        )
      )
    }
    if (code === 401 || code === 403) {
      return response.headers.has('x-github-sso')
        ? failure(
            'forbidden',
            'GitHub requires the credential to be authorised for the organisation’s SAML SSO.',
          )
        : failure(
            code === 401 && !credential ? 'unauthenticated' : 'forbidden',
            'GitHub did not grant access.',
          )
    }
    let fact: Fact<T>
    if (code === 404) {
      fact =
        options.notFound === undefined
          ? failure(
              'not_found',
              'GitHub answered 404. The repository or resource may be private, or the name may be wrong.',
            )
          : { ok: true, value: options.notFound }
    } else if (code === 409 && options.conflict !== undefined) {
      fact = { ok: true, value: options.conflict }
    } else if (response.ok) {
      try {
        const body: unknown = await response.json()
        signal?.throwIfAborted()
        fact = { ok: true, value: decode(body, response.headers) }
      } catch {
        signal?.throwIfAborted()
        return failure('error', 'GitHub returned evidence in an unexpected format.')
      }
    } else {
      return failure('error', `GitHub answered HTTP ${code}.`)
    }
    await cache.set(key, { fact, fetchedAt: when, etag }).catch(() => {})
    signal?.throwIfAborted()
    // Marked after storing, so the stored fact never carries it.
    return { ...fact, answered: true }
  }

  return {
    auth: mode,
    get rateLimit() {
      return rate
    },
    get,
    plan,
  }
}
