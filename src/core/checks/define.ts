import type { CheckDefinition, DocLink, FileCheck, ManualCheck, SettingCheck } from '../types.ts'

interface RuleInfo
  extends Pick<
    CheckDefinition,
    'id' | 'title' | 'description' | 'category' | 'impact' | 'effort' | 'thresholds'
  > {
  version?: number
  action: string
  steps: string[]
  link: DocLink
}

type Evaluate = CheckDefinition['evaluate']

function base({ action, steps, link, version = 1, ...metadata }: RuleInfo, evaluate: Evaluate) {
  return {
    ...metadata,
    version,
    docs: [link],
    recommendation: { title: action, why: metadata.description, steps },
    evaluate,
  }
}

export function fileRule(
  info: RuleInfo,
  agentPaths: string[],
  agentTask: string,
  evaluate: Evaluate,
): FileCheck {
  return { ...base(info, evaluate), fix: 'file', agentPaths, agentTask }
}

export function settingRule(info: RuleInfo, settingsUrl: string, evaluate: Evaluate): SettingCheck {
  return { ...base(info, evaluate), fix: 'setting', settingsUrl }
}

export function manualRule(info: RuleInfo, evaluate: Evaluate): ManualCheck {
  return { ...base(info, evaluate), fix: 'manual' }
}
