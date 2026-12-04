import type { CheckDefinition } from '../types.ts'
import { citation } from './discover-citation.ts'
import { description } from './discover-description.ts'
import { homepage } from './discover-homepage.ts'
import { licenceDetected } from './discover-license-detected.ts'
import { topics } from './discover-topics.ts'
import { recentCommit } from './maintenance-recent-commit.ts'
import { changelog } from './release-changelog.ts'
import { publishedRelease } from './release-published.ts'
import { releaseRecency } from './release-recency.ts'
import { continuousIntegration } from './security-ci.ts'
import { defaultBranchProtected } from './security-default-branch-protected.ts'
import { dependencyUpdates } from './security-dependency-updates.ts'
import { securityPolicy } from './security-policy.ts'
import { privateReporting } from './security-private-reporting.ts'

/** Catalogue rows 12–25: discoverability, security and maintenance, and release management. */
export const discoverySecurityReleaseChecks: readonly CheckDefinition[] = [
  description,
  topics,
  homepage,
  licenceDetected,
  citation,
  securityPolicy,
  privateReporting,
  dependencyUpdates,
  continuousIntegration,
  defaultBranchProtected,
  recentCommit,
  publishedRelease,
  changelog,
  releaseRecency,
]
