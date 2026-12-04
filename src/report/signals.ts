// How the panel and the export phrase unscored signals: from structured values only, never from text
// found in the repository.
import { recentDays } from '../core/engagement.ts'
import { provenance } from '../core/files.ts'
import { fundingPlatforms, isFundingPlatform, listSignals } from '../core/signals.ts'
import type { AuditReport, Signal, SignalId, SignalWindow, UnavailableReason } from '../core/types.ts'

export interface SignalView {
  id: SignalId
  label: string
  /** Null when the signal was not verified. */
  value: string | null
  /** Further facts, each a short phrase. */
  details: string[]
  /** One sentence from a fixed template and numbers: what to do about it. */
  recommendation?: string
}

/** The community engagement metrics, which need a GitHub credential. */
const engagementSignals: Readonly<Partial<Record<SignalId, true>>> = {
  'time-to-first-response': true,
  'change-request-closure': true,
  'release-frequency': true,
  'contributor-absence': true,
}

/** Said once, in place of each engagement metric, when the audit had no credential. */
export const engagementAccessNote =
  'Time to first response, change request closure, release frequency and contributor absence need GitHub access. Connect a token or your GitHub CLI login in GitHub settings.'

/** Said when an audit with a credential holds none of the engagement metrics: their read never finished. */
export const engagementNotReadNote =
  'Community engagement was not read, so response times, pull request closure, releases and contributors are not verified. Re-audit to read them.'

/**
 * A GitHub audit with a credential whose report holds none of the engagement metrics (`engagement` from
 * `describeSignals`): the worker stopped before reading them, or the report predates them.
 */
export function engagementNotRead(
  report: Pick<AuditReport, 'repo' | 'sources'>,
  engagement: boolean,
): boolean {
  return !engagement && report.repo !== null && report.sources.github.auth !== 'anonymous'
}

/**
 * The report's signals as the panel and the export list them. Engagement metrics that needed a
 * credential are left out, and `accessNote` says so once. `engagement` is false when the report holds
 * none of the engagement metrics: saved before they existed, or still being read.
 */
export function describeSignals(signals: AuditReport['signals']): {
  views: SignalView[]
  accessNote: string | null
  engagement: boolean
} {
  const views: SignalView[] = []
  let accessNote: string | null = null
  let engagement = false
  for (const signal of listSignals(signals)) {
    if (engagementSignals[signal.id]) engagement = true
    if (signal.reason === 'unauthenticated' && engagementSignals[signal.id]) accessNote = engagementAccessNote
    else views.push(describeSignal(signal))
  }
  return { views, accessNote, engagement }
}

