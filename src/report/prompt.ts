import type { CheckDefinition, CheckResult, FileCheck, RepoRef } from '../core/types.ts'

const ownerPattern = /^[A-Za-z0-9-]{1,39}$/
const namePattern = /^[A-Za-z0-9._-]{1,100}$/
const branchPattern = /^[A-Za-z0-9._/-]{1,100}$/
const pathPattern = /^[A-Za-z0-9._/-]{1,200}$/
const maxPrompt = 4096

export class PromptError extends Error {}

/** One `file` recommendation of the current report, as its check defines it. */
export interface PromptFix {
  check: CheckDefinition
  result: Pick<CheckResult, 'id' | 'status'>
}

function fileCheck({ check, result }: PromptFix): FileCheck {
  if (
    check.fix !== 'file' ||
    result.id !== check.id ||
    (result.status !== 'fail' && result.status !== 'warn')
  ) {
    throw new PromptError('Only a current file recommendation can be handed to an agent.')
  }
  if (
    !check.agentTask?.trim() ||
    check.agentPaths.length < 1 ||
    check.agentPaths.length > 5 ||
    check.agentPaths.some((path) => !pathPattern.test(path) || path.startsWith('/') || path.includes('..'))
  ) {
    throw new PromptError('This check does not have a safe file-change template.')
  }
  return check
}

function list(values: string[]): string {
  return values.length < 2 ? values.join('') : `${values.slice(0, -1).join(', ')} and ${values.at(-1)}`
}

/** The branch when it passes the §8 branch pattern, else null. */
export function safeBranch(branch: string | null): string | null {
  return branch && branchPattern.test(branch) && !branch.includes('..') ? branch : null
}

/**
 * Builds the agent prompt for one `file` recommendation, or one prompt for several
 * (docs/mvp-spec.md §8): each check's static template plus the validated repository and branch and
 * the check's constant `agentPaths`. No other repository or API text reaches it.
 */
export function buildPrompt(
  fixes: readonly PromptFix[],
  { repo, branch }: { repo: RepoRef | null; branch: string | null },
): { prompt: string } {
  if (fixes.length < 1) throw new PromptError('Choose at least one file recommendation.')
  const selected = fixes.map(fileCheck)
  if (new Set(selected.map(({ id }) => id)).size !== selected.length) {
    throw new PromptError('Each recommendation can appear only once in a prompt.')
  }
  if (
    repo &&
    (!ownerPattern.test(repo.owner) || !namePattern.test(repo.name) || /^\.{1,2}$/.test(repo.name))
  ) {
    throw new PromptError('The repository name cannot be used in an agent prompt.')
  }
  const shared = {
    repo: repo ? `${repo.owner}/${repo.name}` : 'this repository',
    branch: safeBranch(branch) ?? 'the current branch',
  }
  const sections = selected.map((check) => {
    const values: Record<string, string> = { ...shared, paths: check.agentPaths.join(', ') }
    const task = check.agentTask.replace(/\{([^{}]*)\}/g, (_, key: string) => {
      if (!Object.hasOwn(values, key)) throw new PromptError('The check’s task uses an unknown placeholder.')
      return values[key] as string
    })
    return {
      title: check.recommendation.title,
      paths: `Target files: ${values.paths}`,
      body: [
        task,
        `Why: ${check.recommendation.why}`,
        ...check.recommendation.steps.map((step) => `- ${step}`),
      ],
    }
  })
  const [only] = sections
  const changes =
    sections.length === 1 && only
      ? [only.paths, '', ...only.body]
      : [
          '',
          `Make these ${sections.length} changes. Keep each one to its target files.`,
          ...sections.flatMap(({ title, paths, body }, index) => [
            '',
            `${index + 1}. ${title}`,
            paths,
            ...body,
          ]),
        ]
  const prompt = [
    'Improve open-source health in this repository. Change only files in this repository.',
    'Ask the maintainer for any missing facts. Do not invent contacts, licences or policies. Leave visible placeholders for details you cannot confirm.',
    'Do not push, open a pull request, or change GitHub settings unless the maintainer asks.',
    '',
    `Repository: ${shared.repo}`,
    `Branch: ${shared.branch}`,
    ...changes,
    '',
    `The next Open Source Health audit passes ${list(selected.map(({ id }) => `\`${id}\``))}.`,
  ].join('\n')
  if (prompt.length > maxPrompt) {
    throw new PromptError(
      selected.length === 1
        ? 'This recommendation is too long to hand to an agent.'
        : 'These recommendations are too long for one prompt. Choose fewer.',
    )
  }
  return { prompt }
}
