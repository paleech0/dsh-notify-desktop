/**
 * The notification decision: everything between "the session list changed" and
 * "show a toast", expressed as pure functions over injected clock and view
 * state. No DOM read and no `Date.now()` happens in here, so every rule is
 * unit-testable.
 *
 * Semantics follow the ZCode reference behaviour: master switch, per-situation
 * switch, edge-triggered only, a short de-duplication window keyed by turn or
 * request id, and no toast while the user is already looking at that session.
 * Every toast also carries its situation, which is what the per-situation sound
 * and popup-text choices are keyed by.
 */
import type { NotifyReason, NotifySettings, PendingKind, SoundId } from '../types.ts'
import type { NotifyScenario } from '../scenarios.ts'

/** The de-duplication window: two identical signals inside it collapse into one. */
export const DEDUPE_MS = 3000

/** Map a raw projection reason to a notifiable reason, or undefined when unknown. */
export function asReason(reason: string | undefined): NotifyReason | undefined {
  switch (reason) {
    case 'completed':
    case 'error':
    case 'aborted':
    case 'blocked':
    case 'max-tokens':
      return reason
    default:
      return undefined
  }
}

/** Whether the per-outcome switch for a turn-end reason is on. */
export function reasonEnabled(settings: NotifySettings, reason: NotifyReason): boolean {
  switch (reason) {
    case 'completed': return settings.notifyCompleted
    case 'error': return settings.notifyError
    case 'aborted': return settings.notifyAborted
    case 'blocked': return settings.notifyBlocked
    case 'max-tokens': return settings.notifyMaxTokens
  }
}

/** Whether the switch for one kind of blocking interaction is on. */
export function pendingEnabled(settings: NotifySettings, kind: PendingKind): boolean {
  switch (kind) {
    case 'approval': return settings.notifyApproval
    case 'question': return settings.notifyQuestion
    case 'plan-review': return settings.notifyPlanReview
  }
}

/** What triggered this decision. */
export type NotifyTrigger =
  | { readonly kind: 'turn'; readonly reason: NotifyReason; readonly mnemonIdleReview?: boolean }
  | { readonly kind: 'pending'; readonly pending: PendingKind }

/** The situation one turn-end reason belongs to. */
export function scenarioOfReason(reason: NotifyReason): NotifyScenario {
  switch (reason) {
    case 'completed': return 'completed'
    case 'error': return 'error'
    case 'aborted': return 'aborted'
    case 'blocked': return 'blocked'
    case 'max-tokens': return 'max-tokens'
  }
}

/** The situation one blocking interaction belongs to. */
export function scenarioOfPending(kind: PendingKind): NotifyScenario {
  switch (kind) {
    case 'approval': return 'approval'
    case 'question': return 'question'
    case 'plan-review': return 'plan-review'
  }
}

/** The situation one trigger belongs to. */
export function scenarioOfTrigger(trigger: NotifyTrigger): NotifyScenario {
  return trigger.kind === 'turn' ? scenarioOfReason(trigger.reason) : scenarioOfPending(trigger.pending)
}

/**
 * Whether a situation is switched on.
 *
 * The reminder has no switch of its own: it only exists while at least one
 * waiting situation is enabled, and each tracked wait is additionally filtered
 * by its own kind inside {@link dueReminders}.
 * @param settings - the live settings.
 * @param scenario - the situation to test.
 * @returns true when the situation may notify.
 */
export function scenarioEnabled(settings: NotifySettings, scenario: NotifyScenario): boolean {
  switch (scenario) {
    case 'completed': return settings.notifyCompleted
    case 'error': return settings.notifyError
    case 'aborted': return settings.notifyAborted
    case 'blocked': return settings.notifyBlocked
    case 'max-tokens': return settings.notifyMaxTokens
    case 'approval': return settings.notifyApproval
    case 'question': return settings.notifyQuestion
    case 'plan-review': return settings.notifyPlanReview
    case 'reminder':
      return settings.notifyApproval || settings.notifyQuestion || settings.notifyPlanReview
  }
}

/**
 * The sound one situation plays.
 *
 * `sound`-only mode plays the situation's own choice; `notify`-only mode mutes
 * every toast (the sound-only route never runs for it); `both` is the
 * historical behaviour. The old `soundEnabled` boolean and its AND with the
 * master switch collapse into this one field.
 * @param settings - the live settings.
 * @param scenario - the situation.
 * @returns the chosen sound, or 'silent' when toasts are muted.
 */
export function scenarioSound(settings: NotifySettings, scenario: NotifyScenario): SoundId {
  return settings.mode === 'notify' ? 'silent' : settings.sounds[scenario]
}

/**
 * Whether a notification in this mode plays a sound without raising a toast.
 * The caller routes the decision to the host's sound-only route instead of
 * showing anything.
 * @param settings - the live settings.
 * @returns true when nothing visual is raised.
 */
export function isSoundOnly(settings: NotifySettings): boolean {
  return settings.mode === 'sound'
}

/**
 * Whether this trigger from a subagent-origin session must stay silent.
 *
 * `all` never mutes; `silent` mutes every trigger (turn ends, approvals,
 * questions — and the caller also drops the reminder for that session);
 * `quiet` mutes only the finished turn, which is the burst this exists for.
 * @param settings - the live settings.
 * @param trigger - what raised the signal.
 * @returns true when the signal must not become a toast.
 */
