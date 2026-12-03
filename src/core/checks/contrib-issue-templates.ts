import { findFiles } from '../files.ts'
import { fileRule } from './define.ts'
import { outcome } from './evidence.ts'

export const issueTemplates = fileRule(
  {
    id: 'contrib.issue-templates',
    title: 'Issue templates',
    category: 'contributors',
    impact: 'medium',
    effort: 'low',
    description: 'A focused template helps contributors provide enough information to act on a report.',
    action: 'Add an issue template',
    steps: [
      'Add a bug report form that asks for expected and actual behaviour.',
      'Keep required fields limited to information maintainers use.',
    ],
    link: {
      title: 'Configure issue templates',
      url: 'https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/configuring-issue-templates-for-your-repository',
    },
  },
  ['.github/ISSUE_TEMPLATE/bug_report.yml'],
  'Add a short bug report form at {paths}, using the repository’s existing conventions.',
  (ctx) => {
    if (ctx.optional(ctx.snapshot.github.repo)?.hasIssues === false)
      return outcome('not_applicable', 'GitHub Issues is disabled.')
    const files = findFiles(ctx, [
      {
        locations: ['.github'],
        directory: 'ISSUE_TEMPLATE',
        names: ['*.md', '*.yml', '*.yaml'],
        exclude: ['config.yml'],
        inheritable: true,
      },
      { names: ['ISSUE_TEMPLATE.md'], inheritable: true },
    ])
    return files.length
      ? outcome('pass', 'Issue template found.', files)
      : outcome('fail', 'No issue template found.', undefined, ['.github/ISSUE_TEMPLATE/bug_report.yml'])
  },
)
