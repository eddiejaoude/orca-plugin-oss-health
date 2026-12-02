# Open Source Health — MVP specification (Phase 1)

This is the build spec for the first release. [The brief](project-brief.md) describes the long-term product.
Where they differ for Phase 1, this document is the plan of record. It incorporates the review on
[#1](https://github.com/eddiejaoude/orca-plugin-oss-health/pull/1) and was checked against Orca 1.4.282
(host API 1.10) on 2026-12-02.

## 1. Scope

The MVP is one panel that, for the repository in the focused Orca workspace:

1. Runs 23 deterministic checks (section 4) over local files and a handful of public GitHub API requests.
2. Shows a transparent score with coverage, a level, a per-category breakdown and the result of every check.
3. Lists prioritised recommendations, with quick wins marked.
4. Lets the user ignore a check with a reason, or mark it not applicable for this repository.
5. Exports the audit as Markdown.
6. Hands one file-change recommendation at a time to an Orca coding agent, after the user previews the prompt,
   or copies the prompt.
7. Re-audits on demand and shows the change from the previous audit.

Private repositories are in scope (this repository is one), with explicit authentication (section 7).

**Out of the MVP:** community engagement metrics in the score, admin-only repository settings, history beyond
the previous audit, achievements, share cards, badges, the Scorecard API, multiple-repository views,
language and project-type detection, external link and badge checking, GitHub Enterprise Server, and the
browser client (`orca serve`). The panel is desktop-only and English-only.

## 2. Platform constraints (Orca 1.4.282, host API 1.10)

1. **Profile and approval.** The plugin is `trusted-worker`. The worker is a normal Node process with the user's
   access to the machine; it is not sandboxed. Orca asks for approval again when an update adds a
   capability, panel, command, event subscription or status bar item, or raises the profile. While an update
   waits for that approval it is not installed automatically. Section 9 fixes the capability set for each
   phase, so approvals happen rarely.
2. **Panel frame.** The panel is an HTML page in an isolated `orca-plugin-frame://` origin. The session denies
   all network requests. The panel reaches the worker only through `plugin.request` (input up to 64 KiB,
   answer up to 1 MiB, 30 s default timeout, 120 s maximum). The worker pushes with `orca.panels.post`
   (256 KiB each, at most 200 per 10 s). An audit runs as a worker job that posts progress, never as one long
   request.
3. **No build, no installed packages.** Orca transpiles `.ts`/`.tsx` on load and installs the whole repository at
   a pinned commit, without `node_modules`. Runtime code imports only relative files, `node:` built-ins and
   `import type` from `orca/*`. Watch for these traps:
   - The worker runs in Node, so a bare import that happens to resolve from a local `node_modules`
     works in development but breaks on install. `pnpm run boundaries` rejects bare imports.
   - Panel JSX always compiles for `orca/jsx-runtime`, and a `@jsxImportSource` pragma is ignored. An import map
     in `src/ui/index.html` maps it to the vendored Preact runtime (spiked and verified on 2026-12-02).
   - Every committed file ships. Keep fixtures small. Limits: 2,000 files, 50 MiB, 1 MiB per transpiled file.
4. **Worker environment.** Orca withholds `GH_TOKEN`, `GITHUB_TOKEN`, `GH_CONFIG_DIR`, `XDG_CONFIG_HOME` and proxy
   variables, and sets `GIT_TERMINAL_PROMPT=0`. `git` and `gh` may be missing, `gh` may be logged out, and
   a proxy may be unreachable. All of these are normal states, never crashes. Run commands with `execFile`
   (never a shell), a timeout and a bounded output size. The worker can stop when idle, so state that must
   survive lives in `storage`.
5. **Workspace detection.** The worker calls `workspace.readContext` for the focused workspace, then
   `workspace.list` to get its `path` and `hostId`. It handles a `null` context, a missing `workspaceId`,
   a truncated list and `kind: "folder"` rows. A workspace is local when `hostId` is `local` or `null`.
   A path starting with `\\wsl.localhost\`, `\\wsl$\` or `//wsl.localhost/` is a WSL path: read it
   through the path, and carry on without `git` if `git` fails. `ssh:` and `runtime:` hosts are remote
   (section 6).
6. **Agents.** `agent.launch` takes a known agent id (`claude`, `codex`, `opencode`, `copilot`, `cursor`,
   `devin`, `omp` and others), so a setting picks one. Launch prompts are capped at 4,096 characters.
   `agent.status.changed` is experimental, so the panel subscribes to it to offer "Re-audit" and doesn't
   depend on it. **`terminal.sendText` is never used:** it types into whatever the terminal runs, a
   shell included.
7. **Storage.** Each value is at most 256 KiB, with 5 MiB and 1,024 keys per plugin. Keys:
   `audit:<owner>/<repo>` (the latest report and the previous summary), `prefs:<owner>/<repo>`
   (exceptions, the fork choice, the `owner/repo` override) and `cache:<url>` (ETag and body, evicted
   oldest-first above 2 MiB in total). `secrets.set` fails when `secrets.protection` is `unavailable`. Declared
   settings are scalars only.
8. **Gestures.** `shell.openExternal` and `files.saveAs` need a click in the frame. `navigator.clipboard` is
   refused in frames, so copying uses `document.execCommand('copy')` inside the click handler. Confirmations
   are drawn in the panel, never with `window.confirm`.
9. **Theme.** The frame gets `--orca-*` variables (background, foreground, card, muted, primary, accent,
   destructive, border, ring, radius, sans and mono fonts) and a `light`/`dark` class on `<html>`, updated
   live.
10. **Verification.** `orca plugin validate`, `orca plugin shot` and `orca plugin test` need Orca. CI runs
    typecheck (against the committed `types/orca` snapshot), lint, the boundary check and the unit tests. The
    Orca commands run locally before each release (section 10).

## 3. Evidence model

Collectors build a `RepoSnapshot`. Every piece of evidence is a `Fact`: either a value, or a typed reason it
could not be collected (`unauthenticated`, `forbidden`, `not_found`, `rate_limited`, `network`,
`remote_workspace`, `not_github`, `error`). A check never treats unavailable evidence as absent: the runner
reports it as `not_verified`.

**File evidence** is three path listings, searched in this order by one shared matcher:

| Listing | Source | Provenance shown to the user |
| --- | --- | --- |
| Worktree | `git ls-files --cached --others --exclude-standard` in the local workspace, with `git status` for uncommitted files | "in your working tree, not committed" for uncommitted files; "committed on `<branch>`" otherwise |
| Repository tree | `GET /repos/{o}/{r}/git/trees/{default}?recursive=1`, fetched only when there is no local checkout | "on `<default branch>`" |
| Owner defaults | `GET /repos/{owner}/.github/git/trees/HEAD?recursive=1`, cached per owner | "inherited from `<owner>/.github`" |

Only CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, issue templates and pull request templates can be inherited.
README and LICENSE never are. The matcher follows GitHub: case-insensitive names, any extension,
`-`/`_` variants, searched in `.github/`, then the root, then `docs/`. When an inheritable file is missing
locally and the owner defaults could not be read, the check is `not_verified`, not `failed`.

The community profile endpoint is not used at runtime. It returns `null` for YAML issue forms and 404 for
forks, and has no SECURITY field. It is a test oracle for the matcher only.

**File contents** are read only from the worktree, for README, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY and
CHANGELOG, at most 256 KiB each. Checks that need contents are `not_verified` for remote workspaces.

**GitHub requests per audit.** First `GET /rate_limit`, which does not count against the limit. Then 4–7
counted requests:

| Request | Used for |
| --- | --- |
| `GET /repos/{o}/{r}` | description, topics, homepage, licence, visibility, archived, fork, default branch, issues and discussions enabled |
| `GET /repos/{o}/{r}/branches/{default}` | `protected`, last commit date |
| `GET /repos/{o}/{r}/private-vulnerability-reporting` | `enabled` |
| `GET /repos/{o}/{r}/issues?state=open&labels=good%20first%20issue&per_page=5` | open good first issues (entries with a `pull_request` key are ignored) |
| `GET /repos/{o}/{r}/releases/latest` | latest release (404 means none) |
| owner `.github` tree | inherited files (cached per owner) |
| repository tree | file listing when there is no local checkout |

Without a token (60 requests an hour), responses are cached with a 10-minute TTL. A 304 and a failed request
still count against the limit. Before making requests, the audit compares the remaining budget with
the requests it plans to make. When the budget is short, it uses cached evidence and labels its age.
There are no automatic retries and no background audits.

## 4. Check catalogue (23 scored checks)

Each check is one file in `src/core/checks/`. It declares its metadata and exports a pure, synchronous
`evaluate` over the snapshot, with no I/O. Check ids are a stable public contract: never renamed or reused.

Impact fixes the weight: critical 5, high 3, medium 2, low 1. Effort is `low`, `medium` or `high`.
`fix` says how the recommendation is carried out:

- `file`: a file change in the worktree, which can go to an agent.
- `setting`: a GitHub setting, done by the user through a deep link.
- `manual`: maintainer work, such as triaging issues.

| # | id | Category | Impact (w) | Effort | Fix | Evidence | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `docs.readme` | Documentation | critical (5) | medium | file | README in `.github/`, root or `docs/` (never inherited) | pass / fail |
| 2 | `docs.readme-install` | Documentation | medium (2) | low | file | README heading matching install, getting started, quick start or setup, outside code fences | pass / warn; N/A for a non-Markdown README |
| 3 | `docs.readme-usage` | Documentation | medium (2) | low | file | README heading matching usage or example, or a fenced code block | pass / warn; N/A for a non-Markdown README |
| 4 | `docs.license-file` | Documentation | critical (5) | low | file | `LICENSE*`, `LICENCE*`, `COPYING*`, `UNLICENSE*` in the root, or `LICENSES/` (never inherited) | pass / fail |
| 5 | `contrib.contributing` | Contributor experience | high (3) | low | file | CONTRIBUTING (inheritable) | pass / fail; warn when under 200 characters |
| 6 | `contrib.code-of-conduct` | Contributor experience | medium (2) | low | file | CODE_OF_CONDUCT (inheritable) | pass / fail; warn while a template placeholder such as `[INSERT CONTACT METHOD]` remains |
| 7 | `contrib.issue-templates` | Contributor experience | medium (2) | low | file | `.github/ISSUE_TEMPLATE/*.{md,yml,yaml}` except `config.yml`, or legacy `ISSUE_TEMPLATE*` (inheritable) | pass / fail; N/A when issues are disabled |
| 8 | `contrib.pr-template` | Contributor experience | low (1) | low | file | `PULL_REQUEST_TEMPLATE*` file or directory (inheritable) | pass / fail |
| 9 | `contrib.good-first-issues` | Contributor experience | medium (2) | medium | manual | open issues labelled `good first issue` | pass at 1 or more / warn at 0; N/A when issues are disabled or archived |
| 10 | `contrib.feedback-channel` | Contributor experience | high (3) | low | setting | `has_issues` or `has_discussions` | pass / fail |
| 11 | `discover.description` | Discoverability | high (3) | low | setting | `description` not empty | pass / fail |
| 12 | `discover.topics` | Discoverability | medium (2) | low | setting | `topics` | pass at 3 or more / warn at 1–2 / fail at 0 |
| 13 | `discover.homepage` | Discoverability | low (1) | low | setting | `homepage` | pass / warn |
| 14 | `discover.license-detected` | Discoverability | medium (2) | low | file | `license.spdx_id` set and not `NOASSERTION` | pass / warn; N/A when check 4 fails |
| 15 | `security.policy` | Security and maintenance | high (3) | low | file | SECURITY (inheritable) | pass / fail; warn while a template placeholder remains |
| 16 | `security.private-reporting` | Security and maintenance | medium (2) | low | setting | private vulnerability reporting `enabled` | pass / fail; N/A while private |
| 17 | `security.dependency-updates` | Security and maintenance | medium (2) | low | file | `.github/dependabot.{yml,yaml}` or a Renovate config (`renovate.json`, `renovate.json5`, `.renovaterc`, `.renovaterc.json`, also under `.github/`) | pass / fail; N/A with no dependency manifest and no workflow |
| 18 | `security.ci` | Security and maintenance | high (3) | medium | file | `.github/workflows/*.{yml,yaml}`, `.circleci/config.yml`, `.gitlab-ci.yml`, `azure-pipelines.yml`, `Jenkinsfile` | pass / fail |
| 19 | `security.default-branch-protected` | Security and maintenance | high (3) | low | setting | default branch `protected` (classic protection or rulesets) | pass / fail; N/A while private |
| 20 | `maintenance.recent-commit` | Security and maintenance | medium (2) | high | manual | last commit date on the default branch | pass within 6 months / warn within 12 / fail beyond; N/A when archived |
| 21 | `release.published` | Release management | medium (2) | medium | manual | latest release | pass / fail; N/A unless a publishable package manifest is found or a release exists |
| 22 | `release.changelog` | Release management | medium (2) | low | file | `CHANGELOG*`, `HISTORY*`, `RELEASES*`, `NEWS*`, or a non-empty body on the latest release | pass / fail; same applicability as 21 |
| 23 | `release.recency` | Release management | low (1) | medium | manual | latest release date compared with the last default-branch commit | pass / warn when over 12 months old and the default branch has moved since; N/A with no release |

Total weight 55: Documentation 14, Contributor experience 13, Discoverability 8, Security and maintenance 15,
Release management 5. Community engagement and Repository configuration are not
scored in the MVP. Community engagement shows two unscored signals that come from requests the audit
already makes: open good first issues, and days since the last commit.

These are left out on purpose, because REST cannot verify them without admin rights or many requests:

- branch protection details;
- secret scanning;
- Dependabot alerts;
- Actions permissions;
- merge settings;
- the social preview;
- discussion, project and wiki activity;
- response and review times;
- contributor counts;
- star growth;
- external links and badges.

Lockfiles and CODEOWNERS are left out because many healthy projects legitimately have neither.

**Content-quality rules.** Presence is not quality. A file check needs real content (more than a template
stub) and no unfilled template placeholder, and returns `warn` otherwise. Heuristic checks (2, 3) return only
`pass` or `warn`, and `not_applicable` for formats they cannot read, so a non-English or non-Markdown README
is never failed.

## 5. Scoring

**Statuses and credit:**

| Status | Credit | Meaning |
| --- | --- | --- |
| `pass` | 1 | The repository meets the check |
| `warn` | 0.5 | Partly met, or met with a known weakness |
| `fail` | 0 | Not met |
| `not_applicable` | — | The rule doesn't apply, by its own criteria or a user exception |
| `not_verified` | — | Evidence could not be collected (auth, rate limit, network, remote workspace) |
| `ignored` | — | The user chose to exclude it, with a reason |
| `error` | — | The check threw: a bug in the check, never the repository's fault |

**Sets**, with `w` the weight and `W(X)` the sum of weights over `X`:

- `A`: applicable checks, which is every check except `not_applicable` ones.
- `E`: evaluated checks, the checks in `A` whose result is `pass`, `warn` or `fail`. Ignored checks count
  here by their underlying result.
- `I`: ignored checks. Critical checks can't be ignored.
- `S = E − I`: the scored checks.

**Formulas:**

- `raw = 100 × Σ(w × credit over S) / W(S)`
- `score = round(raw)`, capped at 39 while any critical check fails. A repository without a README or a
  licence never reads as healthy.
- `coverage = W(E) / W(A)`
- `ignoredShare = W(I) / W(A)`, always shown when above 0.
- Category score: the same `raw` over that category's scored checks, for display only. Shown as "–" when
  fewer than two checks in it were scored. The overall score uses per-check weights, never category weights.
- Gain on a recommendation: `raw` with that check set to `pass`, minus `raw` now, unrounded. It is shown as
  "up to +N" because gains don't add up.

**Gates:**

| Condition | Shown |
| --- | --- |
| `coverage ≥ 0.90` and at least 8 scored checks | Score and level |
| `0.60 ≤ coverage < 0.90` | Score labelled "Partial audit · N% verified"; no level |
| `coverage < 0.60` or fewer than 8 scored checks | No overall number: "x of y checks verified" and the per-check results |

**Levels:**

| Score | Level |
| --- | --- |
| 0–39 | Getting started |
| 40–59 | Growing |
| 60–74 | Established |
| 75–89 | Thriving |
| 90–100 | Exemplary |

**Priority.** Recommendations come from `fail` and `warn` results. They are sorted by gain divided by effort
cost (low 1, medium 2, high 4), with ties broken by impact and then id. A quick win has critical or high impact
and low effort.

**Ruleset version.** `rulesetVersion` is a hash of every check's id, version, weight and thresholds, plus the
scoring constants. Every stored audit and export records it. The previous-audit comparison applies only
within one ruleset version. Across versions, the older audit is re-scored over the check ids both versions
share, and the panel says the rules changed.

**Invariants (tested):**

- The score is within 0–100 and is a pure function of the ruleset and the per-check results.
- Turning a `fail` or `warn` into `pass` never lowers the score.
- The same repository state scores the same with any credential, because only checks that public
  evidence can answer are scored.
- Ignoring a check never changes coverage.

**Calibration.** Before release, score about 20 recorded public repositories and adjust the weights until
two things hold. A new repository with only a README and a licence lands under 40. A well-run project
lands above 85. The fixtures stay in `src/core/__fixtures__` as regression tests.

## 6. First-run states

Local results render before any network request or credential prompt. Every state names one next action, and
labels say exactly where the evidence came from.

| State | Detected by | Shown | Score |
| --- | --- | --- | --- |
| No workspace, or not a Git repository | `readContext()` is `null`; a folder row; no `.git` | "Open a Git repository in Orca to audit it." | none |
| Public GitHub repository, no credential | remote parses to github.com | Local results first, then GitHub checks as they arrive. Footer: "Not connected · 60 requests an hour · N left" and **Connect GitHub** | full |
| Private repository, no credential | 404 from `GET /repos/{o}/{r}` | "GitHub answered 404. The repository may be private, or the name may be wrong. Local checks ran." with **Connect GitHub** | partial |
| Credential without access (fine-grained scope, SAML SSO) | 403 or 404 with a token; `X-GitHub-SSO` header | The cause by name. Never falls through to another credential silently | partial |
| Remote not on GitHub, no remote, unparsable host alias | host is not github.com | "This repository isn't on GitHub, so GitHub checks are skipped." Manual `owner/repo` override | local only; GitHub checks `not_applicable` |
| Fork | `fork: true` | "Fork of `X`. Audit this fork or `X`?" The choice is remembered per repository | the chosen repository |
| SSH or `runtime:` workspace | `hostId` starts with `ssh:` or `runtime:` | "These files are on another machine. Auditing `<default branch>` on GitHub." | remote evidence; content checks `not_verified` |
| Rate-limited | `x-ratelimit-remaining: 0`, 403 or 429, `retry-after` | Cached GitHub results with their age, "Resets at HH:MM", and fresh local checks | cached, labelled |
| Offline, proxy or DNS failure | `fetch` rejects | "Can't reach api.github.com." GitHub checks show as `not_verified`, never as failed | local only |
| Archived repository | `archived: true` | Banner. Activity and issue checks are `not_applicable` | reduced set |
| GitHub Enterprise or `ghe.com` remote | GitHub-like host other than github.com | "GitHub Enterprise isn't supported yet." No token is ever sent there | local only |

**Triggers.** The panel shows the stored audit at once. The worker audits when the panel opens or the focused
workspace changes, and on **Re-audit**. Local evidence is always fresh. GitHub evidence uses the cache TTL.

## 7. Authentication and network

- **Default: no credential.** Public repositories work fully.
- **Connect GitHub** offers two choices. Both are explicit, and neither happens silently.
  - **Paste a token.** Recommended: a fine-grained token with read-only "Metadata" and "Contents" access to the
    repositories you choose. It is saved with `secrets.set`. When `secrets.protection` is `unavailable`, this
    option is disabled, with the reason shown.
  - **Use my GitHub CLI login.** One click, with the warning that this token can also write. The worker runs
    `gh auth token` for each audit and never stores the result. If `gh` is missing or logged out, the panel
    says so.
- A saved token takes precedence over the GitHub CLI. If the chosen credential is refused, the audit reports
  it and does not try another.
- Tokens live only in worker memory for the length of an audit. They never go to the panel, storage,
  logs, reports or prompts. All errors pass through one redaction function.
- One GitHub client, pinned to `https://api.github.com`, sends only `GET` requests. It sends no token to any
  other host, and it never follows redirects off `api.github.com`.
- The panel never renders repository text as HTML. Preact escapes text, and nothing uses `dangerouslySetInnerHTML`.
- There is no telemetry or analytics. The only network host is `api.github.com`.

## 8. Agent hand-off

- Only `fix: 'file'` recommendations can be delegated. `setting` recommendations open a deep link to the
  GitHub settings page. `manual` recommendations explain the steps.
- **One recommendation at a time, one launch path:** `agent.launch` in the focused workspace, with the agent
  from the `agent` setting (default `claude`).
- **The prompt is a static template per check plus allow-listed, typed parameters:** the repository
  `owner/name`, the default branch, the file paths the check names, and the check's own steps. No repository
  text and no API text goes into a prompt: no README excerpts, no issue titles, no descriptions. Values are
  checked against strict patterns before they go into the template, and the check fails closed if one
  doesn't match.
- Templates ask the agent to request facts from the maintainer instead of inventing them: no made-up contact
  addresses, licences or support policies. Placeholders the agent cannot fill must stay visible, and the next
  audit flags them (section 4).
- **Preview and confirm in the panel:** the full prompt, its length (at most 4,096 characters), the agent and the
  workspace. **Start agent** launches it. **Copy prompt** is always available.
- The agent runs in the user's workspace, under the user's agent account and quota. Re-auditing afterwards
  sees the uncommitted changes, labelled "in your working tree, not committed".
- Prompt templates have hostile-input tests: names and paths containing backticks, newlines,
  instruction-like text and over-long values are all rejected.

## 9. Capabilities by phase

| Phase | Capabilities | Contributions |
| --- | --- | --- |
| MVP | `workspace:read`, `storage:own`, `secrets:own`, `settings:own`, `agent:launch`, `agent:read` | one panel; settings `agent` and `autoAudit` |
| Phase 2 | + `workspace:create` (new worktree per fix), if added | — |

The MVP requests its full set from the first release, so later phases need as few new approvals as possible.

## 10. Quality bar

**UI.** The quality bar is "feels like Apple and Vercel". These are the checks that make it testable:

- One scrolling view: score header, category bars, recommendations, all checks, and a footer with the
  source and auth state. Settings live in a sheet. It works from 320 to 640 px wide.
- A type scale of 11, 12, 13, 15, 20 and 32 px; a 4 px spacing grid; colours only from `--orca-*` tokens; one
  accent; status colours that are never the only signal (icon plus text).
- WCAG 2.2 AA contrast in both themes. Every control is reachable by keyboard with a visible focus ring.
  Respect `prefers-reduced-motion`. Landmarks and labels for screen readers.
- No layout shift while an audit runs: skeletons and progress in place. Every number explains itself
  on hover or expand.
- Each release is checked with `orca plugin shot` in light and dark, at 320 and 480 px.

**Engine.** 100% of checks have tests for pass, fail, `not_applicable` and `not_verified`. Scoring invariants
are tested. The prompt builder has hostile-input tests.

**Release procedure.**

1. `pnpm run check`, `orca plugin validate .` and `orca plugin test` pass.
2. Shots are reviewed.
3. The plugin audits this repository (self-audit).
4. Bump `version` in `orca-plugin.json` and `package.json`.
5. Tag `vX.Y.Z` from `main`.
6. Write the GitHub release notes.

Once the repository is public: add rulesets on `main` and `v*` tags (pull request required, CI required, no
force-push), turn on private vulnerability reporting, and add the `orca-plugin` topic. Tags are
security-sensitive because installs update automatically.

## 11. Workflow

Every change has an issue and a pull request into `main` that says `Closes #N`. A trivial fix (a typo, a
dependency bump) may skip the issue. A pull request is merged with squash once CI is green and every
review finding is fixed or answered on the thread.

## 12. Dependencies

Vendored code is a runtime dependency and is treated as one:

- It lives in `src/ui/vendor/<name>/` with its `LICENSE` and `VERSION`.
- A script regenerates it from a pinned devDependency.
- `pnpm run check` fails when the vendored version and the devDependency differ.

Currently vendored: Preact (MIT, about 17 KB).

Zero runtime dependencies has costs, and they are accepted:

- No YAML or Markdown parser: checks match file names and headings with simple line rules.
- A hand-written GitHub client.
- API responses are narrowed by hand: every response is validated before it becomes a `Fact`.
