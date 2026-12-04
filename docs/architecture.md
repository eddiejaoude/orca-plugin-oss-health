# Architecture

Open Source Health is one Orca plugin folder with no build step. The audit engine is plain TypeScript that
knows nothing about Orca, so it can later run in a CLI or GitHub Action unchanged. The behaviour is
specified in [the MVP specification](mvp-spec.md).

```mermaid
flowchart LR
  subgraph Orca
    panel["Panel (src/ui)<br/>HTML frame, Preact"]
    worker["Worker (src/plugin)<br/>Node process"]
  end
  local["src/local<br/>git + files"]
  github["src/github<br/>REST client, Scorecard client"]
  core["src/core<br/>checks, runner, scoring"]
  report["src/report<br/>Markdown, prompts"]
  api[(api.github.com)]
  scorecard[("api.securityscorecards.dev<br/>opt-in, public repositories")]

  panel -- "plugin.request" --> worker
  worker -- "panels.post" --> panel
  worker --> local
  worker --> github --> api
  github -. "GET, no credential" .-> scorecard
  local -- "Fact&lt;Worktree&gt;" --> core
  github -- "GitHubEvidence" --> core
  core -- "AuditReport" --> report
  worker --> report
```

## Layers

| Folder       | Responsibility                                                               | Runs in     | May import                                         |
| ------------ | ---------------------------------------------------------------------------- | ----------- | -------------------------------------------------- |
| `src/core`   | The contract (`types.ts`), checks, runner, scoring, file matcher             | anywhere    | `src/core` only                                    |
| `src/report` | Markdown export and agent prompt builder                                     | anywhere    | `src/core`                                         |
| `src/github` | GET-only GitHub client, auth, rate limits, cache, evidence collector; pinned Scorecard client | Node | `src/core`, `node:` |
| `src/local`  | Workspace detection, remote parsing, `git` listing, file contents            | Node        | `src/core`, `node:`                                |
| `src/plugin` | Orca worker: lifecycle, audit jobs, storage, settings, secrets, agent launch | Orca worker | engine layers, `node:`, `orca/*` types             |
| `src/ui`     | The panel                                                                    | Orca frame  | `src/core`, `src/report`, `src/plugin/protocol.ts` |

`pnpm run boundaries` enforces the table. Runtime code imports only relative files, `node:` built-ins and
`import type` from `orca/*`, because Orca installs the folder without `node_modules`.

## An audit, step by step

1. The worker resolves the focused workspace (`workspace.readContext`, then `workspace.list`) and its
   remote, and decides the audit target: the detected `owner/name`, the user's override, or the fork's
   parent.
2. `src/local` lists the worktree (`git ls-files`, `git status`) and reads the documentation files. For a
   remote workspace, a fork-parent audit, or an override different from the detected repository, the
   files come from the target's default branch tree on GitHub instead (`RepoSnapshot.fileSource`).
3. `src/github` calls `/rate_limit` separately, then collects repository evidence with a planned budget of
   8 requests for a worktree audit or 12 for a repository-tree audit. These are budgeting estimates, not
   request counts: cache hits can avoid calls, and tree lookups or up to four pages of labelled issues
   can add calls. Public owner defaults are requested anonymously with their own rate limit. With a
   credential, `collectGitHubEvidence` also returns `readEngagement`, which the worker calls after it has
   saved the report: the community engagement evidence follows within its own budget of 22 requests
   (below), and the report is saved again with those signals.
4. With the `scorecard` setting on, and only when GitHub confirmed the repository is public,
   `src/github/scorecard.ts` reads the repository's OpenSSF Scorecard results (below).
5. Together these form a `RepoSnapshot`: every piece of evidence is a `Fact`, either a value or a typed
   reason it is missing.
6. The runner evaluates every check in `src/core/checks` against the snapshot. Checks are pure functions.
   Unavailable evidence becomes `not_verified`. The user's exceptions are applied.
7. Scoring computes the score, coverage, gates, category scores, gains and priorities, and the report gets
   its `rulesetVersion`.
