// Error API bodies should not be shown to users. This also protects controlled messages and
// evidence that might contain a credential-shaped value in a file name or a maintainer note.
const gitHubToken = /\b(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]+\b/g
const authorization = /\b((?:bearer|token)[\t ]+)[A-Za-z0-9._~+/-]{16,}=*/gi

export function redactSecrets(text: string): string {
  return text.replace(gitHubToken, '[redacted]').replace(authorization, '$1[redacted]')
}
