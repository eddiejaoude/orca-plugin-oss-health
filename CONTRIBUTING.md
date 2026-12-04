# Contributing to Open Source Health

Thanks for helping. New contributors are welcome, and you don't need write access to this repository:
every change comes in as a pull request from your own fork.

- **Questions** go in [Discussions → Q&A](https://github.com/eddiejaoude/orca-plugin-oss-health/discussions/categories/q-a),
  not bug reports. [Getting help](SUPPORT.md) lists every route.
- **A maintainer replies** to every issue and to a first-time contributor's pull request within 5 working
  days. [Governance](GOVERNANCE.md) says what else you can expect and how decisions are made.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Your first contribution

1. Pick an issue labelled
   [`good first issue`](https://github.com/eddiejaoude/orca-plugin-oss-health/labels/good%20first%20issue).
   Adding a health check is the most common one ([guide](docs/adding-a-check.md)), but there is always at
   least one that is not.
2. Claim it by commenting on the issue that you'd like to work on it. A maintainer assigns it to you.
   If an issue has had no update from its assignee for 14 days, you can ask to take it over.
3. Open a [draft pull request](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/proposing-changes-to-your-work-with-pull-requests/about-pull-requests#draft-pull-requests)
   as early as you like. Drafts are welcome; ask questions on it.

The branch, commit and title conventions under [making a change](#making-a-change) are what we aim for,
but don't let them stop you. On a first contribution, any branch name on your fork is fine, and the
maintainer fixes the pull request title and the commit message when squash-merging.

AI-assisted contributions are welcome when you say so: name the tool in the pull request and what it did.
You are responsible for the change, so read it, run it and be ready to explain it in review.
[AGENTS.md](AGENTS.md) has the house rules that coding agents follow.

## Prerequisites

- [Node.js](https://nodejs.org) 24 or newer. To use the version pinned in `.nvmrc`, run `nvm install` and
  `nvm use` from the checkout.
- [Corepack](https://github.com/nodejs/corepack#how-to-install), to run the pnpm version pinned in
  `package.json`. Node.js 25 and newer don't bundle Corepack. If `corepack --version` fails, run
  `npm install --global corepack` with your chosen Node version active.
- [Orca](https://orca.dev) 1.4.260 or newer, to run the plugin. The engine's tests don't need it.

## Set up

[Fork the repository](https://github.com/eddiejaoude/orca-plugin-oss-health/fork) on GitHub, then clone
your fork, replacing `YOUR-USERNAME` with your GitHub username:

```sh
git clone https://github.com/YOUR-USERNAME/orca-plugin-oss-health.git
cd orca-plugin-oss-health
git remote add upstream https://github.com/eddiejaoude/orca-plugin-oss-health.git
corepack enable
pnpm install
```

With the [GitHub CLI](https://cli.github.com), one command forks, clones and adds the `upstream` remote,
replacing the `git clone` and `git remote add` steps. You still need to change into the folder:

```sh
gh repo fork eddiejaoude/orca-plugin-oss-health --clone
cd orca-plugin-oss-health
corepack enable
pnpm install
```

To update your fork later, run `git pull upstream main`.

`pnpm install` also installs a pre-push hook that runs the same checks as CI.

## Run the plugin in Orca

```sh
orca plugin dev watch .
```

This loads the folder as a development plugin, prints its logs and reloads it on every save. The first load
asks you to approve the plugin's access. Open the **Open Source Health** panel in Orca's right sidebar.

To see the panel without switching windows:

```sh
orca plugin open local.oss-health --panel health
orca plugin shot local.oss-health --theme dark
```

## Checks

| Command                   | What it does                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------- |
| `pnpm run check`          | Pre-push checks: typecheck, lint, boundaries, vendor and manifest checks, unit tests    |
| `pnpm run test`           | Unit tests (`node --test`)                                                              |
| `pnpm run format`         | Format and fix lint issues with Biome                                                   |
| `pnpm run boundaries`     | Checks the layer rules in AGENTS.md: no Orca in the engine, no packages at runtime      |
| `pnpm run vendor:check`   | Checks `src/ui/vendor` matches the pinned Preact (`pnpm run vendor:preact` rewrites it) |
| `pnpm run manifest:check` | Validates `orca-plugin.json` against Orca's schema in `types/orca`                      |
| `pnpm run orca:validate`  | Validates the manifest the way Orca loads it (needs Orca)                               |
| `pnpm run orca:test`      | Exercises the worker in Orca's host harness (needs Orca)                                 |

GitHub's `check` job also runs the real worker harness via `orca-ide plugin test .` from a pinned Orca
Linux release. The pre-push hook and plain `node --test` do not run the worker integration tests.
Record the passing workflow and Orca version for the release candidate before tagging.

## Making a change

1. Find or open an issue first, so we can agree on the approach before you write code. A trivial fix, such as
   a typo or a dependency bump, can skip the issue.
2. Create a branch on your fork: `feat/<issue>-short-name`, `fix/<issue>-short-name` or
   `docs/<issue>-short-name`.
3. Commit with [Conventional Commits](https://www.conventionalcommits.org) (`feat(checks): add CHANGELOG check`).
4. Push to your fork and open a pull request into `main` that says `Closes #<issue>`. Fill in the template.
5. Every pull request is reviewed and squash-merged once CI passes.

Read [the architecture](docs/architecture.md) before larger changes. The short version: `src/core`, `src/github`,
`src/local` and `src/report` are the engine and never depend on Orca; `src/plugin` and `src/ui` are the Orca
plugin.

## Recognition

Every contribution that shaped a release is credited in that release's notes, not only code: bug reports,
check proposals, reviews, documentation, triage and answers in Discussions count too. If we missed you,
say so on the release or in an issue and we'll fix it.
