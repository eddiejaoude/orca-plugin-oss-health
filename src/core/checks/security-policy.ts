import { fileRule } from './define.ts'
import { communityFile } from './evidence.ts'

export const securityPolicy = fileRule(
  {
    id: 'security.policy',
    version: 2,
    title: 'Security policy',
    category: 'security',
    impact: 'high',
    effort: 'low',
    description: 'A security policy offers a private route to report vulnerabilities and sets expectations.',
    action: 'Document private vulnerability reporting',
    steps: [
      'Explain where to send a private report and what details to include.',
      'Confirm the supported versions and response expectations.',
    ],
    link: {
      title: 'Security policy',
      url: 'https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/adding-a-security-policy-to-your-repository',
    },
  },
  ['SECURITY.md'],
  'Write {paths} with the project’s real supported versions and a verified private reporting route.',
  (ctx) => communityFile(ctx, 'SECURITY', 'Security policy', 'SECURITY.md'),
)
