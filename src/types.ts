/**
 * dsh-notify-desktop shared contract: the host projection's wire payload and
 * the client's persisted preferences.
 *
 * The host half registers one session projection (the session-projection seam
 * delivers it to every browser client without any harness allowlist change);
 * the client half reads it off the session list's `projectionValues`, decides
 * whether a Windows notification is warranted, and shows it. No harness source
 * is touched and no forwarded-event allowlist is extended.
 */
import type {} from '@deepseek-ai/dsh-session-projection/types'
import {
  SCENARIO_IDS,
  type NotifyScenario,
} from './scenarios.ts'

/** Why a turn ended, restricted to the kinds worth a notification. */
export type NotifyReason = 'completed' | 'error' | 'aborted' | 'blocked' | 'max-tokens'

/** A live user interaction currently blocking a session. */
export type PendingKind = 'approval' | 'question' | 'plan-review'

/** One blocking interaction, keyed by the id its decision will arrive with. */
export interface PendingInteraction {
  /** Which interaction this is; `plan-review` is a question tagged with the plan-review intent. */
  readonly kind: PendingKind
  /** Approval request id or tool call id — the de-duplication key for notifications. */
  readonly requestId: string
  /** One-line human summary (tool name / approval reason / question header). */
  readonly summary: string
}

/**
 * The host projection's wire payload: the last finished turn plus every
 * interaction currently waiting on the user.
 */
export interface NotifyProjectionValue {
  /** The turn number that last ended (0 before the first finished turn). */
  readonly turn: number
  /** Why it ended — the raw TurnEndReason kind; the client maps the five known kinds. */
  readonly reason: string
  /** The turn's final assistant text, bounded host-side. */
  readonly body: string
  /** A successful turn initiated solely by Mnemon's automatic idle review. */
  readonly mnemonIdleReview?: boolean | undefined
  /** Every blocking interaction, in first-seen order. */
  readonly pending: readonly PendingInteraction[]
  /** Host clock (ms) of the last event folded into this value. */
  readonly updatedAt: number
}

/**
 * One selectable sound.
 *
 * Two kinds exist. An `event` is played by the toast itself (the only sounds
 * Microsoft's `toast > audio` reference accepts); a `file` names a wav inside
 * the Windows media folder, which the toast cannot reference at all — the host
 * plays it in the same process that raises the toast, with the toast muted.
 * The file kind exists because of a measurement: the five notification events
 * resolve to four wavs on this machine (SMS and IM are literally the same file)
 * and every one of them is a short, near-identical chime.
 */
export interface SoundChoice {
  /** Stable id persisted in the settings. */
  readonly id: string
  /** A `ms-winsoundevent:` value, when the toast can play this sound itself. */
  readonly event?: string
  /** A file name inside the Windows media folder, played by the host. */
  readonly file?: string
}

/** The selectable sounds, softest first. */
export const SOUND_CHOICES: readonly SoundChoice[] = Object.freeze([
  { id: 'system:default', event: 'ms-winsoundevent:Notification.Default' },
  { id: 'system:im', event: 'ms-winsoundevent:Notification.IM' },
  { id: 'system:mail', event: 'ms-winsoundevent:Notification.Mail' },
  { id: 'system:calendar', event: 'ms-winsoundevent:Notification.Reminder' },
  { id: 'file:ding', file: 'ding.wav' },
  { id: 'file:chimes', file: 'chimes.wav' },
  { id: 'file:notify', file: 'Windows Notify.wav' },
  { id: 'file:notify-legacy', file: 'notify.wav' },
  { id: 'file:message-nudge', file: 'Windows Message Nudge.wav' },
  { id: 'file:tada', file: 'tada.wav' },
  { id: 'file:exclamation', file: 'Windows Exclamation.wav' },
  { id: 'file:error', file: 'Windows Error.wav' },
  { id: 'file:critical-stop', file: 'Windows Critical Stop.wav' },
  { id: 'file:alarm-1', file: 'Alarm01.wav' },
  { id: 'file:alarm-2', file: 'Alarm02.wav' },
  { id: 'file:alarm-3', file: 'Alarm03.wav' },
  { id: 'file:ring-1', file: 'Ring01.wav' },
  { id: 'file:ring-2', file: 'Ring02.wav' },
  { id: 'file:ring-3', file: 'Ring03.wav' },
  { id: 'silent' },
])

