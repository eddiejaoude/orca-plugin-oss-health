import { redactSecrets } from '../core/redaction.ts'
import type { BranchInfo, GitHubRelease, GitHubRepo } from '../core/types.ts'
import { object } from './client.ts'

export function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Invalid GitHub string')
  return value
}

function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Invalid GitHub boolean')
  return value
}

function isoDate(value: unknown): string {
  const parsed = Date.parse(text(value))
  return new Date(parsed).toISOString()
}

export function repoMetadata(value: unknown): GitHubRepo {
  const fields = object(value)
  const visibility = fields.visibility
  if (visibility !== 'public' && visibility !== 'private' && visibility !== 'internal') {
    throw new Error('Invalid GitHub repository visibility')
  }
  if (!Array.isArray(fields.topics) || !fields.topics.every((value) => typeof value === 'string')) {
    throw new Error('Invalid GitHub topics')
  }
  const candidate = fields.license == null ? null : object(fields.license).spdx_id
  const license = typeof candidate === 'string' && /^[A-Za-z0-9.+-]{1,64}$/.test(candidate) ? candidate : null
  const fork = boolean(fields.fork)
  const parentName = fork && fields.parent ? text(object(fields.parent).full_name) : null
  const parent =
    parentName && /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(parentName) ? parentName : null
  return {
    hasDescription: fields.description === null ? false : Boolean(text(fields.description).trim()),
    hasHomepage: fields.homepage === null ? false : Boolean(text(fields.homepage).trim()),
    topicCount: fields.topics.length,
    license,
    visibility,
    archived: boolean(fields.archived),
    fork,
    parent,
    defaultBranch: text(fields.default_branch),
    hasIssues: boolean(fields.has_issues),
    hasDiscussions: boolean(fields.has_discussions),
  }
}

export function branchMetadata(value: unknown): BranchInfo {
  const fields = object(value)
  return {
    name: text(fields.name),
    protected: boolean(fields.protected),
    lastCommitAt: isoDate(object(object(object(fields.commit).commit).committer).date),
  }
}

export function latestRelease(value: unknown): GitHubRelease {
  const fields = object(value)
  return {
    tagName: redactSecrets(text(fields.tag_name)),
    publishedAt: isoDate(fields.published_at),
    bodyLength: fields.body === null ? 0 : text(fields.body).trim().length,
  }
}

export function firstIssueCount(value: unknown): number {
  if (!Array.isArray(value)) throw new Error('Invalid GitHub issue list')
  return Math.min(5, value.filter((item) => !Object.hasOwn(object(item), 'pull_request')).length)
}

export function reportingEnabled(value: unknown): boolean {
  return boolean(object(value).enabled)
}
