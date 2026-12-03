import { findFiles, requireContent } from '../files.ts'
import { fileRule } from './define.ts'
import { outcome, readmeQuery } from './evidence.ts'
import { inspectMarkdown } from './markdown.ts'

export const readmeInstall = fileRule(
  {
    id: 'docs.readme-install',
    title: 'Installation guidance',
    category: 'documentation',
    impact: 'medium',
    effort: 'low',
    description: 'A repeatable setup helps first-time users start without guessing.',
    action: 'Add installation instructions',
    steps: ['Add prerequisites and the shortest verified installation steps.'],
    link: {
      title: 'About READMEs',
      url: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes',
    },
  },
  ['README.md'],
  'Add prerequisites and the shortest verified installation steps. Update {paths}.',
  (ctx) => {
    const files = findFiles(ctx, readmeQuery)
    const [file] = files
    if (!file || !/\.(?:md|markdown|mdown|mkdn|mkd)$/i.test(file.path)) {
      return outcome('not_applicable', 'No Markdown README to inspect.', files)
    }
    const inspection = inspectMarkdown(
      requireContent(ctx, file),
      /\b(?:install(?:ation|ing)?|getting[ -]started|quick[ -]?start|setup|set[ -]up)\b/i,
    )
    return inspection.matches
      ? outcome('pass', 'Found installation guidance in the README.', files)
      : outcome('warn', 'No installation guidance found in the README.', files)
  },
)
