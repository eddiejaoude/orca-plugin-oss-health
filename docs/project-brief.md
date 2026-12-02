# Open Source Health — Project Brief

> **Status:** draft for review. This brief came out of a planning conversation. Appendix A records
> constraints checked against Orca's plugin documentation (Orca 1.4.282, host API 1.10) on
> 2026-12-02. Appendix B records the decisions taken so far. Where the brief and the appendices
> disagree, the appendices win.

- **Plugin ID:** `oss-health`
- **Plugin name:** Open Source Health
- **Licence:** MIT

## Overview

Open Source Health is a free, open-source plugin for Orca that helps developers, maintainers and Developer
Relations teams improve the health, discoverability, maintainability and contributor experience of their GitHub
repositories.

It analyses repositories automatically, finds opportunities for improvement and gives actionable
recommendations prioritised by impact and effort.

Unlike traditional code quality tools, it focuses on the health and growth of the open-source project itself,
not the quality of its application code.

The plugin should help answer:

- Why aren't more developers discovering my project?
- Why aren't more people contributing?
- What could improve the contributor experience?
- Am I following open-source best practices?
- Which GitHub features should I enable, configure or disable?
- What improvements should I prioritise?
- How has my repository improved over time?

## Project objectives

- Help developers grow healthy, sustainable open-source projects.
- Make open-source best practices accessible to inexperienced maintainers.
- Reduce the manual effort involved in auditing repositories.
- Encourage meaningful community engagement.
- Improve GitHub repository discoverability and adoption.
- Build a useful tool for open-source consultants and DevRel professionals.
- Establish a presence within the Orca plugin ecosystem.
- Encourage organic adoption through shareable reports and gamification.

## Product principles

- Completely free and open source.
- Local-first wherever possible.
- No mandatory account creation.
- No paid features or subscriptions at this stage.
- No mandatory external backend.
- No mandatory AI dependency or additional AI API costs.
- Read-only repository access by default.
- Use deterministic, transparent checks wherever possible.
- Recommendations must be actionable and explain why they matter.
- Avoid vanity metrics and gamification that encourages meaningless activity.
- Never automatically modify a repository without explicit user approval.
- The auditing engine should be independent of Orca.

## Target audience

- Open-source maintainers.
- Indie hackers building open-source products.
- Developer Advocates and DevRel teams.
- Open-source consultants.
- Companies maintaining public GitHub repositories.
- Developers publishing their first open-source project.
- Existing Orca users managing multiple repositories.

## Relevant resources

- Orca: https://orca.dev
- Orca plugin marketplace: https://orca.dev/plugins
- Orca source code: https://github.com/stablyai/orca
- Orca plugin authoring documentation: https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md
- Orca plugin manifest documentation: https://github.com/stablyai/orca/blob/main/docs/reference/plugin-manifest.md
- Orca plugin host API: https://github.com/stablyai/orca/blob/main/docs/reference/plugin-host-api.md
- Orca example plugins: https://github.com/stablyai/orca/tree/main/examples/plugins
- GitHub API: https://docs.github.com/en/rest
- GitHub community health files: https://docs.github.com/en/communities
- OpenSSF Scorecard: https://github.com/ossf/scorecard

# Core features

## 1. Automatic repository detection

When a developer opens a repository in Orca:

- Detect the Git repository and remote.
- Identify the GitHub organisation and repository.
- Detect the default branch and current worktree.
- Determine whether the repository is public or private.
- Detect the primary programming languages and project type.
- Run applicable repository health checks.
- Display when the repository was last analysed.
- Allow manual refresh.

Support multiple repositories without requiring users to configure the plugin again for each one.

Distinguish between committed repository content, remote GitHub configuration and uncommitted local improvements.

## 2. Repository health dashboard

Provide an overall repository health score out of 100, broken down into categories.

Suggested initial categories and weights:

| Category                 | Weight |
| ------------------------ | -----: |
| Documentation            |    20% |
| Contributor experience   |    20% |
| Discoverability          |    15% |
| Community engagement     |    15% |
| Security and maintenance |    15% |
| Repository configuration |    10% |
| Release management       |     5% |

These weights are an initial proposal and should become configurable later.

Each category should display:

- Category score.
- Passed checks.
- Failed checks.
- Warnings.
- Recommendations.
- Not applicable checks.
- Checks that could not be verified.
- Potential score improvement.

