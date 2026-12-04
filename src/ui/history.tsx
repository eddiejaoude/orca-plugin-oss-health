import type { AuditHistory, CategoryTrend, HistoryPoint } from '../plugin/protocol.ts'
import { Icon } from './icons.tsx'

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0')
const ticks = [100, 50, 0]

/** Horizontal positions from 0 to 100 by audit time; evenly spaced when the audits share one time. */
function positions(points: readonly HistoryPoint[]): number[] {
  const times = points.map(({ generatedAt }) => Date.parse(generatedAt))
  const first = times[0] ?? 0
  const span = (times.at(-1) ?? first) - first
  return times.map((time, index) =>
    span > 0 ? ((time - first) * 100) / span : points.length > 1 ? (index * 100) / (points.length - 1) : 50,
  )
}

/**
 * Path in a 100 by 100 box through the scores that exist, broken where one is missing. The box is
 * stretched to its element with `preserveAspectRatio="none"` and non-scaling strokes, so strokes keep
 * their width at any panel width.
 */
function line(scores: readonly (number | null)[], xs: readonly number[]): string {
  let path = ''
  let drawing = false
  scores.forEach((score, index) => {
    if (score === null) {
      drawing = false
      return
    }
    path += `${drawing ? 'L' : 'M'}${(xs[index] ?? 0).toFixed(2)} ${100 - score}`
    drawing = true
  })
  return path
}

function ScoreChart({ points, xs }: { points: HistoryPoint[]; xs: number[] }) {
  const scored = points.filter((point): point is HistoryPoint & { score: number } => point.score !== null)
  const first = scored[0]
  const last = scored.at(-1)
  const label =
    first && last
      ? `Health score over ${points.length} recorded results: ${first.score} on ${day(first.generatedAt)}, ${last.score} on ${day(last.generatedAt)}`
      : `No health score in ${points.length} recorded results`
  return (
    <figure class="history-chart" aria-label={label}>
      <div class="chart-plot" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {ticks.map((score) => (
            <line key={score} class="chart-grid" x1="0" x2="100" y1={100 - score} y2={100 - score} />
          ))}
          <path
            class="chart-line"
            d={line(
              points.map(({ score }) => score),
              xs,
            )}
          />
        </svg>
        {ticks.map((score) => (
          <span key={score} class="chart-tick" style={{ top: `${100 - score}%` }}>
            {score}
          </span>
        ))}
        {points.map((point, index) =>
          point.score === null ? null : (
            <span
              // Audits can share a time, so the position in the list is part of the key.
              key={`${index}-${point.generatedAt}`}
              class={`chart-point${point.rescored ? ' rescored' : ''}${index === points.length - 1 ? ' latest' : ''}`}
              style={{ left: `${xs[index] ?? 0}%`, top: `${100 - point.score}%` }}
              title={`${day(point.generatedAt)} · ${point.score}${point.rescored ? ' · re-scored with the current rules' : ''}`}
            />
          ),
        )}
      </div>
      <div class="chart-axis" aria-hidden="true">
        <span>{day(points[0]?.generatedAt ?? '')}</span>
        <span>{day(points.at(-1)?.generatedAt ?? '')}</span>
      </div>
    </figure>
  )
}

function Trend({ trend, xs, rescored }: { trend: CategoryTrend; xs: number[]; rescored: boolean }) {
  const latest = trend.scores.at(-1) ?? null
  const { change } = trend
  return (
    <li class="trend-row">
      <span>{trend.title}</span>
      <svg class="sparkline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={line(trend.scores, xs)} />
      </svg>
      <span class="category-score">
        {latest === null ? (
          <>
            <span aria-hidden="true">—</span>
            <span class="sr-only">Insufficient evidence</span>
          </>
        ) : (
          latest
        )}
      </span>
      <span
        class="trend-change"
        // A re-scored comparison is not purely a change in the repository, so it carries no tone.
        data-tone={change && !rescored ? (change > 0 ? 'good' : 'bad') : undefined}
      >
        {change === null ? (
          <span aria-hidden="true">—</span>
        ) : (
          <>
            {signed(change)}
            {rescored ? <span aria-hidden="true">*</span> : null}
            <span class="sr-only">
              {rescored
                ? ' since the previous audit, compared after re-scoring with the current rules'
                : ' since the previous audit'}
            </span>
          </>
        )}
      </span>
    </li>
  )
}

export function History({ history }: { history: AuditHistory }) {
  const { points, categories, completed } = history
  if (points.length < 2) return null
  const xs = positions(points)
  const rescored = points.some((point) => point.rescored)
  const rescoredChange = points.slice(-2).some((point) => point.rescored)
  return (
    <section class="section" aria-labelledby="history-heading">
      <div class="section-heading">
        <div>
          <div class="eyebrow">History</div>
          <h2 id="history-heading">Score over time</h2>
        </div>
        <span class="chip" title="An audit that finds no change is not recorded again">
          {points.length} results
        </span>
      </div>
      <div class="category-card history-card">
        <ScoreChart points={points} xs={xs} />
        {rescored ? (
          <p class="history-note">
            <span class="legend-point" aria-hidden="true" />
            Audited under earlier scoring rules. The score and category scores are re-scored with the current
            rules on the checks both share; stored outcomes were not re-evaluated.
          </p>
        ) : null}
        <ul class="trend-list" aria-label="Category trends">
          {categories.map((trend) => (
            <Trend key={trend.id} trend={trend} xs={xs} rescored={rescoredChange} />
          ))}
        </ul>
        {rescoredChange ? (
          <p class="history-note trend-note" aria-hidden="true">
            * Compared after re-scoring with the current rules
          </p>
        ) : null}
      </div>
      {completed.length ? (
        <>
          <h3 class="history-subheading">Completed recommendations</h3>
          <ul class="completed-list">
            {completed.map((item) => (
              <li key={item.checkId}>
                <span class="status status-pass">
                  <Icon name="check" size={12} />
                </span>
                <span>{item.title}</span>
                <time dateTime={item.completedAt}>{day(item.completedAt)}</time>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  )
}
