import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Null means git failed or is unavailable. No output from failed commands is shown or logged. */
export type GitReader = (cwd: string, args: readonly string[]) => Promise<string | null>

export const readGit: GitReader = async (cwd, args) => {
  if (!isAbsolute(cwd)) return null
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_PREFIX',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  ]) {
    delete env[key]
  }
  try {
    // A checked-out repository can configure a filesystem monitor. Never run it during status.
    const { stdout } = await run('git', ['-c', 'core.fsmonitor=false', ...args], {
      cwd,
      env,
      timeout: 10_000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
      windowsHide: true,
    })
    return stdout
  } catch {
    return null
  }
}
