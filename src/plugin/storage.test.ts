import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { JsonValue, StorageApi } from 'orca/host'
import { AuditStore } from './storage.ts'

function memoryStorage(values: Map<string, JsonValue>): StorageApi {
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => {
      values.set(key, value)
    },
    delete: async (key) => {
      values.delete(key)
    },
    keys: async () => [...values.keys()],
    onDidChange: () => ({ dispose() {} }),
  }
}

test('over the key limit, cached GitHub and Scorecard answers are evicted, oldest first, before audits', async () => {
  const values = new Map<string, JsonValue>()
  values.set('auth', { ghCli: true })
  values.set('prefs:acme/widget', { exceptions: [] })
  for (let i = 0; i < 300; i += 1)
    values.set(`audit:${i}`, { savedAt: `2026-05-01T00:00:${String(i % 60).padStart(2, '0')}Z` })
  for (let i = 0; i < 300; i += 1) values.set(`gh:acme/r${i}:/repos`, { fetchedAt: '2026-05-10T00:00:00Z' })
  for (let i = 0; i < 300; i += 1) values.set(`scorecard:acme/r${i}`, { fetchedAt: '2026-05-20T00:00:00Z' })
  values.set('scorecard:acme/oldest', { fetchedAt: '2026-04-01T00:00:00Z' })

  await new AuditStore(memoryStorage(values)).save('scorecard:acme/new', {
    fetchedAt: '2026-06-01T00:00:00Z',
  })

  const keys = [...values.keys()]
  assert.ok(keys.length < 800)
  assert.ok(values.has('scorecard:acme/new'))
  assert.ok(keys.filter((key) => key.startsWith('gh:')).length < 300, 'older gh: answers are evicted')
  assert.equal(
    keys.filter((key) => key.startsWith('scorecard:acme/r')).length,
    300,
    'newer Scorecard answers outlast older gh: ones, and eviction stops once under the limit',
  )
  assert.equal(values.has('scorecard:acme/oldest'), false, 'the oldest cached answer goes first')
})
