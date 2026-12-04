import { scorecardSectionId } from '../core/scorecard.ts'
import type { PanelState } from '../plugin/protocol.ts'

/**
 * The footer's one line about OpenSSF Scorecard for a public repository: where to turn it on while
 * the setting is off, or to re-audit when it is on but the report predates it. Null otherwise.
 */
export function scorecardNote({ report, scorecard }: Extract<PanelState, { kind: 'repo' }>): string | null {
  if (report?.repository.visibility !== 'public') return null
  if (!scorecard)
    return 'OpenSSF Scorecard results are off. To show them beside the score, turn on Show OpenSSF Scorecard in Orca Settings → Plugins → Open Source Health.'
  return report.besideScore?.some(({ id }) => id === scorecardSectionId)
    ? null
    : 'Re-audit to read OpenSSF Scorecard results.'
}
