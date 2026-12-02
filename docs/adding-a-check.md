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
// src/core/checks/contrib-contributing.ts
import { findFile, provenance, readContent } from '../files.ts'
import type { CheckDefinition } from '../types.ts'

export const contributing: CheckDefinition = {
  id: 'contrib.contributing',
  version: 1,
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
  evaluate(ctx) {
    const file = findFile(ctx, ['CONTRIBUTING'], { inheritable: true })
    if (!file)
      return { status: 'fail', evidence: ['No CONTRIBUTING file found.'], paths: ['CONTRIBUTING.md'] }
    const text = readContent(ctx, file)
    if (text !== null && text.trim().length < 200) {
      return {
        status: 'warn',
        evidence: [`${file.path} is very short (${provenance(file)}).`],
        paths: [file.path],
      }
    }
    return { status: 'pass', evidence: [`${file.path}, ${provenance(file)}.`], paths: [file.path] }
  },
}
```

Rules:

- **Read evidence only through `ctx.need(fact)` and the helpers in `src/core/files.ts`.** When evidence is
  missing they throw, and the runner reports the check as `not_verified`. Never treat missing evidence as
  "absent".
- **Use `ctx.now` for dates**, never `Date.now()`.
- **`impact` sets the weight** (critical 5, high 3, medium 2, low 1). Use `critical` only for checks whose
  failure means the project isn't usable as open source.
- **Bump `version` whenever the logic or a threshold changes.** It feeds `rulesetVersion`, which keeps score
  history honest.
- **`agentTask` is a fixed instruction.** It may use only the `{repo}`, `{branch}` and `{paths}` placeholders,
  and must never include text from the repository.
- **Evidence sentences are for people.** Short, specific, and with provenance where it helps.

Add the check to its category group file in `src/core/checks/` (for example `docs-contrib.ts`), in catalogue order.

## 3. Test it

Every check tests `pass`, `fail` (or `warn`), `not_applicable` where it has one, and `not_verified`:

```ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext } from '../context.ts'
import { emptySnapshot, fixtureNow, unavailable } from '../fixtures.ts'
import { contributing } from './contrib-contributing.ts'

const run = (snapshot = emptySnapshot()) => contributing.evaluate(createContext(snapshot, fixtureNow))

test('passes with an inherited guide', () => {
  assert.equal(run(emptySnapshot({ ownerDefaults: ['CONTRIBUTING.md'] })).status, 'pass')
})

test('fails without one', () => {
  assert.equal(run().status, 'fail')
})

test('is not verified when the owner defaults could not be read', () => {
  assert.throws(() => run({ ...emptySnapshot(), ownerDefaults: unavailable('rate_limited') }))
})
```

Run `pnpm run test`, then `pnpm run check` before opening the pull request.
