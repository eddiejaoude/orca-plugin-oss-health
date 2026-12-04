import type { JsonValue, StorageApi } from 'orca/host'
import type { StoredOutcome } from '../core/ruleset.ts'
import type { AuditReport, CategoryId, CheckException, CheckStatus } from '../core/types.ts'
import type { GitHubCache } from '../github/client.ts'
import type { ScorecardCache, ScorecardCacheEntry } from '../github/scorecard.ts'

/** A check's stored status; `ignored` keeps what the check found underneath, as `ignored:pass`. */
export type Outcome = CheckStatus | `ignored:${NonNullable<StoredOutcome['underlying']>}`

/**
 * One earlier audit of the same repository, small enough to keep many: the score, the scored
 * categories and each check's outcome, without evidence (docs/mvp-spec.md §2.7).
 */
export interface AuditSummary {
  /** ISO 8601 */
  generatedAt: string
  rulesetVersion: string
  /** The repository had no commits. */
  empty: boolean
  score: number | null
  /** Rounded scores of the scored categories; null with too little evidence. */
  categories: Partial<Record<CategoryId, number | null>>
  /** By check id. */
  outcomes: Record<string, Outcome>
}

export interface StoredAudit {
  savedAt: string
  /** Older stored audits predate export revision IDs. */
  reportId?: string
  latest: AuditReport
  /** Earlier audits of the repository `latest` audits, oldest first, within `historyLimit`. */
  history: AuditSummary[]
  handoff?: { terminalId: string; startedAt: number }
}

/** Before audit history, a stored audit kept only the full previous report. */
export interface LegacyStoredAudit extends Omit<StoredAudit, 'history'> {
  history?: undefined
  previous: AuditReport | null
}

/** The most earlier audits kept per workspace; the oldest are dropped first. */
export const historyLimit = { entries: 30, bytes: 48 * 1024 } as const

export interface Preferences {
  exceptions: CheckException[]
  forkChoice?: 'fork' | 'parent'
  forkParent?: string
}

const mib = 1024 * 1024
const encoder = new TextEncoder()

export function summarise(report: AuditReport): AuditSummary {
  return {
    generatedAt: report.generatedAt,
    rulesetVersion: report.rulesetVersion,
    empty: report.repository.empty,
    score: report.score.value,
    categories: Object.fromEntries(
      report.categories
        .filter(({ scored }) => scored)
        .map(({ id, score }) => [id, score === null ? null : Math.round(score)]),
    ),
    outcomes: Object.fromEntries(
      report.results.map(({ id, status, underlying }) => [
        id,
        status === 'ignored' && underlying ? `ignored:${underlying}` : status,
      ]),
    ),
  }
}

export function outcomes(summary: AuditSummary): StoredOutcome[] {
  return Object.entries(summary.outcomes).map(([id, outcome]) => {
    const [status, underlying] = outcome.split(':') as [CheckStatus, StoredOutcome['underlying']]
    return underlying ? { id, status, underlying } : { id, status }
  })
}

/** The audit's results without its time, to tell whether anything changed. */
function results({ generatedAt: _, ...rest }: AuditSummary): string {
  return JSON.stringify(rest)
}

/**
 * `history` with `entry` appended, dropping the oldest entries beyond `historyLimit`. Most audits
 * start on their own (docs/mvp-spec.md §6) and find nothing new, so an entry with the same rules,
 * scores and outcomes as the newest one is not added: the newest keeps the time the change was first
 * seen, and unchanged re-audits never push an earlier change out.
 */
export function appendHistory(history: readonly AuditSummary[], entry: AuditSummary): AuditSummary[] {
  const newest = history.at(-1)
  if (newest && results(newest) === results(entry)) return [...history]
  const next = [...history, entry].slice(-historyLimit.entries)
  const sizes = next.map((summary) => encoder.encode(JSON.stringify(summary)).length)
  // A JSON array adds its brackets and a comma between entries.
  let bytes = sizes.reduce((sum, size) => sum + size + 1, 1)
  let start = 0
  while (bytes > historyLimit.bytes && start < next.length - 1) {
    bytes -= (sizes[start] ?? 0) + 1
    start += 1
  }
  return next.slice(start)
}