8. The worker stores the report and posts `state.changed` to the panel.

While the audit runs, `audit.progress` publishes available local results before GitHub collection starts.
The full set of check results is published after GitHub collection completes, not request by request.

## Reported beside the score

`AuditReport.besideScore` holds results that are shown next to the score but never feed it. Each
`BesideScoreSection` names its source, says whether that source could be read (`source`, with a reason and
one sentence when it couldn't) and lists `BesideScoreItem`s: a title, a status (`pass`, `warn`, `fail`,
`not_applicable` or `not_verified`), generated evidence sentences, and optional advice and link (a label
and a URL, such as a settings page or documentation). The section's `source.cachedAt` is the age of the
oldest reused evidence; the panel shows it under the section's description and the export prints it. A
source that dates its own results sets `source.ranAt`, and one with its own overall score sets `score`
(`{ value, outOf }`), which the panel's chip and the export show instead of the pass count. The
panel shows each section below the recommendations and the score history, labelled "Not scored", and the Markdown export lists
them under "Reported beside the score", after the check results. `buildReport` leaves out a section that
doesn't apply, such as Repository settings when the repository is not on GitHub, so the renderers show
every section they get.

A section never changes the score, coverage, categories, recommendations or `rulesetVersion`, and no
scored check reads its evidence. That keeps the score independent of the credential (docs/mvp-spec.md §5).
A new external source adds its evidence to the snapshot and one more section builder in `src/core`, called
from `buildReport`, as OpenSSF Scorecard does (`RepoSnapshot.scorecard`).

**Repository settings** (`src/core/repository-settings.ts`) is the first section. It needs a credential
with admin rights: `permissions.admin` on `GET /repos/{o}/{r}`, the request the audit already makes. That
response also carries secret scanning, push protection, Dependabot security updates, delete-branch-on-merge,
the merge methods and whether the wiki and Projects are on; the collector requests it with its own cache
variant, since the narrowed shape includes them. With admin rights, after the public evidence, the
collector makes at most three more requests:

| Request | When | Used for |
| --- | --- | --- |
| `GET /repos/{o}/{r}/rules/branches/{default}?per_page=100` | the default branch is protected | active ruleset rules |
| `GET /repos/{o}/{r}/branches/{default}/protection` | the rulesets don't require pull requests and status checks and block force pushes and deletion | classic branch protection |
| `GET /repos/{o}/{r}/events?per_page=100` | the wiki or Discussions is on | a discussion started or a wiki page edited in the last 30 days, the window GitHub keeps |

A typical worktree audit with admin rights stays within the planned budget of 8 requests; a repository-tree
audit can make up to 14 against its plan of 12, and because the admin requests run last, only they go short. A 403 or 404
from these requests leaves the affected item `not_verified`, never `fail`. GitHub answers 404 for classic
protection when the branch has only rulesets, so the item then says that rules outside the rulesets were not
verified. GitHub's REST API can't show
whether a project is linked to a repository, so Projects that is on is `not_verified`. Without admin rights
no extra request is made and the section says it needs them.

