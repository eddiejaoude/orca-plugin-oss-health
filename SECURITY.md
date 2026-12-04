# Security policy

## Supported versions

Only the latest release of Open Source Health receives security fixes.

## Reporting a vulnerability

Please do not open a public issue.

Use GitHub's private [Report a vulnerability](https://github.com/eddiejaoude/orca-plugin-oss-health/security/advisories/new)
form if it is available, or email eddie@jaoudestudios.com. Include the steps to reproduce, the impact,
and the plugin and Orca versions.

You will get an acknowledgement within 3 working days and a status update at least weekly until the issue is
resolved. Once a fix ships, we credit you in the advisory unless you prefer not to be named.

## Scope

The plugin runs with your user account's access as an Orca `trusted-worker`. These are in scope:

- Leaking a GitHub token: into logs, reports, storage outside Orca's encrypted secrets, or agent prompts.
- Repository or GitHub API text (README text, issue titles, descriptions, file names) reaching an agent
  prompt. A prompt holds only the check's fixed template, the validated repository and branch names, and the
  check's own constant paths.
- The plugin writing to a repository, or to GitHub, without the user's explicit action.
- Data sent to any host other than `api.github.com` and `api.securityscorecards.dev`. The plugin may send
  `api.securityscorecards.dev` only a credential-free `GET` naming a repository's owner and name, only while
  **Show OpenSSF Scorecard** is on, and only for a repository that GitHub's answer during that audit (not a
  cached one) confirmed is public. Any request to that host while the setting is off, for a repository GitHub
  has not confirmed is public, sending anything more, or carrying a credential is in scope.
- OpenSSF Scorecard's answer reaching the score or an agent prompt, or being rendered as anything but plain
  text.