Avoid penalising projects for checks that are genuinely not applicable. Clearly communicate incomplete audit
coverage.

The overall score should be transparent, reproducible and explainable. It is an improvement indicator, not a
certification of security or project quality.

## 3. Documentation analysis

Analyse the presence and structure of important documentation.

Potential checks:

- README exists.
- Clear project description.
- Installation instructions.
- Quick-start instructions.
- Usage examples.
- Screenshots or demonstrations where appropriate.
- Links to documentation.
- Links to live demos where applicable.
- Clear contribution instructions.
- Licence information.
- Development environment setup.
- Prerequisites.
- Troubleshooting information.
- Broken documentation links.
- Outdated or invalid badges.
- Missing image alternative text.
- Excessively complicated onboarding instructions.
- Links to community resources.

Use deterministic checks for structural analysis. More subjective assessments, such as how clear a README is,
should be optional agent-assisted reviews, not presented as verified facts.

## 4. Contributor experience

Analyse how easy it is for a new contributor to take part.

Potential checks:

- CONTRIBUTING.md.
- CODE_OF_CONDUCT.md.
- Issue templates.
- Pull request templates.
- Bug report templates.
- Feature request templates.
- Development setup instructions.
- Good first issue labels.
- Help wanted labels.
- Available beginner-friendly issues.
- Clearly defined contribution process.
- Documented testing commands.
- Documented code formatting and linting commands.
- Maintainer information.
- CODEOWNERS where appropriate.
- Automated checks for pull requests.
- Recognition of contributors.
- Community discussion channels.

Detect inherited organisation-level community health files where applicable.

The plugin should identify friction that could discourage a first-time contributor.

## 5. GitHub discoverability

Analyse opportunities to help developers discover and understand the project.

Potential checks:

- Repository description.
- Relevant GitHub topics.
- Project homepage.
- Social preview image.
- Clear README opening section.
- Recognisable project name.
- Appropriate licence metadata.
- Relevant project badges.
- Documentation links.
- Demo links where appropriate.
- Package registry links where applicable.
- GitHub releases.
- Repository visibility and archived status.

Do not recommend artificial star acquisition, engagement manipulation or other growth tactics that undermine
genuine open-source adoption.

## 6. GitHub repository configuration

Analyse whether GitHub features are configured appropriately.

Potential checks:

- Issues.
- Discussions.
- Wiki.
- Projects.
- GitHub Pages.
- Branch protection or rulesets.
- Default branch configuration.
- Automatic deletion of merged branches.
- Pull request merge strategies.
- Repository labels.
- Dependabot.
- Secret scanning where available.
- Vulnerability reporting.
- Security advisories.
- GitHub Actions permissions where accessible.

Identify features that are enabled but apparently unused. For example:

- Wiki enabled but no documentation exists there.
- Discussions enabled but no discussions exist.
- Projects enabled but no active projects exist.

Treat these as recommendations for the maintainer to review, not automatic failures.

Some projects intentionally disable issues or use external contribution platforms. The plugin should support
exceptions and not assume every repository needs every GitHub feature.

## 7. Community engagement

Provide useful community health metrics.

Potential metrics:

- Open issues.
- Open pull requests.
- Unanswered issues.
- Issues awaiting maintainer responses.
- Pull requests awaiting review.
- Median maintainer response time.
- Median pull request review time.
- First-time contributors.
- Active contributors.
- Returning contributors.
- Stale issues and pull requests.
- Unanswered discussions.
- Issues suitable for new contributors.
- Contributor activity over time.
- Stars and forks.
- Star and fork growth where historical data is available.

Distinguish bots from human contributors where possible.

Provide useful recommendations, such as:

- Three first-time contributors are awaiting feedback.
- Five pull requests have been open for more than 14 days without review.
- The project has no good first issues available.
- Several recent bug reports have received no maintainer response.

Absolute popularity should not directly determine a project's health score. A small, well-maintained
repository can be healthier than a large, neglected one.

## 8. Security and maintenance

Perform basic repository-level security and maintenance checks.

Potential checks:

- SECURITY.md.
- Security vulnerability reporting instructions.
- Dependency update automation.
- Branch protection where appropriate.
- CI workflows.
- Automated tests.
- Dependency lockfiles where applicable.
- Secret scanning availability.
- Repository licensing.
- Evidence of ongoing maintenance.
- Supported version information.

