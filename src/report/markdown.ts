import { provenance } from '../core/files.ts'
import { redactSecrets } from '../core/redaction.ts'
import type { AuditReport, CheckStatus } from '../core/types.ts'
import { describeSignals, engagementNotRead, engagementNotReadNote } from './signals.ts'

export interface ExportOptions {
  workspaceName: string
  previous?: {
    generatedAt: string
    score: number | null
    rulesChanged: boolean
    comparableScore: number | null
  } | null
}

export const statusLabels: Readonly<Record<CheckStatus, string>> = {
  pass: 'Passed',
  warn: 'Warning',
  fail: 'Failed',
  not_applicable: 'Not applicable',
  not_verified: 'Not verified',
  ignored: 'Excluded',
  error: 'Check error',
}

const absolutePath = /(^|[\s("'`=])(?:[A-Za-z]:[\\/]|~[\\/]|[\\/]+)[^\s<>"'`),;]+/g

/** Render free text as text, never as Markdown syntax, HTML, autolinks or extra rows. */
function plain(value: string): string {
  return redactSecrets(value)
    .replace(absolutePath, '$1[local path]')
    .replace(/\s+/g, ' ')
    .replace(/[\\`*_[\]{}()#|!~]/g, '\\$&')
    .replace(/[&<>:@]/g, (char) => `&#${char.charCodeAt(0)};`)
    .trim()
}

function exportSlug(value: string): string {
  return (
    redactSecrets(value)
      .replace(absolutePath, '$1')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 145) || 'workspace'
  )
}

export function reportFilename(report: AuditReport, workspaceName: string): string {
  const slug = exportSlug(report.repo ? `${report.repo.owner}-${report.repo.name}` : workspaceName)
  return `oss-health-${slug}-${report.generatedAt.slice(0, 10)}.md`
}

export function pendingDefaultBranchCount(report: AuditReport): number {
  let count = 0
  for (const { status, files } of report.results) {
    if (status !== 'pass') continue
    if (
      files.some(
        (file) =>
          file.source === 'worktree' &&
          (!report.repository.defaultBranch ||
            file.committed !== true ||
            file.ref !== report.repository.defaultBranch),
      )
    )
      count += 1
  }
  return count
}

export function toMarkdown(report: AuditReport, { workspaceName, previous }: ExportOptions): string {
  const { score, results } = report
  const name = plain(report.repo?.fullName ?? workspaceName) || 'Repository'
  const lines = [
    `# Open Source Health: ${name}`,
    '',
    `Audit date: ${report.generatedAt.slice(0, 10)} · Ruleset: ${plain(report.rulesetVersion)}`,
    '',
    'Self-assessed by Open Source Health. This score is an improvement indicator, not a certification.',
    '',
  ]
  if (score.value === null) {
    lines.push(
      `**${score.evaluatedCount} of ${score.applicableCount} checks verified.** No overall score shown.`,
    )
  } else if (score.display === 'partial') {
    lines.push(`**${score.value}/100** · Partial audit`)
  } else {
    lines.push(`**${score.value}/100**${score.level ? ` · ${plain(score.level.replaceAll('-', ' '))}` : ''}`)
  }
  lines.push(
    '',
    `Coverage: **${Math.round(score.coverage * 100)}%** · Excluded weight: **${Math.round(score.ignoredShare * 100)}%**`,
  )
  if (previous?.rulesChanged) {
    lines.push(
      '',
      `Scoring rules changed since ${previous.generatedAt.slice(0, 10)}.${
        previous.comparableScore === null
          ? ''
          : ` Previous score reweighted on shared checks: ${previous.comparableScore}/100. Stored outcomes were not re-evaluated.`
      }`,
    )
  } else if (previous && previous.score !== null && score.value !== null) {
    const change = score.value - previous.score
    lines.push(
      '',
      `Change since ${previous.generatedAt.slice(0, 10)}: ${change > 0 ? '+' : ''}${change} points.`,
    )
  }
  lines.push('', '## Categories', '', '| Category | Score |', '| --- | ---: |')
  for (const category of report.categories) {
    lines.push(
      `| ${plain(category.title)} | ${category.score === null ? '—' : `${Math.round(category.score)}/100`} |`,
    )
  }
  lines.push('', '## Community engagement (not scored)', '', 'These signals never change the score.', '')
  const { views, accessNote, engagement } = describeSignals(report.signals)
  for (const { label, value, details, recommendation } of views) {
    lines.push(
      `- ${plain(label)}: **${plain(value ?? 'Not verified')}**${details.map((text) => ` · ${plain(text)}`).join('')}`,
    )
    if (recommendation) lines.push(`  - Suggestion: ${plain(recommendation)}`)
  }
  if (accessNote) lines.push('', plain(accessNote))
  if (engagementNotRead(report, engagement)) lines.push('', plain(engagementNotReadNote))
  lines.push('', '## Recommendations', '')
  if (!report.recommendations.length) lines.push('No recommendations from the verified checks.', '')
  for (const item of report.recommendations) {
    lines.push(
      `### ${plain(item.title)}`,
      '',
      `${plain(item.why)}${item.quickWin ? ' **Quick win.**' : ''}`,
      '',
    )
    lines.push(
      `Impact: ${item.impact} · Effort: ${item.effort}${item.gain > 0 ? ` · Up to +${Math.round(item.gain)} points` : ''}`,
      '',
    )
    for (const step of item.steps) lines.push(`- ${plain(step)}`)
    for (const text of item.evidence) lines.push(`- Evidence: ${plain(text)}`)
    for (const path of item.suggestedPaths) lines.push(`- Suggested path: ${plain(path)}`)
    for (const doc of item.docs) {
      const url = URL.parse(doc.url)
      if (url?.protocol === 'https:' && !url.username && !url.password) {
        lines.push(`- [${plain(doc.title)}](<${url.href.replace(/[<>]/g, encodeURIComponent)}>)`)
      }
    }
    lines.push('')
  }
  lines.push('## Check results', '')
  for (const category of report.categories) {
    const group = results.filter((result) => result.category === category.id)
    if (!group.length) continue
    lines.push(`### ${plain(category.title)}`, '')
    for (const result of group) {
      const evidence = [...result.evidence, ...(result.message ? [result.message] : [])]
      lines.push(
        `- **${statusLabels[result.status]}** · ${plain(result.title)}${evidence.length ? ` — ${evidence.map(plain).join(' ')}` : ''}`,
      )
      for (const file of result.files) lines.push(`  - ${plain(file.path)} · ${plain(provenance(file))}`)
      if (result.exception) {
        const kind = result.exception.kind === 'not_applicable' ? 'Does not apply' : 'Decided not to'
        lines.push(`  - Exclusion reason: ${kind}. ${plain(result.exception.note)}`)
      }
    }
    lines.push('')
  }
  lines.push(
    `Passing file checks not verified on the default branch: ${pendingDefaultBranchCount(report)}.`,
    '',
  )
  const besideScore = report.besideScore ?? []
  if (besideScore.length) lines.push('## Reported beside the score', '')
  for (const section of besideScore) {
    const { source } = section
    lines.push(`### ${plain(section.title)}`, '', plain(section.description), '')
    if (source.available && section.score)
      lines.push(`Score ${section.score.value} of ${section.score.outOf}.`, '')
    const minute = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/
    const ranAt = /^\d{4}-\d{2}-\d{2}/.exec(source.ranAt ?? '')
    const readAt = minute.exec(source.cachedAt ?? report.generatedAt)
    const cachedAt = minute.exec(source.cachedAt ?? '')
    if (ranAt && readAt)
      lines.push(
        `Results dated ${ranAt[0]}, read ${readAt[1]} ${readAt[2]} UTC${source.cachedAt ? ' from the cache' : ''}.`,
        '',
      )
    else if (cachedAt) lines.push(`Cached evidence from ${cachedAt[1]} ${cachedAt[2]} UTC.`, '')
    if (!source.available) lines.push(plain(source.message ?? 'Not available.'), '')
    for (const item of section.items) {
      const details = [
        ...(item.message ? [item.message] : []),
        ...item.evidence,
        ...(item.advice ? [item.advice] : []),
      ]
      lines.push(
        `- **${statusLabels[item.status]}** · ${plain(item.title)}${details.length ? ` — ${details.map(plain).join(' ')}` : ''}`,
      )
    }
    if (section.items.length) lines.push('')
  }
  lines.push('Generated by Open Source Health.', '')
  return lines.join('\n')
}