**OpenSSF Scorecard** (`src/core/scorecard.ts`) is the second section, and the plugin's only other network
host. It is off until the user turns on the `scorecard` setting; until then the worker makes no request to
`api.securityscorecards.dev`, and the panel footer says, for a public repository, where to turn it on.
With it on, after the GitHub evidence, the worker calls `readScorecard` (`src/github/scorecard.ts`), which
asks nothing unless `GET /repos/{o}/{r}` answered `public` during this audit (`confirmedPublic`: the GitHub
client marks a fact `answered` only when it comes from a 200 or a 304 in that call, never stores the mark,
and drops it from anything read from storage, so no clock is involved) and the owner and name match
GitHub's naming rules. When GitHub's `public` was reused from storage instead, nothing is sent and the
Scorecard answer stored in the last day, if any, is shown with its age. When GitHub did answer, it sends one
`GET /projects/github.com/{owner}/{repo}` to the pinned origin, without an `Authorization` header or other
credential, with `redirect: 'manual'` (any 3xx is not available) and an 8-second timeout. The answer is
capped at 512 KiB, validated and narrowed to the run date, the overall score and each check's name, score
(0–10, or null for Scorecard's -1) and reason, one line of at most 300 characters. The panel and export
show those only as plain text; a reason is never part of a prompt. Each check maps to `pass` at 10, `fail`
at 0, `warn` in between and `not_verified` with no score, with its score and reason as evidence and a link
to Scorecard's documentation for that check, built from the validated name. The section shows Scorecard's
score, its run date (`ranAt`) and when it was read: during the audit, or the cache's age. A 404 means
Scorecard has not scanned the repository; it, a network failure and an unreadable answer show as not
available, with one sentence. A private or internal repository, one whose visibility GitHub couldn't
confirm, or one whose `public` was only reused from storage with no Scorecard answer from the last day,
gets a section that says nothing was sent. A report
made with the setting on keeps the section in storage; while the setting is off the worker leaves it out of
the report it sends the panel and of the export (`shownReport`).

## Unscored signals

`AuditReport.signals` lists community facts the panel shows under "Community engagement · Not scored" and
the export under "Community engagement (not scored)", after the category table. Each `Signal` is an `id` and
a typed value, or null with an optional `reason` (an `UnavailableReason`) when its evidence was unavailable;
`SignalValues` in `src/core/types.ts` maps each id to its value type. `collectSignals` in
`src/core/signals.ts` builds them from the snapshot, and `describeSignal` in `src/report/signals.ts` phrases
them for both renderers from structured values only; `describeSignals` lists them for the panel and the
export. A new signal adds an entry to `SignalValues`, one line to `collectSignals` and one case to
`describeSignal`. Why a signal is missing belongs in `reason`, on `Signal` itself, never inside a signal's
value. `recommendation`, also on `Signal`, is one sentence built from a fixed template and numbers only;
the panel shows it under the signal and the export as a "Suggestion" line. Signals never reach a prompt.

Signals change neither the score, coverage, categories nor `rulesetVersion`, and no check reads them.
Reports saved before signals became a list hold `{ goodFirstIssues, daysSinceLastCommit }`; `listSignals`
reads either shape, and leaves out ids this version doesn't know, so a report saved by a newer version
(the plugin slot is shared between builds) still renders.

The funding signal finds `FUNDING.yml` or `FUNDING.yaml` with the file matcher in `.github/`, the root, then
`docs/`, inheritable from the same places in the owner's `.github` repository. Within one folder
`FUNDING.yaml` wins, as GitHub does (docs/mvp-spec.md §4), so the lookup uses one query per folder and name
instead of the matcher's shorter-name preference; other community files are unaffected. Only a local
worktree's copy is read, and only its top-level keys are matched against the platforms GitHub recognises.
The report keeps those keys, never the values beside them.

**Community engagement metrics** (`src/core/engagement.ts`) follow the CHAOSS Starter Project Health model:
time to first response and change request closure over the last 90 days, release frequency and the
contributor absence factor over the last 12 months (docs/mvp-spec.md §5). They are the only signals with
requests of their own. `collectEngagement` in `src/github/engagement.ts` runs after every other GitHub
request, and only with a credential; without one, `GitHubEvidence.engagement` is `unauthenticated`, and
`describeSignals` replaces the four signals with one note, which the panel shows with a **GitHub settings**
button. With one, the worker saves and shows the report first, with `engagement` absent (the four
signals left out, and the panel says it is reading them while the audit runs), then calls
`readEngagement` and patches only the signals and the footer's rate limit into the stored report, read
and written with no await between, so an exception set or cleared meanwhile is kept and the score can't
change. A job replaced in the meantime writes nothing. A report with a credential that holds none of the
four signals says they were not read (`engagementNotRead`). Its
budget, `engagementBudget`, is 22 requests, beside the evidence budget of 8 or 12 and counted separately
(`engagementPages`): one request for contributor statistics, up to 2 pages of releases, 4 of issues and
pull requests, 5 of comments, and one review request for each of the 10 most recently opened pull
requests in the window (`sampledPulls` in `src/core/engagement.ts`, which the core uses to pick the same
ones), 4 at a time; or, instead of the reviews, one request that checks a private repository's issue list
includes pull requests when it held none.
Time to first response covers every issue opened in the window and those pull requests, and says so when
more were opened. It makes no request when `/rate_limit` reported fewer left. A list that needs more than
its share is `truncated`, and its signals are null with that reason, never a value from part of the list;
contributor statistics at GitHub's cap of 100 people are `truncated` too, with their own phrase, and
GitHub's 202 while it computes them is `not_ready`. Automation (users of type `Bot`, logins ending in
`[bot]`, and the fixed `automationLogins` list) is dropped while each page is narrowed, so neither the
cache nor the snapshot holds it. A narrowed page keeps numbers, dates, flags and numeric user ids, never a
title, body or login. The ids only tell an author's own responses apart: they stay in the cache and the
snapshot and never reach a report.