Investigate whether existing open-source tools such as OpenSSF Scorecard can be reused rather than rebuilding
equivalent functionality.

This is not intended to be a comprehensive application security scanner.

## 9. Release management

Potential checks:

- GitHub releases.
- Release notes.
- CHANGELOG.md.
- Semantic versioning where appropriate.
- Automated release workflows.
- Links to published packages.
- Installation instructions referencing supported releases.
- Time since the latest release.

Some repositories are continuously deployed applications or documentation projects that do not need
traditional versioned releases.

# Actionable recommendations

This is one of the most important features of the product. Do not present developers with a score and leave
them to work out what to do.

Every recommendation should contain:

- Title.
- Category.
- Explanation.
- Evidence supporting the recommendation.
- Why the improvement matters.
- Impact rating.
- Estimated effort.
- Potential score improvement.
- Suggested implementation.
- Relevant documentation.
- Whether it can be delegated to an Orca coding agent.

Example:

**Add a good first issue label**

- Category: Contributor experience.
- Impact: High.
- Effort: Low.
- Potential improvement: +3 points.
- Evidence: No good first issue label was found.
- Reason: New contributors need an accessible way to identify suitable tasks.
- Suggested action: Create the label and identify appropriate beginner-friendly issues.

Recommendations should be presented in priority order, with high-impact, low-effort improvements first.

Users should be able to:

- Filter by category.
- Filter by impact.
- Filter by effort.
- View quick wins.
- Mark recommendations as intentionally ignored.
- Give a reason for an exception.
- Re-run individual checks.
- Re-run the entire audit.
- Copy recommendations.
- Export recommendations as Markdown.

# Orca agent integration

The plugin should take advantage of Orca's coding agents rather than being another static dashboard.

Where the Orca plugin API supports it, allow users to:

- Send a recommendation to an existing coding agent.
- Create a structured implementation prompt.
- Start a new agent session for a selected improvement.
- Group related recommendations into a single task.
- Review the resulting repository changes.
- Re-run the health audit after implementation.
- Compare the before-and-after health scores.

Example workflow:

1. Open a repository in Orca.
2. Open the Open Source Health panel.
3. Receive a health score of 72/100.
4. Discover five high-impact, low-effort improvements.
5. Select a recommendation to improve the README.
6. Delegate the task to a coding agent.
7. Review and approve the changes.
8. Re-run the audit.
9. See the health score improve to 78/100.
10. Unlock an achievement.

If direct agent delegation is not supported, provide a copyable implementation prompt as a fallback.

GitHub configuration changes should require explicit approval and should not be performed automatically using
the plugin's default read-only credentials.

# Gamification

Gamification should encourage meaningful improvements, not repetitive or artificial activity.

## Health levels

| Score  | Level           |
| ------ | --------------- |
| 0–39   | Getting Started |
| 40–59  | Growing         |
| 60–74  | Established     |
| 75–89  | Thriving        |
| 90–100 | Exemplary       |

These level names and thresholds are provisional.

## Achievement examples

- **First Steps:** Complete your first repository audit.
- **Documentation Hero:** Pass every applicable documentation check.
- **Contributor Friendly:** Pass every applicable contributor experience check.
- **Community Builder:** Establish appropriate contribution and community resources.
- **Security Conscious:** Pass every applicable repository security check.
- **Release Captain:** Establish a documented release process.
- **Quick Win:** Complete your first high-impact, low-effort improvement.
- **Level Up:** Improve a repository's health level.
- **Double Digits:** Improve a repository's score by 10 points.
- **Open Source Champion:** Reach a health score of 90 or above with sufficient audit coverage.
- **Portfolio Maintainer:** Audit five different repositories.

Consider hidden achievements that reward genuinely beneficial maintainer behaviour.

## Compete against yourself

Allow developers to compare:

- Current health score against previous audits.
- Current month against previous month.
- Category improvements.
- Completed recommendations.
- Community response time improvements.
- Contributor experience improvements.

Historical comparisons must distinguish real repository improvements from changes to the scoring rules.

No global competitive leaderboards in the MVP. The primary goal is helping maintainers improve their own
projects.

# Shareable reports

