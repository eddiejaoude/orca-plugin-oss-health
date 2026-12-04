// Markdown here is untrusted repository text, so every scan is linear: plain index loops, or patterns in
// which no two quantifiers can match the same text and none crosses a line end (docs/adding-a-check.md).

/** What `/./` and `/$/` treat as a line end; a line holding one never matched the line patterns. */
const lineBreak = /[\r\u2028\u2029]/
const underline = /^ {0,3}(?:=+|-+)[\t ]*$/
const listItem = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[\t ]|$)/
const tableRow = /^ {0,3}\|/
/** Four columns of indentation, a tab counting to the next multiple of four. */
const indented = /^(?: {4}| {0,3}\t)/

const isBlank = (char: string | undefined) => char === ' ' || char === '\t'

/** A fence marker: up to 3 spaces, then a run of at least 3 backticks or tildes, then the info string. */
function fenceMarker(line: string): { run: string; tail: string } | undefined {
  let start = 0
  while (start < 3 && line[start] === ' ') start += 1
  const char = line[start]
  if (char !== '`' && char !== '~') return undefined
  let end = start + 1
  while (line[end] === char) end += 1
  if (end - start < 3 || lineBreak.test(line)) return undefined
  return { run: line.slice(start, end), tail: line.slice(end) }
}

/**
 * The text of an ATX heading (`## Title ##`), or undefined. The same result as
 * `/^ {0,3}#{1,6}[\t ]+(.+?)[\t ]*#*[\t ]*$/`, whose overlapping quantifiers made it cubic.
 */
function atxHeading(line: string): string | undefined {
  let index = 0
  while (index < 3 && line[index] === ' ') index += 1
  const hashes = index
  while (line[index] === '#') index += 1
  if (index === hashes || index - hashes > 6 || !isBlank(line[index]) || lineBreak.test(line))
    return undefined
  const gap = index
  while (isBlank(line[index])) index += 1
  // The title has at least one character, so a heading of spaces alone keeps its last space.
  if (index === line.length) return index - gap > 1 ? line.slice(index - 1) : undefined
  // The shortest title leaves a closing sequence: blanks, then hashes, then blanks.
  let end = line.length
  while (isBlank(line[end - 1])) end -= 1
  while (line[end - 1] === '#') end -= 1
  while (isBlank(line[end - 1])) end -= 1
  return line.slice(index, Math.max(end, index + 1))
}

/**
 * Calls `visit` with each line as `split(/\r?\n/)` gives it, the line's offset, whether it belongs to a
 * fenced code block (its fences included), and whether it looks like a fence marker.
 */
function eachLine(
  markdown: string,
  visit: (line: string, start: number, code: boolean, marker: boolean) => void,
): void {
  let fence: string | undefined
  for (let start = 0; start <= markdown.length; ) {
    const newline = markdown.indexOf('\n', start)
    const next = newline < 0 ? markdown.length + 1 : newline + 1
    const end =
      newline < 0
        ? markdown.length
        : newline > start && markdown[newline - 1] === '\r'
          ? newline - 1
          : newline
    const line = markdown.slice(start, end)
    const marker = fenceMarker(line)
    if (!marker) {
      visit(line, start, fence !== undefined, false)
    } else if (fence) {
      visit(line, start, true, true)
      if (marker.run[0] === fence[0] && marker.run.length >= fence.length && !marker.tail.trim())
        fence = undefined
    } else if (!(marker.run[0] === '`' && marker.tail.includes('`'))) {
      fence = marker.run
      visit(line, start, true, true)
    } else {
      visit(line, start, false, true)
    }
    start = next
  }
}

export function inspectMarkdown(markdown: string, target: RegExp): { matches: boolean; codeBlock: boolean } {
  let headingText = ''
  let matches = false
  let codeBlock = false
  eachLine(markdown, (line, _start, code, marker) => {
    if (code) codeBlock = true
    if (code || marker) {
      headingText = ''
      return
    }
    const title = atxHeading(line) ?? (underline.test(line) ? headingText : '')
    if (title && target.test(title)) matches = true
    headingText = !title && /^ {0,3}\S/.test(line) ? line.trim() : ''
  })
  return { matches, codeBlock }
}

/**
 * Adds the code spans of the block `markdown[from, to)` to `ranges`. A run of backticks opens a span that
 * the next run of the same length closes; a run with no such partner is literal, and a backslash before a
 * run makes its first backtick literal. Finding each partner from a table built backwards keeps this
 * linear where a search per run would be quadratic.
 */
function addCodeSpans(markdown: string, from: number, to: number, ranges: number[]): void {
  const opens: number[] = []
  const starts: number[] = []
  const ends: number[] = []
  for (let index = from; index < to; index += 1) {
    if (markdown[index] !== '`') continue
    let slashes = 0
    while (index - slashes > from && markdown[index - slashes - 1] === '\\') slashes += 1
    starts.push(index)
    opens.push(index + (slashes % 2))
    while (markdown[index + 1] === '`') index += 1
    ends.push(index + 1)
  }
  const partner: number[] = []
  const nextOfLength = new Map<number, number>()
  for (let run = starts.length - 1; run >= 0; run -= 1) {
    const end = ends[run] ?? 0
    const opening = end - (opens[run] ?? end)
    partner[run] = opening > 0 ? (nextOfLength.get(opening) ?? -1) : -1
    nextOfLength.set(end - (starts[run] ?? 0), run)
  }
  for (let run = 0; run < starts.length; run += 1) {
    const close = partner[run] ?? -1
    if (close < 0) continue
    ranges.push(opens[run] ?? 0, ends[close] ?? 0)
    run = close
  }
}

/**
 * Where `markdown` holds code, as ascending `[start, end)` offset pairs: fenced and indented code blocks,
 * and code spans. A span stays within one paragraph, list item, heading or table row.
 */
export function codeRanges(markdown: string): number[] {
  const ranges: number[] = []
  let paragraph = -1
  let paragraphEnd = 0
  let list = false
  let indentedCode = false
  const close = () => {
    if (paragraph >= 0) addCodeSpans(markdown, paragraph, paragraphEnd, ranges)
    paragraph = -1
  }
  eachLine(markdown, (line, start, code) => {
    const end = start + line.length
    if (code) {
      close()
      indentedCode = false
      ranges.push(start, end)
      return
    }
    // A blank line ends a paragraph but not an indented code block.
    if (!line.trim()) return close()
    if (indented.test(line)) {
      // Indented code cannot interrupt a paragraph, and in a list it is the item's own content.
      if (indentedCode || (paragraph < 0 && !list)) {
        indentedCode = true
        ranges.push(start, end)
        return
      }
    } else if (atxHeading(line) !== undefined || tableRow.test(line)) {
      close()
      indentedCode = false
      addCodeSpans(markdown, start, end, ranges)
      return
    } else if (listItem.test(line)) {
      close()
      list = true
    } else if (paragraph < 0) {
      list = false
    }
    indentedCode = false
    if (paragraph < 0) paragraph = start
    paragraphEnd = end
    if (underline.test(line)) close()
  })
  close()
  return ranges
}
