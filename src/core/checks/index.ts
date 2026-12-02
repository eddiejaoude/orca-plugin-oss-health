// The check catalogue in docs/mvp-spec.md §4 order. Each group file exports its checks in order.
import type { CheckDefinition } from '../types.ts'
import { discoverySecurityReleaseChecks } from './discover-security-release.ts'
import { docsAndContributorChecks } from './docs-contrib.ts'

export const checks: readonly CheckDefinition[] = [
  ...docsAndContributorChecks,
  ...discoverySecurityReleaseChecks,
]
