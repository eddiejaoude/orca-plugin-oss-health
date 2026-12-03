const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/
const heading = /^ {0,3}#{1,6}[\t ]+(.+?)[\t ]*#*[\t ]*$/
const underline = /^ {0,3}(?:=+|-+)[\t ]*$/

export function inspectMarkdown(markdown: string, target: RegExp): { matches: boolean; codeBlock: boolean } {
  let fence: string | undefined
  let headingText = ''
  let matches = false
  let codeBlock = false
  for (const line of markdown.split(/\r?\n/)) {
    const marker = fenceLine.exec(line)
    const run = marker?.[1]
    const tail = marker?.[2] ?? ''
    if (run) {
      if (fence) {
        if (run[0] === fence[0] && run.length >= fence.length && !tail.trim()) fence = undefined
      } else if (!(run[0] === '`' && tail.includes('`'))) {
        fence = run
        codeBlock = true
      }
      headingText = ''
      continue
    }
    if (fence) continue
    const title = heading.exec(line)?.[1] ?? (underline.test(line) ? headingText : '')
    if (title && target.test(title)) matches = true
    headingText = !title && /^ {0,3}\S/.test(line) ? line.trim() : ''
  }
  return { matches, codeBlock }
}
