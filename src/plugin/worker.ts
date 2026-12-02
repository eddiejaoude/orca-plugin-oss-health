// Orca starts this worker on demand: when the panel first sends a request, or for an event the
// manifest lists. It may be stopped when idle, so anything it must keep goes to storage.
import type { OrcaWorkerApi } from 'orca/worker'

export default function activate(orca: OrcaWorkerApi): void {
  orca.log('Open Source Health worker started')
}
