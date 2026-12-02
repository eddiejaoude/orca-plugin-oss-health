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

`pnpm run boundaries` enforces the table. Runtime code imports only relative files and `node:` built-ins,
because Orca installs the folder without `node_modules`.

## An audit, step by step

1. The worker resolves the focused workspace (`workspace.readContext`, then `workspace.list`) and its
   remote, and decides the audit target: the detected `owner/name`, the user's override, or the fork's
   parent.
2. `src/local` lists the worktree (`git ls-files`, `git status`) and reads the documentation files.
3. `src/github` checks `/rate_limit`, then makes 4–7 requests, using the cache when the budget is short.
4. Together these form a `RepoSnapshot`: every piece of evidence is a `Fact`, either a value or a typed
   reason it is missing.
5. The runner evaluates every check in `src/core/checks` against the snapshot. Checks are pure functions.
   Unavailable evidence becomes `not_verified`. The user's exceptions are applied.
6. Scoring computes the score, coverage, gates, category scores, gains and priorities, and the report gets
   its `rulesetVersion`.
7. The worker stores the report and posts `state.changed` to the panel.

## Storage

Keys and eviction are specified in [the MVP specification](mvp-spec.md) §2.7. In short:

| Key                           | Value                                                                       | Per                               |
| ----------------------------- | --------------------------------------------------------------------------- | --------------------------------- |
| `audit:<workspace key>`       | `{ latest, previous }` reports                                              | workspace (hash of host and path) |
| `target:<workspace key>`      | the `owner/name` override                                                   | workspace                         |
| `prefs:<owner>/<repo>`        | exceptions and the fork choice                                              | repository                        |
| `gh:<owner>/<repo>:<request>` | one narrowed GitHub fact with its ETag and fetch time; never a raw response | repository                        |
| `auth`                        | whether the user opted in to the GitHub CLI login                           | global                            |

The GitHub token is kept only in Orca's encrypted `secrets`, under `githubToken`.

## Panel

The panel is an HTML page (`src/ui/index.html`) that loads `main.tsx`, which Orca transpiles. Orca compiles
JSX to `orca/jsx-runtime`, so an import map points that at the vendored Preact runtime in
`src/ui/vendor/preact`. Styles are built only on Orca's `--orca-*` theme variables, so the panel follows
light and dark themes live.
