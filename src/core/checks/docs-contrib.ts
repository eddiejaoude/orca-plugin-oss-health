import type { CheckDefinition } from '../types.ts'
import { codeOfConduct } from './contrib-code-of-conduct.ts'
import { contributing } from './contrib-contributing.ts'
import { feedbackChannel } from './contrib-feedback-channel.ts'
import { goodFirstIssues } from './contrib-good-first-issues.ts'
import { issueTemplates } from './contrib-issue-templates.ts'
import { pullRequestTemplate } from './contrib-pr-template.ts'
import { licence } from './docs-license-file.ts'
import { readme } from './docs-readme.ts'
import { readmeInstall } from './docs-readme-install.ts'
import { readmeUsage } from './docs-readme-usage.ts'

/** Catalogue rows 1–10: documentation and contributor experience. */
export const docsAndContributorChecks: readonly CheckDefinition[] = [
  readme,
  readmeInstall,
  readmeUsage,
  licence,
  contributing,
  codeOfConduct,
  issueTemplates,
  pullRequestTemplate,
  goodFirstIssues,
  feedbackChannel,
]
