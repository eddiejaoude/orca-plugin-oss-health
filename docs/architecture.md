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
  github["src/github<br/>REST client"]
  core["src/core<br/>checks, runner, scoring"]
  report["src/report<br/>Markdown, prompts"]
  api[(api.github.com)]

  panel -- "plugin.request" --> worker
  worker -- "panels.post" --> panel
  worker --> local
  worker --> github --> api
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
| `src/github` | GET-only GitHub client, auth, rate limits, cache, evidence collector         | Node        | `src/core`, `node:`                                |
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
   can add calls. Public owner defaults are requested anonymously with their own rate limit.
4. Together these form a `RepoSnapshot`: every piece of evidence is a `Fact`, either a value or a typed
   reason it is missing.
5. The runner evaluates every check in `src/core/checks` against the snapshot. Checks are pure functions.
   Unavailable evidence becomes `not_verified`. The user's exceptions are applied.
6. Scoring computes the score, coverage, gates, category scores, gains and priorities, and the report gets
   its `rulesetVersion`.
7. The worker stores the report and posts `state.changed` to the panel.

While the audit runs, `audit.progress` publishes available local results before GitHub collection starts.
The full set of check results is published after GitHub collection completes, not request by request.

## Storage

The keys, from [the MVP specification](mvp-spec.md) §2.7, which also sets the size limits and eviction. Raw
API responses are never stored; storage is an unencrypted file.

| Key | Value | Per |
| --- | --- | --- |
| `audit:<workspace key>` | `{ savedAt, latest, history, reportId?, handoff? }`: save time, the latest report, a summary of each earlier audit, an export revision ID and agent hand-off state. A summary keeps the score, the scored categories' scores and each check's outcome, without evidence. `history` holds only audits of the same repository, oldest first, at most 30 summaries and 48 KiB. An audit with the same rules, scores and outcomes as the newest summary is not added, so unchanged re-audits never push out an earlier change; beyond the bound the oldest are dropped first. A value stored before history (`previous`, a full report) is read as a history of that one audit. The repository is part of the report; no workspace path is stored here | workspace |
| `target:<workspace key>` | the `owner/name` override | workspace |
| `prefs:<owner>/<repo>` | exceptions, the fork choice. Falls back to `prefs:<workspace key>` when there is no GitHub repository | repository |
| `gh:<owner>/<repo>:<request>` | the narrowed `Fact` for one planned request, its ETag and fetch time | repository |
| `auth` | `{ ghCli: boolean }` | global |
| `worktree:<workspace key>` | `{ startedAt }` while Orca creates a worktree for a hand-off; null once it answers | workspace |

The GitHub token is kept only in Orca's encrypted `secrets`, under `githubToken`.

## Panel

The panel is an HTML page (`src/ui/index.html`) that loads `main.tsx`, which Orca transpiles. Orca compiles
JSX to `orca/jsx-runtime`, so an import map points that at the vendored Preact runtime in
`src/ui/vendor/preact`. Panel design tokens derive from Orca's `--orca-*` variables, so styles, including
status colours, update with the live light or dark theme. Status text and icons do not rely on colour alone.
