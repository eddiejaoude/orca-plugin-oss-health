import { categories, gates, levels } from '../core/categories.ts'
import { provenance } from '../core/files.ts'
import type {
  AuditReport,
  BesideScoreSection,
  CategoryId,
  CheckStatus,
  FileEvidence,
  PrioritisedRecommendation,
} from '../core/types.ts'
import type { PanelState, PreviousAudit } from '../plugin/protocol.ts'
import { pendingDefaultBranchCount, statusLabels } from '../report/markdown.ts'
import { describeSignals, engagementNotRead, engagementNotReadNote } from '../report/signals.ts'
import { History } from './history.tsx'
import { Icon, type IconName } from './icons.tsx'
import { scorecardNote } from './scorecard-note.ts'
import { useState } from './vendor/preact/hooks/src/index.js'
import type { ComponentChildren } from './vendor/preact/src/index.js'

export interface DashboardActions {
  refresh: () => void
  audit: () => void
  settings: () => void
  target: (value: string) => void
  fork: (choice: 'fork' | 'parent') => void
  review: (item: PrioritisedRecommendation) => void
  exclude: (id: string) => void
  restore: (id: string) => void
  external: (url: string) => void
  copy: (text: string) => void
  exportReport: () => void
}

type RepoState = Extract<PanelState, { kind: 'repo' }>
const statusIcon: Readonly<Record<CheckStatus, IconName>> = {
  pass: 'check',
  warn: 'warning',
  fail: 'close',
  not_applicable: 'minus',
  not_verified: 'info',
  ignored: 'minus',
  error: 'warning',
}
const integer = (value: number) => Math.round(value)

type Tone = 'bad' | 'warning' | 'good'
const toneLabel: Record<Tone, string> = { bad: 'Needs attention', warning: 'Fair', good: 'Good' }

function healthTone(score: number | null): Tone | undefined {
  if (score === null) return
  const level = levels.find(({ min }) => score >= min)?.id
  if (level === 'exemplary' || level === 'thriving') return 'good'
  return level === 'established' ? 'warning' : 'bad'
}

function coverageTone(coverage: number): Tone {
  return coverage >= gates.full ? 'good' : coverage >= gates.partial ? 'warning' : 'bad'
}

function Status({ status }: { status: CheckStatus }) {
  return (
    <span class={`status status-${status}`}>
      <Icon name={statusIcon[status]} size={13} />
      {statusLabels[status]}
    </span>
  )
}

function Banner({
  title,
  children,
  action,
  tone,
}: {
  title: string
  children?: ComponentChildren
  action?: ComponentChildren
  tone?: Tone
}) {
  return (
    <div class="banner" data-tone={tone}>
      <Icon name={tone ? 'warning' : 'info'} />
      <div>
        <strong>{title}</strong>
        {children ? <p>{children}</p> : null}
        {action}
      </div>
    </div>
  )
}

function FileReferences({ files }: { files: FileEvidence[] }) {
  if (!files.length) return null
  return (
    <ul class="file-list">
      {files.map((file) => (
        <li key={`${file.source}:${file.path}`}>
          <code>{file.path}</code>
          <span>{provenance(file)}</span>
        </li>
      ))}
    </ul>
  )
}

function Header({ actions }: { actions: DashboardActions }) {
  return (
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark">
          <Icon name="activity" size={17} />
        </span>
        Open Source Health
      </div>
      <button
        class="button icon-button"
        type="button"
        title="Settings"
        aria-label="Settings"
        onClick={actions.settings}
      >
        <Icon name="settings" />
      </button>
    </header>
  )
}

function EmptyState({
  title,
  text,
  children,
}: {
  title: string
  text: string
  children?: ComponentChildren
}) {
  return (
    <section class="empty-state">
      <span class="empty-icon">
        <Icon name="folder" size={24} />
      </span>
      <h1>{title}</h1>
      <p>{text}</p>
      {children}
    </section>
  )
}

function TargetForm({ target }: { target: DashboardActions['target'] }) {
  const [value, setValue] = useState('')
  return (
    <form
      class="target-form"
      onSubmit={(event) => {
        event.preventDefault()
        target(value.trim())
      }}
    >
      <label for="remote-repository">GitHub repository</label>
      <input
        id="remote-repository"
        placeholder="owner/name"
        value={value}
        onInput={(event) => setValue(event.currentTarget.value)}
        required
      />
      <button class="button primary" type="submit">
        <Icon name="activity" />
        Use this repository
      </button>
    </form>
  )
}

