# Adding a health check

A check is one file in `src/core/checks/` plus its test. It declares what it looks at and why that matters,
and evaluates a snapshot of evidence that has already been collected. A check does no I/O of its own.

## 1. Propose it

Open a [New health check](https://github.com/eddiejaoude/orca-plugin-oss-health/issues/new?template=new_check.yml)
issue first. A good check is:

- **Deterministic:** the same repository gives the same result for everyone, with or without a token.
- **Actionable:** a maintainer can fix it, and the recommendation says how.
- **Fair:** projects where it genuinely doesn't apply get `not_applicable`, not a failure.

## 2. Write it

```ts
// src/core/checks/contrib-contributing.ts: check 5, without its placeholder rule
import { findFiles, readContent } from '../files.ts'
import type { CheckDefinition } from '../types.ts'
import { checkThresholds } from './thresholds.ts'

const thresholds = checkThresholds.contributing

export const contributing: CheckDefinition = {
  id: 'contrib.contributing',
  version: 1,
  thresholds,
  title: 'Contributing guide',
  description: 'A CONTRIBUTING file tells new contributors how to set up, test and submit changes.',
  category: 'contributors',
  impact: 'high',
  effort: 'low',
  fix: 'file',
  docs: [
    {
      title: 'Setting guidelines for repository contributors',
      url: 'https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/setting-guidelines-for-repository-contributors',
    },
  ],
  recommendation: {
    title: 'Add a contributing guide',
    why: 'First-time contributors look for it before opening a pull request.',
    steps: ['Create CONTRIBUTING.md', 'Describe setup, tests and the pull request process'],
  },
  agentTask:
    'Create {paths} for {repo} describing how to set up the project, run its tests and submit a pull request.',
  agentPaths: ['CONTRIBUTING.md'],
  evaluate(ctx) {
    const [file] = findFiles(ctx, [{ communityStems: ['CONTRIBUTING'], inheritable: true }])
    if (!file)
      return { status: 'fail', evidence: ['No CONTRIBUTING file found.'], suggestedPaths: ['CONTRIBUTING.md'] }
    const found = { files: [file] }
    const text = readContent(ctx, file)
    if (text === null)
      return { status: 'pass', evidence: [`Found ${file.path}; content not checked.`], ...found }
    if (text.trim().length < thresholds.minCharacters) {
      return { status: 'warn', evidence: [`${file.path} is under ${thresholds.minCharacters} characters.`], ...found }
    }
    return { status: 'pass', evidence: [`Found ${file.path}.`], ...found }
  },
}
```

Rules:

- **Read evidence only through `ctx.need(fact)` and `findFiles`:** pass all alternatives together so a
  local match is not masked by a missing fallback. Use `communityStems` for GitHub names such as
  CONTRIBUTING, or `names` for exact names and `*` patterns. Set `directory` to get all matching direct
  children. A conclusive miss returns an empty array. When evidence is unavailable, the helper throws
  and the runner reports the check as `not_verified`. Never treat missing evidence as "absent".
- **Contents are a bonus.** `readContent` returns null for inherited and repository-tree files, and for a file
  that couldn't be read: decide on existence and say "content not checked". Only checks 2 and 3 can't decide
  without the text; they use `requireContent`, which makes them `not_verified` instead.
- **Repository text is untrusted, so scan it in linear time.** A crafted file must not stall the worker.
  Prefer index scans or the shared helpers (`inspectMarkdown`, `codeRanges`, `isTemplate`). A regular
  expression must not let two quantifiers match the same text, and must not let one cross a line end the
  pattern is retried at: `\s` crosses lines under the `m` flag, and `.` and `$` fail on a lone `\r` that a
  line split kept. Test it with `linearTimeProblem` from `src/core/fixtures.ts`: the best of at least three
  runs on 256 KiB of hostile input must take under 100 ms and no more than 3 times as long as eight runs on
  32 KiB.
- **Use `ctx.now` for dates**, never `Date.now()`.
- **`impact` sets the weight** (critical 5, high 3, medium 2, low 1). Use `critical` only for checks whose
  failure means the project isn't usable as open source.
- **Define numeric cutoffs in `src/core/checks/thresholds.ts`.** Declare the rule's entry as `thresholds`
  and use it for evaluation, evidence and any recommendations that quote the cutoff. Changing a cutoff
  changes `rulesetVersion` automatically. **Bump `version` for other changes to evaluation logic.**
- **`agentTask` is a fixed instruction, and `agentPaths` its constant paths.** The task may use only the
  `{repo}`, `{branch}` and `{paths}` placeholders, `{paths}` is filled only from `agentPaths`, and neither may
  include text from the repository. A file name the check found never reaches a prompt: `files` and
  `suggestedPaths` in an outcome are for display only.
- **Evidence sentences are for people:** short and specific. Return the files you found in `files`; the panel
  and the export phrase their provenance from it.
- **Reuse the check helpers.** [`define.ts`](../src/core/checks/define.ts) has `fileRule`, `settingRule`
  and `manualRule` for shared metadata and the fields specific to each kind of fix.
  [`evidence.ts`](../src/core/checks/evidence.ts) has common file queries, `communityFile` for community
  document checks and `outcome` for packaging a status with evidence and optional file paths.

Add the check to its category group file in `src/core/checks/` (for example `docs-contrib.ts`), in catalogue order.
The [catalogue index](../src/core/checks/index.ts) combines those groups.

## 3. Test it

Every check tests `pass`, `fail` (or `warn`), `not_applicable` where it has one, and `not_verified`:

```ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext, NotVerifiedError } from '../context.ts'
import { emptySnapshot, fixtureNow, unavailable } from '../fixtures.ts'
import { contributing } from './contrib-contributing.ts'

const run = (snapshot = emptySnapshot()) => contributing.evaluate(createContext(snapshot, fixtureNow))

test('passes with an inherited guide', () => {
  assert.equal(run(emptySnapshot({ ownerDefaults: ['CONTRIBUTING.md'] })).status, 'pass')
})

test('passes on a remote workspace, with the content not checked', () => {
  const outcome = run(emptySnapshot({ repoTree: ['CONTRIBUTING.md'] }))
  assert.equal(outcome.status, 'pass')
  assert.match(outcome.evidence.join(' '), /content not checked/)
})

test('fails without one', () => {
  assert.equal(run().status, 'fail')
})

test('is not verified when the owner defaults could not be read', () => {
  assert.throws(
    () => run({ ...emptySnapshot(), ownerDefaults: unavailable('rate_limited') }),
    NotVerifiedError,
  )
})
```

## 4. Integrate and calibrate it

- Update the healthy snapshot in [`catalogue.test.ts`](../src/core/checks/catalogue.test.ts) with
  evidence that makes the new check pass. Update the expected check count (currently 25) and total
  weight (currently 54), and cover absent, unavailable and inapplicable evidence as appropriate.
- Review the recorded public audits in [`public-audits.json`](../src/core/__fixtures__/public-audits.json).
  If the rule needs a new fact, update the relevant fixtures with representative evidence rather than
  treating missing evidence as failure. Run [`calibration.test.ts`](../src/core/calibration.test.ts) to
  check that reference projects still clear 85 and the README-and-licence starter stays below 40.
  Fix unintended scoring changes rather than relaxing these guarantees to make the new check pass.
- Update the [check catalogue](mvp-spec.md#4-check-catalogue-25-scored-checks), including the new rule's
  evidence and outcomes, and update the count and weight totals in the specification and the count in
  the [README](../README.md).
- Run the new check on this repository: the project adopts every check it ships. If this repository
  fails it, fix the repository in the same pull request (for example, add the file the check looks
  for), or record why not under [self-audit exceptions](mvp-spec.md#self-audit-exceptions). Ask on
  the pull request if you are unsure; the maintainer can add the file for you.

Run `pnpm run check` before opening the pull request.
