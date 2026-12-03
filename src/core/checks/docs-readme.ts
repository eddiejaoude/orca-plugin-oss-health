import { findFiles, readContent } from '../files.ts'
import { fileRule } from './define.ts'
import { outcome, readmeQuery } from './evidence.ts'
import { checkThresholds } from './thresholds.ts'

const thresholds = checkThresholds.readme

export const readme = fileRule(
  {
    id: 'docs.readme',
    thresholds,
    title: 'Project README',
    category: 'documentation',
    impact: 'critical',
    effort: 'medium',
    description: 'A README helps people understand whether the project is right for them.',
    action: 'Write a project README',
    steps: [
      'Describe the problem and who the project is for.',
      'Add the shortest working example and link to further documentation.',
    ],
    link: {
      title: 'About READMEs',
      url: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes',
    },
  },
  ['README.md'],
  'Create or improve {paths}. Explain the project and add a working example.',
  (ctx) => {
    const files = findFiles(ctx, readmeQuery)
    const [file] = files
    if (!file) return outcome('fail', 'No README found.', undefined, ['README.md'])
    const content = readContent(ctx, file)
    if (content === null) return outcome('pass', 'README found; content not checked.', files)
    if (content.trim().length < thresholds.minCharacters)
      return outcome('warn', `The README is under ${thresholds.minCharacters} characters.`, files)
    return outcome('pass', 'README found.', files)
  },
)
