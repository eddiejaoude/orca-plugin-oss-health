# Open Source Health

[![CI](https://github.com/eddiejaoude/orca-plugin-oss-health/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/eddiejaoude/orca-plugin-oss-health/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/eddiejaoude/orca-plugin-oss-health?include_prereleases)](https://github.com/eddiejaoude/orca-plugin-oss-health/releases)
[![Licence: MIT](https://img.shields.io/github/license/eddiejaoude/orca-plugin-oss-health)](LICENSE)
[![Good first issues](https://img.shields.io/github/issues/eddiejaoude/orca-plugin-oss-health/good%20first%20issue)](https://github.com/eddiejaoude/orca-plugin-oss-health/labels/good%20first%20issue)

Open Source Health is a free [Orca](https://orca.dev) plugin for maintainers who want to make their GitHub
repositories easier to discover, use and contribute to. It runs 25 checks and tells you what to fix first,
what the evidence was, and how much the change could help. If you maintain a project on GitHub and want
more people to find it, use it and contribute to it, it is for you.

Built by [Eddie Jaoude](https://github.com/eddiejaoude).

[![Open Source Health in dark mode, auditing the example Northstar Toolkit repository](assets/dark.png)](assets/dark.png)
[Light mode screenshot](assets/light.png) · [Roadmap](docs/roadmap.md) · [Get help](SUPPORT.md) · [Report an issue](https://github.com/eddiejaoude/orca-plugin-oss-health/issues/new/choose)

## Installation

Requires Orca desktop 1.4.260 or later. Run:

```sh
orca plugin install eddiejaoude/orca-plugin-oss-health
```

Orca shows the requested permissions and prints a command to approve the exact plugin version. For a
private repository, Orca's host needs Git authentication with read access to clone it. If you already
have a checkout, run `orca plugin dev load .` from its root instead. Neither installation method needs
Node.js or a build step.

Orca updates the plugin to each new release. To update now, run
`orca plugin update eddiejaoude.oss-health`. A release that asks for new permissions waits until you
approve it.

## Quick start

1. Open a GitHub repository in Orca, then open **Open Source Health** in the right sidebar.
2. Look at **Health by category** and **Next steps**. Choose **Quick wins** to find high-impact, low-effort fixes. Expand
   any recommendation to see its evidence and instructions.
3. For a file change, choose **Hand to agent** to review the implementation prompt, then copy it or start a
   coding agent. Tick related file changes to hand them over in one prompt, and choose whether the agent
   works in this workspace or in a new worktree on its own branch. Review the agent's edits, then choose
   **Re-audit**. For GitHub settings changes, the plugin opens the relevant page; you decide whether to
   change anything.
4. Choose **Export Markdown** to save a report. The panel asks you to confirm before opening the save
   dialog if the report is private, internal or not verified as public. Review the report before sharing
   it: it can include repository details and exclusion notes.

## Repository selection and supported workspaces

The plugin uses `github.com`. GitHub Enterprise Server and `ghe.com` are not supported. Local Git
repositories without a supported GitHub remote can still be checked locally.

To override the detected repository for this workspace, open **GitHub settings** (or **Settings** when
there is no GitHub target) at the bottom of the panel. Under **Repository target**, enter `owner/name`
and choose **Save target**. Choose **Use detected target** to remove the override.

For a detected fork, choose **Audit this fork** or **Audit the parent**. The choice is remembered for
that fork. Auditing the parent, or overriding a detected repository with a different one, uses the
target's GitHub default-branch file listing instead of the local worktree. **Start agent** is disabled,
in this workspace or a new worktree, because the agent would edit the current project, not the audit
target. Use **Copy prompt** to take the prompt to a workspace for that repository.

SSH and remote runtime workspaces require an `owner/name` target before you can audit. The plugin
uses the GitHub default-branch file listing, not the remote working files. It can see whether a README
exists, but the listing cannot verify its installation or usage instructions.

## Audit and coding-agent settings

Open **Orca Settings → Plugins → Open Source Health** to choose the **Coding agent** or turn off
**Audit automatically**. By default, the plugin audits when you open the panel without a matching
audit from the last 10 minutes, switch workspace with the panel open or change the audit target.
With automatic auditing off, choose **Re-audit** in the panel whenever you want to refresh. A manual
re-audit refreshes local evidence where available and may still reuse cached GitHub evidence.

Turn on **Show OpenSSF Scorecard** to see [OpenSSF Scorecard](https://scorecard.dev) results for a public
repository beside the score: Scorecard's overall score, each check's score and reason, the date of
Scorecard's run and when the plugin read it. They are never part of the score or the recommendations. It
is off by default.

## How the score works

The score measures verified project practices, not popularity, code quality or security certification.
Checks that don't apply are excluded. Unverified checks don't count against you, but lower coverage.
With at least eight scored checks, 60% coverage shows a partial score and 90% also shows a health level.
A verified missing licence or README can cap the score. Open **All checks** to see what was measured
and where the evidence came from. Uncommitted improvements in the current worktree are marked separately.
See the [scoring rules](docs/mvp-spec.md#5-scoring) for details.

### Exclude or restore a check

Expand a non-critical recommendation under **Next steps**, choose **Exclude…**, then select a reason
and add a note explaining the decision. Exclusions are saved for the audited repository (or the
workspace for a local-only audit). Critical checks cannot be excluded. To undo an exclusion, expand
the check under **All checks** and choose **Restore check**.

Excluded checks no longer contribute points or weight to the score. Excluding a check does not change
coverage: the original evidence still determines whether it was verified. The panel shows the
excluded share of applicable check weight separately.

## Privacy and GitHub access

Public GitHub repositories need no sign-in. Anonymous audits share GitHub's 60-requests-per-hour limit.
To audit private metadata or raise the limit, open **GitHub settings**. Use a fine-grained token with
read-only **Metadata**, **Contents** and **Issues** for the repositories you choose (read-only
**Administration** is optional: it is only needed to check classic branch protection under **Repository
settings**; read-only **Pull requests** is optional too: on a private repository, response times and pull
request closure under **Community engagement** need it, and show as not verified without it), or opt into
your existing GitHub CLI login. Settings detects `gh` automatically without
checking or reading its login.
The plugin contacts only two hosts, `api.github.com` and `api.securityscorecards.dev`, and sends them only
`GET` requests, even if the CLI token can write.

`api.securityscorecards.dev` is contacted only while **Show OpenSSF Scorecard** is on, and only for a
repository that GitHub's answer during this audit (not a cached one) confirmed is public. The plugin then
sends one `GET` there with nothing but the repository's owner and name in the path, and no token, cookie or
other credential. It keeps the answer for a day (10 minutes when you choose **Re-audit**). While the setting
is off, or for a repository GitHub has not confirmed is public, nothing is sent there.

If your credential has admin rights on the repository, the panel also shows **Repository settings**:
branch protection, secret scanning, Dependabot security updates, merge settings and unused features. They
are not part of the score, so the score is the same with any credential.

With a credential, **Community engagement** also shows four
[CHAOSS Starter Project Health](https://chaoss.community/kb/metrics-model-starter-project-health/) metrics:
time to first response and pull request closure over the last 90 days, and release frequency and the
contributor absence factor (how few people made half of the commits) over the last 12 months. A response is
a comment or review; reviews are read for the 10 most recently opened pull requests, and the panel says so
when more were opened. Draft pull requests never count as waiting. Bots and well-known automation accounts
(coverage, CLA and CI services) are left out, from a fixed list, so automation that isn't on it counts as a
person. Only counts, durations and ratios are shown, never names or titles. They use at most 22 more
requests per audit, are read after the score is shown and are never part of the score. Without a
credential the panel says they need GitHub access.

GitHub tokens are never included in reports or prompts. Source files inspected in the worktree stay
local. There is no hosted backend, analytics or telemetry. If you choose to launch a coding agent,
Orca sends the prompt you approved to that agent; this is separate from the audit. Starting it in a
new worktree asks Orca to create a branch and worktree in your project, which is why the plugin
requests Orca's permission to create workspaces. Orca runs your project's setup script in that
worktree under its own setup settings, as for any new workspace.

### Troubleshoot GitHub evidence

- **Cached evidence or rate limits:** The panel footer shows cache age and, when available, the
  remaining request budget and its reset time. Anonymous requests normally reuse evidence for
  10 minutes. The plugin can reuse older evidence when the budget is short or GitHub is unreachable.
  If a limit is reached, wait until the reset time if shown, then choose **Re-audit**. A token can raise
  the limit but does not guarantee fresh evidence.
- **Not verified is not failed:** A check with unavailable evidence lowers coverage. It does not count
  as a failed practice. A 404 can mean the repository or resource is private or the name is wrong.
  If GitHub denies access (403), check whether the request was rate-limited or the credential has
  access to the right repositories and permissions. If GitHub reports SAML SSO, authorise the
  credential for the organisation.
- **Saved token or GitHub CLI:** If Orca's OS keyring is unavailable, the plugin cannot save a token.
  You can opt into **Use my GitHub CLI login** if `gh` is available on the Orca host. A saved token takes
  precedence, and the plugin does not fall back to another credential when access is refused. Choose
  **Disconnect token** to remove the saved token, or untick **Use my GitHub CLI login** to stop using
  that login. To return to anonymous access, turn off both. Neither credential guarantees access to
  every piece of evidence; public defaults from an owner's `.github` repository are always checked
  anonymously.

## Development and contributions

New contributors are welcome, with no write access needed: start with [Contributing](CONTRIBUTING.md),
which covers forking, setup and how to claim a good first issue. [Adding a check](docs/adding-a-check.md)
walks through the most common first contribution, and [the architecture](docs/architecture.md) explains the
Orca-independent auditing engine. Ask questions as described in [Getting help](SUPPORT.md);
[Governance](GOVERNANCE.md) says what you can expect from maintainers. Report vulnerabilities using the
[security policy](SECURITY.md).

## Follow Eddie's work

Follow me on [GitHub](https://github.com/eddiejaoude) for open-source projects, and on
[X (Twitter)](https://twitter.com/eddiejaoude), [Substack](https://substack.com/@eddiejaoude),
[YouTube](https://www.youtube.com/eddiejaoude) and [LinkedIn](https://www.linkedin.com/in/eddiejaoude/)
to see what I’m building in public.

## Licence

[MIT](LICENSE). The [Orca typings and manifest schema](types/orca) are from
[Orca 1.4.282](https://github.com/stablyai/orca/tree/v1.4.282) and carry the
[upstream MIT notice](types/orca/LICENSE).
