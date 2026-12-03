import type { JsonValue, StorageApi } from 'orca/host'
import type { AuditReport, CheckException } from '../core/types.ts'
import type { GitHubCache } from '../github/client.ts'

export interface StoredAudit {
  savedAt: string
  /** Older stored audits predate export revision IDs. */
  reportId?: string
  latest: AuditReport
  previous: AuditReport | null
  handoff?: { terminalId: string; startedAt: number }
}

export interface Preferences {
  exceptions: CheckException[]
  forkChoice?: 'fork' | 'parent'
  forkParent?: string
}

const mib = 1024 * 1024
const encoder = new TextEncoder()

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
      const victims = Array.from(entries).filter(
        ([name]) => name !== key && (name.startsWith('gh:') || name.startsWith('audit:')),
      )
      victims.sort(
        ([a, left], [b, right]) =>
          Number(b.startsWith('gh:')) - Number(a.startsWith('gh:')) ||
          left.updated.localeCompare(right.updated),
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
}