/** Reads a stored audit in either format; an older one's previous report becomes its history. */
export function migrateAudit(value: StoredAudit | LegacyStoredAudit): StoredAudit {
  if (value.history) return value
  const { previous, history: _, ...rest } = value
  return { ...rest, history: previous ? [summarise(previous)] : [] }
}

interface Entry {
  bytes: number
  updated: string
}

function sizeOf(key: string, value: unknown): number {
  return encoder.encode(key).length + encoder.encode(JSON.stringify(value)).length
}

function entryTime(value: JsonValue | null): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
  if (typeof value.fetchedAt === 'string') return value.fetchedAt
  return typeof value.savedAt === 'string' ? value.savedAt : ''
}

export class AuditStore {
  #api: StorageApi
  #writes = Promise.resolve()
  #entries: Map<string, Entry> | null = null
  #bytes = 0

  constructor(api: StorageApi) {
    this.#api = api
  }

  async read<T>(key: string): Promise<T | null> {
    // Only this plugin writes its typed values. Mutations are serialized below.
    return this.#api.get(key).catch(() => null) as Promise<T | null>
  }

  save(key: string, value: object | string | null): Promise<void> {
    const write = this.#writes.then(() => this.#persist(key, value as JsonValue))
    this.#writes = write.catch(() => {})
    return write
  }

  async #persist(key: string, value: JsonValue): Promise<void> {
    if (!this.#entries) {
      const entries = new Map<string, Entry>()
      let bytes = 0
      const keys = await this.#api.keys()
      for (let i = 0; i < keys.length; i += 24) {
        await Promise.all(
          keys.slice(i, i + 24).map(async (name) => {
            const stored = await this.#api.get(name)
            const entry = { bytes: sizeOf(name, stored), updated: entryTime(stored) }
            entries.set(name, entry)
            bytes += entry.bytes
          }),
        )
      }
      this.#entries = entries
      this.#bytes = bytes
    }
    const entries = this.#entries
    const existing = entries.get(key)
    const bytes = sizeOf(key, value)
    const extra = bytes - (existing?.bytes ?? 0)
    if (entries.size + Number(!existing) > 900 || this.#bytes + extra > 4 * mib) {
      const cached = (name: string) => name.startsWith('gh:') || name.startsWith('scorecard:')
      const victims = Array.from(entries).filter(
        ([name]) => name !== key && (cached(name) || name.startsWith('audit:')),
      )
      victims.sort(
        ([a, left], [b, right]) =>
          Number(cached(b)) - Number(cached(a)) || left.updated.localeCompare(right.updated),
      )
      for (const [name, entry] of victims) {
        if (entries.size + Number(!existing) < 800 && this.#bytes + extra < 3.5 * mib) break
        await this.#api.delete(name)
        entries.delete(name)
        this.#bytes -= entry.bytes
      }
    }
    await this.#api.set(key, value)
    entries.set(key, { bytes, updated: entryTime(value) })
    this.#bytes += extra
  }

  githubCache(repository: string, onSaveError: () => void): GitHubCache {
    const prefix = `gh:${repository.toLowerCase()}:`
    return {
      get: async (key) => (await this.read(`${prefix}${key}`)) ?? undefined,
      set: async (key, entry) => {
        try {
          await this.save(`${prefix}${key}`, entry)
        } catch {
          onSaveError()
        }
      },
    }
  }

  /** The narrowed OpenSSF Scorecard answer for one repository, evicted like `gh:` entries. */
  scorecardCache(repository: string, onSaveError: () => void): ScorecardCache {
    const key = `scorecard:${repository.toLowerCase()}`
    return {
      get: async () => (await this.read<ScorecardCacheEntry>(key)) ?? undefined,
      set: async (entry) => {
        try {
          await this.save(key, entry)
        } catch {
          onSaveError()
        }
      },
    }
  }
}
