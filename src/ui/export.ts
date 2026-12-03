import type { AuditReport } from '../core/types.ts'
import type { PanelState, WorkspaceRequest } from '../plugin/protocol.ts'

interface ReportRequest extends WorkspaceRequest {
  reportId: string
}

export interface ExportSelection extends ReportRequest {
  name: string
  visibility: AuditReport['repository']['visibility']
  requiresConfirmation: boolean
}

interface Markdown {
  markdown: string
  suggestedName: string
}

export class ReportExport {
  #selected: ExportSelection | null = null
  #saving = false

  select(state: PanelState | null): ExportSelection | null {
    this.cancel()
    if (state?.kind !== 'repo' || !state.report || !state.reportId) return null
    const visibility = state.report.repository.visibility
    this.#selected = {
      workspaceKey: state.workspace.key,
      reportId: state.reportId,
      name: state.report.repo?.fullName ?? state.workspace.name,
      visibility,
      requiresConfirmation: visibility !== 'public',
    }
    return this.#selected
  }

  update(state: PanelState): boolean {
    const selected = this.#selected
    if (
      !selected ||
      (state.kind === 'repo' &&
        state.workspace.key === selected.workspaceKey &&
        state.reportId === selected.reportId)
    ) {
      return false
    }
    this.cancel()
    return true
  }

  cancel(): void {
    this.#selected = null
    this.#saving = false
  }

  async save(
    selection: ExportSelection,
    read: (input: ReportRequest) => Promise<Markdown>,
    saveAs: (report: Markdown) => Promise<void>,
  ): Promise<void> {
    if (selection !== this.#selected || this.#saving) return
    this.#saving = true
    try {
      const { workspaceKey, reportId } = selection
      const report = await read({ workspaceKey, reportId })
      if (selection === this.#selected) await saveAs(report)
    } finally {
      if (selection === this.#selected) this.cancel()
    }
  }
}
