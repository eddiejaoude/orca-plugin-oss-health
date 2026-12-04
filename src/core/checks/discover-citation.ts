import { findFiles, readContent } from '../files.ts'
import { fileRule } from './define.ts'
import { outcome, readmeQuery } from './evidence.ts'
import { inspectMarkdown } from './markdown.ts'

/** GitHub shows "Cite this repository" only for this exact name at the root. */
const citationPath = 'CITATION.cff'

/**
 * Fixed README patterns that mark software its authors want cited. A README that matches none of them
 * makes the check not applicable (docs/mvp-spec.md §4, check 16).
 */
const citationSignals: readonly { label: string; pattern: RegExp }[] = [
  {
    label: 'a DOI',
    pattern: /\bdoi(?:\.org\/|:?\s*)10\.\d{4,9}\/|\bzenodo\.org\/badge\/(?:latestdoi|doi)\//i,
  },
  { label: 'an arXiv reference', pattern: /\barxiv\.org\/(?:abs|pdf)\/|\barxiv:\s*\d{4}\.\d{4,5}/i },
  {
    label: 'a BibTeX entry',
    pattern:
      /@(?:article|book|booklet|conference|dataset|inbook|incollection|inproceedings|manual|mastersthesis|misc|online|phdthesis|proceedings|report|software|techreport|thesis|unpublished)\s*\{/i,
  },
  {
    label: 'a request to cite the project',
    pattern:
      /\b(?:please|how\s+to)\s+cite(?:\s+(?:us|it|this|our|the\s+following|as\s+follows)\b|\s*:)|\bcite\s+us\b|\bconsider\s+citing\b|\bcit(?:e|ing)\s+(?:this|our)\s+(?:article|library|package|paper|project|repository|software|tool|work)\b/i,
  },
]

/**
 * A heading that is only the phrase: "Citation", "Citing" or "How to cite", after any numbering or
 * emoji. "Citing", "Cite" and "How to cite" may name what to cite in up to two words ("Citing JAX").
 */
const citationHeading =
  /^[^\p{L}]*(?:citations?|(?:citing|cite|how\s+to\s+cite)(?:\s+[\p{L}\p{N}-]+){0,2})[\s:.]*$/iu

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
      'Create CITATION.cff at the repository root in the Citation File Format 1.2.0.',
      'Fill in the required keys cff-version, message, title and authors, and add the version and the DOI or paper you want people to cite.',
    ],
    link: {
      title: 'About CITATION files',
      url: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-citation-files',
    },
  },
  [citationPath],
  'Create {paths} at the root of {repo} in the Citation File Format 1.2.0, so GitHub shows a “Cite this repository” button. Include every required key: cff-version set to 1.2.0, a message telling readers how to cite the software, title and authors. Ask the maintainer for the title, every author, the version, the release date and any DOI or paper to cite. Never invent any of these: where the maintainer has not confirmed a value, write a visible placeholder such as [INSERT AUTHOR] so the file is not mistaken for finished.',
  (ctx) => {
    const files = findFiles(ctx, [{ locations: ['root'], names: ['CITATION', 'CITATION.*'], all: true }])
    const exact = files.find(({ path }) => path === citationPath)
    if (exact) return outcome('pass', `${citationPath} found.`, [exact])
    const [other] = files
    if (other) {
      return outcome(
        'warn',
        `Found ${other.path}, but GitHub reads only ${citationPath} at the root.`,
        [other],
        [citationPath],
      )
    }
    const readmes = findFiles(ctx, readmeQuery)
    const [readme] = readmes
    if (!readme) return outcome('not_applicable', 'No README to look for citation requests in.')
    const text = readContent(ctx, readme)
    if (text === null) {
      return outcome(
        'not_applicable',
        `No ${citationPath} at the root. README content not checked, so citation signals were not looked for.`,
        readmes,
      )
    }
    const label = inspectMarkdown(text, citationHeading).matches
      ? 'a citation heading'
      : citationSignals.find(({ pattern }) => pattern.test(text))?.label
    if (!label) {
      return outcome(
        'not_applicable',
        'The README has no DOI, arXiv reference, BibTeX entry, citation heading or request to cite the project.',
        readmes,
      )
    }
    return outcome('warn', `The README has ${label}, but there is no ${citationPath} at the root.`, readmes, [
      citationPath,
    ])
  },
)