Let users share their repository improvements publicly without an external account.

Potential formats:

- Markdown health report.
- JSON report.
- PNG or SVG share card.
- Before-and-after improvement card.
- Achievement badge.
- GitHub README badge, initially as a locally generated static asset.

Example share card:

> **My Open Source Health Report** — StackDash
>
> - Health score: 92/100
> - Previous score: 74/100
> - Improvement: +18 points
> - Documentation: 100%
> - Contributor experience: 95%
> - Discoverability: 90%
>
> Achievement unlocked: Open Source Champion. Generated by Open Source Health.

Share cards should contain only public or explicitly approved information. Never include private repository
details, credentials or sensitive findings without explicit consent.

# User interface

The plugin should feel native to Orca.

Suggested views:

- **Overview:** repository name and visibility, overall health score, health level, previous score and
  improvement, category breakdown, audit coverage, last audit timestamp, top three recommended improvements.
- **Recommendations:** prioritised list of improvements, impact and effort indicators, category filters, quick
  wins filter, evidence and explanation, agent delegation or prompt-copy action.
- **Community:** issues awaiting responses, pull requests awaiting review, first-time contributors, community
  health metrics.
- **History:** health score over time, category score trends, previous audit reports, completed improvements.
- **Achievements:** unlocked achievements, locked achievements, progress towards milestones, shareable
  achievement cards.
- **Settings:** GitHub authentication, repository preferences, ignored checks, project-specific exceptions,
  audit frequency, local data management, export settings.

Keep the interface clean, compact and developer-focused. Support light and dark themes.

# Technical architecture

TypeScript is the implementation language. Separate the core auditing engine from the Orca-specific interface.

## Core

- Check definitions.
- Check execution.
- Evidence collection interfaces.
- Scoring.
- Recommendation generation.
- Impact and effort classifications.
- Achievement rules.
- Report generation interfaces.

The core must not depend on Orca.

## GitHub integration

- GitHub API requests.
- Repository metadata.
- Community health files.
- Issues and pull requests.
- Contributor information.
- Repository configuration.
- Authentication integration.
- Rate limit handling.
- Pagination.
- Caching.

## Report

- Markdown reports.
- JSON reports.
- SVG or PNG share cards.
- Before-and-after reports.

## Orca plugin

- Repository and worktree detection.
- Plugin lifecycle.
- Dashboard interface.
- Local persistent storage.
- User settings.
- Audit history.
- Agent delegation.
- Displaying recommendations.

## Future portability

The engine should be reusable later in a standalone CLI, a GitHub Action, a VS Code extension, a standalone web
application and other developer tools. These are not MVP requirements.

# Health check system

A modular rule-based system. Every check has:

- Unique identifier.
- Rule version.
- Name.
- Description.
- Category.
- Applicability criteria.
- Weight.
- Impact.
- Estimated effort.
- Required data.
- Evaluation logic.
- Recommendation.
- Documentation references.

Check statuses: passed, failed, warning, not applicable, not verified, ignored, error.

Distinguish a check that failed from one that could not be completed because of missing permissions, rate
limits or unavailable data.

The health score is calculated only from applicable, successfully evaluated checks. Audit coverage is shown
separately so incomplete audits do not look misleadingly healthy.

Checks should be easy for external contributors to write.

# Authentication and security

- Support unauthenticated public repository audits where practical.
- Prefer existing GitHub CLI authentication where technically supported and appropriate.
- Request the minimum required permissions; read-only by default.
- Support private repositories only after explicit authentication.
- Never request unnecessary repository write permissions.
- Never store credentials in plain text; use Orca's secure credential storage.
- Never transmit repository contents to an external service without consent.
- Never include credentials in logs or exported reports.
- Keep audit history locally.
- Respect GitHub API rate limits and cache API responses responsibly.
- Treat repository content as untrusted input, particularly when generating prompts for coding agents.
- Do not execute instructions found inside README files, issues or other repository content.

No external analytics or telemetry by default.

# Development roadmap

## Phase 1 — MVP

- Orca plugin scaffolding.
- Automatic GitHub repository detection.
- Local repository file analysis.
- Basic GitHub API integration.
- About 15–25 deterministic health checks.
- Overall health score and category breakdown.
- Prioritised recommendations with impact and effort ratings.
- Quick wins view.
- Manual audit refresh.
- Copyable agent implementation prompts.
- Markdown report export.
- Basic error and rate limit handling.
- Automated tests.
- Open-source documentation.

