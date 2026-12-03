import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { AuthMode } from '../core/types.ts'

const run = promisify(execFile)

export type ResolvedAuth =
  | { mode: Exclude<AuthMode, 'anonymous'>; token: string; problem: null }
  | { mode: 'anonymous'; problem: string | null }

export function resolveAuth({
  savedToken,
  useGhCli,
  cliToken,
}: {
  savedToken?: string | null
  useGhCli: boolean
  cliToken?: string | null
}): ResolvedAuth {
  if (savedToken) return { mode: 'token', token: savedToken, problem: null }
  if (!useGhCli) return { mode: 'anonymous', problem: null }
  if (cliToken) return { mode: 'gh-cli', token: cliToken, problem: null }
  return { mode: 'anonymous', problem: 'GitHub CLI is unavailable or not logged in to github.com.' }
}

export async function ghCliToken(): Promise<string | null> {
  const env: NodeJS.ProcessEnv = { ...process.env, GH_PROMPT_DISABLED: '1' }
  delete env.GH_TOKEN
  delete env.GITHUB_TOKEN
  try {
    const { stdout } = await run('gh', ['auth', 'token', '--hostname', 'github.com'], {
      env,
      timeout: 5000,
      maxBuffer: 16 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    })
    return stdout.trim() || null
  } catch {
    return null
  }
}
