import type { OrcaWorkerApi } from 'orca/worker'
import { registerAuditWorker } from './audit-worker.ts'

export default function activate(orca: OrcaWorkerApi): void {
  registerAuditWorker(orca)
}