/**
 * One selectable sound's id.
 *
 * Three shapes exist: a fixed id from {@link SOUND_CHOICES} ('silent',
 * 'system:*', 'file:*'), an `author:<file>` for a sound shipped with the
 * plugin, and a `custom:<file>` for a file the user imported into the
 * custom-sound folder. The two library shapes are produced by the host's
 * folder listing, never typed by hand.
 */
export type SoundId = string

/** The sounds the two library folders currently hold. */
export interface SoundLibrary {
  /** Sounds shipped with the plugin. */
  readonly author: readonly LibrarySound[]
  /** Sounds the user imported. */
  readonly custom: readonly LibrarySound[]
  /**
   * Whether this machine has ffmpeg on its `PATH`.
   *
   * Only non-wav sounds need it: everything else is a wav or a built-in, which
   * the host plays directly. `false` means an imported mp3/m4a/flac would stay
   * silent, so the settings section warns instead of letting it look broken.
   */
  readonly ffmpeg: boolean
}

/** One sound in a library folder. */
export interface LibrarySound {
  /** The id to store, e.g. 'custom:chime.mp3'. */
  readonly id: string
  /** The display name (file name without its extension). */
  readonly name: string
  /** The file name on disk. */
  readonly file: string
  /** Size in bytes. */
  readonly bytes: number
}

/** How a sound is played. */
export interface ResolvedSound {
  /** The toast event to embed, when there is one. */
  readonly event?: string
  /** The media file to play from the host, when there is one. */
  readonly file?: string
  /** Whether this choice means silence. */
  readonly silent: boolean
}

/**
 * Resolve one sound id.
 * @param id - a `SoundChoice` id, or anything else (treated as the default).
 * @returns how to play it; unknown ids fall back to the default event.
 */
export function resolveSound(id: SoundId): ResolvedSound {
  const choice = SOUND_CHOICES.find(entry => entry.id === id)
  if (choice === undefined) return { event: 'ms-winsoundevent:Notification.Default', silent: false }
  if (choice.id === 'silent') return { silent: true }
  return {
    ...(choice.event === undefined ? {} : { event: choice.event }),
    ...(choice.file === undefined ? {} : { file: choice.file }),
    silent: false,
  }
}

/** Every selectable id, for validation. */
export const SOUND_IDS: readonly string[] = Object.freeze(SOUND_CHOICES.map(choice => choice.id))

/** The chosen sound per situation. */
export type NotifySounds = Readonly<Record<NotifyScenario, SoundId>>

/** Every situation's chosen popup text ('default', or a saved template id). */
export type NotifyTexts = Readonly<Record<NotifyScenario, string>>

/** The choice that means "use the built-in default text". */
export const DEFAULT_TEXT_CHOICE = 'default'

/**
 * How a notification is delivered.
 *
 * `both` raises the toast and plays the chosen sound (the historical behaviour);
 * `notify` raises a muted toast; `sound` plays the chosen sound without raising
 * anything — the host's sound-only route, because every sound in the catalog
 * otherwise rides on the toast that shows it.
 */
export const NOTIFY_MODES = Object.freeze(['both', 'notify', 'sound'] as const)

/** One delivery mode. */
export type NotifyMode = (typeof NOTIFY_MODES)[number]

/**
 * Which language the plugin's own interface and popup text use.
 *
 * `auto` follows the DSH interface language (Chinese when DSH runs in Chinese,
 * English otherwise); `zh` and `en` pin the plugin without touching the rest
 * of the app. The dictionaries already ship both languages, so this only picks
 * one of them.
 */
