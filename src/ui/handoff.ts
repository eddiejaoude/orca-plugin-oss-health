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
        // True even when Orca stops the worker or the panel reloads, and no outcome event follows.
        text: 'Orca is still creating the worktree and starting the agent. The new workspace appears in Orca’s sidebar, and this panel shows the result if it hears back.',
        close: true,
      }
    : {
        text: 'Orca did not answer in time. Check this workspace’s terminals for the agent before you start another.',
        close: false,
      }
}

/**
 * What the panel says when a new-worktree start ends. `persist`: a failure tells the user what to do in
 * Orca, so it stays until they dismiss it; a success may clear itself.
 */
export function worktreeOutcome({ worktreeName, error }: WorktreeOutcome): {
  text: string
  persist: boolean
} {
  return error
    ? { text: error, persist: true }
    : {
        text: `Agent started in the new worktree ${worktreeName}. Review its branch before keeping the changes.`,
        persist: false,
      }
}
