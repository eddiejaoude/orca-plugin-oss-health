import { settingRule } from './define.ts'
import { outcome } from './evidence.ts'

export const privateReporting = settingRule(
  {
    id: 'security.private-reporting',
    title: 'Private vulnerability reporting',
    category: 'security',
    impact: 'medium',
    effort: 'low',
    description:
      'Private reporting lets researchers contact maintainers without disclosing a vulnerability publicly.',
    action: 'Enable private vulnerability reporting',
    steps: [
      'Enable private reporting in the repository’s security settings.',
      'Link to the reporting route in SECURITY.md.',
    ],
    link: {
      title: 'Configure private vulnerability reporting',
      url: 'https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/configuring-private-vulnerability-reporting-for-a-repository',
    },
  },
  'https://github.com/{repo}/settings/security_analysis',
  (ctx) => {
    if (ctx.need(ctx.snapshot.github.repo).visibility !== 'public')
      return outcome('not_applicable', 'The repository is not public.')
    return ctx.need(ctx.snapshot.github.privateVulnerabilityReporting)
      ? outcome('pass', 'Private vulnerability reporting is enabled.')
      : outcome('fail', 'Private vulnerability reporting is disabled.')
  },
)
