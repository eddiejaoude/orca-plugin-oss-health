// Repository settings only an admin can read, reported beside the score (docs/architecture.md).
// Nothing here feeds the score, coverage or `rulesetVersion`: the score must not depend on the
// credential (docs/mvp-spec.md §5). Every sentence is generated from structured values.
import type {
  AdminEvidence,
  BesideScoreItem,
  BesideScoreSection,
  BranchRules,
  Fact,
  GitHubEvidence,
  RecentActivity,
  RepoRef,
  UnavailableReason,
} from './types.ts'

type Outcome = Pick<BesideScoreItem, 'status' | 'evidence' | 'message' | 'advice'>

const title = 'Repository settings'
const description =
  'Settings only a repository admin can read. They are reported beside the score, never in it.'

function unavailableMessage(reason: UnavailableReason): string {
  switch (reason) {
    case 'rate_limited':
      return 'GitHub is limiting requests, so repository settings were not read.'
    case 'network':
      return 'Can’t reach api.github.com, so repository settings were not read.'
    default:
      return 'GitHub repository details are unavailable, so repository settings were not read.'
  }
}

function itemMessage(reason: UnavailableReason): string {
  switch (reason) {
    case 'forbidden':
    case 'unauthenticated':
      return 'GitHub did not grant access to this setting, so it was not verified.'
    case 'not_found':
      return 'GitHub answered 404 for this setting, so it was not verified.'
    case 'rate_limited':
      return 'GitHub is limiting requests, so this was not verified.'
    case 'network':
      return 'Can’t reach api.github.com, so this was not verified.'
    default:
      return 'This setting could not be read, so it was not verified.'
  }
}

function notVerified(message: string, evidence: string[] = []): Outcome {
  return { status: 'not_verified', evidence, message }
}

type Rule = Exclude<keyof BranchRules, 'approvals' | 'complete'>

const rules: readonly [Rule, string, string][] = [
  ['pullRequest', 'Changes need a pull request.', 'Changes can be pushed without a pull request.'],
  ['statusChecks', 'Status checks must pass before merging.', 'Status checks are not required.'],
  ['forcePushesBlocked', 'Force pushes are blocked.', 'Force pushes are allowed.'],
  ['deletionsBlocked', 'The branch cannot be deleted.', 'The branch can be deleted.'],
]

const ruleNames: Readonly<Record<Rule, string>> = {
  pullRequest: 'Pull request requirement',
  statusChecks: 'Status check requirement',
  forcePushesBlocked: 'Force push protection',
  deletionsBlocked: 'Deletion protection',
}

/** True when any source shows the rule, false only when every requested source is complete and lacks it. */
function ruleState(sources: Fact<BranchRules>[], rule: Rule): boolean | null {
  if (sources.some((source) => source.ok && source.value[rule])) return true
  return sources.every((source) => source.ok && source.value.complete) ? false : null
}

function branchProtection(github: GitHubEvidence, admin: AdminEvidence): Outcome {
  const branch = github.defaultBranch
  if (!branch.ok) return notVerified(itemMessage(branch.reason))
  if (branch.value === null)
    return { status: 'not_applicable', evidence: ['The repository has no commits yet.'] }
  if (!branch.value.protected) {
    return {
      status: 'fail',
      evidence: ['The default branch has no branch protection or ruleset.'],
      advice: 'Add a ruleset that requires pull requests and passing checks on the default branch.',
    }
  }
  const sources = [admin.rulesets, admin.classic].filter((source) => source !== null)
  const evidence: string[] = []
  let missing = false
  let unknown = false
  for (const [rule, on, off] of rules) {
    const state = ruleState(sources, rule)
    if (state === null) unknown = true
    if (state === false) missing = true
    evidence.push(state === null ? `${ruleNames[rule]} not verified.` : state ? on : off)
    if (rule === 'pullRequest' && state) {
      // A count read from any source is a lower bound. Zero is said only of what was read whole: classic
      // protection is skipped when the rulesets cover every rule, and may still require reviews.
      const approvals = Math.max(0, ...sources.map((source) => (source.ok ? source.value.approvals : 0)))
      const rulesetsWhole = admin.rulesets?.ok === true && admin.rulesets.value.complete
      evidence.push(
        approvals > 0
          ? `${approvals} approving ${approvals === 1 ? 'review is' : 'reviews are'} required.`
          : rulesetsWhole && admin.classic?.ok
            ? 'No approving review is required.'
            : rulesetsWhole
              ? 'The rulesets require no approving review.'
              : 'Approving reviews not verified.',
      )
    }
  }
  if (missing) {
    return {
      status: 'warn',
      evidence,
      advice:
        'Require pull requests and status checks, and block force pushes and deletion of the default branch.',
    }
  }
  if (!unknown) return { status: 'pass', evidence }
  const { classic } = admin
  if (classic && !classic.ok && (classic.reason === 'not_found' || classic.reason === 'forbidden')) {
    // GitHub answers 404 for classic protection when the branch has only rulesets.
    return notVerified(
      classic.reason === 'not_found'
        ? 'No classic branch protection was found, so rules outside the rulesets were not verified.'
        : 'GitHub did not grant access to classic branch protection. A fine-grained token needs read-only Administration access for it.',
      evidence,
    )
  }
  const failed = sources.find((source) => !source.ok)
  return notVerified(
    failed && !failed.ok
      ? itemMessage(failed.reason)
      : 'GitHub listed more rules than one page holds, so some were not verified.',
    evidence,
  )
}

