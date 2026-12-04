import { type FileQuery, findFiles, readContent } from '../files.ts'
import type { CheckContext, CheckOutcome, FileEvidence, OutcomeStatus } from '../types.ts'
import { codeRanges } from './markdown.ts'

export function outcome(
  status: OutcomeStatus,
  evidence: string,
  files?: FileEvidence[],
  suggestedPaths?: string[],
): CheckOutcome {
  return {
    status,
    evidence: [evidence],
    ...(files ? { files } : {}),
    ...(suggestedPaths ? { suggestedPaths } : {}),
  }
}

export const readmeQuery: readonly FileQuery[] = [{ communityStems: ['README'] }]
/** `support.yml` is the retired Support Requests app's config, not a support document. */
export const supportQuery: FileQuery = {
  communityStems: ['SUPPORT'],
  exclude: ['support.yml', 'support.yaml'],
}
/** The root citation files the citation check recognises; GitHub reads only `CITATION.cff`. */
export const citationQuery: FileQuery = {
  locations: ['root'],
  names: ['CITATION', 'CITATION.cff', 'CITATION.bib', 'CITATION.md', 'CITATION.txt', 'CITATION.rst'],
  all: true,
}
export const licenceQuery: readonly FileQuery[] = [
  {
    locations: ['root'],
    names: [
      'LICENSE',
      'LICENCE',
      'COPYING',
      'UNLICENSE',
      'LICENSE-*',
      'LICENSE_*',
      'LICENSE.*',
      'LICENCE-*',
      'LICENCE_*',
      'LICENCE.*',
      'COPYING-*',
      'COPYING_*',
      'COPYING.*',
      'UNLICENSE-*',
      'UNLICENSE_*',
      'UNLICENSE.*',
      'MIT-LICENSE',
      'MIT-LICENSE.*',
    ],
  },
  { locations: ['root'], directory: 'LICENSES', names: ['*'] },
]
export const ciQuery: readonly FileQuery[] = [
  { locations: ['.github'], directory: 'workflows', names: ['*.yml', '*.yaml'] },
  { locations: ['.circleci'], names: ['config.yml'] },
  { locations: ['root'], names: ['.gitlab-ci.yml', 'azure-pipelines.yml', 'Jenkinsfile'] },
]

const publishableNames = [
  'package.json',
  'pyproject.toml',
  'setup.py',
  'setup.cfg',
  'Cargo.toml',
  'go.mod',
  '*.gemspec',
  'composer.json',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  '*.csproj',
  'mix.exs',
  'pubspec.yaml',
]
export const manifestQuery: FileQuery = {
  locations: ['root'],
  names: [
    ...publishableNames,
    'requirements*.txt',
    'Gemfile',
    'Pipfile',
    'environment.yml',
    'package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    'bun.lock*',
    'poetry.lock',
    'uv.lock',
    'Cargo.lock',
    'go.sum',
    'Gemfile.lock',
    'composer.lock',
  ],
}

export function publishableManifest(ctx: CheckContext): FileEvidence | undefined {
  for (const file of findFiles(ctx, [{ locations: ['root'], names: publishableNames, all: true }])) {
    if (file.path.toLowerCase() !== 'package.json') return file
    const content = readContent(ctx, file)
    if (content === null) return file
    try {
      const manifest: unknown = JSON.parse(content)
      if (typeof manifest !== 'object' || !manifest || !('private' in manifest) || manifest.private !== true)
        return file
    } catch {
      // An unreadable package manifest is not proof that the project is private.
      return file
    }
  }
  return undefined
}