export function subagentMuted(settings: NotifySettings, trigger: NotifyTrigger): boolean {
  if (settings.subagentMode === 'all') return false
  if (settings.subagentMode === 'silent') return true
  return trigger.kind === 'turn'
}

/** A decision to show one toast. */
export interface NotifyDecision {
  /** The situation the signal belongs to. */
  readonly scenario: NotifyScenario
  /** The sound this toast plays ('silent' included). */
  readonly sound: SoundId
  /** The de-duplication key this decision claims. */
  readonly dedupeKey: string
}

/** The full input of one decision, all of it injected. */
export interface DecisionInput {
  readonly settings: NotifySettings
  readonly trigger: NotifyTrigger
  /** The session the signal belongs to. */
  readonly sessionId: string
  /**
   * The session list row's `origin`; `'subagent'` marks a delegated child
   * session (the sidebar hides those rows by the same field). Absent for an
   * ordinary conversation and for a user's own fork.
   */
  readonly sessionOrigin?: 'subagent'
  /**
   * The session the user is currently viewing (the one they last opened in the
   * sidebar), or undefined when that is not known. When it matches `sessionId`,
   * the two viewed-session rules apply: the foreground toggle suppresses it while
   * the window has focus, and a disabled viewed toggle suppresses it even in the
   * background — because its outcome is on screen.
   */
  readonly activeSessionId?: string
  /** Whether the application window has focus. */
  readonly focused: boolean
  /**
   * Which delivery channel this decision is for. `'desktop'` (the default) reads
   * the `notifyForeground` / `notifyViewedUnfocused` pair; `'push'` reads the
   * independent `pushNotifyForeground` / `pushNotifyViewedUnfocused` pair, so the
   * phone push can be configured apart from the desktop toast.
   */
  readonly channel?: 'desktop' | 'push'
  /** The de-duplication key for this exact signal. */
  readonly dedupeKey: string
  /** Injected clock (ms). */
  readonly now: number
  /** Recently shown dedupe keys with their timestamps. */
  readonly recent: ReadonlyMap<string, number>
  /** The window inside which an identical key is dropped. */
  readonly dedupeWindowMs?: number
}

/**
 * Decide whether one signal becomes a toast.
 * @param input - the settings, trigger, view state, clock, and dedupe memory.
 * @returns the decision, or null when this signal must stay silent.
 */
export function decideNotification(input: DecisionInput): NotifyDecision | null {
  const { settings, trigger } = input
  if (!settings.enabled) return null
  if (trigger.kind === 'turn' && trigger.reason === 'completed'
    && trigger.mnemonIdleReview === true && settings.silenceMnemonIdleReview) return null
  const scenario = scenarioOfTrigger(trigger)
  if (!scenarioEnabled(settings, scenario)) return null
  // A subagent session's finished turn is a step inside its parent turn: one
  // delegation would otherwise raise a burst of toasts for work nobody asked to
  // be told about. The chosen gear decides how far the muting goes; approvals
  // and questions are only dropped in the `silent` gear.
  if (input.sessionOrigin === 'subagent' && subagentMuted(settings, trigger)) return null
  // Is this signal about the conversation the user is actually looking at? That
  // is the one case this feature is about: a toast is redundant only when its own
  // session is the one on screen. DSH exposes no "currently open session" signal,
  // so `activeSessionId` is the last session opened in the sidebar; when tracking
  // is unavailable it is undefined and both rules below no-op.
  const viewed = input.activeSessionId !== undefined && input.sessionId === input.activeSessionId
  // Foreground rule: when the session being notified *is* the one you are viewing
  // and the window has focus, its outcome is already on screen, so stay silent.
  // Non-viewed sessions still notify even while the window is focused — they are
  // not on screen. Each channel opts out independently via its own toggle
  // (desktop `notifyForeground`, push `pushNotifyForeground`).
  const channel = input.channel ?? 'desktop'
  const foregroundNoNotify = channel === 'push' ? settings.pushNotifyForeground : settings.notifyForeground
  if (viewed && input.focused && foregroundNoNotify) return null
  // The viewed-session rule is independent of the foreground rule: with its own
  // toggle off, a viewed session is muted in the background too (and in the
  // foreground, whether or not the foreground toggle is on). The UI only
  // *displays* this toggle as greyed + checked while the foreground toggle is on
  // (visual coupling, its stored value untouched), so the decision always reads
  // the stored per-channel value on its own.
  const viewedUnfocused = channel === 'push' ? settings.pushNotifyViewedUnfocused : settings.notifyViewedUnfocused
  if (viewed && !viewedUnfocused) return null
  const window = input.dedupeWindowMs ?? DEDUPE_MS
  const seenAt = input.recent.get(input.dedupeKey)
  if (seenAt !== undefined && input.now - seenAt < window) return null
  return {
    scenario,
    sound: scenarioSound(settings, scenario),
    dedupeKey: input.dedupeKey,
  }
}

/**
 * Record one shown decision in the dedupe memory, pruning entries older than
 * the window so the map cannot grow without bound.
 * @param recent - the existing memory (mutated in place).
 * @param dedupeKey - the key to record.
 * @param now - the current clock (ms).
 * @param windowMs - the retention window.
 */
export function rememberDecision(
  recent: Map<string, number>,
  dedupeKey: string,
  now: number,
  windowMs: number = DEDUPE_MS,
): void {
  recent.set(dedupeKey, now)
  for (const [key, at] of recent) {
    if (now - at >= windowMs) recent.delete(key)
  }
}
