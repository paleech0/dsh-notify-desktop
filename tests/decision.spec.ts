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

  it('suppresses the viewed session while DSH is in the foreground', () => {
    // Foreground-gating is conversation-scoped: a focused window silences only the
    // session you are actually viewing; other sessions still notify.
    expect(decideNotification(input({ focused: true }))).not.toBeNull()
    expect(decideNotification(input({ focused: true, activeSessionId: 's1' }))).toBeNull()
    expect(decideNotification(input({ focused: false, activeSessionId: 's1' }))).not.toBeNull()
  })

  it('mutes the viewed session only when its always-mute switch is off', () => {
    // Default (notifyViewedUnfocused on) + background: the viewed session notifies.
    expect(decideNotification(input({ activeSessionId: 's1' }))).not.toBeNull()
    expect(decideNotification(input({ activeSessionId: 's1', trigger: { kind: 'pending', pending: 'approval' } }))).not.toBeNull()
    // Switch off: the viewed session (s1) is muted in every situation, even in the background.
    expect(decideNotification(input({ activeSessionId: 's1', settings: settings({ notifyViewedUnfocused: false }) }))).toBeNull()
    expect(decideNotification(input({ activeSessionId: 's1', settings: settings({ notifyViewedUnfocused: false }), trigger: { kind: 'pending', pending: 'approval' } }))).toBeNull()
    // A different session still notifies.
    expect(decideNotification(input({ activeSessionId: 's2' }))).not.toBeNull()
    // No tracked session: nothing is muted by this rule.
    expect(decideNotification(input({ sessionId: 's1' }))).not.toBeNull()
    // Focused + viewing this session: the foreground rule silences it.
    expect(decideNotification(input({ activeSessionId: 's1', focused: true }))).toBeNull()
  })

  it('lets the foreground rule and the viewed rule each silence the viewed session', () => {
    // Focus alone, on a session you are not viewing, does not silence it.
    expect(decideNotification(input({ focused: true }))).not.toBeNull()
    // Turning the foreground switch off leaves that non-viewed session notifying.
    expect(decideNotification(input({ focused: true, settings: settings({ notifyForeground: false }) }))).not.toBeNull()
    // Focus + viewing the same session: the foreground switch silences it.
    expect(decideNotification(input({ focused: true, activeSessionId: 's1' }))).toBeNull()
    // Foreground switch off -> focus no longer silences even the viewed session.
    expect(decideNotification(input({
      focused: true,
      activeSessionId: 's1',
      settings: settings({ notifyForeground: false }),
    }))).not.toBeNull()
    // The viewed always-mute switch silences the viewed session regardless of focus.
    expect(decideNotification(input({
      focused: false,
      activeSessionId: 's1',
      settings: settings({ notifyViewedUnfocused: false }),
    }))).toBeNull()
  })

  it('reads a separate pair of switches for the push channel', () => {
    // Push has its own foreground switch, scoped to the viewed session like the desktop one.
    expect(decideNotification(input({ channel: 'push', focused: true, activeSessionId: 's1' }))).toBeNull()
    expect(decideNotification(input({ channel: 'push', focused: true, activeSessionId: 's1', settings: settings({ pushNotifyForeground: false }) }))).not.toBeNull()
    // The desktop channel keeps its own foreground switch: push off does not affect it.
    expect(decideNotification(input({ focused: true, activeSessionId: 's1', settings: settings({ pushNotifyForeground: false }) }))).toBeNull()
    // The push viewed switch gates only the push channel, and vice versa.
    expect(decideNotification(input({ channel: 'push', activeSessionId: 's1', settings: settings({ pushNotifyViewedUnfocused: false }) }))).toBeNull()
    expect(decideNotification(input({ activeSessionId: 's1', settings: settings({ pushNotifyViewedUnfocused: false }) }))).not.toBeNull()
    expect(decideNotification(input({ channel: 'push', activeSessionId: 's1', settings: settings({ notifyViewedUnfocused: false }) }))).not.toBeNull()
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

  it('mutes a viewed session with notifications disabled even while unfocused', () => {
    expect(decideNotification(input({
      activeSessionId: 's1',
      focused: false,
      settings: settings({ notifyViewedUnfocused: false }),
    }))).toBeNull()
  })

  it('notifies a viewed session with notifications enabled while unfocused', () => {
    expect(decideNotification(input({ activeSessionId: 's1', focused: false }))).not.toBeNull()
  })

  it('keeps the two channels independent under a combined view + focus state', () => {
    // Desktop foreground-gated off, push on: the push survives while desktop is muted.
    const base = {
      focused: true,
      activeSessionId: 's1',
      settings: settings({ pushNotifyForeground: false }),
    } as const
    expect(decideNotification(input(base))).toBeNull()
    expect(decideNotification(input({ ...base, channel: 'push' }))).not.toBeNull()
  })

  it('lets the push channel fire while the desktop channel is suppressed (push-only)', () => {
    // Desktop foreground toggle on (default), push toggle off: a focused viewed
    // session mutes the desktop toast but the push still goes out.
    const base = {
      focused: true,
      activeSessionId: 's1',
      settings: settings({ pushNotifyForeground: false }),
    } as const
    expect(decideNotification(input(base))).toBeNull()
    expect(decideNotification(input({ ...base, channel: 'push' }))).not.toBeNull()
    // And the reverse: desktop on, push off → the desktop toast fires, no push.
    const flipped = {
      focused: true,
      activeSessionId: 's1',
      settings: settings({ notifyForeground: false, pushNotifyForeground: true }),
    } as const
    expect(decideNotification(input(flipped))).not.toBeNull()
    expect(decideNotification(input({ ...flipped, channel: 'push' }))).toBeNull()
  })

  it('keeps desktop delivery while the push channel is muted in the background', () => {
    // Push viewed-session toggle off, desktop on: the viewed session in the
    // background still toasts on desktop but is not pushed.
    const base = {
      focused: false,
      activeSessionId: 's1',
      settings: settings({ pushNotifyViewedUnfocused: false }),
    } as const
    expect(decideNotification(input(base))).not.toBeNull()
    expect(decideNotification(input({ ...base, channel: 'push' }))).toBeNull()
  })

  it('applies the Mnemon idle-review rule to BOTH channels from the same trigger', () => {
    // The push channel must read the same mnemonIdleReview field the desktop one
    // does: a shared trigger means the two can never disagree on a Mnemon
    // review, whatever their independent foreground / viewed toggles say.
    const mnemon = { kind: 'turn', reason: 'completed', mnemonIdleReview: true } as const
    // Silence on: both channels suppress.
    expect(decideNotification(input({ trigger: mnemon }))).toBeNull()
    expect(decideNotification(input({ trigger: mnemon, channel: 'push' }))).toBeNull()
    // Silence off: both channels decide normally.
    expect(decideNotification(input({ trigger: mnemon, settings: settings({ silenceMnemonIdleReview: false }) }))).not.toBeNull()
    expect(decideNotification(input({
      trigger: mnemon,
      settings: settings({ silenceMnemonIdleReview: false }),
      channel: 'push',
    }))).not.toBeNull()
    // A non-Mnemon completed turn is never caught by the rule.
    const ordinary = { kind: 'turn', reason: 'completed', mnemonIdleReview: false } as const
    expect(decideNotification(input({ trigger: ordinary }))).not.toBeNull()
    expect(decideNotification(input({ trigger: ordinary, channel: 'push' }))).not.toBeNull()
    // A non-completed reason is not affected by the Mnemon rule at all.
    const errorTurn = { kind: 'turn', reason: 'error', mnemonIdleReview: true } as const
    expect(decideNotification(input({ trigger: errorTurn }))).not.toBeNull()
    expect(decideNotification(input({ trigger: errorTurn, channel: 'push' }))).not.toBeNull()
  })

  it('keeps the channels independent under a shared Mnemon trigger (push-only survives)', () => {
    // Desktop foreground-gated off for push, on for desktop; a Mnemon review
    // with silence off must still let the push through while the desktop is
    // foreground-gated — the shared trigger must not flatten the toggle pair.
    const mnemon = { kind: 'turn', reason: 'completed', mnemonIdleReview: true } as const
    const base = {
      focused: true,
      activeSessionId: 's1',
      settings: settings({ silenceMnemonIdleReview: false, pushNotifyForeground: false }),
    } as const
    expect(decideNotification(input({ ...base, trigger: mnemon }))).toBeNull()
    expect(decideNotification(input({ ...base, trigger: mnemon, channel: 'push' }))).not.toBeNull()
  })
})