export const PLUGIN_LANGUAGES = Object.freeze(['auto', 'zh', 'en'] as const)

/** One plugin language choice. */
export type PluginLanguage = (typeof PLUGIN_LANGUAGES)[number]

/**
 * How the reminder for a long-unanswered wait behaves.
 *
 * `once` sends a single extra toast (the original behaviour), `repeat` keeps
 * nudging every `remindEveryMinutes` until the wait is answered, and `sticky`
 * raises one reminder that stays on screen until the user dismisses it (Windows
 * reminder-scenario toasts) with the sound played once.
 */
export const REMINDER_MODES = Object.freeze(['once', 'repeat', 'sticky'] as const)

/** One reminder behaviour. */
export type ReminderMode = (typeof REMINDER_MODES)[number]

/**
 * How a background subagent session's notifications are treated.
 *
 * A delegated subagent session is a step inside its parent turn, not a
 * conversation of its own, and the projection seam delivers it like any other
 * session — so one delegation that spawns N children would otherwise raise N
 * completion toasts.
 *
 * `silent`: nothing at all from a child session — its finished turns, its
 * approvals and questions, and the reminder are all dropped. The quietest
 * gear; a child that really stops for an approval will sit there unheard.
 * `quiet` (default): its finished turn stays silent, but its approvals,
 * questions and reminder still notify.
 * `all`: every child session notifies exactly like an ordinary conversation —
 * the behaviour before this switch existed.
 */
export const SUBAGENT_MODES = Object.freeze(['silent', 'quiet', 'all'] as const)

/** One subagent notification mode. */
export type SubagentMode = (typeof SUBAGENT_MODES)[number]

/** The built-in title: what the composed title was before templates existed. */
export const DEFAULT_TITLE_TEMPLATE = '{工作区} · {状态}'

/** The built-in body: just the summary. */
export const DEFAULT_BODY_TEMPLATE = '{内容}'

/**
 * A global template carried over from the first template iteration.
 *
 * That iteration stored one title/body pair for every notification. The
 * per-situation model replaced it; a customized pair is written into each
 * enabled situation's library on the first load after the upgrade and the field
 * is then dropped from the settings.
 */
export interface LegacyTextTemplates {
  readonly title: string
  readonly body: string
}

/**
 * The client-persisted notification preferences.
 */
export interface NotifySettings {
  /** Master switch; false disables every notification. */
  readonly enabled: boolean
  /** How a notification is delivered: toast, sound, or both. */
  readonly mode: NotifyMode
  /** The sound each situation plays. */
  readonly sounds: NotifySounds
  /** The popup text each situation uses ('default' or a saved template id). */
  readonly texts: NotifyTexts
  /** Set only while the pre-per-situation template pair still needs moving to disk. */
  readonly legacyText: LegacyTextTemplates | null
  readonly notifyCompleted: boolean
  readonly silenceMnemonIdleReview: boolean
  readonly notifyError: boolean
  readonly notifyAborted: boolean
  readonly notifyBlocked: boolean
  readonly notifyMaxTokens: boolean
  /** How a background subagent session's notifications are treated. */
  readonly subagentMode: SubagentMode
  /** Notify while a session waits for a tool-approval decision. */
  readonly notifyApproval: boolean
  /** Notify while a session waits for an answer to a question. */
  readonly notifyQuestion: boolean
  /** Notify while a session waits for a plan review. */
  readonly notifyPlanReview: boolean
  /**
   * When on, the session you are currently viewing (the one you last opened in
   * the sidebar) still notifies you when DSH is in the background, because you
   * are not looking at it then. When off, that session is muted in every
   * situation — its outcome is already on screen. The foreground case is already
   * covered by the window-focus suppression: while DSH has focus nothing toasts,
   * the viewed session included. The client learns which session is viewed by
   * observing `openSession`; DSH exposes no "currently open session" signal.
   */
  readonly notifyViewedUnfocused: boolean
  /**
   * When on (the default), nothing notifies while DSH is the foreground window:
   * the outcome is already on screen, so a notification would duplicate what the
   * user is looking at. Turning this off lets desktop notifications fire even
   * while DSH holds focus. While this is on, the viewed-session toggle above is
   * locked on (the UI shows it greyed and checked), because the only thing that
   * mutes a viewed session then is this focus rule. The push channel carries its
   * own copy under `pushNotifyForeground`.
   */
  readonly notifyForeground: boolean
  /**
   * Push-specific copy of `notifyViewedUnfocused`: when off, a backgrounded
   * viewed session is not pushed to the phone either. Locked on while
   * `pushNotifyForeground` is on.
   */
  readonly pushNotifyViewedUnfocused: boolean
  /**
   * Push-specific copy of `notifyForeground`: when on (the default), nothing is
   * pushed while DSH is the foreground window.
   */
  readonly pushNotifyForeground: boolean
  /** Minutes an unanswered blocking interaction may wait before one reminder. */
  readonly remindAfterMinutes: number
  /** What that reminder does: once, repeating, or a toast that stays until dismissed. */
  readonly reminderMode: ReminderMode
  /** Minutes between reminders while `reminderMode` is `repeat`. */
  readonly remindEveryMinutes: number
  /** The language of this plugin's own interface and popup text. */
  readonly language: PluginLanguage
}

