// Scoring constants from docs/mvp-spec.md §5. Changing any value here changes `rulesetVersion`.
import type { CategoryId, Effort, HealthLevel, Impact } from './types.ts'

export interface CategoryInfo {
  id: CategoryId
  title: string
  /** Part of the MVP score. Unscored categories still list their signals. */
  scored: boolean
}

/** Display order is this order. */
export const categories: readonly CategoryInfo[] = [
  { id: 'documentation', title: 'Documentation', scored: true },
  { id: 'contributors', title: 'Contributor experience', scored: true },
  { id: 'discoverability', title: 'Discoverability', scored: true },
  { id: 'security', title: 'Security and maintenance', scored: true },
  { id: 'releases', title: 'Release management', scored: true },
  { id: 'community', title: 'Community engagement', scored: false },
  { id: 'configuration', title: 'Repository configuration', scored: false },
]

export const impactWeight: Readonly<Record<Impact, number>> = { critical: 5, high: 3, medium: 2, low: 1 }

/** Divisor for priority: gain / effort cost. */
export const effortCost: Readonly<Record<Effort, number>> = { low: 1, medium: 2, high: 4 }

export const credit = { pass: 1, warn: 0.5, fail: 0 } as const

/** Score cap while any critical check fails. */
export const criticalFailCap = 39

export const gates = {
  /** Coverage at or above which the score and level are shown. */
  full: 0.9,
  /** Coverage at or above which a partial score is shown. */
  partial: 0.6,
  /** Fewest scored checks for any overall number. */
  minScored: 8,
} as const

/** Fewest scored checks for a category score; with fewer, `CategoryScore.score` is null. */
export const categoryMinScored = 2

export interface LevelInfo {
  id: HealthLevel
  title: string
  /** Lowest score in this level. */
  min: number
}

/** Highest first. */
export const levels: readonly LevelInfo[] = [
  { id: 'exemplary', title: 'Exemplary', min: 90 },
  { id: 'thriving', title: 'Thriving', min: 75 },
  { id: 'established', title: 'Established', min: 60 },
  { id: 'growing', title: 'Growing', min: 40 },
  { id: 'getting-started', title: 'Getting started', min: 0 },
]
