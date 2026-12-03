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
   remote workspace, or when the user audits a fork's parent, the files come from the default branch's tree
   on GitHub instead (`RepoSnapshot.fileSource`).
3. `src/github` checks `/rate_limit`, then collects repository evidence, using the cache when the budget
   is short. It may read up to four pages of labelled issues to establish the count.
4. Together these form a `RepoSnapshot`: every piece of evidence is a `Fact`, either a value or a typed
   reason it is missing.
5. The runner evaluates every check in `src/core/checks` against the snapshot. Checks are pure functions.
   Unavailable evidence becomes `not_verified`. The user's exceptions are applied.
6. Scoring computes the score, coverage, gates, category scores, gains and priorities, and the report gets
   its `rulesetVersion`.
7. The worker stores the report and posts `state.changed` to the panel.

While the audit runs, `audit.progress` carries the results so far: the local checks first, before any network
request, then the GitHub checks as their evidence arrives.

## Storage

The keys, from [the MVP specification](mvp-spec.md) §2.7, which also sets the size limits and eviction. Raw
API responses are never stored; storage is an unencrypted file.

| Key | Value | Per |
| --- | --- | --- |
| `audit:<workspace key>` | `{ repo, latest, previous }`: the audited `owner/name` (or null), the reports, and the workspace path for display. When the audited repository changes (fork choice, override), `previous` is dropped, so audits of different repositories are never compared | workspace |
| `target:<workspace key>` | the `owner/name` override | workspace |
| `prefs:<owner>/<repo>` | exceptions, the fork choice. Falls back to `prefs:<workspace key>` when there is no GitHub repository | repository |
| `gh:<owner>/<repo>:<request>` | the narrowed `Fact` for one planned request, its ETag and fetch time | repository |
| `auth` | `{ ghCli: boolean }` | global |

The GitHub token is kept only in Orca's encrypted `secrets`, under `githubToken`.

## Panel

The panel is an HTML page (`src/ui/index.html`) that loads `main.tsx`, which Orca transpiles. Orca compiles
JSX to `orca/jsx-runtime`, so an import map points that at the vendored Preact runtime in
`src/ui/vendor/preact`. Styles are built only on Orca's `--orca-*` theme variables, so the panel follows
light and dark themes live.
