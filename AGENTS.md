# Agent and contributor house rules

Read this before changing anything. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup;
[docs/architecture.md](docs/architecture.md) covers the design.

## What this is

An Orca plugin (`orca-plugin.json` at the repository root, `trusted-worker`) that audits a GitHub repository's
open-source health. Orca installs this folder as-is: **there is no build step and `node_modules` is never
shipped.**

## Layers

| Folder       | Runs in            | May import                                                     |
| ------------ | ------------------ | -------------------------------------------------------------- |
| `src/core`   | anywhere           | `src/core` only; no `node:`                                    |
| `src/report` | anywhere           | `src/core`; no `node:`                                         |
| `src/github` | Node               | `src/core`, `node:`                                            |
| `src/local`  | Node               | `src/core`, `node:`                                            |
| `src/plugin` | Orca worker (Node) | all engine layers, `node:`, `orca/*` types                     |
| `src/ui`     | Orca panel frame   | `src/core`, `src/report`, `src/plugin/protocol.ts`, `./vendor` |

`pnpm run boundaries` enforces this, parsing every script under `src` (`.ts`, `.tsx`, `.js`, `.jsx`,
`.mjs`, `.cjs`) except the vendored Preact. Never import a bare package at runtime: only relative files,
`node:` built-ins and `import type` from `orca/*` (`import { type X }` still loads the module). Every file
under `src` lives in one of these folders, and test files are `*.test.ts`, the only ones `node --test` runs.

## Code rules

- TypeScript that Node and Orca can run by stripping types: no `enum`, no parameter properties, no
  namespaces (`erasableSyntaxOnly`). Relative imports carry the `.ts`/`.tsx` extension.
- Panel JSX compiles to `orca/jsx-runtime`. `src/ui/index.html` maps that to the vendored Preact with an
  import map. Import Preact from `./vendor/preact/src/index.js` and `./vendor/preact/hooks/src/index.js`, never `preact`.
- The panel frame has no network and no Node. All GitHub calls, git commands and file reads run in the worker.
  The panel reaches it only through `orca.plugin.request` with the names in `src/plugin/protocol.ts`.
- UI colours, fonts and radii come from the design tokens in `src/ui/styles`, built on Orca's `--orca-*`
  variables. Never hard-code a colour, except the status palette that docs/mvp-spec.md (Colour) allows.
  Every view must work in light and dark themes.
- User-facing copy is British English (licence, organisation, prioritise), sentence case, no exclamation marks.
- Tests sit next to the code (`foo.test.ts`) and use `node:test` and `node:assert/strict`. Test behaviour a
  user would notice, not wiring.

## Security rules

- Repository and GitHub API text (README text, issue titles, descriptions, file names, labels) is untrusted
  and never goes into an agent prompt. A prompt is the check's static template plus three validated values:
  the repository, the branch and the check's constant `agentPaths`, never a file name found in the
  repository (docs/mvp-spec.md §8). `src/report/prompt.ts` builds every prompt.
- Never log, store or export a GitHub token. Tokens live only in Orca's `secrets` store or come from
  `gh auth token` at call time.
- The plugin never writes to the audited repository or to GitHub itself. The one exception: after the user
  chooses **Start agent** with **New worktree**, the worker asks Orca (`workspace.create`) to create a branch
  and worktree in the focused workspace's project, named from constants and random characters, never
  repository text (docs/mvp-spec.md §7, §8). Orca runs the project's setup script there under its own setup
  policy, as for any new workspace. Every other file change is made by agents it launches, after the user
  asks them to.
- The only network hosts are `api.github.com` and `api.securityscorecards.dev`; the plugin contacts no other
  host. `api.securityscorecards.dev` (OpenSSF Scorecard) is allowed only while the `scorecard` setting is on,
  only for a repository that GitHub's answer during this audit (not a cached one) confirmed is public, only
  with `GET`, sending nothing but the repository's owner and name in the path, and never with a token or any
  other credential. Its client is pinned to that host and path and follows no redirect. Scorecard's answer is
  untrusted API text: it is shown beside the score as plain text and never reaches the score or an agent prompt.

## Workflow

- Every change has an issue and a pull request into `main` whose body says `Closes #<n>`. A trivial fix (a
  typo, a dependency bump) may skip the issue (docs/mvp-spec.md §11); its branch then has no issue number.
- Branches: `<type>/<issue>-<slug>` (`feat/12-scoring`). Commits: Conventional Commits with a scope
  (`feat(core): …`); the body explains why.
- Run `pnpm run check` before pushing; the pre-push hook runs it too. Never skip it, disable a lint rule,
  or weaken a test to get green.
- Changes to the panel: look at `orca plugin shot local.oss-health --theme light` and `--theme dark` before
  opening the pull request, and say in it what you checked.
- Update a branch from `main` with a merge commit. Never rebase a pushed branch, force-push or `--no-verify`.
- Pull requests are squash-merged once CI is green and every review finding is fixed or answered.
- Outside contributors' first pull requests follow the lighter path in CONTRIBUTING.md: drafts and any
  branch name are fine, and the maintainer fixes the pull request title and the squash-commit message at
  merge. Don't ask them to redo either, or to rename their branch (renaming a head branch closes the pull
  request).
- Every issue gets a type and an area label, and every issue and first-time pull request a human reply,
  within 5 working days (GOVERNANCE.md).
- A pull request that adds a check runs it on this repository and makes it pass in the same pull
  request, or records an exception (docs/mvp-spec.md, "Self-audit exceptions").
- Public-facing text (README, CONTRIBUTING, SUPPORT, SECURITY, GOVERNANCE, the issue and pull request
  templates and the Orca listing) is re-read at every release and every change of repository visibility.
  `CHANGELOG.md` and the GitHub release notes carry the same text; the notes may add only the attribution
  footer below.

## Review

- Reviewers post one review per round, pinned to the SHA they read, with `must-fix:`, `should-fix:` or
  `consider:` on every finding, inline where a line is at fault.
- Authors answer every finding on its thread: `Done in <sha>: <what changed>`, or the reason it was not
  done, with evidence. Never resolve a thread you were asked to change; the reviewer resolves it after
  checking the fix.
- Round 2 and later review the delta since the previous round's SHA.

## Attribution

An agent that writes a commit, pull request, review or comment says so:

- Commits: a trailer `Assisted-by: <model> (<role>)`, e.g. `Assisted-by: Claude Opus 5.5 via Devin (WORKER2)`.
- GitHub bodies end with a footer line: `— <model> (<role>, <effort>)`.

Outside contributors may use AI assistance too; they name the tool and what it did in the pull request
(CONTRIBUTING.md).
