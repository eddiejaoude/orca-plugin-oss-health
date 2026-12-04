import { findFiles, requireContent } from '../files.ts'
import { fileRule } from './define.ts'
import { outcome, readmeQuery } from './evidence.ts'
import { inspectMarkdown } from './markdown.ts'

/** GitHub shows "Cite this repository" only for this exact name at the root. */
const citationPath = 'CITATION.cff'

/**
 * Fixed README patterns that mark research software. A README that matches none of them makes the
 * check not applicable (docs/mvp-spec.md §4, check 16).
 */
const citationSignals: readonly { label: string; matches: (readme: string) => boolean }[] = [
  { label: 'a DOI', matches: (readme) => /\bdoi(?:\.org\/|:\s*)10\.\d{4,9}\//i.test(readme) },
  {
    label: 'an arXiv reference',
    matches: (readme) => /\barxiv\.org\/(?:abs|pdf)\/|\barxiv:\s*\d{4}\.\d{4,5}/i.test(readme),
  },
  {
    label: 'a BibTeX entry',
    matches: (readme) =>
      /@(?:article|book|incollection|inproceedings|manual|mastersthesis|misc|online|phdthesis|software|techreport)\s*\{/i.test(
        readme,
      ),
  },
  {
    label: 'a citation heading',
    matches: (readme) => inspectMarkdown(readme, /^(?:citations?|citing|how to cite)\b/i).matches,
  },
  {
    label: 'a request to cite the project',
    matches: (readme) =>
      /\b(?:please|how to) cite\b|\bcit(?:e|ing) (?:this|our) (?:article|library|package|paper|project|repository|software|tool|work)\b/i.test(
        readme,
      ),
  },
]

export const citation = fileRule(
  {
    id: 'discover.citation',
    title: 'Citation file',
    category: 'discoverability',
    impact: 'low',
    effort: 'low',
    description:
      'A CITATION.cff file makes GitHub show a “Cite this repository” button, so researchers cite the project the way you ask.',
    action: 'Add a citation file',
    steps: [
      'Create CITATION.cff at the repository root in the Citation File Format.',
      'List the title, authors and version, and the DOI or paper you want people to cite.',
    ],
    link: {
      title: 'About CITATION files',
      url: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-citation-files',
    },
  },
  [citationPath],
  'Create {paths} at the root of {repo} in the Citation File Format, so GitHub shows a “Cite this repository” button. Ask the maintainer for the title, every author, the version, the release date and any DOI or paper to cite; never invent them, and leave out any field the maintainer does not confirm.',
  (ctx) => {
    const citations = findFiles(ctx, [{ locations: ['root'], names: [citationPath] }])
    if (citations[0]?.path === citationPath) return outcome('pass', `${citationPath} found.`, citations)
    const readmes = findFiles(ctx, readmeQuery)
    const [readme] = readmes
    if (!readme) return outcome('not_applicable', 'No README to look for citation requests in.')
    const text = requireContent(ctx, readme)
    const signal = citationSignals.find(({ matches }) => matches(text))
    if (!signal) {
      return outcome(
        'not_applicable',
        'The README has no DOI, arXiv reference, BibTeX entry or request to cite the project.',
        readmes,
      )
    }
    return outcome(
      'warn',
      `The README has ${signal.label}, but there is no ${citationPath} at the root.`,
      readmes,
      [citationPath],
    )
  },
)