function ScoreRing({ report, running }: { report: AuditReport | null; running: boolean }) {
  const score = report?.score.value ?? null
  const mark = score ?? (report ? report.score.coverage * 100 : 0)
  const caption = score === null ? (report ? 'Verified' : 'Awaiting audit') : 'out of 100'
  const tone = !report ? undefined : score === null ? coverageTone(report.score.coverage) : healthTone(score)
  const label =
    score !== null && tone
      ? `Health score ${score} out of 100 · ${toneLabel[tone]}`
      : report
        ? `${integer(mark)}% of audit evidence verified`
        : caption
  return (
    <div
      class={`score-ring${running && !report ? ' ring-pending' : ''}`}
      data-tone={tone}
      role="img"
      aria-label={label}
    >
      <svg viewBox="0 0 88 88" aria-hidden="true">
        <circle cx="44" cy="44" r="38" class="ring-track" />
        <circle
          cx="44"
          cy="44"
          r="38"
          pathLength="100"
          class="ring-value"
          stroke-dasharray={`${mark} 100`}
          transform="rotate(-90 44 44)"
        />
      </svg>
      <div class="ring-inner">
        <strong>{score ?? (report ? `${integer(mark)}%` : '—')}</strong>
        <span>{caption}</span>
      </div>
    </div>
  )
}

