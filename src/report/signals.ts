// How the panel and the export phrase unscored signals: from structured values only, never from text
// found in the repository.
import { provenance } from '../core/files.ts'
import { fundingPlatforms, isFundingPlatform } from '../core/signals.ts'
import type { Signal, SignalId } from '../core/types.ts'

export interface SignalView {
  id: SignalId
  label: string
  /** Null when the signal was not verified. */
  value: string | null
  /** Further facts, each a short phrase. */
  details: string[]
}

export function describeSignal(signal: Signal): SignalView {
  switch (signal.id) {
    case 'good-first-issues':
      return {
        id: signal.id,
        label: 'Good first issues',
        value: signal.value === null ? null : String(signal.value),
        details: [],
      }
    case 'days-since-last-commit':
      return {
        id: signal.id,
        label: 'Last commit',
        value:
          signal.value === null
            ? null
            : signal.value === 0
              ? 'Today'
              : `${signal.value} ${signal.value === 1 ? 'day' : 'days'} ago`,
        details: [],
      }
    case 'funding': {
      const view: SignalView = { id: signal.id, label: 'Funding file', value: null, details: [] }
      if (!signal.value) return view
      const { file, platforms } = signal.value
      if (!file) return { ...view, value: 'Absent' }
      view.value = 'Present'
      // A report saved by a newer version may name platforms this one doesn't know.
      const labels = platforms?.filter(isFundingPlatform).map((key) => fundingPlatforms[key])
      view.details.push(
        `${file.path}, ${provenance(file)}`,
        labels
          ? labels.length
            ? `Platforms: ${labels.join(', ')}`
            : 'Names no recognised platform'
          : file.source === 'worktree'
            ? 'Platforms not checked: the file could not be read'
            : 'Platforms not checked: only local files are read',
      )
      return view
    }
  }
}