function secretScanning({
  secretScanning,
  secretScanningPushProtection,
}: AdminEvidence['settings']): Outcome {
  if (secretScanning === null) {
    return notVerified(
      'GitHub did not report secret scanning for this repository. On a private repository it needs GitHub Secret Protection.',
    )
  }
  if (!secretScanning) {
    return {
      status: 'fail',
      evidence: ['Secret scanning is off.'],
      advice: 'Turn on secret scanning and push protection so leaked credentials are caught.',
    }
  }
  if (secretScanningPushProtection === null) {
    return notVerified('GitHub did not report push protection for this repository.', [
      'Secret scanning is on.',
    ])
  }
  if (secretScanningPushProtection) {
    return { status: 'pass', evidence: ['Secret scanning is on.', 'Push protection is on.'] }
  }
  return {
    status: 'warn',
    evidence: ['Secret scanning is on.', 'Push protection is off.'],
    advice: 'Turn on push protection to block commits that contain credentials.',
  }
}

function dependabotUpdates({ dependabotSecurityUpdates }: AdminEvidence['settings']): Outcome {
  if (dependabotSecurityUpdates === null) {
    return notVerified('GitHub did not report Dependabot security updates for this repository.')
  }
  return dependabotSecurityUpdates
    ? { status: 'pass', evidence: ['Dependabot security updates are on.'] }
    : {
        status: 'fail',
        evidence: ['Dependabot security updates are off.'],
        advice: 'Turn on Dependabot security updates to get pull requests that fix vulnerable dependencies.',
      }
}

function deleteBranches({ deleteBranchOnMerge }: AdminEvidence['settings']): Outcome {
  if (deleteBranchOnMerge === null) return notVerified('GitHub did not report this setting.')
  return deleteBranchOnMerge
    ? { status: 'pass', evidence: ['Head branches are deleted automatically after merge.'] }
    : {
        status: 'warn',
        evidence: ['Head branches stay after merge.'],
        advice: 'Turn on automatic deletion of head branches to keep the branch list short.',
      }
}

function mergeMethods(settings: AdminEvidence['settings']): Outcome {
  const methods = [
    [settings.allowMergeCommit, 'merge commits'],
    [settings.allowSquashMerge, 'squash merging'],
    [settings.allowRebaseMerge, 'rebase merging'],
  ] as const
  if (methods.some(([allowed]) => allowed === null))
    return notVerified('GitHub did not report the merge methods.')
  const allowed = methods.filter(([on]) => on).map(([, name]) => name)
  const list =
    allowed.length > 1 ? `${allowed.slice(0, -1).join(', ')} and ${allowed.at(-1)}` : (allowed[0] ?? 'none')
  const evidence = [`Allowed: ${list}.`]
  return allowed.length === methods.length
    ? {
        status: 'warn',
        evidence,
        advice:
          'Allow only the merge methods your contributing guide describes, so history stays consistent.',
      }
    : { status: 'pass', evidence }
}

