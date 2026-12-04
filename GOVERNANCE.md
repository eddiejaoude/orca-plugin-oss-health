# Governance

Open Source Health has one maintainer today, [Eddie Jaoude](https://github.com/eddiejaoude), who is also
the code owner. This page says what you can expect from maintainers, how decisions are made and how
someone becomes a maintainer.

## What you can expect from maintainers

- **A human reply within 5 working days** to every new issue, every question in Discussions and every
  pull request from a first-time contributor. The reply may only say when we'll look properly, but it
  comes from a person. Vulnerability reports follow the [security policy](SECURITY.md).
- **Labels within the same 5 working days.** Every issue gets one type label (`bug`, `type: feature` or
  `type: chore`) and at least one area label (`area: checks`, `area: core`, `area: github`,
  `area: local`, `area: plugin`, `area: report`, `area: ui`, or `documentation`), so label filters find it.
- **Good first issues to start from.** At least three open
  [`good first issue`s](https://github.com/eddiejaoude/orca-plugin-oss-health/labels/good%20first%20issue),
  at least one of them not a new check. Each says what to change, where, and how to tell it is done,
  without reading other issues. A pull request that changes a file, function or API that a good first
  issue cites updates that issue too.
- **A lighter first contribution.** See [your first contribution](CONTRIBUTING.md#your-first-contribution):
  drafts and any branch name are welcome, and the maintainer fixes the title and commit message at merge.
- **A reason when the answer is no.** A pull request or proposal that won't be accepted is closed with the
  reason and, where possible, what would make a similar change acceptable.

If a reply is late, mention [@eddiejaoude](https://github.com/eddiejaoude) on the thread.

## How decisions are made

- Changes are agreed on their issue before work starts, then reviewed on the pull request. The reasons are
  written on GitHub, not decided in private.
- Product direction follows the [roadmap](docs/roadmap.md) and the principles in the
  [project brief](docs/project-brief.md#product-principles): free, local-first, no telemetry,
  deterministic checks and no vanity metrics.
- A change to those principles, to the [scoring rules](docs/mvp-spec.md#5-scoring) or to this page is
  proposed in an issue and stays open for comment for at least 5 working days before it is decided.
- With one maintainer, the maintainer decides and explains the decision on the issue. With more, maintainers
  decide by consensus; if they cannot agree, the project lead decides.

## Becoming a maintainer

Maintainers triage issues, review pull requests and merge them. Someone is invited when they have
contributed regularly for about three months (code, reviews, documentation, triage, check proposals and
answers in Discussions all count), review in line with [the review rules](AGENTS.md#review) and follow
the [Code of Conduct](CODE_OF_CONDUCT.md). You can also ask to be considered, in an issue or by email.

Existing maintainers agree by consensus. The change is a pull request that adds the person to the table
below and to [`CODEOWNERS`](.github/CODEOWNERS). A maintainer who steps back moves to an emeritus line
here, and their access is removed.

|Maintainer|GitHub|Role|
|---|---|---|
|Eddie Jaoude|[@eddiejaoude](https://github.com/eddiejaoude)|Project lead and code owner|

## Code of Conduct contacts

Report conduct concerns to eddie@jaoudestudios.com. If your report concerns the maintainer, or you get no
reply within 5 working days, report it to GitHub instead, using
[GitHub's abuse reporting](https://docs.github.com/en/communities/maintaining-your-safety-on-github/reporting-abuse-or-spam).

A second, independent contact will be named here when someone other than the maintainer takes on the role.
If you would be willing to act as one, say so by email.
