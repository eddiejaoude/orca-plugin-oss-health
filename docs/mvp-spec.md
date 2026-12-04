# Open Source Health — MVP specification (Phase 1)

This is the build spec for the first release. [The brief](project-brief.md) describes the long-term product.
Where they differ for Phase 1, this document is the plan of record. It incorporates the reviews on
[#1](https://github.com/eddiejaoude/orca-plugin-oss-health/pull/1) and was checked against Orca 1.4.282
(host API 1.10) on 2026-12-02.

**Identity:** manifest id `oss-health`, installed as `eddiejaoude.oss-health` from
`github.com/eddiejaoude/orca-plugin-oss-health`. The repository stays under this owner. Moving it later counts
as a different repository, which asks every user to approve the plugin again. **Minimum Orca:**
`engines.orca >=1.4.260` (host API 1.10), because the worker relies on `workspaceId` in `workspace.readContext`
(1.7) and `agents.list({ workspaceId })` (1.10). The committed `types/orca` snapshot is refreshed
(`pnpm run orca:types`) whenever `engines.orca` changes.

## 1. Scope

The MVP is one panel that, for the repository in the focused Orca workspace:

1. Runs 25 deterministic checks (section 4) over local files and a handful of public GitHub API requests.
2. Shows a transparent score with coverage, a level, a per-category breakdown and the result of every check.
3. Lists prioritised recommendations, with quick wins marked.
4. Lets the user exclude a check, with a reason, for one repository (section 5).
5. Exports the audit as Markdown (section 8).
6. Hands one file-change recommendation at a time to an Orca coding agent, after the user previews the prompt,
   or copies the prompt. Phase 2 adds grouped recommendations and a new worktree per hand-off (section 8).
7. Re-audits on demand and shows the change from the previous audit of the same workspace.

Private repositories are in scope (this repository is one), with explicit authentication (section 7).

**Out of the MVP:**

- community engagement metrics in the score;
- admin-only repository settings;
- history beyond the previous audit;
- achievements, share cards and badges;
- the Scorecard API;
- multiple-repository views;
- language and project-type detection;
- external link and badge checking;
- GitHub Enterprise Server;
- the browser client (`orca serve`).

The panel is desktop-only and English-only.

## 2. Platform constraints (Orca 1.4.282, host API 1.10)

1. **Profile and approval.** The plugin is `trusted-worker`. The worker is a normal Node process with the user's
   access to the machine; it is not sandboxed. Orca asks for approval again when an update:
   - adds a capability;
   - raises the execution profile;
   - adds a command, shortcut, panel or event subscription;
   - ships virtual machine recipes;
   - comes from a different repository.

   While an update waits for that approval it is not installed automatically. Section 9 fixes the
   capability set for each phase, so approvals happen rarely.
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
   `workspace.list` to get its `path` and `hostId`. It handles a `null` context, a missing `workspaceId`
   and a truncated list. A `kind: "folder"` row is audited when its path holds a Git repository.
   - A workspace is local when `hostId` is `local` or `null`.
   - A path starting with `\\wsl.localhost\`, `\\wsl$\` or `//wsl.localhost/` is a WSL path: read it
     through the path, and carry on without `git` if `git` fails.
   - `ssh:` and `runtime:` hosts are remote (section 6).

   The **workspace key** identifies a workspace in storage in every state. It is the first 16 hex
   characters of FNV-1a 64 over `hostId + "\n" + path`.
6. **Agents.** `agent.launch` takes a known agent id, so the `agent` setting picks one (section 9).
   `workspace.create` (host API 1.8, capability `workspace:create`) creates a new branch and worktree in an
   Orca project and starts that agent there with a prompt. Launch prompts are capped at 4,096 characters.
   `agent.status.changed` is experimental, so the panel subscribes to it to offer **Re-audit** and doesn't
   depend on it. **`terminal.sendText` is never used:** it types into whatever the terminal runs, a shell
   included.
7. **Storage.** Each value is at most 256 KiB, with 5 MiB and 1,024 keys per plugin. Raw API responses are
   never stored; storage is an unencrypted file. Keys:

   | Key | Value | Per |
   | --- | --- | --- |
   | `audit:<workspace key>` | `{ savedAt, latest, history, reportId?, handoff? }`: save time, the latest report, a summary of each earlier audit, an export revision ID and agent hand-off state. A summary keeps the score, the scored categories' scores and each check's outcome, without evidence. `history` holds only audits of the same repository, oldest first, at most 30 summaries and 48 KiB. An audit with the same rules, scores and outcomes as the newest summary is not added, so unchanged re-audits never push out an earlier change; beyond the bound the oldest are dropped first. A value stored before history (`previous`, a full report) is read as a history of that one audit. The repository is part of the report; no workspace path is stored here | workspace |
   | `target:<workspace key>` | the `owner/name` override | workspace |
   | `prefs:<owner>/<repo>` | exceptions, the fork choice. Falls back to `prefs:<workspace key>` when there is no GitHub repository | repository |
   | `gh:<owner>/<repo>:<request>` | the narrowed `Fact` for one planned request, its ETag and fetch time. Community engagement pages are keyed with their window's first day (section 3) | repository |
   | `scorecard:<owner>/<repo>` | the narrowed OpenSSF Scorecard `Fact` and its fetch time. Written only after a request to Scorecard, so only while the `scorecard` setting is on; read only while it is on and GitHub's latest answer (this audit's or a stored one) says the repository is public. Turning the setting off doesn't delete it: it stays, unread, until a later answer overwrites it or eviction removes it (section 7) | repository |
   | `auth` | `{ ghCli: boolean }` | global |
   | `worktree:<workspace key>` | `{ startedAt }` while Orca creates a worktree for a hand-off; null once it answers (section 8) | workspace |

   - **Eviction.** Before each write, the worker counts keys and size. Above 900 keys or 4 MiB, it deletes the
     oldest `gh:` and `scorecard:` entries first, then the oldest `audit:` entries, until it is under 800 keys
     and 3.5 MiB.
     `prefs:`, `target:`, `worktree:` and `auth` are never evicted.
   - **A refused write** (`storage.set` rejects) never loses the audit on screen. The panel shows "Couldn't
     save this audit; it will be lost when Orca restarts."
   - `secrets.set` fails when `secrets.protection` is `unavailable`.
   - Declared settings are scalars only.
8. **Gestures.** `shell.openExternal` and `files.saveAs` need a click in the frame. `navigator.clipboard` is
   refused in frames, so copying uses `document.execCommand('copy')` inside the click handler. Confirmations
   are drawn in the panel, never with `window.confirm`.
9. **Theme.** The frame gets `--orca-*` variables and a `light`/`dark` class on `<html>`, updated live. The
   variables are background, foreground, card, muted, primary, accent, destructive, border, ring, radius,
   and the sans and mono fonts. There is no success or warning token.
10. **Verification.** `orca plugin shot` and `orca plugin test` need Orca. CI runs:
    - typecheck, against the committed `types/orca` snapshot;
    - lint;
    - the boundary and vendor checks;
    - validation of `orca-plugin.json` against Orca's published JSON Schema;
    - the unit tests.

    `orca plugin validate`, `test` and `shot` run locally before each release (section 10).

## 3. Evidence model