## Storage

The keys, from [the MVP specification](mvp-spec.md) §2.7, which also sets the size limits and eviction. Raw
API responses are never stored; storage is an unencrypted file.

| Key | Value | Per |
| --- | --- | --- |
| `audit:<workspace key>` | `{ savedAt, latest, history, reportId?, handoff? }`: save time, the latest report, a summary of each earlier audit, an export revision ID and agent hand-off state. A summary keeps the score, the scored categories' scores and each check's outcome, without evidence. `history` holds only audits of the same repository, oldest first, at most 30 summaries and 48 KiB. An audit with the same rules, scores and outcomes as the newest summary is not added, so unchanged re-audits never push out an earlier change; beyond the bound the oldest are dropped first. A value stored before history (`previous`, a full report) is read as a history of that one audit. The repository is part of the report; no workspace path is stored here | workspace |
| `target:<workspace key>` | the `owner/name` override | workspace |
| `prefs:<owner>/<repo>` | exceptions, the fork choice. Falls back to `prefs:<workspace key>` when there is no GitHub repository | repository |
| `gh:<owner>/<repo>:<request>` | the narrowed `Fact` for one planned request, its ETag and fetch time. The community engagement lists and contributor statistics are keyed with their window's first day, so a day's audits share them; a page of 100 narrowed items is about 20 KiB and a page of comments about 7 KiB, so a busy repository writes up to about 110 KiB a day. Review pages (one key per sampled pull request, a few hundred bytes) and the pull request check are not day-keyed: their narrowing doesn't depend on the window, so they are revalidated across days. Keys no longer read stay, with the numeric user ids they hold, until eviction removes them like any `gh:` entry | repository |
| `scorecard:<owner>/<repo>` | the narrowed OpenSSF Scorecard `Fact` and its fetch time; written only after a request to Scorecard and read only while the setting is on, reused for a day, or 10 minutes on Re-audit. Turning the setting off doesn't delete it; it stays unread until overwritten or evicted like `gh:` entries | repository |
| `auth` | `{ ghCli: boolean }` | global |
| `worktree:<workspace key>` | `{ startedAt }` while Orca creates a worktree for a hand-off; null once it answers | workspace |

The GitHub token is kept only in Orca's encrypted `secrets`, under `githubToken`.

## Panel

The panel is an HTML page (`src/ui/index.html`) that loads `main.tsx`, which Orca transpiles. Orca compiles
JSX to `orca/jsx-runtime`, so an import map points that at the vendored Preact runtime in
`src/ui/vendor/preact`. Panel design tokens derive from Orca's `--orca-*` variables, so styles update with the
live light or dark theme. The status palette (pass, warn, fail) is the exception: fixed colours with separate
light and dark values, because frames get no success or warning token. Status text and icons do not rely on
colour alone.
