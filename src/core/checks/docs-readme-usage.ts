import { findFiles, requireContent } from '../files.ts'
import { fileRule } from './define.ts'
import { outcome, readmeQuery } from './evidence.ts'
import { inspectMarkdown } from './markdown.ts'

export const readmeUsage = fileRule(
  {
    id: 'docs.readme-usage',
    title: 'Usage examples',
    category: 'documentation',
    impact: 'medium',
    effort: 'low',
    description: 'A small example shows what to expect after installation.',
    action: 'Add a usage example',
    steps: ['Add a minimal verified example with the expected result.'],
    link: {
      title: 'About READMEs',
      url: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes',
    },
  },
  ['README.md'],
  'Add a minimal verified example with the expected result. Update {paths}.',
  (ctx) => {
    const files = findFiles(ctx, readmeQuery)
    const [file] = files
    if (!file || !/\.(?:md|markdown|mdown|mkdn|mkd)$/i.test(file.path)) {
      return outcome('not_applicable', 'No Markdown README to inspect.', files)
    }
    const inspection = inspectMarkdown(requireContent(ctx, file), /\b(?:usage|examples?)\b/i)
    return inspection.matches || inspection.codeBlock
      ? outcome('pass', 'Found usage examples in the README.', files)
      : outcome('warn', 'No usage examples found in the README.', files)
  },
)