Collectors build a `RepoSnapshot`. Every piece of evidence is a `Fact`: either a value, or a typed reason it
could not be collected (`unauthenticated`, `forbidden`, `not_found`, `rate_limited`, `network`,
`remote_workspace`, `not_github`, `truncated`, `error`). A check never treats unavailable evidence as absent:

- an unavailable fact makes the check `not_verified`;
- `not_github` makes it `not_applicable` instead, except where a check uses a GitHub fact only for its
  applicability or as an alternative source (checks 7 and 24). Off GitHub, such a check ignores that fact
  (`ctx.optional`) and evaluates on its local evidence.

### File evidence

File evidence is up to three path listings, searched in this order by one shared matcher. Each listing holds
only the places the checks read:

- files at the root;
- everything under `.github/`;
- files in `docs/`, and in `docs/PULL_REQUEST_TEMPLATE/`;
- files in a root `PULL_REQUEST_TEMPLATE/`;
- `.circleci/config.yml`;
- `LICENSES/`.

| Listing | Source | Provenance shown to the user |
| --- | --- | --- |
| Worktree | Local workspace: `git ls-files --cached --others --exclude-standard`, minus `git ls-files --deleted`, with `git status --porcelain` for uncommitted files. Without `git`: a bounded `readdir` of the same places, 5,000 entries at most | "in your working tree, not committed" for uncommitted files; "committed on `<branch>`" otherwise; "in your working tree" when read without `git` |
| Repository tree | Remote workspace, or the fork's parent: `GET /repos/{o}/{r}/git/trees/{default}` (root, not recursive), then, for each of `.github`, `docs`, `.circleci`, `LICENSES` and `PULL_REQUEST_TEMPLATE` that the root shows as a directory, its subtree (`.github` and `docs` recursive, the others not) | "on `<default branch>`" |
| Owner defaults | `GET /repos/{owner}/.github/git/trees/HEAD?recursive=1`, filtered to the same places | "inherited from `<owner>/.github`" |

When a listing is truncated (more than 5,000 entries, or `truncated: true` from GitHub) and a file is not
found in it, the check is `not_verified`, never `fail`.

Only CONTRIBUTING, CODE_OF_CONDUCT, SUPPORT, SECURITY, issue templates and pull request templates can be
inherited. README and LICENSE never are. The matcher searches every alternative in the primary listing
before trying inheritable alternatives in the owner defaults. Community stems are case-insensitive, accept
any extension and treat `-` and `_` alike; their location order is `.github/`, root, then `docs/`. Other
names use exact or `*` matches. If nothing matches and a needed listing is incomplete or unavailable, the
check is `not_verified`. Off GitHub there are no owner defaults: checks 5, 6, 7, 8, 11 and 17 use local
files alone.

The community profile endpoint is not used at runtime. It returns `null` for YAML issue forms and 404 for
forks, and has no SECURITY field. It is a test oracle for the matcher only.

**File contents** are read only from a local worktree: README, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY,
SUPPORT, CHANGELOG, FUNDING.yml (or `.yaml`), the root `package.json` and the root `CITATION.cff`, at most
256 KiB each. Inherited files and repository-tree files have no contents. Section 4 says what each check
does without them.

### GitHub requests

Each audit with a GitHub target first calls `GET /rate_limit` separately; this does not count against
the primary limit. The planned evidence budget is 8 requests for a worktree audit or 12 for a
repository-tree audit (remote workspace, fork parent or a different target from the detected remote).
The budget is an estimate: cache reuse, conditional requests and pagination affect the calls made
and counted. `GET /repos/{o}/{r}` is the first evidence lookup. If it is unavailable, other requests for
that repository are skipped and inherit its reason. The owner `.github` lookup still runs. What a
404 or 409 means is fixed per request:

| Request | Used for | 404 / 409 means |
| --- | --- | --- |
| `GET /repos/{o}/{r}` | description, topics, homepage, licence, visibility, archived, fork, parent, default branch, issues and discussions enabled | unavailable (`not_found`): a private repository without access, or a wrong name |
| `GET /repos/{o}/{r}/branches/{default}` | `protected`, last commit date | 409 confirms no commits (`null`); 404 is unavailable (`not_found`) unless the default tree confirms an empty repository |
| `GET /repos/{o}/{r}/private-vulnerability-reporting` | `enabled` | unavailable (`not_found`) |
| `GET /repos/{o}/{r}/issues?state=open&labels=good%20first%20issue&per_page=5` | open good first issues, counted to five; skip pull requests and follow up to four pages. If the count cannot be established, evidence is unavailable. | unavailable (`not_found`) |
| `GET /repos/{o}/{r}/releases/latest` | latest release | the value "no release" |
| owner `.github` tree | public inherited files; cached under the audited repository, not shared between repositories | the value "this owner has no defaults" (an empty listing). Most owners have no public `.github` repository |
| repository tree (remote workspace, fork parent, or to clarify a missing default branch) | file listing | 409 confirms no commits and an empty listing; 404 is unavailable (`not_found`) |
| `GET /repos/{o}/{r}/rules/branches/{default}?per_page=100` (admin rights, protected branch) | active ruleset rules, reported beside the score | unavailable (`not_found`): the rules are not verified |
| `GET /repos/{o}/{r}/branches/{default}/protection` (admin rights, rulesets missing a rule) | classic branch protection, reported beside the score | unavailable (`not_found`); GitHub also answers 404 when the branch has only rulesets, so rules outside the rulesets are not verified |
| `GET /repos/{o}/{r}/events?per_page=100` (admin rights, wiki or Discussions on) | a discussion started or a wiki page edited in the last 30 days, reported beside the score | unavailable (`not_found`) |

