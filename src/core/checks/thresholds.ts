// Built-in audit policy. Keep evidence-collection limits in the collectors.
export const checkThresholds = {
  readme: { minCharacters: 300 },
  contributing: { minCharacters: 200 },
  topics: { minTopics: 3 },
  recentCommit: { passWithinMonths: 6, warnWithinMonths: 12 },
  releaseRecency: { warnAfterMonths: 12 },
} as const
