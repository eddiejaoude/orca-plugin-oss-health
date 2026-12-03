import type { AuditHistory, CategoryTrend, HistoryPoint } from '../plugin/protocol.ts'
import { Icon } from './icons.tsx'

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0')

/** SVG path through the points that have a score, broken where one is missing. */
function line(
  scores: readonly (number | null)[],
  x: (index: number) => number,
  y: (score: number) => number,
) {
  let path = ''
  let drawing = false
  scores.forEach((score, index) => {
    if (score === null) {
      drawing = false
      return
    }
    path += `${drawing ? 'L' : 'M'}${x(index).toFixed(1)} ${y(score).toFixed(1)}`
    drawing = true
  })
  return path
}

const chart = { width: 320, height: 124, left: 26, right: 8, top: 8, bottom: 8 }

function ScoreChart({ points }: { points: HistoryPoint[] }) {
  const span = chart.width - chart.left - chart.right
  const x = (index: number) =>
    chart.left + (points.length > 1 ? (span * index) / (points.length - 1) : span / 2)
  const y = (score: number) => chart.top + ((100 - score) * (chart.height - chart.top - chart.bottom)) / 100
  const scored = points.filter((point): point is HistoryPoint & { score: number } => point.score !== null)
  const first = scored[0]
  const last = scored.at(-1)
  const label =
    first && last
      ? `Health score over ${points.length} audits: ${first.score} on ${day(first.generatedAt)}, ${last.score} on ${day(last.generatedAt)}`
      : `No health score in ${points.length} audits`
  return (
    <div class="history-chart">
      <svg viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label={label}>
        {[0, 50, 100].map((score) => (
          <g key={score} class="chart-grid">
            <line x1={chart.left} x2={chart.width - chart.right} y1={y(score)} y2={y(score)} />
            <text x={chart.left - 6} y={y(score)} dy="0.32em" text-anchor="end">
              {score}
            </text>
          </g>
        ))}
        <path
          class="chart-line"
          d={line(
            points.map(({ score }) => score),
            x,
            y,
          )}
        />
        {points.map((point, index) =>
          point.score === null ? null : (
            <circle
              key={`${index}-${point.generatedAt}`}
              class={point.rescored ? 'chart-point rescored' : 'chart-point'}
              cx={x(index)}
              cy={y(point.score)}
              r={index === points.length - 1 ? 4 : point.rescored ? 3.5 : 3}
            >
              <title>
                {day(point.generatedAt)} · {point.score}
                {point.rescored ? ' · re-scored with current rules' : ''}
              </title>
            </circle>
          ),
        )}
      </svg>
      <div class="chart-axis" aria-hidden="true">
        <span>{day(points[0]?.generatedAt ?? '')}</span>
        <span>{day(points.at(-1)?.generatedAt ?? '')}</span>
      </div>
    </div>
  )
}

function Sparkline({ scores }: { scores: (number | null)[] }) {
  const x = (index: number) => 2 + (scores.length > 1 ? (56 * index) / (scores.length - 1) : 28)
  const y = (score: number) => 2 + ((100 - score) * 14) / 100
  return (
    <svg class="sparkline" viewBox="0 0 60 18" aria-hidden="true">
      <path d={line(scores, x, y)} />
    </svg>
  )
}

function Trend({ trend, rescored }: { trend: CategoryTrend; rescored: boolean }) {
  const latest = trend.scores.at(-1) ?? null
  const { change } = trend
  return (
    <li class="trend-row">
      <span>{trend.title}</span>
      <Sparkline scores={trend.scores} />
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
        data-tone={change ? (change > 0 ? 'good' : 'bad') : undefined}
        title={rescored ? 'Compared with the previous audit re-scored with current rules' : undefined}
      >
        {change === null ? (
          <span aria-hidden="true">—</span>
        ) : (
          <>
            {signed(change)}
            <span class="sr-only"> since the previous audit</span>
          </>
        )}
      </span>
    </li>
  )
}

export function History({ history }: { history: AuditHistory }) {
  const { points, categories, completed } = history
  if (points.length < 2) return null
  const rescored = points.some((point) => point.rescored)
  return (
    <section class="section" aria-labelledby="history-heading">
      <div class="section-heading">
        <div>
          <div class="eyebrow">History</div>
          <h2 id="history-heading">Score over time</h2>
        </div>
        <span class="chip">{points.length} audits</span>
      </div>
      <div class="category-card history-card">
        <ScoreChart points={points} />
        {rescored ? (
          <p class="history-note">
            <span class="legend-point" aria-hidden="true" />
            Audited under earlier scoring rules, then re-scored with the current rules on the checks both
            share. Stored outcomes were not re-evaluated.
          </p>
        ) : null}
        <ul class="trend-list" aria-label="Category trends">
          {categories.map((trend) => (
            <Trend key={trend.id} trend={trend} rescored={points.at(-2)?.rescored ?? false} />
          ))}
        </ul>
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
