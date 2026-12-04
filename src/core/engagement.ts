// Community engagement signals, after the CHAOSS Starter Project Health model
// (https://chaoss.community/kb/metrics-model-starter-project-health/). Pure functions over the
// narrowed evidence in `EngagementEvidence`; unscored (docs/architecture.md, "Unscored signals").
// Bots never count: the collector drops users of type `Bot` and logins ending in `[bot]`, and these
// functions skip any item flagged `bot`. Recommendations are fixed templates filled with numbers only.
import type { EngagementEvidence, Fact, Signal, SignalValues } from './types.ts'

/** The 90-day window for responses and pull requests, and the 12-month window for releases and commits. */
export const recentDays = 90
export const yearDays = 365

/** A first response slower than this, as a median, gets a recommendation. */
const slowResponseDays = 7
/** Pull requests opened before closure ratio is worth a recommendation, and the ratio below which it is. */
const closureMinimum = 3
const closureLow = 0.5

type SignalOf<K extends keyof SignalValues> = Extract<Signal, { id: K }>

const minute = 60_000
const day = 86_400_000

function median(values: readonly number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? (sorted[middle] ?? 0) : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

function start(since: string): number {
  return Date.parse(`${since}T00:00:00Z`)
}

/**
 * The signal for `id`, or null with the first unavailable fact's reason. The engagement fact itself
 * is unavailable without a credential (`unauthenticated`) or when the repository wasn't read.
 */
function measure<K extends keyof SignalValues>(
  id: K,
  engagement: Fact<EngagementEvidence>,
  facts: (evidence: EngagementEvidence) => readonly Fact<unknown>[],
  compute: (evidence: EngagementEvidence) => { value: SignalValues[K]; recommendation?: string },
): SignalOf<K> {
  if (!engagement.ok) return { id, value: null, reason: engagement.reason } as SignalOf<K>
  const missing = facts(engagement.value).find((fact) => !fact.ok)
  if (missing && !missing.ok) return { id, value: null, reason: missing.reason } as SignalOf<K>
  const { value, recommendation } = compute(engagement.value)
  return { id, value, ...(recommendation ? { recommendation } : {}) } as SignalOf<K>
}

export function timeToFirstResponse(
  engagement: Fact<EngagementEvidence>,
): SignalOf<'time-to-first-response'> {
  return measure(
    'time-to-first-response',
    engagement,
    ({ items, comments }) => [items, comments],
    (evidence) => {
      const since = start(evidence.recentSince)
      const items = evidence.items.ok ? evidence.items.value : []
      const comments = evidence.comments.ok ? evidence.comments.value : []
      const opened = items.filter((item) => !item.bot && Date.parse(item.createdAt) >= since)
      const authors = new Map(opened.map((item) => [item.number, item]))
      const first = new Map<number, number>()
      for (const comment of comments) {
        const item = authors.get(comment.issue)
        if (!item || (item.author !== null && comment.author === item.author)) continue
        const at = Date.parse(comment.createdAt)
        if (at < Date.parse(item.createdAt)) continue
        const known = first.get(item.number)
        if (known === undefined || at < known) first.set(item.number, at)
      }
      const durations = opened.flatMap((item) => {
        const at = first.get(item.number)
        return at === undefined ? [] : [(at - Date.parse(item.createdAt)) / minute]
      })
      const waiting = opened.filter((item) => item.open && !item.maintainer && !first.has(item.number))
      const firstTimers = new Set(
        waiting.filter((item) => item.firstTime).map((item) => item.author ?? `deleted-${item.number}`),
      )
      const middle = median(durations)
      const value = {
        since: evidence.recentSince,
        until: evidence.until,
        opened: opened.length,
        responded: durations.length,
        medianMinutes: middle === null ? null : Math.round(middle),
        waiting: waiting.length,
        waitingFirstTime: firstTimers.size,
      }
      let recommendation: string | undefined
      if (value.waitingFirstTime)
        recommendation = `${plural(value.waitingFirstTime, 'first-time contributor is', 'first-time contributors are')} waiting for feedback. A first reply helps them stay.`
      else if (value.waiting)
        recommendation = `${plural(value.waiting, 'issue or pull request from a contributor is', 'issues and pull requests from contributors are')} waiting for a first response.`
      else if (value.medianMinutes !== null && value.medianMinutes > slowResponseDays * 1440)
        recommendation = `First responses take ${Math.round(value.medianMinutes / 1440)} days at the median. Replying within a week keeps contributors involved.`
      return { value, ...(recommendation ? { recommendation } : {}) }
    },
  )
}

export function changeRequestClosure(
  engagement: Fact<EngagementEvidence>,
): SignalOf<'change-request-closure'> {
  return measure(
    'change-request-closure',
    engagement,
    ({ items }) => [items],
    (evidence) => {
      const since = start(evidence.recentSince)
      const pulls = (evidence.items.ok ? evidence.items.value : []).filter(
        (item) => item.pullRequest && !item.bot,
      )
      const inWindow = (date: string | null) => date !== null && Date.parse(date) >= since
      const value = {
        since: evidence.recentSince,
        until: evidence.until,
        opened: pulls.filter((item) => inWindow(item.createdAt)).length,
        closed: pulls.filter((item) => inWindow(item.closedAt)).length,
        merged: pulls.filter((item) => inWindow(item.mergedAt)).length,
      }
      const behind = value.opened - value.closed
      const recommendation =
        value.opened >= closureMinimum && value.closed / value.opened < closureLow
          ? `${plural(behind, 'more pull request was', 'more pull requests were')} opened than closed in the last ${recentDays} days. Review or close the oldest ones.`
          : undefined
      return { value, ...(recommendation ? { recommendation } : {}) }
    },
  )
}

export function releaseFrequency(engagement: Fact<EngagementEvidence>): SignalOf<'release-frequency'> {
  return measure(
    'release-frequency',
    engagement,
    ({ releases }) => [releases],
    (evidence) => {
      const since = start(evidence.yearSince)
      const dates = (evidence.releases.ok ? evidence.releases.value : [])
        .map((date) => Date.parse(date))
        .filter((date) => date >= since)
        .sort((a, b) => a - b)
      const gaps = dates.slice(1).map((date, index) => (date - (dates[index] ?? date)) / day)
      const middle = median(gaps)
      return {
        value: {
          since: evidence.yearSince,
          until: evidence.until,
          releases: dates.length,
          medianIntervalDays: middle === null ? null : Math.round(middle),
        },
      }
    },
  )
}

export function contributorAbsence(engagement: Fact<EngagementEvidence>): SignalOf<'contributor-absence'> {
  return measure(
    'contributor-absence',
    engagement,
    ({ commits }) => [commits],
    (evidence) => {
      const counts = (evidence.commits.ok ? evidence.commits.value : [])
        .filter((count) => count > 0)
        .sort((a, b) => b - a)
      const total = counts.reduce((sum, count) => sum + count, 0)
      let factor = 0
      for (let covered = 0; covered * 2 < total; factor += 1) covered += counts[factor] ?? 0
      const value = {
        since: evidence.yearSince,
        until: evidence.until,
        factor,
        contributors: counts.length,
        commits: total,
      }
      const recommendation =
        factor === 1
          ? 'One person made at least half of the commits in the last 12 months. Sharing reviews and maintainer access lowers the risk if they step away.'
          : undefined
      return { value, ...(recommendation ? { recommendation } : {}) }
    },
  )
}
