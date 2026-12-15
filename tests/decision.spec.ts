import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type NotifySettings } from '../src/types.ts'
import {
  DEDUPE_MS,
  decideNotification,
  isSoundOnly,
  scenarioEnabled,
  scenarioOfPending,
  scenarioOfReason,
  scenarioSound,
} from '../src/client/decision.ts'
import { SCENARIO_IDS } from '../src/scenarios.ts'

/** Settings with overrides. */
function settings(patch: Partial<NotifySettings> = {}): NotifySettings {
  return { ...DEFAULT_SETTINGS, ...patch }
}

/** A mainView-retained session set. */
function viewed(...ids: string[]): Set<string> {
  return new Set(ids)
}

/** One decision input with defaults. */
function input(patch: Partial<Parameters<typeof decideNotification>[0]> = {}) {
  return {
    settings: settings(),
    trigger: { kind: 'turn', reason: 'completed' } as const,
    sessionId: 's1',
    focused: false,
    dedupeKey: 's1:turn:1',
    now: 10_000,
    recent: new Map<string, number>(),
    ...patch,
  }
}

describe('notification decision', () => {
  it('notifies for an enabled outcome', () => {
    expect(decideNotification(input())).not.toBeNull()
  })

  it('silences successful automatic Mnemon review by default and honours opt-out', () => {
    const trigger = { kind: 'turn', reason: 'completed', mnemonIdleReview: true } as const
    expect(decideNotification(input({ trigger }))).toBeNull()
    expect(decideNotification(input({ trigger, settings: settings({ silenceMnemonIdleReview: false }) }))).not.toBeNull()
    expect(decideNotification(input({ trigger: { ...trigger, reason: 'error' } }))).not.toBeNull()
    expect(decideNotification(input({ trigger: { kind: 'pending', pending: 'approval' } }))).not.toBeNull()
  })

  it('stays silent when the master switch is off', () => {
    expect(decideNotification(input({ settings: settings({ enabled: false }) }))).toBeNull()
  })

  it('stays silent when the per-outcome switch is off', () => {
    expect(decideNotification(input({ settings: settings({ notifyError: false }), trigger: { kind: 'turn', reason: 'error' } }))).toBeNull()
  })

  it('honours each per-outcome switch', () => {
    expect(decideNotification(input({ trigger: { kind: 'turn', reason: 'aborted' } }))).toBeNull()
    expect(decideNotification(input({ trigger: { kind: 'turn', reason: 'aborted' }, settings: settings({ notifyAborted: true }) }))).not.toBeNull()
    expect(decideNotification(input({ trigger: { kind: 'turn', reason: 'blocked' } }))).not.toBeNull()
    expect(decideNotification(input({ trigger: { kind: 'turn', reason: 'max-tokens' } }))).not.toBeNull()
  })

  it('treats a subagent session per the chosen gear', () => {
    // quiet (default): the finished turn is silent, waits still decide.
    expect(decideNotification(input({ sessionOrigin: 'subagent' }))).toBeNull()
    for (const pending of ['approval', 'question', 'plan-review'] as const) {
      expect(decideNotification(input({
        sessionOrigin: 'subagent',
        trigger: { kind: 'pending', pending },
      }))).not.toBeNull()
    }
    // all: the turn notifies like an ordinary session.
    expect(decideNotification(input({
      sessionOrigin: 'subagent',
      settings: settings({ subagentMode: 'all' }),
    }))).not.toBeNull()
    // silent: even a wait is dropped.
    expect(decideNotification(input({
      sessionOrigin: 'subagent',
      settings: settings({ subagentMode: 'silent' }),
      trigger: { kind: 'pending', pending: 'approval' },
    }))).toBeNull()
    // An ordinary conversation is never affected by the gear.
    expect(decideNotification(input({ settings: settings({ subagentMode: 'silent' }) }))).not.toBeNull()
  })

  it('honours each blocking-interaction switch', () => {
    const approval = input({ trigger: { kind: 'pending', pending: 'approval' } })
    expect(decideNotification(approval)).not.toBeNull()
    expect(decideNotification({ ...approval, settings: settings({ notifyApproval: false }) })).toBeNull()
    expect(decideNotification(input({ trigger: { kind: 'pending', pending: 'question' } }))).not.toBeNull()
    expect(decideNotification(input({ trigger: { kind: 'pending', pending: 'plan-review' } }))).not.toBeNull()
  })

  it('suppresses the viewed session while DSH is in the foreground (default background mode)', () => {
    // Foreground-gating is conversation-scoped: a focused window silences only the
    // session you are actually viewing; other sessions still notify.
    expect(decideNotification(input({ focused: true }))).not.toBeNull()
    expect(decideNotification(input({ focused: true, viewedSessionIds: viewed('s1') }))).toBeNull()
    expect(decideNotification(input({ focused: false, viewedSessionIds: viewed('s1') }))).not.toBeNull()
  })

  it('mutes the viewed session in every state with the never mode', () => {
    // Default (background mode) + background: the viewed session notifies.
    expect(decideNotification(input({ viewedSessionIds: viewed('s1') }))).not.toBeNull()
    expect(decideNotification(input({ viewedSessionIds: viewed('s1'), trigger: { kind: 'pending', pending: 'approval' } }))).not.toBeNull()
    // Never mode: the viewed session (s1) is muted in every situation, even in the background.
    expect(decideNotification(input({ viewedSessionIds: viewed('s1'), settings: settings({ viewedSessionMode: 'never' }) }))).toBeNull()
    expect(decideNotification(input({ viewedSessionIds: viewed('s1'), settings: settings({ viewedSessionMode: 'never' }), trigger: { kind: 'pending', pending: 'approval' } }))).toBeNull()
    // A different session still notifies.
    expect(decideNotification(input({ viewedSessionIds: viewed('s2') }))).not.toBeNull()
    // No tracked session: nothing is muted by this rule.
    expect(decideNotification(input({ sessionId: 's1' }))).not.toBeNull()
    // Focused + viewing this session: the foreground rule silences it.
    expect(decideNotification(input({ viewedSessionIds: viewed('s1'), focused: true }))).toBeNull()
  })

  it('lets background and never modes silence the viewed session, and always mode bypass it', () => {
    // Focus alone, on a session you are not viewing, does not silence it.
    expect(decideNotification(input({ focused: true }))).not.toBeNull()
    // always mode leaves that non-viewed session notifying.
    expect(decideNotification(input({ focused: true, settings: settings({ viewedSessionMode: 'always' }) }))).not.toBeNull()
    // Focus + viewing the same session: background mode silences it.
    expect(decideNotification(input({ focused: true, viewedSessionIds: viewed('s1') }))).toBeNull()
    // always mode -> focus no longer silences even the viewed session.
    expect(decideNotification(input({
      focused: true,
      viewedSessionIds: viewed('s1'),
      settings: settings({ viewedSessionMode: 'always' }),
    }))).not.toBeNull()
    // never mode silences the viewed session regardless of focus.
    expect(decideNotification(input({
      focused: false,
      viewedSessionIds: viewed('s1'),
      settings: settings({ viewedSessionMode: 'never' }),
    }))).toBeNull()
  })

  it('drops a repeat of the same key inside the dedupe window but not after it', () => {
    const recent = new Map<string, number>([['s1:turn:1', 9_000]])
    expect(decideNotification(input({ recent, now: 9_000 + DEDUPE_MS - 1 }))).toBeNull()
    expect(decideNotification(input({ recent, now: 9_000 + DEDUPE_MS }))).not.toBeNull()
  })

  it('keeps two different requests apart even in the same millisecond', () => {
    const recent = new Map<string, number>([['s1:request:r1', 5_000]])
    const second = decideNotification(input({
      recent,
      now: 5_000,
      dedupeKey: 's1:request:r2',
      trigger: { kind: 'pending', pending: 'approval' },
    }))
    expect(second).not.toBeNull()
  })

  it('carries the situation and its sound into the decision', () => {
    expect(decideNotification(input())?.scenario).toBe('completed')
    expect(decideNotification(input())?.sound).toBe('file:chimes')
    expect(decideNotification(input({ settings: settings({ mode: 'notify' }) }))?.sound).toBe('silent')
    // Sound-only mode still decides normally; the caller just never raises a toast.
    expect(decideNotification(input({ settings: settings({ mode: 'sound' }) }))?.sound).toBe('file:chimes')
    expect(isSoundOnly(settings({ mode: 'sound' }))).toBe(true)
    expect(isSoundOnly(settings({ mode: 'notify' }))).toBe(false)
    expect(isSoundOnly(settings())).toBe(false)
  })

  it('maps each trigger to its own situation and sound', () => {
    expect(decideNotification(input({ trigger: { kind: 'turn', reason: 'error' } }))?.sound).toBe('file:error')
    // 'aborted' is off by default, so it needs its own switch to be decided.
    expect(decideNotification(input({
      settings: settings({ notifyAborted: true }),
      trigger: { kind: 'turn', reason: 'aborted' },
    }))?.scenario).toBe('aborted')
    for (const pending of ['approval', 'question', 'plan-review'] as const) {
      expect(decideNotification(input({ trigger: { kind: 'pending', pending } }))?.scenario).toBe(pending)
      expect(decideNotification(input({ trigger: { kind: 'pending', pending } }))?.sound).toBe('file:ding')
    }
  })

  it('lets each situation be silenced or reconfigured on its own', () => {
    const custom = settings({ sounds: { ...DEFAULT_SETTINGS.sounds, error: 'file:tada', approval: 'silent' } })
    expect(decideNotification(input({ settings: custom, trigger: { kind: 'turn', reason: 'error' } }))?.sound).toBe('file:tada')
    expect(decideNotification(input({ settings: custom, trigger: { kind: 'pending', pending: 'approval' } }))?.sound).toBe('silent')
  })

  it('mutes every situation in notify-only mode and keeps the choice in sound-only mode', () => {
    expect(scenarioSound(settings({ mode: 'notify' }), 'completed')).toBe('silent')
    expect(scenarioSound(settings({ mode: 'notify' }), 'reminder')).toBe('silent')
    expect(scenarioSound(settings(), 'reminder')).toBe('file:exclamation')
    expect(scenarioSound(settings({ mode: 'sound' }), 'completed')).toBe('file:chimes')
  })

  it('treats the reminder as enabled while any waiting situation is on', () => {
    expect(scenarioEnabled(settings(), 'reminder')).toBe(true)
    expect(scenarioEnabled(settings({ notifyApproval: false, notifyQuestion: false, notifyPlanReview: false }), 'reminder')).toBe(false)
    expect(scenarioEnabled(settings({ notifyAborted: true }), 'aborted')).toBe(true)
    expect(scenarioEnabled(settings(), 'aborted')).toBe(false)
  })

  it('maps every reason and pending kind to its situation', () => {
    const reasons = { completed: 'completed', error: 'error', aborted: 'aborted', blocked: 'blocked', 'max-tokens': 'max-tokens' } as const
    for (const [reason, scenario] of Object.entries(reasons)) {
      expect(scenarioOfReason(reason as keyof typeof reasons)).toBe(scenario)
    }
    const pendings = { approval: 'approval', question: 'question', 'plan-review': 'plan-review' } as const
    for (const [kind, scenario] of Object.entries(pendings)) {
      expect(scenarioOfPending(kind as keyof typeof pendings)).toBe(scenario)
    }
    expect(SCENARIO_IDS).toContain('reminder')
  })
})