The MVP must be useful without an external backend or paid service.

## Phase 2 — Deeper Orca integration

- Direct agent delegation where supported.
- Worktree-aware analysis.
- Before-and-after score comparison.
- Local audit history.
- Configurable checks and exceptions.
- Improved repository configuration checks.
- Private repository support.
- Expanded community analysis.
- Additional security checks.

## Phase 3 — Gamification and sharing

- Health levels.
- Achievements.
- Personal improvement milestones.
- Shareable SVG or PNG cards.
- Static README badges.
- Historical comparisons.
- Repository improvement summaries.

## Phase 4 — Wider open-source ecosystem

- Multiple repository dashboard.
- Organisation-level repository overview.
- Standalone CLI.
- GitHub Action.
- Custom rule definitions.
- Community-contributed rule packs.
- Integration with established open-source auditing tools.

All phases are free, open-source functionality.

# Non-goals

Payments, subscriptions, premium features, hosted SaaS, mandatory user accounts, cloud databases, paid AI APIs,
organisation billing, a consulting marketplace, artificial star acquisition, global leaderboards, full
application security scanning, automatic repository changes without approval, and support for other Git
providers before the GitHub implementation is proven.

Avoid overengineering the MVP.

# Success metrics

Orca plugin installations where public, GitHub stars as one adoption signal among others, external
contributors, community-contributed checks, user feedback, repeat usage, recommendations users report
completing, improvements in repository health, publicly shared reports and evidence of better contributor
experience. None of these may require mandatory telemetry.

# Open source strategy

This repository should demonstrate the practices the plugin recommends: an excellent README, screenshots,
clear installation instructions, contributor and architecture documentation, issue and pull request templates,
good first issues, automated tests, CI, a security policy, a code of conduct, a clear roadmap and an
OSI-approved licence. Use the plugin to audit its own repository once it works.

---

# Appendix A — Orca platform constraints (verified 2026-12-02)

Checked against `plugin-authoring.md`, `plugin-manifest.md`, `plugin-host-api.md` and
`plugin-declarative-ui.md` on `stablyai/orca@main`, with Orca 1.4.282 installed locally.

1. **Execution profile.** Network access, git and file reads need a Node worker, so the plugin is
   `trusted-worker`. The user approves it once on install, and again only when an update adds a
   capability, panel, command or event.
2. **Panel frames have no network.** An HTML panel runs in an isolated `orca-plugin-frame://` origin with
   `connect-src` closed. Every GitHub request and every file read happens in the worker. The panel talks to the
   worker only through `plugin.request` (JSON input up to 64 KiB, answer up to 1 MiB, default 30 s timeout,
   120 s maximum) and `orca.panels.post` pushes (256 KiB each, at most 200 per 10 s).
3. **No build step, no runtime dependencies.** Orca transpiles `.ts`/`.tsx` panel entries and `.ts` worker
   mains on load. Catalog installs copy the repository at a pinned commit, so `node_modules` is never shipped:
   runtime code may import only relative files and `node:` built-ins. A frame that uses JSX must ship its own
   runtime as relative files. Limits: 2,000 files and 50 MiB per plugin, 1 MiB per transpiled file, 10 MiB per
   panel entry. Manifest paths may not contain `..`.
4. **Worker environment.** Tokens in Orca's environment (such as `GH_TOKEN`) are withheld. `PATH` and `HOME`
   are kept, so the worker can run `git` and `gh auth token`. `GIT_TERMINAL_PROMPT=0` is set. The worker may be
   stopped when idle; anything it must keep goes to `storage`.
5. **Agent delegation is available now.**
   - `agent.launch` (`agent:launch`) starts an agent CLI in a new terminal of a workspace with a prompt.
   - `workspace.create` (`workspace:create`, plus `agent:launch` when it starts an agent) creates a branch and
     worktree and can start an agent there.
   - `agents.list` and `agent.status.changed` (`agent:read`) let the plugin notice when the agent is done and
     offer a re-audit.
   - `terminal.sendText` (`terminal:send`) can type into an existing agent's terminal.
