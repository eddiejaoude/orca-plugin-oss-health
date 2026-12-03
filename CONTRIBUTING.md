# Contributing to Open Source Health

Thanks for helping. New contributors are welcome: issues labelled
[`good first issue`](https://github.com/eddiejaoude/orca-plugin-oss-health/labels/good%20first%20issue) are a
good place to start, and adding a health check is the easiest code contribution
([guide](docs/adding-a-check.md)).

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Prerequisites

- [Node.js](https://nodejs.org) 24 or newer. To use the version pinned in `.nvmrc`, run `nvm install` and
  `nvm use` from the checkout.
- [Corepack](https://github.com/nodejs/corepack#how-to-install), to run the pnpm version pinned in
  `package.json`. Node.js 25 and newer don't bundle Corepack. If `corepack --version` fails, run
  `npm install --global corepack` with your chosen Node version active.
- [Orca](https://orca.dev) 1.4.260 or newer, to run the plugin. The engine's tests don't need it.

## Set up

```sh
git clone git@github.com:eddiejaoude/orca-plugin-oss-health.git
cd orca-plugin-oss-health
corepack enable
pnpm install
```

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
2. Create a branch: `feat/<issue>-short-name`, `fix/<issue>-short-name` or `docs/<issue>-short-name`.
3. Commit with [Conventional Commits](https://www.conventionalcommits.org) (`feat(checks): add CHANGELOG check`).
4. Open a pull request that says `Closes #<issue>` and fill in the template.
5. Every pull request is reviewed and squash-merged once CI passes.

Read [the architecture](docs/architecture.md) before larger changes. The short version: `src/core`, `src/github`,
`src/local` and `src/report` are the engine and never depend on Orca; `src/plugin` and `src/ui` are the Orca
plugin.

## Recognition

Every contributor is credited in the release notes of the release that ships their work.