function day(date: string): string {
  return new Date(date.length === 10 ? `${date}T00:00:00Z` : date).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function count(value: number, one: string, many: string): string {
  return `${value} ${value === 1 ? one : many}`
}

function duration(minutes: number): string {
  if (minutes < 60) return count(minutes, 'minute', 'minutes')
  if (minutes < 48 * 60) return count(Math.round(minutes / 60), 'hour', 'hours')
  return count(Math.round(minutes / 1440), 'day', 'days')
}

/** Why an engagement metric is missing, in a short phrase. */
function unavailable(reason: UnavailableReason | undefined): string {
  switch (reason) {
    case 'truncated':
      return 'More activity than the audit’s request budget reads'
    case 'rate_limited':
      return 'GitHub is limiting requests'
    case 'forbidden':
      return 'GitHub did not grant access'
    case 'not_found':
      return 'GitHub answered 404'
    case 'network':
      return 'Can’t reach api.github.com'
    case 'not_github':
      return 'Only for repositories on GitHub'
    case 'not_ready':
      return 'GitHub is still computing this. Re-audit in a few minutes'
    default:
      return 'GitHub’s answer could not be read. Re-audit later'
  }
}

/**
 * The window first, then the facts, or why the metric is missing: `missing` when the signal has its own
 * phrase for a reason. `period` is the window's length as the user reads it.
 */
function engagementView(
  signal: Signal,
  label: string,
  period: string,
  window: SignalWindow | null,
  value: string | null,
  facts: string[],
  missing: Partial<Record<UnavailableReason, string>> = {},
): SignalView {
  const details = window
    ? [`Last ${period}, since ${day(window.since)}`, ...facts]
    : [`Last ${period}`, (signal.reason && missing[signal.reason]) || unavailable(signal.reason)]
  return {
    id: signal.id,
    label,
    value,
    details,
    ...(signal.recommendation ? { recommendation: signal.recommendation } : {}),
  }
}

export function describeSignal(signal: Signal): SignalView {
  switch (signal.id) {
    case 'good-first-issues':
      return {
        id: signal.id,
        label: 'Good first issues',
        value: signal.value === null ? null : String(signal.value),
        details: [],
      }
    case 'days-since-last-commit':
      return {
        id: signal.id,
        label: 'Last commit',
        value:
          signal.value === null
            ? null
            : signal.value === 0
              ? 'Today'
              : `${signal.value} ${signal.value === 1 ? 'day' : 'days'} ago`,
        details: [],
      }
    case 'funding': {
      const view: SignalView = { id: signal.id, label: 'Funding file', value: null, details: [] }
      if (!signal.value) return view
      const { file, platforms } = signal.value
      if (!file) return { ...view, value: 'Absent' }
      view.value = 'Present'
      // A report saved by a newer version may name platforms this one doesn't know.
      const labels = platforms?.filter(isFundingPlatform).map((key) => fundingPlatforms[key])
      view.details.push(
        `${file.path}, ${provenance(file)}`,
        labels
          ? labels.length
            ? `Platforms: ${labels.join(', ')}`
            : 'Names no recognised platform'
          : file.source === 'worktree'
            ? 'Platforms not checked: the file could not be read'
            : 'Platforms not checked: only local files are read',
      )
      return view
    }
    case 'time-to-first-response': {
      const metric = signal.value
      return engagementView(
        signal,
        'Time to first response',
        `${recentDays} days`,
        metric,
        !metric
          ? null
          : metric.opened === 0
            ? 'None opened'
            : metric.medianMinutes === null
              ? 'No replies yet'
              : duration(metric.medianMinutes),
        metric?.opened
          ? [
              metric.responded > 1
                ? `Median of the ${metric.responded} answered, of ${count(metric.opened, 'issue or pull request', 'issues and pull requests')}`
                : `${metric.responded} of ${count(metric.opened, 'issue or pull request', 'issues and pull requests')} answered`,
              ...(metric.pullRequests > metric.pullRequestsSampled
                ? [
                    `From every issue and the latest ${metric.pullRequestsSampled} of the ${metric.pullRequests} pull requests opened`,
                  ]
                : []),
              ...(metric.waiting
                ? [`${metric.waiting} from contributors waiting for a reply, drafts not counted`]
                : []),
              'A response is a comment or review by someone other than the author or automation',
            ]
          : [],
        {
          forbidden:
            'GitHub did not grant access. On a private repository, reviews need read-only “Pull requests” access',
        },
      )
    }
    case 'change-request-closure': {
      const metric = signal.value
      return engagementView(
        signal,
        'Change request closure',
        `${recentDays} days`,
        metric,
        !metric
          ? null
          : metric.opened === 0
            ? 'None opened'
            : metric.closed > metric.opened
              ? `${metric.closed} closed for ${metric.opened} opened`
              : `${Math.round((metric.closed / metric.opened) * 100)}%`,
        metric && (metric.opened || metric.closed)
          ? [
              `${count(metric.closed, 'pull request', 'pull requests')} closed (${metric.merged} merged), ${metric.opened} opened`,
            ]
          : [],
        {
          forbidden:
            'GitHub did not grant access. On a private repository, pull requests need read-only “Pull requests” access',
        },
      )
    }
    case 'release-frequency': {
      const metric = signal.value
      return engagementView(
        signal,
        'Release frequency',
        '12 months',
        metric,
        !metric
          ? null
          : metric.releases === 0
            ? 'No releases'
            : count(metric.releases, 'release', 'releases'),
        metric?.medianIntervalDays != null
          ? [`Median ${count(metric.medianIntervalDays, 'day', 'days')} between releases`]
          : [],
      )
    }
    case 'contributor-absence': {
      const metric = signal.value
      return engagementView(
        signal,
        'Contributor absence factor',
        '12 months',
        metric,
        !metric ? null : metric.commits === 0 ? 'No commits' : String(metric.factor),
        metric?.commits
          ? [
              `${metric.factor} of ${count(metric.contributors, 'person', 'people')} made at least half of ${count(metric.commits, 'commit', 'commits')}`,
            ]
          : [],
        {
          truncated:
            'GitHub lists at most 100 contributors over the whole history, so this can’t be worked out here',
          not_ready:
            'GitHub is still computing contributor statistics, as it does after each push. Re-audit in a few minutes',
        },
      )
    }
  }
}