describe('policy combination', () => {
  it('silences an automatic Mnemon review inside a subagent session too', () => {
    // Both policies agree on silence: the Mnemon idle-review rule and the
    // subagent quiet gear both suppress a completed subagent turn.
    const trigger = { kind: 'turn', reason: 'completed', mnemonIdleReview: true } as const
    expect(decideNotification(input({ trigger, sessionOrigin: 'subagent' }))).toBeNull()
  })

  it('lets a subagent quiet-gear approval through while the turn is silent', () => {
    expect(decideNotification(input({
      sessionOrigin: 'subagent',
      trigger: { kind: 'pending', pending: 'approval' },
    }))).not.toBeNull()
  })

  it('drops a subagent silent-gear wait entirely', () => {
    // The silent gear mutes every pending kind; the caller also drops the wait
    // itself so its reminder can never fire later.
    expect(decideNotification(input({
      sessionOrigin: 'subagent',
      settings: settings({ subagentMode: 'silent' }),
      trigger: { kind: 'pending', pending: 'approval' },
    }))).toBeNull()
    expect(decideNotification(input({
      sessionOrigin: 'subagent',
      settings: settings({ subagentMode: 'silent' }),
      trigger: { kind: 'pending', pending: 'question' },
    }))).toBeNull()
  })

  it('never mode mutes a viewed session even while unfocused', () => {
    expect(decideNotification(input({
      viewedSessionIds: viewed('s1'),
      focused: false,
      settings: settings({ viewedSessionMode: 'never' }),
    }))).toBeNull()
  })

  it('background mode notifies a viewed session while unfocused', () => {
    expect(decideNotification(input({ viewedSessionIds: viewed('s1'), focused: false }))).not.toBeNull()
  })

  it('applies the Mnemon idle-review rule to the desktop notification', () => {
    const mnemon = { kind: 'turn', reason: 'completed', mnemonIdleReview: true } as const
    // Silence on: suppressed.
    expect(decideNotification(input({ trigger: mnemon }))).toBeNull()
    // Silence off: decide normally.
    expect(decideNotification(input({ trigger: mnemon, settings: settings({ silenceMnemonIdleReview: false }) }))).not.toBeNull()
    // A non-Mnemon completed turn is never caught by the rule.
    const ordinary = { kind: 'turn', reason: 'completed', mnemonIdleReview: false } as const
    expect(decideNotification(input({ trigger: ordinary }))).not.toBeNull()
    // A non-completed reason is not affected by the Mnemon rule at all.
    const errorTurn = { kind: 'turn', reason: 'error', mnemonIdleReview: true } as const
    expect(decideNotification(input({ trigger: errorTurn }))).not.toBeNull()
  })
  it('lets an exempt session bypass the subagent gear and the viewed-session mode', () => {
    const exempt = { sessionOrigin: 'subagent', sessionExempt: true } as const
    expect(decideNotification(input({ ...exempt, settings: settings({ subagentMode: 'silent' }) }))).not.toBeNull()
    expect(decideNotification(input({
      ...exempt,
      viewedSessionIds: viewed('s1'),
      focused: true,
      settings: settings({ viewedSessionMode: 'never' }),
    }))).not.toBeNull()
  })

  it('does not let an exemption bypass the master, situation or Mnemon rules', () => {
    const exempt = { sessionExempt: true } as const
    expect(decideNotification(input({ ...exempt, settings: settings({ enabled: false }) }))).toBeNull()
    expect(decideNotification(input({ ...exempt, settings: settings({ notifyCompleted: false }) }))).toBeNull()
    expect(decideNotification(input({
      ...exempt,
      trigger: { kind: 'turn', reason: 'completed', mnemonIdleReview: true },
    }))).toBeNull()
  })
})
