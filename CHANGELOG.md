# Changelog

## 0.2.0 — Preview

Orca asks you to approve this update once: it adds permission to create workspaces, for **New worktree**.

- Hand fixes to a coding agent in a new worktree on its own branch, or in this workspace. Tick related file changes to hand them over in one prompt.
- See your score over time, with category trends and completed recommendations, from up to 30 audits per workspace.
- Two new checks, 25 in total: a SUPPORT file, and a CITATION.cff file for projects whose README asks to be cited.
- **Community engagement** says whether the repository has a FUNDING file and which platforms it lists. With a GitHub credential it also shows four CHAOSS Starter Project Health metrics: time to first response, change request closure, release frequency and the contributor absence factor. None of them is part of the score.
- With admin rights, **Repository settings** shows branch protection, secret scanning, Dependabot security updates, merge settings and unused features, beside the score and never in it.
- Turn on **Show OpenSSF Scorecard** to see a public repository's OpenSSF Scorecard results beside the score. It is off by default. When it is on, the plugin sends `api.securityscorecards.dev` only the repository's owner and name, never a token.
- Checks read README and community files in linear time, so a crafted file can no longer stall an audit. GitHub Actions expressions (`${{ … }}`) and placeholders inside Markdown code no longer count as unfilled template text.
- Pass, warn and fail have their colours back in the score ring, category bars and checks.

Thanks to [@sigonya](https://github.com/sigonya) for reviewing the new-worktree hand-off.

## 0.1.0 — Preview

- Audit the active GitHub repository with 23 checks. See a colour-coded health score, evidence coverage and prioritised next steps.
- Review an implementation prompt before copying it or starting an Orca coding agent.
- Export a Markdown report. Orca asks for confirmation for private, internal or unverified repository visibility.
- Audit public repositories without signing in. Private audits can use an explicit GitHub CLI opt-in or a fine-grained read-only token.
