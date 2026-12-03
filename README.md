# Open Source Health

Open Source Health is a free [Orca](https://orca.dev) plugin for maintainers who want to make their GitHub
repositories easier to discover, use and contribute to. It runs 23 checks and tells you what to fix first,
what the evidence was, and how much the change could help.

[![Open Source Health in dark mode, auditing the example Northstar Toolkit repository](assets/dark.png)](assets/dark.png)
[Light mode screenshot](assets/light.png) · [Project roadmap](docs/project-brief.md) · [Report an issue](https://github.com/eddiejaoude/orca-plugin-oss-health/issues/new/choose)

## Installation

Requires Orca 1.4.260 or later. Run:

```sh
orca plugin install eddiejaoude/orca-plugin-oss-health
```

Orca shows the requested permissions and prints a command to approve the exact plugin version. While this
repository is private, Orca's host needs Git authentication with read access to clone it. If you already
have a checkout, run `orca plugin dev load .` from its root instead. Neither installation method needs
Node.js or a build step.

## Quick start

1. Open a GitHub repository in Orca, then open **Open Source Health** in the right sidebar.
2. Look at **Health by category** and **Next steps**. Choose **Quick wins** to find high-impact, low-effort fixes. Expand
   any recommendation to see its evidence and instructions.
3. For a file change, copy the implementation prompt or review it before starting a coding agent. Review
   the agent's edits, then choose **Re-audit**. For GitHub settings changes, the plugin opens the relevant
   page; you decide whether to change anything.
4. Choose **Export Markdown** to save a report. Private or internal repositories, and reports whose
   repository visibility could not be verified, require confirmation before export.

## How the score works

The score measures verified project practices, not popularity, code quality or security certification.
Checks that don't apply are excluded. Unverified checks don't count against you, but lower coverage.
With at least eight scored checks, 60% coverage shows a partial score and 90% also shows a health level.
A verified missing licence or README can cap the score. Open **All checks** to see what was measured
and where the evidence came from. Uncommitted improvements in the current worktree are marked separately.
See the [scoring rules](docs/mvp-spec.md#5-scoring) for details.

## Privacy and GitHub access

Public GitHub repositories need no sign-in. Anonymous audits share GitHub's 60-requests-per-hour limit.
To audit private metadata or raise the limit, open **GitHub settings**. Use a fine-grained token with
read-only **Metadata**, **Contents** and **Issues** for the repositories you choose, or opt into your
existing GitHub CLI login. Settings detects `gh` automatically without checking or reading its login.
The plugin sends only `GET` requests to `api.github.com`, even if the CLI token can write.

GitHub tokens are never included in reports or prompts. Source files inspected in the worktree stay
local. There is no hosted backend, analytics or telemetry. If you choose to launch a coding agent,
Orca sends the prompt you approved to that agent; this is separate from the audit.

## Development and contributions

See [Contributing](CONTRIBUTING.md) for Node and pnpm setup, [the architecture](docs/architecture.md) for
the Orca-independent auditing engine, or [Adding a check](docs/adding-a-check.md) for a first contribution.
Report vulnerabilities using the [security policy](SECURITY.md).

## Licence

[MIT](LICENSE). The [Orca typings and manifest schema](types/orca) are from
[Orca 1.4.282](https://github.com/stablyai/orca/tree/v1.4.282) and carry the
[upstream MIT notice](types/orca/LICENSE).