function feature(
  enabled: boolean | null,
  name: string,
  activity: Fact<RecentActivity> | null,
  used: (value: RecentActivity) => boolean,
  { off, recent, idle, advice }: { off: string; recent: string; idle: string; advice: string },
): Outcome {
  if (enabled === null) return notVerified(`GitHub did not report whether ${name} is on.`)
  if (!enabled) return { status: 'pass', evidence: [off] }
  if (!activity) return notVerified('Recent activity was not read.')
  if (!activity.ok) return notVerified(itemMessage(activity.reason))
  if (used(activity.value)) return { status: 'pass', evidence: [recent] }
  if (!activity.value.complete) {
    return notVerified(
      `There was more recent activity than one request returns, so use of ${name} was not verified.`,
    )
  }
  return { status: 'warn', evidence: [idle], advice }
}

function projects({ hasProjects }: AdminEvidence['settings']): Outcome {
  if (hasProjects === null) return notVerified('GitHub did not report whether Projects is on.')
  return hasProjects
    ? notVerified('GitHub’s REST API can’t show whether a project is linked to this repository.', [
        'Projects is on.',
      ])
    : { status: 'pass', evidence: ['Projects is off.'] }
}

function oldest(facts: (Fact<unknown> | null)[]): string | undefined {
  let cachedAt: string | undefined
  for (const fact of facts) {
    if (fact?.cachedAt && (!cachedAt || fact.cachedAt < cachedAt)) cachedAt = fact.cachedAt
  }
  return cachedAt
}

function unavailable(
  reason: UnavailableReason,
  message: string,
): Pick<BesideScoreSection, 'source' | 'items'> {
  return { source: { available: false, reason, message }, items: [] }
}

/** Null when the repository is not on GitHub, where repository settings don't apply. */
export function repositorySettingsSection(
  github: GitHubEvidence,
  repo: RepoRef | null,
): BesideScoreSection | null {
  if (!repo) return null
  const base = { id: 'repository-settings', title, description }
  const { admin } = github
  if (!admin.ok) return { ...base, ...unavailable(admin.reason, unavailableMessage(admin.reason)) }
  if (!github.repo.ok)
    return { ...base, ...unavailable(github.repo.reason, unavailableMessage(github.repo.reason)) }
  if (admin.value === null) {
    return {
      ...base,
      ...(github.auth === 'anonymous'
        ? unavailable(
            'unauthenticated',
            'Needs a GitHub credential with admin rights on this repository. Connect GitHub to read these settings.',
          )
        : unavailable(
            'forbidden',
            'Needs admin rights on this repository. The connected GitHub account doesn’t have them.',
          )),
    }
  }
  const evidence = admin.value
  const { settings, activity } = evidence
  const settingsRoot = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/settings`
  const items: [string, string, Outcome, string][] = [
    [
      'branch-protection',
      'Default branch protection',
      branchProtection(github, evidence),
      `${settingsRoot}/rules`,
    ],
    ['secret-scanning', 'Secret scanning', secretScanning(settings), `${settingsRoot}/security_analysis`],
    [
      'dependabot-security-updates',
      'Dependabot security updates',
      dependabotUpdates(settings),
      `${settingsRoot}/security_analysis`,
    ],
    ['delete-branch-on-merge', 'Delete head branches after merge', deleteBranches(settings), settingsRoot],
    ['merge-methods', 'Merge methods', mergeMethods(settings), settingsRoot],
    [
      'wiki',
      'Wiki',
      feature(settings.hasWiki, 'the wiki', activity, (value) => value.wikiEdited, {
        off: 'The wiki is off.',
        recent: 'Wiki pages were created or edited in the last 30 days.',
        idle: 'The wiki is on, with no page created or edited in the last 30 days.',
        advice: 'Turn the wiki off if the project keeps its documentation elsewhere.',
      }),
      settingsRoot,
    ],
    [
      'discussions',
      'Discussions',
      feature(github.repo.value.hasDiscussions, 'Discussions', activity, (value) => value.discussionStarted, {
        off: 'Discussions is off.',
        recent: 'A discussion was started in the last 30 days.',
        idle: 'Discussions is on, with no discussion started in the last 30 days.',
        advice: 'Point people to Discussions from the README, or turn it off.',
      }),
      settingsRoot,
    ],
    ['projects', 'Projects', projects(settings), settingsRoot],
  ]
  const cachedAt = oldest([github.repo, github.defaultBranch, evidence.rulesets, evidence.classic, activity])
  return {
    ...base,
    source: { available: true, ...(cachedAt ? { cachedAt } : {}) },
    items: items.map(([id, itemTitle, outcome, url]) => ({
      id,
      title: itemTitle,
      ...outcome,
      link: { label: 'Open settings', url },
    })),
  }
}
