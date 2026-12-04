import type { HandoffPlace, WorktreeOutcome } from '../plugin/protocol.ts'

/**
 * What the panel says when its own `agent.start` request timed out, by where the agent was to run.
 * Null when the error is not a timeout. `close`: the sheet closes, and the panel waits for the
 * worker's `handoff.worktree` event instead of offering a retry.
 */
export function startTimedOut(place: HandoffPlace, error: unknown): { text: string; close: boolean } | null {
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'timeout') return null
  return place === 'worktree'
    ? {
        text: 'Orca is still creating the worktree and starting the agent. This panel tells you when it finishes.',
        close: true,
      }
    : {
        text: 'Orca did not answer in time. Check this workspace’s terminals for the agent before you start another.',
        close: false,
      }
}

/** The notice for a new-worktree start that ended after the panel's request timed out. */
export function worktreeOutcome({ worktreeName, error }: WorktreeOutcome): string {
  return (
    error ??
    `Agent started in the new worktree ${worktreeName}. Review its branch before keeping the changes.`
  )
}
