import { findFiles } from '../files.ts'
import { fileRule } from './define.ts'
import { ciQuery, manifestQuery, outcome } from './evidence.ts'

export const dependencyUpdates = fileRule(
  {
    id: 'security.dependency-updates',
    title: 'Dependency update automation',
    category: 'security',
    impact: 'medium',
    effort: 'low',
    description: 'Automated updates help maintainers notice dependency changes without a manual inventory.',
    action: 'Configure dependency update automation',
    steps: [
      'Identify the dependency files the project actually uses.',
      'Configure Dependabot or Renovate with a manageable update schedule.',
    ],
    link: {
      title: 'Configure Dependabot version updates',
      url: 'https://docs.github.com/en/code-security/dependabot/dependabot-version-updates/configuring-dependabot-version-updates',
    },
  },
  ['.github/dependabot.yml'],
  'Inspect the existing dependency manifests and add an appropriate update schedule to {paths}.',
  (ctx) => {
    if (!findFiles(ctx, [manifestQuery, ...ciQuery]).length) {
      return outcome('not_applicable', 'No dependency manifest or CI workflow found.')
    }
    const files = findFiles(ctx, [
      { locations: ['.github'], names: ['dependabot.yml', 'dependabot.yaml'] },
      {
        locations: ['.github', 'root'],
        names: ['renovate.json', 'renovate.json5', '.renovaterc', '.renovaterc.json'],
      },
    ])
    return files.length
      ? outcome('pass', 'Dependency update configuration found.', files)
      : outcome('fail', 'No Dependabot or Renovate configuration found.', undefined, [
          '.github/dependabot.yml',
        ])
  },
)
