import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ReportExport } from './export.ts'
import { examples } from './fixtures.ts'

const base = examples[0]?.state
if (base?.kind !== 'repo' || !base.report) throw new Error('Missing report fixture')
const original = { ...base, report: base.report }
const markdown = { markdown: '# Health report', suggestedName: 'health.md' }

for (const visibility of ['public', 'private', 'internal', null] as const) {
  test(`Markdown export for ${visibility ?? 'unknown'} visibility`, async () => {
    const flow = new ReportExport()
    const state = {
      ...original,
      report: { ...original.report, repository: { ...original.report.repository, visibility } },
    }
    const selection = flow.select(state)
    assert.ok(selection)
    assert.equal(selection.requiresConfirmation, visibility !== 'public')
    const saved: (typeof markdown)[] = []
    const attempt = () =>
      flow.save(
        selection,
        async (request) => {
          assert.deepEqual(request, { workspaceKey: state.workspace.key, reportId: state.reportId })
          return markdown
        },
        async (result) => {
          saved.push(result)
        },
      )
    if (visibility !== 'public') {
      flow.cancel()
      await attempt()
      assert.equal(saved.length, 0)
      const confirmed = flow.select(state)
      assert.ok(confirmed)
      await flow.save(
        confirmed,
        async () => markdown,
        async (result) => {
          saved.push(result)
        },
      )
    } else {
      await attempt()
    }
    assert.deepEqual(saved, [markdown])
  })
}

for (const [change, state] of [
  ['workspace', { ...original, workspace: { ...original.workspace, key: 'other-workspace' } }],
  ['target', { ...original, report: null, reportId: null, target: { ...original.target, repo: null } }],
  ['report revision', { ...original, reportId: 'new-revision' }],
] as const) {
  test(`Markdown export drops approval after a ${change} change`, async () => {
    const flow = new ReportExport()
    const approved = flow.select(original)
    assert.ok(approved)
    let deliver!: (result: typeof markdown) => void
    const read = new Promise<typeof markdown>((resolve) => {
      deliver = resolve
    })
    const saveAs = async () => assert.fail('The old approval must not start a save')
    const saving = flow.save(approved, () => read, saveAs)
    assert.equal(flow.update(state), true)
    deliver(markdown)
    await saving
    await flow.save(approved, async () => assert.fail('The request should not start'), saveAs)
  })
}