function Change({ report, previous }: { report: AuditReport; previous: PreviousAudit }) {
  if (previous.rulesChanged)
    return (
      <span
        class="chip"
        title={
          previous.awaitingAudit
            ? 'Re-audit to compare with the previous score under the current rules'
            : previous.comparableScore === null
              ? 'Not enough shared evidence for a comparison'
              : `Previous score reweighted on shared checks: ${previous.comparableScore}/100. Stored outcomes were not re-evaluated.`
        }
      >
        Scoring rules changed
      </span>
    )
  const score = report.score.value
  if (score === null || previous.score === null) return null
  const delta = score - previous.score
  return (
    <span class="chip" data-tone={delta > 0 ? 'good' : delta < 0 ? 'bad' : undefined}>
      {delta > 0 ? '+' : ''}
      {delta} since{' '}
      {new Date(previous.generatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
    </span>
  )
}

function Hero({ state, actions }: { state: RepoState; actions: DashboardActions }) {
  const { report, workspace, target, running, previous, progress } = state
  const level = levels.find(({ id }) => id === report?.score.level)?.title
  const verification = report
    ? `${report.score.evaluatedCount} of ${report.score.applicableCount} checks verified`
    : ''
  const title = target.repo?.name ?? workspace.name
  const branch =
    report?.repository.fileSource === 'repo-tree'
      ? report.repository.defaultBranch
      : (report?.sources.worktree.branch ?? workspace.branch)
  return (
    <section class="hero" aria-labelledby="repo-name">
      <div class="hero-main">
        <div class="hero-copy">
          <div class="eyebrow">
            <Icon name={target.repo ? 'github' : 'folder'} size={13} />
            {target.repo?.owner ?? 'Local workspace'}
          </div>
          <h1 id="repo-name" title={target.repo?.fullName ?? title}>
            {title}
          </h1>
          <div class="repo-meta">
            {branch ? (
              <span class="branch" title={branch}>
                <Icon name="branch" size={12} />
                <code>{branch}</code>
              </span>
            ) : null}
            {report?.repository.visibility ? (
              <span class="visibility">{report.repository.visibility}</span>
            ) : null}
          </div>
          <div class="hero-status">
            <p data-tone={healthTone(report?.score.value ?? null)}>
              {report?.score.display === 'partial'
                ? `Partial audit · ${integer(report.score.coverage * 100)}% verified`
                : (level ?? (verification || 'Ready when you are'))}
            </p>
            {report && previous ? <Change report={report} previous={previous} /> : null}
          </div>
        </div>
        <ScoreRing report={report} running={running} />
      </div>
      <div class="hero-footer">
        <div class="timestamp" aria-live="polite">
          {running ? (
            <>
              <span class="progress-dot" />
              {progress?.step ?? 'Preparing audit'}
              {progress?.done ? ` · ${progress.done}/${progress.total}` : ''}
            </>
          ) : report ? (
            <>
              <span class="audit-dot" />
              Audited{' '}
              <time dateTime={report.generatedAt}>
                {new Date(report.generatedAt).toLocaleString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            </>
          ) : (
            <>
              <span class="audit-dot" />
              No audit yet
            </>
          )}
        </div>
        <button type="button" class="button primary" disabled={running} onClick={actions.audit}>
          <Icon name="refresh" />
          {report ? 'Re-audit' : 'Run audit'}
        </button>
      </div>
    </section>
  )
}

function CategorySummary({
  report,
  actions,
  running,
}: {
  report: AuditReport
  actions: DashboardActions
  running: boolean
}) {
  const { views, accessNote, engagement } = describeSignals(report.signals)
  return (
    <section class="section" aria-labelledby="category-heading">
      <div class="section-heading">
        <div>
          <div class="eyebrow">Breakdown</div>
          <h2 id="category-heading">Health by category</h2>
        </div>
        <span
          class="chip"
          data-tone={coverageTone(report.score.coverage)}
          title={`${report.score.evaluatedCount} checks of ${report.score.applicableCount} verified; coverage is weighted by impact.`}
        >
          {integer(report.score.coverage * 100)}% verified
        </span>
      </div>
      <div class="category-card">
        {report.categories
          .filter((category) => category.scored)
          .map((category) => {
            const tone = healthTone(category.score)
            return (
              <div
                class="category-row"
                data-tone={tone}
                key={category.id}
                title={`${category.counts.pass} passed, ${category.counts.warn} warnings, ${category.counts.fail} failed`}
              >
                <span>{category.title}</span>
                <span class="meter" aria-hidden="true">
                  <span style={{ width: `${category.score ?? 0}%` }} />
                </span>
                <span class="category-score">
                  {category.score === null ? (
                    <>
                      <span aria-hidden="true">—</span>
                      <span class="sr-only">Insufficient evidence</span>
                    </>
                  ) : (
                    <>
                      {integer(category.score)}
                      {tone ? <span class="sr-only"> · {toneLabel[tone]}</span> : null}
                    </>
                  )}
                </span>
              </div>
            )
          })}
      </div>
      <section aria-labelledby="signals-heading">
        <div class="signals-heading">
          <h3 id="signals-heading">Community engagement</h3>
          <span class="chip">Not scored</span>
        </div>
        <div class="signals">
          {views.map(({ id, label, value, details, recommendation }) => (
            <div key={id} data-wide={details.length ? '' : undefined}>
              <span class="signal-note">{label}</span>
              <strong>
                {value ?? (
                  <>
                    <span aria-hidden="true">—</span>
                    <span class="sr-only">Not verified</span>
                  </>
                )}
              </strong>
              {details.map((text) => (
                <p class="signal-note" key={text}>
                  {text}
                </p>
              ))}
              {recommendation ? <p class="signal-advice">{recommendation}</p> : null}
            </div>
          ))}
        </div>
        {running && !engagement ? (
          <p class="signal-note signals-reading" role="status">
            Reading response times, pull request closure, releases and contributors…
          </p>
        ) : !running && engagementNotRead(report, engagement) ? (
          <p class="signal-note signals-reading">{engagementNotReadNote}</p>
        ) : null}
        {accessNote ? (
          <div class="empty-list beside-unavailable signals-access">
            <Icon name="info" />
            <div>
              <p>{accessNote}</p>
              <button class="button" type="button" onClick={actions.settings}>
                GitHub settings
              </button>
            </div>
          </div>
        ) : null}
      </section>
    </section>
  )
}

function Recommendations({ report, actions }: { report: AuditReport; actions: DashboardActions }) {
  const [quick, setQuick] = useState(false)
  const [category, setCategory] = useState<CategoryId | ''>('')
  const [impact, setImpact] = useState('')
  const [effort, setEffort] = useState('')
  const [all, setAll] = useState(false)
  const items = report.recommendations.filter(
    (item) =>
      (!quick || item.quickWin) &&
      (!category || item.category === category) &&
      (!impact || item.impact === impact) &&
      (!effort || item.effort === effort),
  )
  const visible = all ? items : items.slice(0, 4)
  return (
    <section class="section" aria-labelledby="recommend-heading">
      <div class="section-heading">
        <div>
          <div class="eyebrow">Improve</div>
          <h2 id="recommend-heading">Next steps</h2>
        </div>
        <span class="chip">{report.recommendations.length} opportunities</span>
      </div>
      <div class="filter-bar">
        <fieldset class="segments">
          <legend class="sr-only">Recommendation type</legend>
          <button
            type="button"
            aria-pressed={!quick}
            onClick={() => {
              setQuick(false)
              setAll(false)
            }}
          >
            All
          </button>
          <button
            type="button"
            aria-pressed={quick}
            onClick={() => {
              setQuick(true)
              setAll(false)
            }}
          >
            <Icon name="spark" size={12} /> Quick wins
          </button>
        </fieldset>
        <details class="filters">
          <summary>
            <Icon name="settings" size={14} /> Filters
          </summary>
          <div class="filter-options">
            <label>
              Category
              <select
                value={category}
                onChange={(event) => {
                  setCategory(event.currentTarget.value as CategoryId | '')
                  setAll(false)
                }}
              >
                <option value="">All categories</option>
                {categories
                  .filter((item) => item.scored)
                  .map(({ id, title }) => (
                    <option value={id} key={id}>
                      {title}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Impact
              <select
                value={impact}
                onChange={(event) => {
                  setImpact(event.currentTarget.value)
                  setAll(false)
                }}
              >
                <option value="">Any impact</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </label>
            <label>
              Effort
              <select
                value={effort}
                onChange={(event) => {
                  setEffort(event.currentTarget.value)
                  setAll(false)
                }}
              >
                <option value="">Any effort</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>
          </div>
        </details>
      </div>
      {visible.length ? (
        <div class="recommendations">
          {visible.map((item) => (
            <Recommendation key={item.checkId} item={item} report={report} actions={actions} />
          ))}
        </div>
      ) : (
        <div class="empty-list">
          {report.recommendations.length
            ? 'No recommendations match these filters.'
            : 'No improvements from the checks verified so far.'}
        </div>
      )}
      {!all && items.length > visible.length ? (
        <button class="button text-button" type="button" onClick={() => setAll(true)}>
          Show {items.length - visible.length} more <Icon name="chevron" size={13} />
        </button>
      ) : null}
    </section>
  )
}

function Recommendation({
  item,
  report,
  actions,
}: {
  item: PrioritisedRecommendation
  report: AuditReport
  actions: DashboardActions
}) {
  const result = report.results.find(({ id }) => id === item.checkId)
  const delta = item.gain > 0 ? (item.gain < 1 ? 'Up to <1 pt' : `Up to +${integer(item.gain)} pts`) : null
  const tone = item.impact === 'medium' ? 'warning' : item.impact === 'low' ? undefined : 'bad'
  return (
    <details class="recommendation">
      <summary>
        <span class="recommend-symbol" data-tone={tone}>
          <Icon name={item.quickWin ? 'spark' : 'activity'} size={15} />
        </span>
        <span class="recommend-copy">
          <strong>{item.title}</strong>
          <span>
            {item.impact} impact · {item.effort} effort
          </span>
        </span>
        {delta ? (
          <span class="gain" title="Estimated score gain if this check passes; gains do not add up.">
            {delta}
          </span>
        ) : null}
        <span class="disclosure">
          <Icon name="chevron" size={14} />
        </span>
      </summary>
      <div class="recommend-body">
        <p>{item.why}</p>
        <ol>
          {item.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div class="evidence-block">
          <span class="eyebrow">Evidence</span>
          {item.evidence.map((text) => (
            <p key={text}>{text}</p>
          ))}
          <FileReferences files={result?.files ?? []} />
        </div>
        <div class="action-row">
          {item.delegable ? (
            <button class="button primary" type="button" onClick={() => actions.review(item)}>
              Hand to agent <Icon name="arrow" size={13} />
            </button>
          ) : null}
          {item.settingsUrl ? (
            <button
              class="button"
              type="button"
              onClick={() => {
                if (item.settingsUrl) actions.external(item.settingsUrl)
              }}
            >
              Open settings <Icon name="arrow" size={13} />
            </button>
          ) : null}
          <button
            class="button"
            type="button"
            onClick={() =>
              actions.copy(
                `${item.title}\n\n${item.why}\n\n${item.steps.map((step) => `- ${step}`).join('\n')}`,
              )
            }
          >
            <Icon name="copy" size={13} />
            Copy
          </button>
          {item.impact !== 'critical' ? (
            <button class="button text-button" type="button" onClick={() => actions.exclude(item.checkId)}>
              Exclude…
            </button>
          ) : null}
        </div>
        {item.docs.map((doc) => (
          <button
            class="button text-button docs-link"
            type="button"
            key={doc.url}
            onClick={() => actions.external(doc.url)}
          >
            {doc.title}
            <Icon name="arrow" size={12} />
          </button>
        ))}
      </div>
    </details>
  )
}

function AllChecks({ state, actions }: { state: RepoState; actions: DashboardActions }) {
  const results =
    state.running && state.progress?.results.length ? state.progress.results : (state.report?.results ?? [])
  if (!results.length) return null
  return (
    <section class="section" aria-labelledby="checks-heading">
      <div class="section-heading">
        <div>
          <div class="eyebrow">Evidence</div>
          <h2 id="checks-heading">All checks</h2>
        </div>
        <span class="chip">{results.length} checks</span>
      </div>
      <div class="checks">
        {categories.map((category) => {
          const group = results.filter((result) => result.category === category.id)
          if (!group.length) return null
          let passed = 0
          let tone: Tone | undefined
          for (const { status } of group) {
            if (status === 'pass') passed += 1
            if (status === 'fail' || status === 'error') tone = 'bad'
            else if (tone !== 'bad' && (status === 'warn' || status === 'not_verified')) tone = 'warning'
          }
          return (
            <details class="check-group" key={category.id}>
              <summary>
                <strong>{category.title}</strong>
                <span class="check-summary" data-tone={tone ?? (passed > 0 ? 'good' : undefined)}>
                  {passed}/{group.length} passed
                </span>
                <span class="disclosure">
                  <Icon name="chevron" size={14} />
                </span>
              </summary>
              {group.map((result) => (
                <details class="check-detail" key={result.id}>
                  <summary>
                    <span>{result.title}</span>
                    <Status status={result.status} />
                  </summary>
                  <div class="check-evidence">
                    {result.message ? <p>{result.message}</p> : null}
                    {result.evidence.map((text) => (
                      <p key={text}>{text}</p>
                    ))}
                    <FileReferences files={result.files} />
                    {result.exception ? (
                      <>
                        <p>Excluded: {result.exception.note}</p>
                        <button type="button" class="button" onClick={() => actions.restore(result.id)}>
                          Restore check
                        </button>
                      </>
                    ) : null}
                  </div>
                </details>
              ))}
            </details>
          )
        })}
      </div>
    </section>
  )
}

/** "Cached 5 min ago", for evidence reused from storage. */
function cachedLabel(cachedAt: string): string {
  const age = Math.max(1, Math.round((Date.now() - Date.parse(cachedAt)) / 60_000))
  return `Cached ${age < 60 ? `${age} min` : `${Math.round(age / 60)} h`} ago`
}

function BesideScore({ section, actions }: { section: BesideScoreSection; actions: DashboardActions }) {
  const { source, items } = section
  const headingId = `beside-${section.id}`
  let passed = 0
  let tone: Tone | undefined
  for (const { status } of items) {
    if (status === 'pass') passed += 1
    if (status === 'fail') tone = 'bad'
    else if (tone !== 'bad' && (status === 'warn' || status === 'not_verified')) tone = 'warning'
  }
  const needsCredential = source.reason === 'unauthenticated' || source.reason === 'forbidden'
  return (
    <section class="section" aria-labelledby={headingId}>
      <div class="section-heading">
        <div>
          <div class="eyebrow">Not scored</div>
          <h2 id={headingId}>{section.title}</h2>
        </div>
        <span class="chip" data-tone={source.available && !section.score ? (tone ?? 'good') : undefined}>
          {!source.available
            ? needsCredential
              ? 'Needs access'
              : 'Unavailable'
            : section.score
              ? `Score ${section.score.value} of ${section.score.outOf}`
              : `${passed}/${items.length} passed`}
        </span>
      </div>
      <p class="section-note">
        {section.description}
        {source.ranAt ? (
          <>
            {' Results dated '}
            <time dateTime={source.ranAt}>
              {new Date(source.ranAt).toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
            </time>
            {source.cachedAt ? `. ${cachedLabel(source.cachedAt)}.` : ', read during this audit.'}
          </>
        ) : source.cachedAt ? (
          ` ${cachedLabel(source.cachedAt)}.`
        ) : null}
      </p>
      {source.available ? (
        <div class="checks">
          {items.map((item) => (
            <details class="check-detail" key={item.id}>
              <summary>
                <span>{item.title}</span>
                <Status status={item.status} />
              </summary>
              <div class="check-evidence">
                {item.message ? <p>{item.message}</p> : null}
                {item.evidence.map((text) => (
                  <p key={text}>{text}</p>
                ))}
                {item.advice ? <p>{item.advice}</p> : null}
                {item.link ? (
                  <button
                    class="button"
                    type="button"
                    onClick={() => {
                      if (item.link) actions.external(item.link.url)
                    }}
                  >
                    {item.link.label} <Icon name="arrow" size={13} />
                  </button>
                ) : null}
              </div>
            </details>
          ))}
        </div>
      ) : (
        <div class="empty-list beside-unavailable">
          <Icon name="info" />
          <div>
            <p>{source.message}</p>
            {source.reason === 'unauthenticated' ? (
              <button class="button" type="button" onClick={actions.settings}>
                GitHub settings
              </button>
            ) : null}
          </div>
        </div>
      )}
    </section>
  )
}

function SourceBanner({ state, actions }: { state: RepoState; actions: DashboardActions }) {
  const { report, target, auth } = state
  const source = report?.sources.github
  if (target.fork && !target.fork.choice)
    return (
      <Banner
        title={`Fork of ${target.fork.parent}`}
        action={
          <div class="action-row">
            <button class="button" type="button" onClick={() => actions.fork('fork')}>
              Audit this fork
            </button>
            <button class="button" type="button" onClick={() => actions.fork('parent')}>
              Audit the parent
            </button>
          </div>
        }
      >
        Choose which repository the score should reflect.
      </Banner>
    )
  if (auth.problem)
    return (
      <Banner
        title="GitHub connection needs attention"
        tone="warning"
        action={
          <button class="button" type="button" onClick={actions.settings}>
            Connection settings
          </button>
        }
      >
        {auth.problem}
      </Banner>
    )
  if (!target.repo)
    return (
      <Banner
        title={
          target.remote.kind === 'enterprise' ? 'GitHub Enterprise is not supported yet' : 'Local audit only'
        }
        action={
          <button class="button" type="button" onClick={actions.settings}>
            Set GitHub repository
          </button>
        }
      >
        GitHub-only checks are skipped until a github.com repository is selected.
      </Banner>
    )
  if (
    source?.reason === 'not_found' ||
    source?.reason === 'forbidden' ||
    source?.reason === 'unauthenticated'
  )
    return (
      <Banner
        title="Some GitHub evidence is unavailable"
        tone="warning"
        action={
          <button class="button" type="button" onClick={actions.settings}>
            Connect GitHub
          </button>
        }
      >
        {source.message}
      </Banner>
    )
  if (source?.reason === 'network' || source?.reason === 'rate_limited')
    return (
      <Banner
        title={source.reason === 'network' ? 'GitHub is unreachable' : 'GitHub request limit reached'}
        tone="warning"
        action={
          <button class="button" type="button" onClick={actions.audit} disabled={state.running}>
            Re-audit
          </button>
        }
      >
        {source.message}
      </Banner>
    )
  if (report?.repository.empty)
    return (
      <Banner title="This repository has no commits yet">
        Make a first commit, then re-audit to check the default branch.
      </Banner>
    )
  if (report?.repository.archived)
    return <Banner title="This repository is archived">Activity and good first issues are not scored.</Banner>
  if (report?.repository.fileSource === 'repo-tree')
    return (
      <Banner title={`Reading ${report.repository.defaultBranch ?? 'the default branch'} on GitHub`}>
        Local edits are not part of this report.
      </Banner>
    )
  return null
}

function Footer({ state, actions }: { state: RepoState; actions: DashboardActions }) {
  const { report, auth, target } = state
  const source = report?.sources.github
  const pending = report ? pendingDefaultBranchCount(report) : 0
  const note = scorecardNote(state)
  return (
    <footer class="footer">
      <span>
        <Icon name="github" size={14} />
        {!target.repo
          ? 'No GitHub target'
          : auth.mode === 'anonymous'
            ? report?.repository.visibility === 'public'
              ? 'Public repo · no sign-in needed'
              : 'Anonymous GitHub access'
            : 'GitHub connected'}
        {target.repo && auth.mode === 'anonymous' ? ' · 60/h' : ''}
        {source?.rateLimit ? ` · ${source.rateLimit.remaining} left` : ''}
        {source?.cachedAt ? ` · ${cachedLabel(source.cachedAt)}` : ''}
      </span>
      {source?.rateLimit && source.rateLimit.remaining <= 8 ? (
        <span>
          Resets at{' '}
          {new Date(source.rateLimit.resetAt).toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
          })}
        </span>
      ) : null}
      {pending ? (
        <p>
          {pending} passing {pending === 1 ? 'check uses' : 'checks use'} files not verified on the default
          branch.
        </p>
      ) : null}
      {note ? <p>{note}</p> : null}
      <p>Self-assessed. An improvement indicator, not a certification.</p>
      <div class="action-row">
        <button class="button" type="button" onClick={actions.settings}>
          {target.repo ? 'GitHub settings' : 'Settings'}
        </button>
        <button class="button" type="button" onClick={actions.exportReport} disabled={!report}>
          <Icon name="download" size={14} />
          Export Markdown
        </button>
      </div>
    </footer>
  )
}

export function Dashboard({
  state,
  actions,
  problem,
}: {
  state: PanelState | null
  actions: DashboardActions
  problem?: string
}) {
  return (
    <div class="shell">
      <Header actions={actions} />
      <main>
        {problem ? (
          <Banner
            title="Could not complete the request"
            tone="bad"
            action={
              <button class="button" type="button" onClick={actions.refresh}>
                Refresh
              </button>
            }
          >
            {problem}
          </Banner>
        ) : null}
        {state === null ? (
          <section aria-label="Loading repository health" aria-busy="true" class="skeleton-layout">
            <div class="skeleton hero-skeleton" />
            <div class="skeleton" />
            <div class="skeleton" />
          </section>
        ) : state.kind === 'no-workspace' || state.kind === 'not-git' ? (
          <EmptyState
            title="Open a Git repository"
            text="Choose a Git repository in Orca to see what is working and where contributors might need help."
          />
        ) : state.kind === 'needs-target' ? (
          <EmptyState
            title="Choose a GitHub repository"
            text="This workspace is on another machine. Open Source Health can audit its default branch on GitHub."
          >
            <TargetForm target={actions.target} />
          </EmptyState>
        ) : (
          <>
            <Hero state={state} actions={actions} />
            <SourceBanner state={state} actions={actions} />
            {state.error ? (
              <Banner title="The audit could not finish" tone="bad">
                {state.error}
              </Banner>
            ) : null}
            {state.saveError ? (
              <Banner title="Audit not saved" tone="warning">
                {state.saveError}
              </Banner>
            ) : null}
            {state.report ? (
              <>
                <CategorySummary report={state.report} actions={actions} running={state.running} />
                <Recommendations report={state.report} actions={actions} />
                {state.history ? <History history={state.history} /> : null}
                {state.report.besideScore?.map((section) => (
                  <BesideScore key={section.id} section={section} actions={actions} />
                ))}
              </>
            ) : state.running ? (
              <div class="skeleton-layout" aria-busy="true">
                <span class="sr-only">Collecting evidence</span>
                <div class="skeleton" />
                <div class="skeleton" />
              </div>
            ) : (
              <div class="empty-list first-note">
                <Icon name="activity" />
                Run an audit to see verified checks and practical next steps.
              </div>
            )}
            <AllChecks state={state} actions={actions} />
            <Footer state={state} actions={actions} />
          </>
        )}
      </main>
    </div>
  )
}