// The placeholder test reads untrusted repository text, so every scan below is linear.
const fixedPlaceholders = /\[INSERT |<(?:your|project)/i
/** `TODO:` alone on a line; the blank class is `\s` without the characters `^` and `$` treat as line ends. */
const todoLine = /^[^\S\n\r\u2028\u2029]*TODO:[^\S\n\r\u2028\u2029]*$/im

/**
 * `{{…}}` not written as a GitHub Actions expression (`${{ … }}`) and, in Markdown, opening outside code.
 * Every `{{` before the first `}` after it shares that `}`, so a failed opening skips past it.
 */
function hasTemplateBraces(text: string, code: readonly number[]): boolean {
  if (!text.includes('{{')) return false
  let range = 0
  for (let from = 0; ; ) {
    const open = text.indexOf('{{', from)
    if (open < 0) return false
    while ((code[range + 1] ?? Number.POSITIVE_INFINITY) <= open) range += 2
    const codeEnd = code[range + 1]
    if (codeEnd !== undefined && (code[range] ?? 0) <= open) {
      from = codeEnd
      continue
    }
    if (text[open - 1] === '$') {
      from = open + 1
      continue
    }
    const close = text.indexOf('}', open + 2)
    if (close < 0) return false
    if (text[close + 1] === '}') return true
    from = close + 1
  }
}

/** `text` without its HTML comments; an unclosed `<!--` and everything after it stay. */
function withoutHtmlComments(text: string): string {
  let kept = ''
  let from = 0
  for (;;) {
    const open = text.indexOf('<!--', from)
    const close = open < 0 ? -1 : text.indexOf('-->', open + 4)
    if (close < 0) return kept + text.slice(from)
    kept += text.slice(from, open)
    from = close + 3
  }
}

/** Replaces Markdown code blocks and code spans with a neutral word so surrounding prose patterns do not misfire. */
function withoutCode(text: string, ranges: readonly number[]): string {
  if (ranges.length === 0) return text
  const parts: string[] = []
  let cursor = 0
  for (let i = 0; i < ranges.length; i += 2) {
    const start = ranges[i] ?? 0
    const end = ranges[i + 1] ?? start
    parts.push(text.slice(cursor, start), 'code')
    cursor = end
  }
  parts.push(text.slice(cursor))
  return parts.join('')
}

/**
 * Empty once comments and headings are removed, or holding one of the placeholder patterns. Set
 * `markdown: false` for other formats, such as the YAML of CITATION.cff, whose indentation is not code.
 */
export function isTemplate(text: string, { markdown = true } = {}): boolean {
  const code = markdown ? codeRanges(text) : []
  const prose = markdown ? withoutCode(text, code) : text
  return (
    fixedPlaceholders.test(prose) ||
    todoLine.test(prose) ||
    hasTemplateBraces(text, code) ||
    !withoutHtmlComments(text)
      .replace(/^\s{0,3}#{1,6}\s.*$/gm, '')
      .trim()
  )
}

/** A community document by its stem, or by a query when some files with that stem are not documents. */
export function communityFile(
  ctx: CheckContext,
  document: string | FileQuery,
  label: string,
  path: string,
  minLength = 0,
): CheckOutcome {
  const query = typeof document === 'string' ? { communityStems: [document] } : document
  const files = findFiles(ctx, [{ ...query, inheritable: true }])
  const [file] = files
  if (!file) return outcome('fail', `No ${label} found.`, undefined, [path])
  const text = readContent(ctx, file)
  if (text === null) return outcome('pass', `${label} found; content not checked.`, files)
  if (isTemplate(text)) {
    return outcome('warn', `${label} is empty or still contains template placeholders.`, files)
  }
  if (text.trim().length < minLength)
    return outcome('warn', `${label} is under ${minLength} characters.`, files)
  return outcome('pass', `${label} found.`, files)
}

export function monthCount(months: number): string {
  return `${months} ${months === 1 ? 'month' : 'months'}`
}

export function monthsBefore(date: Date, months: number): number {
  const boundary = new Date(date)
  const requestedDay = boundary.getUTCDate()
  boundary.setUTCDate(1)
  boundary.setUTCMonth(boundary.getUTCMonth() - months + 1, 0)
  if (boundary.getUTCDate() > requestedDay) boundary.setUTCDate(requestedDay)
  return boundary.getTime()
}