/** The default sound for every situation, one entry per scenario. */
function defaultSounds(): NotifySounds {
  const sounds = {} as Record<NotifyScenario, SoundId>
  for (const scenario of SCENARIO_IDS) {
    switch (scenario) {
      case 'error': sounds[scenario] = 'file:error'; break
      case 'approval':
      case 'question':
      case 'plan-review': sounds[scenario] = 'file:ding'; break
      case 'reminder': sounds[scenario] = 'file:exclamation'; break
      default: sounds[scenario] = 'file:chimes'; break
    }
  }
  return Object.freeze(sounds)
}

/** The default text choice for every situation: the built-in wording. */
function defaultTexts(): NotifyTexts {
  const texts = {} as Record<NotifyScenario, string>
  for (const scenario of SCENARIO_IDS) texts[scenario] = DEFAULT_TEXT_CHOICE
  return Object.freeze(texts)
}

/**
 * Defaults: everything on, sounds on, one reminder after ten minutes.
 *
 * The sound defaults are the set the user auditioned against: chimes for work
 * that simply finished, the unmistakable Windows error for a failure, ding for
 * anything waiting on the user, and Exclamation for the nudge that it is still
 * waiting.
 */
export const DEFAULT_SETTINGS: NotifySettings = Object.freeze({
  enabled: true,
  mode: 'both',
  sounds: defaultSounds(),
  texts: defaultTexts(),
  legacyText: null,
  notifyCompleted: true,
  silenceMnemonIdleReview: true,
  notifyError: true,
  notifyAborted: false,
  notifyBlocked: true,
  notifyMaxTokens: true,
  subagentMode: 'quiet',
  notifyApproval: true,
  notifyQuestion: true,
  notifyPlanReview: true,
  notifyViewedUnfocused: true,
  notifyForeground: true,
  pushNotifyViewedUnfocused: true,
  pushNotifyForeground: true,
  remindAfterMinutes: 10,
  reminderMode: 'once',
  remindEveryMinutes: 5,
  language: 'auto',
})

/** The reasons a turn may end with, in the client's notifiable vocabulary. */
export const NOTIFY_REASONS: readonly NotifyReason[] = Object.freeze([
  'completed',
  'error',
  'aborted',
  'blocked',
  'max-tokens',
])

/**
 * The client connection came back up; emitted by the api gateway's client
 * service. Declared here because 0.2.0-rc.2 ships no type entry for it, and the
 * runner re-seeds its baselines on that edge.
 */
declare module '@deepseek-ai/cordis' {
  interface Events {
    'connection/reset'(): void
  }
}

/** The projection key this plugin owns. */
declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    notify: NotifyProjectionValue
  }
}