The last three requests run only with admin rights, after every other request, so only they go short when
the budget runs out. A repository-tree audit with admin rights can make up to 14 evidence requests against
its plan of 12. A 403 from any of them is unavailable too ([architecture](architecture.md#reported-beside-the-score)).

**Community engagement budget.** With a credential (a saved token or the GitHub CLI login), and only then,
the community engagement signals (section 5) make up to 22 more requests, after every request above and
after the report is saved: the score and checks show first, and the panel says "Reading community
engagement" until the signals arrive. This budget is separate from the evidence budget and is counted
exactly: every request below is one request, whether or not GitHub answers 304. Without a credential none
is made. When `/rate_limit` reported fewer than 22 requests left, none is made and the signals are
`rate_limited`. The windows start at UTC midnight, so the paths of the day-windowed lists, and their cache
keys, stay the same all day. There are no automatic retries. The pull request check and the reviews never
happen in the same audit (the check runs only when the issue list held no pull request, so there is none to
review), so the most one audit sends is 1 + 2 + 4 + 5 + 10 = 22. If the audit ends before the signals are
read (the worker stopped, the job was replaced), the report keeps the score and checks, and the panel and
the export say community engagement was not read and to re-audit.

| Request | At most | Used for | Fine-grained permission ([GitHub's table](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)) |
| --- | --- | --- | --- |
| `GET /repos/{o}/{r}/stats/contributors` | 1 | commits per person by week, for the contributor absence factor; skipped for an empty repository | Metadata |
| `GET /repos/{o}/{r}/releases?per_page=100` | 2 pages | release frequency; stops at a release created before the 12-month window | Contents |
| `GET /repos/{o}/{r}/issues?state=all&sort=created&direction=asc&since={90 days}&per_page=100` | 4 pages | issues and pull requests opened or closed in the last 90 days | Issues |
| `GET /repos/{o}/{r}/pulls?state=all&sort=updated&direction=desc&per_page=1` | 1 | only for a private or internal repository whose issue list held no pull request: whether one was updated in the window | Pull requests |
| `GET /repos/{o}/{r}/issues/comments?sort=created&direction=asc&since={90 days}&per_page=100` | 5 pages | first responses; only when something was opened in the window | Issues or Pull requests |
| `GET /repos/{o}/{r}/pulls/{n}/reviews?per_page=100` | 10, one per pull request, 4 at a time | first responses by review (a review comment always belongs to a review), for the 10 most recently opened pull requests in the window | Pull requests |

On a public repository any credential can read all six. On a private or internal one, GitHub's table
lists `GET /issues` under "Issues" only and doesn't say whether it includes pull requests for a token
without "Pull requests" read; that is not verified. So when a private repository's issue list holds no
pull request, the `pulls` request checks: refused, or a pull request updated in the window that the issue
list left out, makes time to first response and change request closure `forbidden`, never a value
without pull requests. A 404 there means pull requests are turned off, so there are none; the issues still
count. Reviews need "Pull requests" read, so a private repository audited with a token without it shows
time to first response as `forbidden`, and the panel names the permission (section 7). What is verified:
the six requests and their answers on public repositories with the GitHub CLI credential.

A list that needs more pages than its share is `truncated`: its signals are not verified, never computed
from part of the list, and no further request is made. The issue list is read oldest first, so an item
updated between two pages can be served twice but never skipped, and it is counted once. A 403, 404 or rate
limit leaves only the signals that need that request unverified. GitHub answers 202 while it computes
contributor statistics, which it does after each push to the default branch; that answer is not stored, and
the panel says to re-audit in a few minutes. Each page is narrowed before it is cached (section 2.7):
numbers, dates, flags and GitHub's numeric user ids, which are used only to tell an author's own responses
apart and never reach a report. No title, body, label or login is kept.

### Freshness

- **Anonymous requests** (60 requests an hour) normally reuse each cached fact for 10 minutes. A 304
  and a failed request still count against the anonymous limit.
- **Authenticated requests** skip the 10-minute reuse window when the budget allows a request. The
  client sends `If-None-Match` when it has an ETag. An authenticated 304 does not count against the
  primary rate limit.
- **Owner defaults** are always looked up anonymously. They use an anonymous cache entry in the
  audited repository's cache and GitHub's anonymous rate limit even when the rest of the audit
  is authenticated.
- **Manual Re-audit** skips the 10-minute reuse when the planned budget plus 10 is available, or when
  the rate limit could not be read. It does not override rate limits.
- **Budget.** When the known budget is below the plan or is exhausted, the client uses stored facts
  for requests under that budget. Without a cached fact, it reports `rate_limited`. With a token, the
  owner-default lookup is not blocked by the authenticated budget. Network errors can also use cached facts.
- **Labels.** Reused facts carry their fetch time. When the report includes a GitHub cache age, the
  panel footer shows it.
- A successful 304 refreshes the fact's timestamp. Offline or budget fallback keeps the stored timestamp.
- There are no automatic retries and no background audits: the worker audits only while the panel is open.

## 4. Check catalogue (25 scored checks)

Each check is one file in `src/core/checks/`. It declares its metadata and exports a pure, synchronous
`evaluate` over the snapshot, with no I/O. Check ids are a stable public contract: never renamed or reused.

Impact fixes the weight: critical 5, high 3, medium 2, low 1. Effort is `low`, `medium` or `high`.
`fix` says how the recommendation is carried out:

- `file`: a file change in the worktree, which can go to an agent.
- `setting`: a GitHub setting, done by the user through a deep link.
- `manual`: maintainer work, such as triaging issues or merging a change.

The **Result** column is the only source of each check's outcomes.

| # | id | Category | Impact (w) | Effort | Fix | Evidence | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `docs.readme` | Documentation | critical (5) | medium | file | README in `.github/`, root or `docs/` (never inherited) | pass / fail; warn when readable and under 300 characters |
| 2 | `docs.readme-install` | Documentation | medium (2) | low | file | README heading matching `install`, `getting started`, `quick start`, `quickstart` or `setup`, outside code fences | pass / warn; N/A when there is no README or it isn't Markdown; not verified when the README can't be read |
| 3 | `docs.readme-usage` | Documentation | medium (2) | low | file | README heading matching `usage`, `example` or `examples`, or a fenced code block | pass / warn; N/A, not verified as for 2 |
| 4 | `docs.license-file` | Documentation | critical (5) | low | file | `LICENSE`, `LICENCE`, `COPYING`, `UNLICENSE` and their suffix variants, `MIT-LICENSE`, or a `LICENSES/` directory (never inherited) | pass / fail |
| 5 | `contrib.contributing` | Contributor experience | high (3) | low | file | CONTRIBUTING (inheritable) | pass / fail; warn when readable and under 200 characters or containing a placeholder |
| 6 | `contrib.code-of-conduct` | Contributor experience | medium (2) | low | file | CODE_OF_CONDUCT (inheritable) | pass / fail; warn when readable and containing a placeholder |
| 7 | `contrib.issue-templates` | Contributor experience | medium (2) | low | file | `.github/ISSUE_TEMPLATE/*.{md,yml,yaml}` except `config.yml`, or a legacy `ISSUE_TEMPLATE.md` in a community location (inheritable) | pass / fail; N/A when issues are disabled |
| 8 | `contrib.pr-template` | Contributor experience | low (1) | low | file | `PULL_REQUEST_TEMPLATE*` file, or a `PULL_REQUEST_TEMPLATE/` directory with a file, in a community location (inheritable) | pass / fail |
| 9 | `contrib.good-first-issues` | Contributor experience | medium (2) | medium | manual | open issues labelled `good first issue` | pass at 1 or more / warn at 0; N/A when issues are disabled or the repository is archived |
| 10 | `contrib.feedback-channel` | Contributor experience | medium (2) | low | setting | `has_issues` or `has_discussions` | pass / fail |
| 11 | `contrib.support` | Contributor experience | low (1) | low | file | SUPPORT (inheritable), except `support.yml` and `support.yaml` (the Support Requests app's config) | pass / fail; warn when readable and containing a placeholder |
| 12 | `discover.description` | Discoverability | high (3) | low | setting | `description` not empty | pass / fail |
| 13 | `discover.topics` | Discoverability | medium (2) | low | setting | `topics` | pass at 3 or more / warn at 1–2 / fail at 0 |
| 14 | `discover.homepage` | Discoverability | low (1) | low | setting | `homepage` | pass / warn |
| 15 | `discover.license-detected` | Discoverability | low (1) | low | manual | `license.spdx_id` set and not `NOASSERTION` | pass / warn; N/A when no licence file exists (same matcher as 4). The warn text says GitHub detects the licence once a standard licence text reaches the default branch |
| 16 | `discover.citation` | Discoverability | low (1) | low | file | A root citation file: `CITATION`, `CITATION.cff`, `CITATION.bib`, `CITATION.md`, `CITATION.txt` or `CITATION.rst`, in any case (never inherited); otherwise the README text, for the citation signals below | pass when `CITATION.cff` exists (exact name) / warn when it is readable and empty or containing a placeholder, with YAML comment lines (`#`) ignored first so a BibTeX entry quoted in comments is not a placeholder, when only another root citation file exists (GitHub reads only `CITATION.cff`), or when the README has a citation signal; N/A when there is no README, it has no citation signal, or its content was not checked ("README content not checked") |
| 17 | `security.policy` | Security and maintenance | high (3) | low | file | SECURITY (inheritable) | pass / fail; warn when readable and containing a placeholder |
| 18 | `security.private-reporting` | Security and maintenance | medium (2) | low | setting | private vulnerability reporting `enabled` | pass / fail; N/A while private |
| 19 | `security.dependency-updates` | Security and maintenance | medium (2) | low | file | `.github/dependabot.{yml,yaml}` or a Renovate config (`renovate.json`, `renovate.json5`, `.renovaterc`, `.renovaterc.json`, also under `.github/`) | pass / fail; N/A when there is no dependency manifest and no workflow |
| 20 | `security.ci` | Security and maintenance | high (3) | medium | file | `.github/workflows/*.{yml,yaml}`, `.circleci/config.yml`, `.gitlab-ci.yml`, `azure-pipelines.yml`, `Jenkinsfile` | pass / fail |
| 21 | `security.default-branch-protected` | Security and maintenance | high (3) | low | setting | default branch `protected` (classic protection or rulesets) | pass / fail; N/A while private |
| 22 | `maintenance.recent-commit` | Security and maintenance | low (1) | high | manual | last commit date on the default branch | pass within 6 months / warn within 12 / fail beyond; N/A when archived |
| 23 | `release.published` | Release management | medium (2) | medium | manual | latest release | pass / fail; N/A unless a publishable package manifest exists or a release exists |
| 24 | `release.changelog` | Release management | medium (2) | low | file | `CHANGELOG*`, `HISTORY*`, `RELEASES*`, `NEWS*` in a community location, or a non-empty body on the latest release | pass / fail; same applicability as 23 |
| 25 | `release.recency` | Release management | low (1) | medium | manual | latest release date compared with the last default-branch commit | pass / warn when over 12 months old and the default branch has moved since; N/A with no release |

The calibrated weights total 54:

| Category | Weight |
| --- | --- |
| Documentation | 14 |
| Contributor experience | 13 |
| Discoverability | 8 |
| Security and maintenance | 14 |
| Release management | 5 |

Community engagement and Repository configuration are not scored in the MVP. Community engagement shows
unscored signals: open good first issues, days since the last commit and the funding file, from evidence the
audit already collects, and four community engagement metrics with their own request budget (section 3).
The funding file is `FUNDING.yml` or `FUNDING.yaml`, which makes GitHub
show a Sponsor button. It is found like any inheritable file (section 3): in `.github/`, the root or `docs/`
of the worktree or the default branch's tree, else in the same places in the owner's `.github` repository.
Within one folder `FUNDING.yaml` wins over `FUNDING.yml`, as on GitHub: of about 1,150 repositories with a
`FUNDING.yaml`, 10 also have a `FUNDING.yml` in `.github/`, and in the only one where the two differ
([krewire/krewire](https://github.com/krewire/krewire)) GitHub's Sponsor button follows `FUNDING.yaml`
(checked 2026-12-04). The folder order comes first, so `.github/FUNDING.yml` still wins over a root
`FUNDING.yaml`. GitHub's documentation names only `.github/FUNDING.yml`, but GitHub shows the button for
the other places and for `.yaml` too. It is reported as present or absent, with its provenance and, when its
content was read, the platforms it names. Only the platform keys GitHub recognises (its documented table,
plus `lfx_crowdfunding`) are matched and recorded, never the usernames or URLs beside them. Many healthy
projects don't take funding, so it is never a check.

The community engagement metrics follow the
[CHAOSS Starter Project Health model](https://chaoss.community/kb/metrics-model-starter-project-health/):

| Signal | Window | Value |
| --- | --- | --- |
| Time to first response | last 90 days | median time from opening an issue or pull request to the first comment or review by someone other than its author |
| Change request closure | last 90 days | pull requests closed, merged or not, against pull requests opened |
| Release frequency | last 12 months | releases published, not drafts or pre-releases, and the median days between them |
| Contributor absence factor | last 12 months (GitHub's weekly statistics) | the fewest people who made at least half of the commits |

- **Automation never counts.** A user of type `Bot`, a login ending in `[bot]`, or a login in a fixed
  list of automation that comments as an ordinary account (`automationLogins` in
  `src/github/engagement.ts`: coverage, CLA and CI services such as `coveralls`, `codecov-commenter`,
  `CLAassistant` and `k8s-ci-robot`) is left out everywhere: their issues, pull requests, comments, reviews
  and commits. The list holds only `User` accounts that GitHub search showed commenting on at least 40,000
  issues and pull requests (checked 2026-12-04); it is never guessed from a name, so automation missing
  from it counts as a person. On preactjs/preact, `coveralls` alone moved the median first response from
  about 5 hours to 2 minutes. Releases count whoever published them, because release automation publishes
  as a bot.
- **Authenticated only.** Without a credential the four signals are null with `unauthenticated`, and the panel
  and the export say once that they need GitHub access.
- **First responses** are comments and submitted reviews; the panel says so under the signal. The median
  covers every issue opened in the window and the 10 most recently opened pull requests, whose reviews are
  read; when more than 10 pull requests were opened, the panel and the export say so and how many were
  opened. Unanswered items are left out of the median and counted as waiting when they are open, not a
  draft, and their author is not an owner, member or collaborator. A response by a deleted account to a
  deleted account's item doesn't count.
- **Contributor absence on established projects.** GitHub's contributor statistics list at most 100 people,
  counted over the repository's whole history. At the cap the factor is not verified, and the panel says
  so: any project with 100 or more contributors in its history (preactjs/preact, sindresorhus/ky) gets no
  value, whatever the request budget.
- **Recommendations** are fixed templates filled with numbers, such as "3 first-time contributors are
  waiting for feedback". They never contain titles, logins, bodies or other repository text, and signals
  never reach an agent prompt.
- The panel and the export show only counts, durations, ratios and dates, each with its window and its
  first day. They change neither the score, coverage, categories, recommendations nor `rulesetVersion`.

**Constants** (part of each check and of `rulesetVersion`):

- **Placeholder patterns** (matched outside fenced code blocks and inline code):
  - `[INSERT ` (case-insensitive);
  - `{{` … `}}`, not as `${{` (a GitHub Actions expression) and, in Markdown, opening outside code (code
    spans within a paragraph, list item, heading or table row; fenced and indented code blocks).
    `CITATION.cff` is YAML, so it gets no code rules;
  - `<your` / `<project` (case-insensitive);
  - `TODO:` on a line of its own;
  - a body that is only HTML comments and headings.
- **Publishable package manifests**, in the root:
  - `package.json` without `"private": true`;
  - `pyproject.toml`, `setup.py` and `setup.cfg`;
  - `Cargo.toml` and `go.mod`;
  - `*.gemspec`;
  - `composer.json`, `pom.xml` and `build.gradle`/`build.gradle.kts`;
  - `*.csproj`, `mix.exs` and `pubspec.yaml`.

  When `package.json` can't be read, it counts as publishable.
- **Dependency manifests**: the publishable list plus `requirements*.txt`, `Gemfile`, `Pipfile`,
  `environment.yml`, and any lockfile (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock*`,
  `poetry.lock`, `uv.lock`, `Cargo.lock`, `go.sum`, `Gemfile.lock`, `composer.lock`).
- **Citation signals** (check 16), case-insensitive, anywhere in the README text unless noted:
  - a DOI: `doi.org/10.`, `doi: 10.` or `doi 10.` followed by a registrant code and `/`, or a Zenodo
    badge (`zenodo.org/badge/latestdoi/`, `zenodo.org/badge/DOI/`);
  - an arXiv reference: `arxiv.org/abs/`, `arxiv.org/pdf/` or `arXiv:` and an identifier;
  - a BibTeX or BibLaTeX entry: `@article{`, `@book{`, `@booklet{`, `@conference{`, `@dataset{`,
    `@inbook{`, `@incollection{`, `@inproceedings{`, `@manual{`, `@mastersthesis{`, `@misc{`,
    `@online{`, `@phdthesis{`, `@proceedings{`, `@report{`, `@software{`, `@techreport{`, `@thesis{`
    or `@unpublished{`;
  - a Markdown heading, outside code fences, that after any numbering, emphasis or emoji is only
    `Citation` or `Citations`, or `Citing`, `Cite` or `How to cite` alone or followed by `us`, by `this`
    or `our` and one of the works below, or by one project name that is capitalised or in backticks
    (`Citing JAX`, ``Citing `napari` ``, not `Citing sources`). The keyword is lower case, capitalised
    or upper case;
  - a request to cite: `please cite`, `how to cite` or `consider citing` followed by `us`,
    `the following`, `as follows`, a colon, or `it` ending the sentence or followed by `as`; `cite us`;
    or `cite`/`citing` followed by `this` or `our` and one of the works `article`, `library`, `package`,
    `paper`, `project`, `repository`, `software`, `tool` or `work`. Words may be separated by any
    whitespace, including a line break.

  These mark a project that publishes or asks for citations. A DOI, arXiv link or BibTeX entry counts
  even when it points to someone else's paper (a list of papers, an RFC DOI, the algorithm a library
  implements): the rule stays fixed text matching, the check only warns, and a maintainer can exclude
  it. A bare "paper" or "citation" is not a signal: it is common in other senses ("paper theme",
  a list of checks that names this one).

**Content rules.**

- Existence decides `pass` or `fail`.
- Content can only lower `pass` to `warn`, and only where the file is readable (a local worktree file).
- An inherited or remote file that exists passes, with "content not checked" in its evidence.
- Only checks 2 and 3 need contents, so only they are `not_verified` without them. Check 16 uses the
  README only to decide whether it applies: when that content is not checked, it is `not_applicable`.
- Heuristic checks (2, 3, 16) never fail, so a non-English or non-Markdown README is never failed.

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

With a credential that has admin rights, branch protection details, secret scanning, Dependabot security
updates, merge settings and wiki, Discussions and Projects use are reported beside the score, never in it
([architecture](architecture.md#reported-beside-the-score)).

Lockfiles and CODEOWNERS are left out because many healthy projects legitimately have neither.

## 5. Scoring

**Statuses and credit:**

| Status | Credit | Meaning |
| --- | --- | --- |
| `pass` | 1 | The repository meets the check |
| `warn` | 0.5 | Partly met, or met with a known weakness |
| `fail` | 0 | Not met |
| `not_applicable` | — | The check's own rule says it doesn't apply. Rule-derived only |
| `not_verified` | — | Evidence could not be collected (auth, rate limit, network, remote workspace, truncated listing) |
| `ignored` | — | The user excluded it for this repository, with a reason kind (`not_applicable` or `wont_fix`) and a note |
| `error` | — | The check threw: a bug in the check, never the repository's fault |

**User exceptions.** The user excludes a check in one way only: it becomes `ignored`, with a reason kind and a
note. Critical checks can't be ignored. If a check is both ignored and not applicable by its own rule, it is
`not_applicable`, and the exception has no effect on the score.

**Sets**, with `w` the weight and `W(X)` the sum of weights over `X`:

- `A`: applicable checks, which is every check except the rule-derived `not_applicable` ones.
- `E`: evaluated checks, the checks in `A` whose result (underlying result, for ignored ones) is `pass`, `warn`
  or `fail`.
- `I`: ignored checks, a subset of `A`. An ignored check whose evidence is unavailable is in `I` and not in
  `E`.
- `S = E − I`: the scored checks.

**Formulas:**

- `raw = 100 × Σ(w × credit over S) / W(S)`.
- `capped(raw) = min(raw, 39)` while any critical check in `S` fails, else `raw`.
- `score = round(capped(raw))`.
- `coverage = W(E) / W(A)`.
- `ignoredShare = W(I) / W(A)`, always shown when above 0.
- Category score: `raw` over that category's scored checks, for display only, with no cap. Shown as "–" when
  fewer than two checks in it were scored. The overall score uses per-check weights, never category weights.
- Gain on a recommendation: `capped(raw)` with that check set to `pass`, minus `capped(raw)` now, both
  unrounded. It is shown as "up to +N" because gains don't add up. Fixing a failing critical check therefore
  shows its true effect, including lifting the cap.

**Gates:**

| Condition | Shown |
| --- | --- |
| `coverage ≥ 0.90` and at least 8 scored checks | Score and level |
| `0.60 ≤ coverage < 0.90` and at least 8 scored checks | Score labelled "Partial audit · N% verified"; no level |
| `coverage < 0.60`, fewer than 8 scored checks, or the repository has no commits | No overall number: "x of y checks verified", and the per-check results |

**Levels:**

| Score | Level |
| --- | --- |
| 0–39 | Getting started |
| 40–59 | Growing |
| 60–74 | Established |
| 75–89 | Thriving |
| 90–100 | Exemplary |

**Priority.** Recommendations come from `fail` and `warn` results:

1. Failing critical checks come first.
2. Then the rest, sorted by gain divided by effort cost (low 1, medium 2, high 4).
3. Ties are broken by impact, then by id.

A quick win has critical or high impact and low effort.

**Ruleset version.** `rulesetVersion` is a short FNV-1a hash of each check's identity, version, scoring
metadata and declared thresholds, plus the scoring constants. Every stored audit and export records it.
The regular score delta is shown only within one ruleset version. Across versions, the previous score
uses current weights on the shared checks' stored outcomes; those outcomes are not re-evaluated. The score
history (phase 2) places every audit under the current catalogue's rules: an audit under other rules,
the latest included until it is re-run after an update, is re-scored the same way, category scores
included, and its point is marked. A recommendation counts as completed only between audits under the
same rules.

**Invariants (tested):**

- The score is within 0–100 and is a pure function of the ruleset and the per-check results.
- Turning a `fail` or `warn` into `pass` never lowers the score.
- The same repository state scores the same with any credential, because only checks that public
  evidence can answer are scored.
- Ignoring a check never changes coverage.

**Calibration.** The 20 recorded public audits in `src/core/__fixtures__` include active and archived
repositories across languages. Default Issues, a recognised licence and an initial commit are useful
signals but not evidence of a mature project, so they carry less weight than the underlying practices.
The README-and-licence starter scores under 40; well-maintained reference projects clear 85.

## 6. First-run states

When the audit reads a local worktree, available local results are published before GitHub collection begins.
The full results follow after collection completes. The "Gate" column assumes no other failures.

| State | Detected by | Shown | Gate |
| --- | --- | --- | --- |
| No workspace, or no Git repository | `readContext()` is `null`; the path has no `.git` (a folder row with a `.git` is audited normally) | "Open a Git repository in Orca to audit it." | no audit |
| Public GitHub repository, no credential | GitHub returns public metadata | Local results first when available, then full results when GitHub collection completes. Footer: "Public repo · no sign-in needed · 60/h" and **GitHub settings** | score and level |
| Private repository, no credential | 404 from `GET /repos/{o}/{r}` | "GitHub answered 404. The repository may be private, or the name may be wrong. Local checks ran." with **Connect GitHub** | no overall number when coverage is below the gate |
| Credential without access (fine-grained scope, SAML SSO) | 403 or 404 with a token; `X-GitHub-SSO` header | The cause by name. Never falls through to another credential silently | no overall number |
| Remote not on GitHub, no remote, unparsable host alias | host is not github.com | "This repository isn't on GitHub, so GitHub checks are skipped." Plus a manual `owner/repo` override | GitHub-only checks are `not_applicable`; the score comes from local checks when at least 8 are scored |
| GitHub Enterprise or `ghe.com` remote | GitHub-like host other than github.com | "GitHub Enterprise isn't supported yet." No token is ever sent there | as "not on GitHub" |
| Fork | `fork: true` | "Fork of `X`. Audit this fork or `X`?" The choice is remembered per repository. Choosing `X` audits `X`'s GitHub evidence and `X`'s repository tree, not the local worktree | the chosen repository |
| SSH or `runtime:` workspace, no `owner/repo` yet | `hostId` starts with `ssh:` or `runtime:` | "These files are on another machine. Which GitHub repository is this?" with an `owner/repo` field (section 8 patterns), stored under `target:<workspace key>`. No checks run until it is set | no audit |
| SSH or `runtime:` workspace, `owner/repo` set | as above | "Auditing `<default branch>` on GitHub." Files come from the repository tree | checks 2 and 3 `not_verified`; score and level otherwise |
| Rate-limited | `x-ratelimit-remaining: 0`, 403 or 429, `retry-after` | Stored GitHub results with their age, "Resets at HH:MM", and fresh local checks | from the evidence available |
| Offline, proxy or DNS failure | `fetch` rejects | "Can't reach api.github.com." GitHub checks show as `not_verified`, never as failed | no overall number without stored facts |
| Archived repository | `archived: true` | Banner. Checks 9 and 22 are `not_applicable` | score and level |
| Empty repository (no commits) | the branch or tree request confirms it with 409 | "This repository has no commits yet." | no overall number (the no-commits gate in §5) |

**Triggers.** The panel shows the stored audit for the workspace at once, but only when its `repo` equals the
current target. After a fork choice or an override, the other repository's stored audit is not shown. With
the `autoAudit` setting on (the default), the worker audits:

- when the panel opens without a matching audit, or the matching audit is older than 10 minutes;
- when the panel, while open, hears `workspace.changed` and asks for state, and the worker finds that the
  focused workspace's key differs from the one it last answered for. The panel can't compare ids itself,
  because Orca withholds path-embedding workspace ids from frames;
- when the target changes (a fork choice or an override).

The panel subscribes to `workspace.changed` itself; the worker lists no events, so nothing runs while the
panel is closed.

With `autoAudit` off, the worker does not audit on those automatic triggers. **Re-audit** and
authentication changes still request a fresh audit. Local evidence is always collected fresh. GitHub
evidence follows section 3.

## 7. Authentication and network

- **Default: no credential.** Public repositories work fully.
- **GitHub settings** offers two opt-in choices for private repositories or higher limits:
  - **Paste a token.** Recommended: a fine-grained token with read-only "Metadata", "Contents" and "Issues"
    access to the repositories you choose. Read-only "Administration" is optional: it is only needed to check
    classic branch protection under Repository settings. Read-only "Pull requests" is optional too: it is only
    needed on a private repository, for time to first response and change request closure, which without it
    show as not verified, naming the permission (section 3). It is saved with `secrets.set` under `githubToken`. When
    `secrets.protection` is `unavailable`, this option is disabled, with the reason shown.
  - **Use my GitHub CLI login.** Opening settings runs `gh --version` on the Orca host to detect the CLI,
    without looking up or using a credential. The opt-in is stored in `auth` (global). The worker only runs
    `gh auth token --hostname github.com` when an audit needs it and never stores the result. The CLI
    credential may have write access; this plugin uses it only for GitHub `GET` requests.
- **Disconnect token** deletes the saved token. Unticking **Use my GitHub CLI login** clears the CLI opt-in.
- A saved token takes precedence over the GitHub CLI login. If the chosen credential is refused, the audit
  reports it and does not try another.
- Changing authentication cancels any GitHub audits in progress, replaces them with audits using the
  new settings, and re-audits the focused GitHub repository.
- Tokens live only in worker memory for the length of an audit. They never go to the panel, storage,
  logs, reports or prompts. All errors pass through one redaction function.
- One GitHub client, pinned to `https://api.github.com`, sends only `GET` requests. It sends no token to any
  other host, and it never follows redirects off `api.github.com`.
- The panel never renders repository text as HTML. Preact escapes text, and nothing uses `dangerouslySetInnerHTML`.
- There is no telemetry or analytics. The only network hosts are `api.github.com` and
  `api.securityscorecards.dev`; the plugin contacts no other host.
- **OpenSSF Scorecard** (setting `scorecard`, off by default). `api.securityscorecards.dev` is allowed only
  while the `scorecard` setting is on, only for a repository that GitHub's answer during this audit (not a
  cached one) confirmed is public, only with `GET`, sending nothing but the repository's owner and name in the
  path, and never with a token or any other credential. The worker reads the setting at every audit. After
  the GitHub evidence it sends one `GET /projects/github.com/{owner}/{repo}`, and only when `GET /repos/{o}/{r}`
  answered `public` during this audit: a 200, or a 304 that revalidated the stored answer. The GitHub client
  marks exactly those facts (`answered`), never stores the mark, and drops it from anything read from
  storage, so the check depends on no clock. A stored answer reused without asking GitHub (within its
  10-minute reuse, of any age when GitHub is limiting requests or unreachable, or dated in the future after
  the clock was set back) does not count: nothing is sent, and the section shows Scorecard results stored in
  the last day, with their age, or else says nothing was sent. A private or internal repository, or unknown
  visibility, sends nothing either. The owner and name must match GitHub's rules (owner
  `[A-Za-z0-9-]{1,39}`, name `[A-Za-z0-9._-]{1,100}` and not `.` or `..`). A separate client is pinned
  to that origin and path. It sends no `Authorization` header, cookie or other credential, follows no
  redirect (a 3xx is "not available"), and gives up after 8 seconds. The answer is untrusted API text: the
  body is capped at 512 KiB, the shape is validated (the repository must match; at most 50 checks; scores
  0–10, or -1 for no score), and each reason becomes one line of plain text of at most 300 characters.
  Only the run date, the overall score and each check's name, score and reason are kept. A 404 (Scorecard
  has not scanned the repository), a network failure or an unreadable answer shows as not available, with
  one sentence, never as a failure. The narrowed answer is cached as `scorecard:<owner>/<repo>` (section 2.7)
  and reused for a day, or 10 minutes on **Re-audit**; a network failure falls back to it at any age. The
  results are shown and exported beside the score with Scorecard's run date and when they were read
  ([architecture](architecture.md#reported-beside-the-score)). They never change the score, coverage,
  recommendations or `rulesetVersion`, and never reach an agent prompt.
- The plugin never writes to the audited repository or to GitHub itself. The one exception is a hand-off
  to a new worktree: only after the user chooses **Start agent** with **New worktree** does the worker ask
  Orca (`workspace.create`) to create a branch and worktree in the focused workspace's project, named from
  constants and random characters, never repository text. Orca runs the project's setup script there under
  its own setup policy, as for any new workspace. Every other file change is made by the agent, after the
  user starts it (section 8).

## 8. Agent hand-off and export

### Hand-off

- Only `fix: 'file'` recommendations can be delegated. `setting` recommendations open a deep link to the
  GitHub settings page. `manual` recommendations explain the steps.
- **One prompt per hand-off, for one recommendation or a group.** **Hand to agent** previews the
  recommendation it belongs to. In the preview, the user can tick more of the current report's `file`
  recommendations to hand over together; the prompt lists them in priority order.
- **Two places to run the agent from the `agent` setting:**
  - **This workspace:** `agent.launch` in the focused workspace. A second hand-off in the same workspace is
    refused while the first agent is still working.
  - **A new worktree:** `workspace.create` with `agent` and `prompt`, in the focused workspace's Orca project
    and host, so each fix lands on its own branch. A hand-off still working in the focused workspace doesn't
    block it. The new branch starts from the focused workspace's branch (`baseBranch`) when that branch
    passes the branch pattern below, else from Orca's default base for the project; uncommitted changes in
    the focused workspace are not in it, and the sheet says so. The worktree is named
    `oss-health-<check id>-<6 hex>`, or `oss-health-<n>-fixes-<6 hex>` for a group: constants and random
    characters, never repository text. **Start agent** is disabled with the reason when Orca's host API is
    older than 1.8, when the focused workspace is not a `worktree` row with a `projectId` in
    `workspace.list` (Orca refuses worktrees for folder workspaces and folder projects), or while an earlier
    `workspace.create` for this workspace is still running.
  - `workspace.create` waits for the project's setup script and the agent, so the panel gives `agent.start`
    the longest request timeout (120 s) and says Orca is creating the worktree while it waits. If that
    request times out, the sheet closes with a notice instead of offering a retry, and the worker posts
    `handoff.worktree` when Orca answers, which the panel shows. Until then the worker refuses another
    worktree for the workspace, so a retry cannot create a second one. The reservation is kept in memory
    and under `worktree:<workspace key>` in storage, because Orca can stop an idle worker while it waits;
    a stored reservation older than 10 minutes no longer blocks. A timed-out start in **This workspace**
    stays in the sheet with its own message. Orca's errors for a setup script that needs a decision, an
    agent that failed after the worktree was created, or Orca's own timeout are shown as what to do in
    Orca, never as the panel's timeout.
- **The prompt is a static template per check plus three typed parameters.** No other repository text and no
  API text goes into a prompt: no README excerpts, issue titles or descriptions.
  - **Repository:** owner `^[A-Za-z0-9-]{1,39}$` and name `^[A-Za-z0-9._-]{1,100}$`, joined by `/`. When there
    is no GitHub repository, the prompt says "this repository" instead.
  - **Branch:** the worktree's current branch, matching `^[A-Za-z0-9._/-]{1,100}$` with no `..`. When it
    doesn't match, or the agent runs in a new worktree whose branch Orca names, the prompt says "the current
    branch" instead. A branch is never a reason to refuse.
  - **Paths:** chosen only from the check's own constant list (such as `CONTRIBUTING.md`,
    `.github/ISSUE_TEMPLATE/bug_report.yml`), never from a file name found in the repository.
- **A grouped prompt is the same template:** the shared instructions, repository and branch once, then for
  each check its static title, paths, task, reason and steps, numbered, and one closing line naming every
  check. Each check passes the same validation as on its own, and a check appears at most once.
- When the repository fails its pattern, or the prompt would exceed 4,096 characters, **the hand-off is
  refused**. No prompt is built, and **Start agent** and **Copy prompt** are disabled with the reason. For a
  group, the user unticks recommendations until it fits.
- Auditing a fork's parent or overriding a detected repository with a different one disables **Start agent**
  in both places: the agent would edit the current workspace's project, not the audited repository. **Copy
  prompt** stays available.
- A tree-based audit cannot see agent edits in the workspace. For remote workspaces, changes only appear in
  file listings once they reach the audited default branch.
- Templates ask the agent to request facts from the maintainer instead of inventing them: no made-up contact
  addresses, licences or support policies. Placeholders the agent cannot fill must stay visible, and the next
  audit flags them (section 4).
- **Preview and confirm in the panel:** the recommendations in the prompt, where the agent runs, the full
  prompt, its length, the agent and the workspace, then **Start agent** or **Copy prompt**. Changing the
  recommendations or the place builds a new preview.
- The worker rejects disabled previews and consumes each eligible preview before starting the agent. Double
  clicks cannot launch twice. If launch rejects, show why, keep **Copy prompt**, and request a new preview
  before a retry.
- The agent runs under the user's agent account and quota. In a local worktree audit of the workspace it ran
  in, re-auditing afterwards sees the uncommitted changes, labelled "in your working tree, not committed".
  Changes in a new worktree appear in that workspace's audit, and in this one only once they reach its
  branch.
- Prompt templates have hostile-input tests: repository names and paths containing backticks, `$(…)`,
  newlines, instruction-like text, Unicode lookalikes and over-long values are refused; such branches are
  replaced. A group holding one unsafe, repeated or non-file recommendation is refused whole.

### Markdown export

The export is `oss-health-<owner>-<repo>-<yyyy-mm-dd>.md`, or `oss-health-<workspace name>-<yyyy-mm-dd>.md`
without a GitHub repository (the name lowercased, with anything outside `a-z0-9-` replaced by `-`). Before
saving a private, internal or unknown-visibility report, the panel asks for confirmation for that exact
report. A changed workspace, target or report requires a new export action. The saved report contains:

1. The repository, the date, `rulesetVersion` and "Self-assessed by Open Source Health".
2. The score under the same gates as the panel: no number below the coverage gate, the "Partial audit"
   label in the middle band, and coverage and `ignoredShare` always.
3. The change since the previous audit, if there was one.
4. The category table, then the unscored community signals.
5. The recommendations, in priority order.
6. Every check's status with provenance, and ignored checks with their reason kind and note.
7. The count of passing checks whose evidence isn't on the default branch yet.
8. The results reported beside the score, or why they could not be read (for example, no admin rights).

It contains structured facts only. Evidence sentences are generated by checks from structured values, and no
free repository or API text appears (no description, issue titles or file contents). Everything is escaped
for Markdown, and it never contains tokens or absolute local paths.

## 9. Capabilities and settings by phase

| Phase | Capabilities | Contributions |
| --- | --- | --- |
| MVP | `workspace:read`, `storage:own`, `secrets:own`, `settings:own`, `agent:launch`, `agent:read` | one panel; settings `agent` and `autoAudit`; no events (the panel subscribes to `workspace.changed` while open) |
| Phase 2 | + `workspace:create` (a new worktree per fix) | setting `scorecard` (no new capability) |

The MVP requests its full set from the first release, so later phases need as few new approvals as possible.
Phase 2 adds `workspace:create`, so Orca asks users to approve that update once more.

Settings:

| Key | Type | Default | Values |
| --- | --- | --- | --- |
| `agent` | string | `claude` | `claude`, `codex`, `copilot`, `cursor`, `devin`, `opencode`, `omp`, `pi` (labelled Claude Code, Codex, GitHub Copilot, Cursor, Devin, OpenCode, omp, Pi) |
| `autoAudit` | boolean | `true` | on: the triggers in section 6. Off: only **Re-audit** |
| `scorecard` | boolean | `false` | on: OpenSSF Scorecard results for public repositories, beside the score (section 7). Off: no request to `api.securityscorecards.dev` |

## 10. Quality bar

### UI

The quality bar is "feels like Apple and Vercel". These are the checks that make it testable:

- **Layout.** One scrolling view: score header, category bars, recommendations, score history (phase 2),
  all checks, and a footer with the source and auth state. Settings live in a sheet. It works from 320 to
  640 px wide.
- **Scales.** A type scale of 11, 12, 13, 15, 20 and 32 px, and a 4 px spacing grid.
- **Colour.** Panel design tokens come from Orca's `--orca-*` theme variables. Frames have no dedicated
  success or warning token: pass blends the primary colour with the foreground, warning uses the
  foreground, and fail blends destructive with foreground. Check status labels and icons identify the
  outcome without relying on colour. The tokens follow Orca's live theme.
- **Accessibility.** WCAG 2.2 AA contrast for text and status colours against `--orca-background` and
  `--orca-card` in Orca's default light and default dark themes. Every control is reachable by keyboard,
  with a visible focus ring. Respect `prefers-reduced-motion`. Landmarks and labels for screen readers.
- **Stability.** No layout shift while an audit runs: skeletons and progress in place. Every number explains
  itself on hover or expand.
- **Review.** Each release is checked with `orca plugin shot` in light and dark, at 320 and 480 px.

### Engine

- Every check has tests for pass, fail or warn, `not_applicable`, and `not_verified`.
- Scoring invariants are tested.
- The prompt builder has hostile-input tests.

### Release procedure

1. `pnpm run check`, `pnpm run orca:validate` and `pnpm run orca:test` pass on the release candidate.
   Record the candidate SHA, the passing CI `check` job (including the Orca worker harness) and the
   local Orca version and results in the release pull request.
2. Review live panel shots in both themes at 320 and 480 px, including changed flows.
3. The plugin audits this repository (self-audit). Fix or explicitly justify each recommendation, and
   record each justified one under [self-audit exceptions](#self-audit-exceptions).
4. Re-read the public-facing text: `README.md`, `CONTRIBUTING.md`, `SUPPORT.md`, `SECURITY.md`,
   `GOVERNANCE.md`, the issue and pull request templates and the Orca listing. Fix anything stale about the
   repository's visibility, status or features. Do this again whenever the repository's visibility changes.
5. Check the discoverability metadata: the description says what the plugin does and who it is for; the
   topics describe the subject (repository health, community health, maintainers) and include
   `orca-plugin`; the homepage is the Orca listing; and the social preview is
   `assets/social-preview.png` (1280 × 640) and still matches the panel.
6. Bump `version` in `orca-plugin.json` and `package.json`, and add the release's `CHANGELOG.md` entry.
   Credit everyone whose work ships in it, including bug reports, check proposals, reviews,
   documentation and triage.
7. Tag `vX.Y.Z` from `main`.
8. Publish the GitHub release with the `CHANGELOG.md` entry as its notes, word for word. The notes may add
   only the attribution footer that `AGENTS.md` requires when an agent writes them.
9. After publication, check that the
   [Orca listing](https://orca.dev/plugins/eddiejaoude/orca-plugin-oss-health) shows the new version,
   description and screenshots.

In coordination with [#30](https://github.com/eddiejaoude/orca-plugin-oss-health/issues/30), verify or
enable the publication protections: require a pull request and the CI `check` job for `main`, block
force-pushes and deletion on `main`, and restrict updates and deletions of `v*` tags. Do not apply pull
request rules to tags. Verify private vulnerability reporting, add the `orca-plugin` topic, and record
any settings that cannot take effect until the repository is public. Tags are security-sensitive
because installs update automatically.

### Self-audit exceptions

This repository adopts every check it ships. A pull request that adds a check makes this repository pass
it in the same pull request, or adds an entry here: the check ID, why it does not apply or is not wanted,
and the pull request that decided it. The same goes for an exception justified at release.

The same rule covers results reported beside the score. With an admin credential, every item in
Repository settings is expected to pass on this repository, except where its evidence can't be verified
(Discussions use, on an active repository, and Projects; see [architecture](architecture.md#reported-beside-the-score)).
Secret scanning, push protection and Dependabot security updates were turned on for this
([#65](https://github.com/eddiejaoude/orca-plugin-oss-health/pull/65)).

OpenSSF Scorecard results are not expected to pass: they are another project's assessment, shown for
information. OpenSSF Scorecard had not scanned this repository when the section was added
([#18](https://github.com/eddiejaoude/orca-plugin-oss-health/issues/18)), so with the setting on it shows
as not available.

- `discover.citation`: not applicable. This plugin is not research software, and its README has no citation
  signal, so it has no `CITATION.cff`
  ([#67](https://github.com/eddiejaoude/orca-plugin-oss-health/pull/67)).

## 11. Workflow

Every change has an issue and a pull request into `main` that says `Closes #N`. A trivial fix (a typo, a
dependency bump) may skip the issue. A pull request is merged with squash once CI is green and every
review finding is fixed or answered on the thread. On a first-time contributor's pull request, any branch
name is accepted and the maintainer fixes the title and squash-commit message at merge. Every issue and
first-time pull request gets a human reply, and every issue a type and an area label, within 5 working
days ([governance](../GOVERNANCE.md)).

## 12. Dependencies

Vendored code is a runtime dependency and is treated as one:

- It lives in `src/ui/vendor/<name>/` with its `LICENSE` and a `VERSION` file. `VERSION` records the npm
  package name, version and tarball integrity hash from `pnpm-lock.yaml`.
- The files are the package's unminified ES module sources (`src/`, `hooks/src/`, `jsx-runtime/src/`), as
  published in the tarball. Two mechanical changes are made: the bare `preact` import becomes a relative
  one, and extensionless relative imports get their `.js` or `/index.js`, which the frame needs (verified in
  Orca 1.4.282). Orca's listing policy says "No obfuscated or minified-to-hide code. Bundled output is fine if
  the source is in the repository"; vendoring the source, not the minified `dist/`, meets it directly.
- A script regenerates them from the pinned devDependency.
- `pnpm run check` regenerates them in memory and fails if any byte differs from the committed files.

Currently vendored: Preact (MIT, about 90 KB of source in 16 files).

Zero runtime dependencies has costs, and they are accepted:

- No YAML or Markdown parser: checks match file names and headings with simple line rules.
- A hand-written GitHub client.
- API responses are narrowed by hand: every response is validated before it becomes a `Fact`.
