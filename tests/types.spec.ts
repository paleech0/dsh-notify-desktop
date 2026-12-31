import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, NOTIFY_REASONS } from '../src/types.ts'
import { SCENARIO_IDS } from '../src/scenarios.ts'

describe('notification contract', () => {
  it('ships every switch on by default except the noisy outcomes', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      enabled: true,
      mode: 'both',
      sounds: {
        completed: 'file:chimes',
        error: 'file:error',
        aborted: 'file:chimes',
        blocked: 'file:chimes',
        'max-tokens': 'file:chimes',
        approval: 'file:ding',
        question: 'file:ding',
        'plan-review': 'file:ding',
        reminder: 'file:exclamation',
      },
      texts: {
        completed: 'default',
        error: 'default',
        aborted: 'default',
        blocked: 'default',
        'max-tokens': 'default',
        approval: 'default',
        question: 'default',
        'plan-review': 'default',
        reminder: 'default',
      },
      volumes: {
        completed: 50,
        error: 50,
        aborted: 50,
        blocked: 50,
        'max-tokens': 50,
        approval: 50,
        question: 50,
        'plan-review': 50,
        reminder: 50,
      },
      legacyText: null,
      notifyCompleted: true,
      notifyError: true,
      notifyAborted: false,
      notifyBlocked: true,
      notifyMaxTokens: true,
      subagentMode: 'quiet',
      notifyApproval: true,
      notifyQuestion: true,
      notifyPlanReview: true,
      viewedSessionMode: 'background',
      exemptions: [],
      remindAfterMinutes: 10,
      reminderMode: 'once',
      remindEveryMinutes: 5,
      language: 'auto',
    })
  })

  it('keys both per-situation maps by every scenario', () => {
    expect(Object.keys(DEFAULT_SETTINGS.sounds)).toEqual([...SCENARIO_IDS])
    expect(Object.keys(DEFAULT_SETTINGS.texts)).toEqual([...SCENARIO_IDS])
  })

  it('accepts exactly the five notifiable turn-end reasons', () => {
    expect([...NOTIFY_REASONS]).toEqual(['completed', 'error', 'aborted', 'blocked', 'max-tokens'])
  })
})
