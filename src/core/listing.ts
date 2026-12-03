export const maxListedFiles = 5000

/** Which directories collectors need to visit for the MVP catalogue. Paths are POSIX-relative. */
export function isAuditDirectory(path: string): boolean {
  const lower = path.toLowerCase()
  return (
    lower === '' ||
    lower === '.github' ||
    lower.startsWith('.github/') ||
    lower === 'docs' ||
    lower === 'docs/pull_request_template' ||
    lower === 'pull_request_template' ||
    lower === '.circleci' ||
    lower === 'licenses'
  )
}

export function isAuditFile(path: string): boolean {
  const slash = path.lastIndexOf('/')
  const directory = path.slice(0, Math.max(0, slash))
  const name = path.slice(slash + 1).toLowerCase()
  if (!name || name === '.git' || path.startsWith('/')) return false
  return isAuditDirectory(directory) && (directory.toLowerCase() !== '.circleci' || name === 'config.yml')
}