6. **Workspace detection.** `workspace.readContext` gives the focused workspace's id and branch, but not its
   path. `workspace.list` (worker only) gives `path`, `branch`, `projectId` and `hostId`. The worker matches the
   focused id to a row and reads the files at that path. Workspaces whose `hostId` is not `local` (SSH, WSL)
   are not on the desktop's disk. For those, local file checks are reported as not verified.
7. **Storage and secrets.** `storage:own` gives private JSON storage shared by the worker and panel.
   `secrets:own` gives an encrypted store, backed by the OS keyring where `secrets.protection` reports
   `os-keyring`. `settings:own` shows declared settings in Orca's Settings.
8. **Gesture-gated calls.** `shell.openExternal` and `files.saveAs` need a click in the frame and work only in
   the desktop app. Markdown export uses `files.saveAs`. Copying uses the frame's clipboard and needs a
   fallback, because the clipboard may be blocked in the frame.
9. **Theme.** An HTML frame gets Orca's colours as `--orca-*` CSS variables and a `light`/`dark` class on
   `<html>`, both updated live. The plugin's design system must build on these variables so it looks native.
10. **Testing.** `orca plugin test` runs `*.test.ts(x)` with `node:test` or the plugin's own vitest. `orca/testing`
    has `mountWorker` and `mockHost` for the worker. `orca plugin check` validates the plugin and
    `orca plugin shot` captures a panel as PNG. These commands need Orca installed, so CI on Linux runs
    typecheck, lint and the engine's unit tests in plain Node. The Orca-specific checks run locally before
    release.
11. **Publishing.** The publisher comes from the repository owner (`eddiejaoude.oss-health`), so the manifest
    leaves out `publisher` and needs `engines.orca >=1.4.246`. Listing needs a tagged release and the
    `orca-plugin` repository topic.

# Appendix B — Decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                                                   | Why                                                                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **Single plugin at the repository root.** `src/core` (engine, checks, scoring), `src/github` (API client and collector), `src/local` (git and file evidence), `src/report` (Markdown, JSON, prompts) and `src/plugin` (worker and panel). `core`, `github`, `local` and `report` never import Orca; lint enforces it. Packages split out when a CLI or Action exists. | Orca installs one folder with no build. A monorepo would need a bundler and committed build output, with no consumer to justify it yet.                                      |
| D2  | **HTML panel, TSX, vendored Preact** (ESM, about 10 KB, MIT) as relative files, plus our own small design system on `--orca-*` tokens.                                                                                                                                                                                                                         | The visual bar (Apple and Vercel quality) needs custom layout, an SVG score ring and charts, which the components UI cannot draw.                                         |
| D3  | **Zero runtime dependencies.** `fetch`, `node:child_process` and `node:fs` only. Dev dependencies (TypeScript, test runner, linter) are fine.                                                                                                                                                                                                                       | Appendix A.3.                                                                                                                                                             |
| D4  | **Authentication order:** a PAT the user saved in `secrets:own`, then `gh auth token`, then unauthenticated (public repositories only, 60 requests an hour). Auth is only ever read; the plugin never asks for write scopes.                                                                                                                                 | No mandatory account; reuses the gh login most maintainers already have.                                                                                                  |
| D5  | **Direct agent delegation moves into the MVP** (`agent.launch`; optionally a new worktree with `workspace.create`), with copy-prompt as the fallback.                                                                                                                                                                                                        | The API exists (Appendix A.5), and delegation is the product's main difference from a static dashboard.                                                                   |
| D6  | **OpenSSF Scorecard is not a runtime dependency in the MVP.** Its security checks overlap only partly, and it needs a Go binary or its hosted API. Our security checks cite the matching Scorecard check in their documentation links, and Phase 4 can import Scorecard results.                                                                                 | Zero dependencies (D3) and local-first.                                                                                                                                   |
| D7  | **GitHub's community profile endpoint** (`GET /repos/{owner}/{repo}/community/profile`) is the source for community health files, including inherited organisation `.github` files. Local files from the worktree are used to tell committed content from uncommitted changes.                                                                                  | Reuse what GitHub already computes.                                                                                                                                       |
| D8  | **PR workflow.** Every change goes through an issue and a pull request into `main`. Each PR is reviewed and merged with squash only when CI is green and every review finding is fixed or answered.                                                                                                                                                       | The repository will be made public and should show the process it recommends.                                                                                             |
