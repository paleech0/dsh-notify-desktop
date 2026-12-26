import { SCENARIO_IDS, type NotifyScenario } from '../scenarios.ts'
import type { NotifySettings, PendingKind, NotifyReason } from '../types.ts'
import type { NotifyKey } from './locales.ts'

type SwitchField = Extract<keyof NotifySettings, `notify${string}`>
type ScenarioConfig = {
  label: NotifyKey
  title: Extract<NotifyKey, `notify.short${string}`>
} & ({ group: 'turn' | 'pending'; field: SwitchField; example: NotifyKey } | { group: 'reminder' })

// UI vocabulary stays out of the host. SCENARIO_IDS owns display order.
export const SCENARIOS = {
  completed: {
    group: 'turn', field: 'notifyCompleted', title: 'notify.shortCompleted',
    label: 'settings.scenario.completed', example: 'settings.scenario.completedExample',
  },
  error: {
    group: 'turn', field: 'notifyError', title: 'notify.shortError',
    label: 'settings.scenario.error', example: 'settings.scenario.errorExample',
  },
  aborted: {
    group: 'turn', field: 'notifyAborted', title: 'notify.shortAborted',
    label: 'settings.scenario.aborted', example: 'settings.scenario.abortedExample',
  },
  blocked: {
    group: 'turn', field: 'notifyBlocked', title: 'notify.shortBlocked',
    label: 'settings.scenario.blocked', example: 'settings.scenario.blockedExample',
  },
  'max-tokens': {
    group: 'turn', field: 'notifyMaxTokens', title: 'notify.shortMaxTokens',
    label: 'settings.scenario.maxTokens', example: 'settings.scenario.maxTokensExample',
  },
  approval: {
    group: 'pending', field: 'notifyApproval', title: 'notify.shortApproval',
    label: 'settings.scenario.approval', example: 'settings.scenario.approvalExample',
  },
  question: {
    group: 'pending', field: 'notifyQuestion', title: 'notify.shortQuestion',
    label: 'settings.scenario.question', example: 'settings.scenario.questionExample',
  },
  'plan-review': {
    group: 'pending', field: 'notifyPlanReview', title: 'notify.shortPlanReview',
    label: 'settings.scenario.planReview', example: 'settings.scenario.planReviewExample',
  },
  reminder: { group: 'reminder', title: 'notify.shortReminder', label: 'settings.scenario.reminder' },
} as const satisfies Record<NotifyScenario, ScenarioConfig>

export const OUTCOMES = SCENARIO_IDS.filter((id): id is NotifyReason => SCENARIOS[id].group === 'turn')
export const PENDING = SCENARIO_IDS.filter((id): id is PendingKind => SCENARIOS[id].group === 'pending')

export function fallbackBody(
  scenario: NotifyScenario,
  t: (key: NotifyKey, params?: Record<string, string>) => string,
  minutes: number,
): string {
  switch (SCENARIOS[scenario].group) {
    case 'turn': return t('notify.emptyBody')
    case 'pending': return t('notify.pendingBody')
    case 'reminder': return t('notify.reminderBody', { minutes: String(minutes) })
  }
}
