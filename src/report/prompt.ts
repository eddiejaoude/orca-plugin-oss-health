import type { CheckDefinition, CheckResult, RepoRef } from '../core/types.ts'

const ownerPattern = /^[A-Za-z0-9-]{1,39}$/
const namePattern = /^[A-Za-z0-9._-]{1,100}$/
const branchPattern = /^[A-Za-z0-9._/-]{1,100}$/
const pathPattern = /^[A-Za-z0-9._/-]{1,200}$/
const maxPrompt = 4096

export class PromptError extends Error {}

export function buildPrompt(
  check: CheckDefinition,
  result: Pick<CheckResult, 'id' | 'status'>,
  { repo, branch }: { repo: RepoRef | null; branch: string | null },
): { prompt: string } {
  if (
    check.fix !== 'file' ||
    result.id !== check.id ||
    (result.status !== 'fail' && result.status !== 'warn')
  ) {
    throw new PromptError('Only a current file recommendation can be handed to an agent.')
  }
  if (
    repo &&
    (!ownerPattern.test(repo.owner) || !namePattern.test(repo.name) || /^\.{1,2}$/.test(repo.name))
  ) {
    throw new PromptError('The repository name cannot be used in an agent prompt.')
  }
  if (
    !check.agentTask?.trim() ||
    check.agentPaths.length < 1 ||
    check.agentPaths.length > 5 ||
    check.agentPaths.some((path) => !pathPattern.test(path) || path.startsWith('/') || path.includes('..'))
  ) {
    throw new PromptError('This check does not have a safe file-change template.')
  }
  const values: Record<string, string> = {
    repo: repo ? `${repo.owner}/${repo.name}` : 'this repository',
    branch: branch && branchPattern.test(branch) && !branch.includes('..') ? branch : 'the current branch',
    paths: check.agentPaths.join(', '),
  }
  const task = check.agentTask.replace(/\{([^{}]*)\}/g, (_, key: string) => {
    if (!Object.hasOwn(values, key)) throw new PromptError('The check’s task uses an unknown placeholder.')
    return values[key] as string
  })
  const prompt = [
    'Improve open-source health in this repository. Change only files in this repository.',
    'Ask the maintainer for any missing facts. Do not invent contacts, licences or policies. Leave visible placeholders for details you cannot confirm.',
    'Do not push, open a pull request, or change GitHub settings unless the maintainer asks.',
    '',
    `Repository: ${values.repo}`,
    `Branch: ${values.branch}`,
    `Target files: ${values.paths}`,
    '',
    task,
    `Why: ${check.recommendation.why}`,
    ...check.recommendation.steps.map((step) => `- ${step}`),
    '',
    `The next Open Source Health audit passes \`${check.id}\`.`,
  ].join('\n')
  if (prompt.length > maxPrompt) throw new PromptError('This recommendation is too long to hand to an agent.')
  return { prompt }
}
