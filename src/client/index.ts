/**
 * dsh-notify-desktop client half.
 *
 * Reads the host `notify` projection off the session list (the projection seam
 * delivers it for every session, so a background session notifies exactly like
 * the visible one), decides whether the signal deserves a Windows toast, shows
 * it, and — on click — raises the window and jumps to that session.
 *
 * Every situation carries its own sound and popup text. The sounds are a plain
 * settings map; the texts are saved by the host to disk and cached here, with
 * only the chosen template id in the settings.
 *
 * Nothing here extends a harness allowlist: the projection, the session list,
 * the settings slot, and the locale registry are all ordinary plugin seams.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: the ctx.locale Context merge.
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the settings.section SlotMap entry.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: the renderer-owned ctx.slots registry merge.
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import {
  asReason,
  decideNotification,
  isSoundOnly,
  rememberDecision,
  scenarioEnabled,
  scenarioOfPending,
  scenarioOfReason,
  scenarioSound,
  viewedSessionSuppressed,
} from './decision.ts'
import { NS, en, fmt, zh } from './locales.ts'
import { createTranslator, resolveLanguage, type ResolvedLanguage } from './language.ts'
import { activateSession, focusWindowRequest } from './navigate.ts'
import {
  ensureNotificationPermission,
  appWindowFocused,
  clearSoundCache,
  deleteSound,
  importSound,
  renameSound,
  notificationTag,
  pendingTag,
  pickSoundFile,
  playSoundOnly,
  previewToast,
  silenceSounds,
  soundCacheInfo,
  soundLibrary,
  reminderTag,
  report,
  shortScenarioKey,
  showToast,
} from './notifier.ts'
import type { NotifySettings, PendingKind, PluginLanguage } from '../types.ts'
import { DEFAULT_BODY_TEMPLATE, DEFAULT_TEXT_CHOICE, DEFAULT_TITLE_TEMPLATE } from '../types.ts'
import {
  SCENARIO_IDS,
  TEXT_LIMIT_PER_SCENARIO,
  templateOf,
  type NotifyScenario,
} from '../scenarios.ts'
import { plainSummary, workspaceName } from './summary.ts'
import { renderBody, renderTitle, type TemplateParts } from './template.ts'
import { dueReminders, type PendingWait } from './reminder.ts'
import { FOCUS_HEADER, QUESTIONS_ROUTE } from '../protocol.ts'
import {
  ASK_TWIN_MS,
  NOTIFY_PROJECTION_KEY,
  askKey,
  isFresh,
  newPending,
  recentlyKeyed,
  turnAdvance,
  viewedSessionIdsOf,
} from './runner.ts'
import { NotifySectionIcon, NotifySettingsSection, type NotifySectionInjected } from './SettingsSection.tsx'
import { createSettingsStore } from './settings.ts'
import { createTextStore } from './texts.ts'
import { adoptStyles } from './styles.ts'
import { consumeExemptionRound, isExempt } from './exemptions.ts'
import { buildSessionChoices, type SessionChoiceData } from './session-choices.ts'

/**
 * Required client services: the session list, the slot registry, the locale
 * registry, and the remote channel that forwards questions.
 */
export const inject = ['sessions', 'slots', 'locale']

/**
 * The list-row fields this half reads beyond the published SessionListState:
 * a delegated child row carries origin: 'subagent' (the sidebar hides those
 * rows by the same field), while an ordinary or forked conversation has none;
 * displayTitle/title/cwd supply the human-readable title fields.
 */
interface SessionRowOrigin {
  readonly origin?: 'subagent'
  readonly displayTitle?: string
  readonly title?: string
  readonly cwd?: string
}

/** The slice of the sessions service this plugin reads. */
interface SessionsListFace {
  readonly list: {
    getSnapshot(): SessionListState
    subscribe(listener: () => void): () => void
  }
}

/** The slice of the workspace service this plugin uses. */
interface WorkspaceFace {
  /** `openSession` takes a session id or a subagent address; we only need the id. */
  openSession?(target: unknown): void
}

/** The observable workspace list used to group sessions in the exemption picker. */
interface WorkspacesFace {
  readonly list?: {
    getSnapshot(): unknown
    subscribe(listener: () => void): () => void
  }
}

/** How often unanswered waits are re-checked, in milliseconds. */
export const REMINDER_TICK_MS = 30_000

/** How often the client polls the host's question queue, in milliseconds. */
export const QUESTION_POLL_MS = 2_000

/** The identity of one tracked wait. */
function waitKey(sessionId: string, requestId: string): string {
  return sessionId + ':' + requestId
}

/**
 * Whether a due reminder may be delivered to the desktop notification.
 *
 * A reminder is consumed only when a delivery really happens. A wait that is due
 * while it is muted (the window focused on the viewed session, a subagent
 * switched to `silent` mid-wait) must stay unconsumed, so if the user later
 * backgrounds the window or changes the gear, the same reminder fires then.
 * `once` and `sticky` would otherwise lose the only reminder they are allowed.
 * An active exemption bypasses the two session-level rules; the caller's
 * `dueReminders` already enforces the master and situation switches.
 * @param settings - the live settings.
 * @param subagentSilent - whether the session is a non-exempt subagent on the `silent` gear.
 * @param viewedMatch - whether the session is the one being viewed.
 * @param focused - whether the window has focus.
 * @param exempt - whether the session has an active temporary exemption.
 * @returns whether the desktop notification should fire.
 */
export function reminderDelivery(
  settings: NotifySettings,
  subagentSilent: boolean,
  viewedMatch: boolean,
  focused: boolean,
  exempt = false,
): { desktop: boolean } {
  if (exempt) return { desktop: true }
  if (subagentSilent) return { desktop: false }
  if (viewedMatch && viewedSessionSuppressed(settings, focused)) return { desktop: false }
  return { desktop: true }
}

/**
 * Compose the notification surface.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  adoptStyles()
  report('client bundle loaded')
  // The shell reports 'default' on a fresh app start; without this request the
  // first toast of every app run is dropped by the renderer.
  void ensureNotificationPermission().then(permission => {
    report('notification permission=' + permission)
  })
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-notify-desktop: dictionaries')
  const store = createSettingsStore()
  /** The DSH interface locale id, which the `auto` language choice follows. */
  const activeLocale = (): string => {
    try {
      return ctx.locale.getSnapshot().active
    } catch {
      // A locale service that cannot answer yet reads as English, which is the
      // documented fallback for every locale this plugin does not ship.
      return 'en'
    }
  }
  /** The language the plugin's own copy uses right now. */
  const language = (): ResolvedLanguage => resolveLanguage(store.getSnapshot().language, activeLocale())
  // Read through this instead of ctx.locale.bind: the section's toggle pins the
  // plugin's language without touching the rest of the app.
  const t = createTranslator(language)
  const texts = createTextStore()
  const set = (patch: Parameters<typeof store.update>[0]): void => {
    store.update(patch)
    // A file sound is played by a host child that would otherwise run to the
    // end of its wav; switching the master off, or the mode to notify-only,
    // must stop the sound that is already playing right away.
    if (patch.enabled === false || patch.mode === 'notify') void silenceSounds()
  }
  // Read through the service store rather than the ctx.sessions property proxy:
  // the host session package merges a different sessions member and the two
  // collide in one bundle.
  const sessions = ctx.get('sessions') as unknown as SessionsListFace
  const workspace = ctx.get('uiWorkspace') as WorkspaceFace | undefined
  // Read the workspace list lazily: another client plugin provides it, and the
  // order in which the two bundles finish applying is not ours to control.
  const workspaces = (): WorkspacesFace | undefined => {
    try {
      return ctx.get('workspaces') as unknown as WorkspacesFace | undefined
    } catch {
      return undefined
    }
  }
  const recent = new Map<string, number>()
  /** Cached picker model; rebuilt only when the session or workspace snapshot changes. */
  let cachedChoicesList: unknown
  let cachedChoicesWorkspaces: unknown
  let cachedChoices: SessionChoiceData | undefined
  const sessionChoices = (): SessionChoiceData => {
    const list = sessions.list.getSnapshot()
    const ws = workspaces()?.list?.getSnapshot()
    if (cachedChoices !== undefined && cachedChoicesList === list && cachedChoicesWorkspaces === ws) return cachedChoices
    cachedChoicesList = list
    cachedChoicesWorkspaces = ws
    cachedChoices = buildSessionChoices(list as unknown as { byId?: unknown }, ws as never)
    return cachedChoices
  }
  /** Subscribe to both snapshots so an open exemption picker follows live changes. */
  const subscribeSessionChoices = (listener: () => void): (() => void) => {
    const offList = sessions.list.subscribe(listener)
    const offWorkspaces = workspaces()?.list?.subscribe(listener)
    return () => {
      offList()
      offWorkspaces?.()
    }
  }
  /** Last logged projection shape per session (diagnostics only). */
  const seenShape = new Map<string, string>()
  const observedTurn = new Map<string, number>()
  const knownPending = new Map<string, Set<string>>()
  const waits = new Map<string, PendingWait>()
  // On reconnect, only resume a clock when fresh data confirms the request.
  const beforeReset = new Map<string, PendingWait>()
  // A host timeout may precede the corresponding session update. Hold the
  // clock (without firing it) only while the closed record is in the queue.
  let closedWaits = new Map<string, PendingWait>()
  /** Last notify projection seen per session: a stable reference means "unchanged". */
  const lastProjection = new Map<string, unknown>()
  /** The previous tick's session ids, compared without allocating a Set per publish. */
  let lastTickIds: readonly string[] | undefined
  /** Highest question sequence already handled from the host queue. */
  let questionSeq = 0
  // A new poll can finish while a previous response is still in flight.
  let sentPoll = 0
  let acceptedPoll = 0

  /** Reuse a timer (including its reminded flag) without replaying the first toast. */
  const resumeWait = (key: string, hostStartedAt?: number): boolean => {
    if (waits.has(key)) return true
    const previous = beforeReset.get(key) ?? closedWaits.get(key)
    if (previous === undefined) return false
    beforeReset.delete(key)
    closedWaits.delete(key)
    // A restarted service may reuse its sequence number and question id.
    if (previous.requestId.startsWith('q:') && hostStartedAt !== previous.firstSeenAt) return false
    waits.set(key, previous)
    return true
  }

  /** The title fields of one session row (whitespace is normalized by template.ts). */
  interface SessionTitleFields { readonly session: string; readonly workspace: string; readonly subagent: boolean }
  const sessionTitleOf = (row: SessionRowOrigin | undefined): SessionTitleFields => ({
    session: (row?.displayTitle || row?.title || '').trim(),
    workspace: workspaceName(row?.cwd).trim(),
    subagent: row?.origin === 'subagent',
  })

  /** Look up a session's title fields from the current list snapshot. */
  const sessionTitleById = (sessionId: string): SessionTitleFields => {
    if (sessionId === '') return { session: '', workspace: '', subagent: false }
    const rows = sessions.list.getSnapshot().byId as unknown as Record<string, SessionRowOrigin | undefined>
    return sessionTitleOf(rows[sessionId])
  }

  const activate = (sessionId: string): void => {
    void activateSession(
      { focusWindow: () => focusWindowRequest(), openSession: (id: string) => workspace?.openSession?.(id) },
      sessionId,
    )
  }

  /** Whether a session is a delegated child (a subagent row on the list). */
  const isSubagentSession = (sessionId: string): boolean => sessionTitleById(sessionId).subagent

  /**
   * Build the live title/body fields for one notification.
   * @param sessionId - the owning session, or '' for a sessionless service ask.
   * @param row - the list row when the caller already has it.
   * @param scenario - selects the localized short status.
   * @param body - the already-summarized body text.
   * @param minutes - reminder minutes only.
   * @returns the parts consumed by renderTitle/renderBody.
   */
  const noticeParts = (
    sessionId: string,
    row: SessionRowOrigin | undefined,
    scenario: NotifyScenario,
    body: string,
    minutes?: string,
  ): TemplateParts => {
    const names = row === undefined ? sessionTitleById(sessionId) : sessionTitleOf(row)
    return {
      ...(names.session !== '' ? { session: names.session } : {}),
      workspace: names.workspace,
      status: t(shortScenarioKey(scenario)),
      body,
      ...(names.subagent ? { kind: t('notify.subagentPrefix') } : {}),
      ...(minutes !== undefined ? { minutes } : {}),
    }
  }

  /**
   * Compose one situation's popup text: its chosen template, or the built-in
   * one when the choice is `default` or the saved template vanished.
   * @param scenario - the situation being announced.
   * @param parts - the live placeholder values.
   * @param fallbackBody - the line used when the body has no content at all.
   * @returns the title and body to hand to the toast layer.
   */
  const textFor = (
    scenario: NotifyScenario,
    parts: TemplateParts,
    fallbackBody: string,
  ): { title: string; body: string } => {
    const choice = store.getSnapshot().texts[scenario]
    const template = choice === DEFAULT_TEXT_CHOICE ? undefined : templateOf(texts.getSnapshot(), scenario, choice)
    if (choice !== DEFAULT_TEXT_CHOICE && template === undefined) {
      report('text template missing: ' + scenario + ' ' + choice + ' -> default')
    }
    return {
      title: renderTitle(template === undefined ? DEFAULT_TITLE_TEMPLATE : template.title, parts),
      body: renderBody(template === undefined ? DEFAULT_BODY_TEMPLATE : template.body, parts, fallbackBody),
    }
  }

  /**
   * The body fallback of one situation's built-in wording: the line shown when
   * a template's `{内容}` has nothing to fill in.
   * @param scenario - the situation.
   * @returns the fallback line.
   */
  const fallbackBodyOf = (scenario: NotifyScenario): string => {
    switch (scenario) {
      case 'completed':
      case 'error':
      case 'aborted':
      case 'blocked':
      case 'max-tokens':
        return t('notify.emptyBody')
      case 'approval':
      case 'question':
      case 'plan-review':
        return t('notify.pendingBody')
      case 'reminder':
        return fmt(t('notify.reminderBody'), { minutes: String(store.getSnapshot().remindAfterMinutes) })
    }
  }

  /**
   * Move the first template iteration's global title/body pair into the saved
   * text library: one template per enabled situation, selected for it.
   *
   * The pair lived in the settings; its content belongs on disk now. Running
   * this at start-up (after the library has loaded) keeps the migration out of
   * the synchronous settings reader, and leaving `legacyText` in place until it
   * succeeds makes a failed host call retry on the next launch.
   */
  const migrateLegacyText = async (): Promise<void> => {
    const settings = store.getSnapshot()
    const legacy = settings.legacyText
    if (legacy === null) return
    const name = t('notify.legacyTextName')
    const nextTexts = { ...settings.texts }
    let migrated = 0
    for (const scenario of SCENARIO_IDS) {
      if (!scenarioEnabled(settings, scenario)) continue
      const library = texts.getSnapshot()
      const existing = library[scenario].find(entry => entry.title === legacy.title && entry.body === legacy.body)
      if (existing !== undefined) {
        if (nextTexts[scenario] === DEFAULT_TEXT_CHOICE) nextTexts[scenario] = existing.id
        continue
      }
      if (library[scenario].length >= TEXT_LIMIT_PER_SCENARIO) continue
      const saved = await texts.save(scenario, { name, title: legacy.title, body: legacy.body })
      if (!saved.ok) {
        report('legacy text migration failed: ' + scenario + ' ' + saved.problem)
        return
      }
      nextTexts[scenario] = saved.template.id
      migrated += 1
    }
    store.update({ texts: nextTexts, legacyText: null })
    report('legacy text migrated into ' + String(migrated) + ' situation(s)')
  }

  /** One ask that may deserve a toast, from either source. */
  interface AskCandidate {
    /** The owning session ('' when the host cannot name it). */
    readonly sessionId: string
    /** The ask's identity inside its session. */
    readonly requestId: string
    readonly kind: PendingKind
    /** The one-line summary that becomes the body. */
    readonly summary: string
    /** When the wait started (client clock, ms). */
    readonly firstSeenAt: number
    /** Where the ask came from, for the diagnostics line. */
    readonly source: 'projection' | 'host queue'
    /** The owning session's list origin, when the caller already knows it. */
    readonly sessionOrigin?: 'subagent'
  }

  /**
   * Decide one ask, show its toast, and start tracking its wait.
   *
   * Both sources funnel through here: the projection (approvals and tool-call
   * questions) and the host's question queue (service-level asks such as the
   * plan review). One ask can arrive from both, so the shared key decides which
   * source gets to toast.
   * @param ask - the ask to consider.
   */
  const notifyAsk = (ask: AskCandidate): void => {
    // Both the poll and the session projection carry the same timed call id.
    // The second observation must never restart its clock or notify again.
    const key = waitKey(ask.sessionId, ask.requestId)
    const revived = resumeWait(key, ask.source === 'host queue' ? ask.firstSeenAt : undefined)
    // A wait whose first toast was suppressed (viewed/focused, switch off) may
    // try again when the other source confirms the same request after the rule
    // changes. Only a wait whose initial notification already went out is final.
    if (revived && waits.get(key)?.notified !== false) return
    const previousWait = waits.get(key)
    const settings = store.getSnapshot()
    const now = Date.now()
    const focused = isFocused()
    const sessionOrigin = ask.sessionOrigin ?? (isSubagentSession(ask.sessionId) ? 'subagent' : undefined)
    // DSH rejects human-interaction requests from delegated children. An
    // accidental `ask_user_question` from a subagent therefore never becomes
    // answerable: the projection only shows it as pending for a moment before
    // the error arrives. Do not toast or start a reminder for that phantom ask;
    // this is not a user preference, so exemptions cannot override it.
    if (sessionOrigin === 'subagent' && ask.kind === 'question') {
      report('pending ' + ask.kind + ' ' + ask.requestId + ' (' + ask.source + ') -> suppressed (subagent question unavailable)')
      return
    }
    const viewed = viewedSessionIdsOf(sessions.list.getSnapshot() as unknown as { byId: Readonly<Record<string, unknown>> })
    const exempt = isExempt(settings.exemptions, ask.sessionId)
    // The `silent` gear drops a non-exempt child's waits entirely: no toast, and
    // no wait entry either, so its reminder cannot fire later.
    const silencedChild = !exempt && sessionOrigin === 'subagent' && settings.subagentMode === 'silent'
    const where = ask.kind + ' ' + ask.requestId + ' (' + ask.source + ')'
    // Older service asks can lack a session or a call id. Only compare their
    // wording with the opposite source, never two distinct identified calls.
    const projected = ask.source === 'projection'
    const fallback = ask.kind === 'question'
      && (projected || ask.sessionId === '' || ask.requestId.startsWith('q:'))
    const shared = askKey(ask.summary)
    const twin = (projected ? 'host:' : 'projection:') + shared
    if (fallback && recentlyKeyed(recent, twin, now, ASK_TWIN_MS)) {
      report('pending ' + where + ' twin of the other source -> suppressed')
      return
    }
    const decision = decideNotification({
      settings,
      trigger: { kind: 'pending', pending: ask.kind },
      sessionId: ask.sessionId,
      ...(sessionOrigin === undefined ? {} : { sessionOrigin }),
      viewedSessionIds: viewed,
      sessionExempt: exempt,
      focused,
      dedupeKey: ask.sessionId + ':request:' + ask.requestId,
      now,
      recent,
    })
    if (!silencedChild) {
      if (previousWait !== undefined) {
        waits.set(key, { ...previousWait, notified: decision !== null })
      } else {
        waits.set(key, {
          key,
          sessionId: ask.sessionId,
          requestId: ask.requestId,
          kind: ask.kind,
          summary: ask.summary,
          firstSeenAt: ask.firstSeenAt,
          notified: decision !== null,
          reminded: false,
          lastRemindedAt: 0,
        })
      }
    }
    const mutedViewed = decision === null && !exempt && viewed.has(ask.sessionId)
      && viewedSessionSuppressed(settings, focused)
    const delivery = decision === null
      ? (silencedChild ? 'suppressed (subagent silent)' : mutedViewed ? 'suppressed (viewed session)' : 'suppressed')
      : isSoundOnly(settings) ? 'sound-only' : 'toast'
    report('pending ' + where + ' focused=' + String(focused) + ' -> ' + delivery)
    if (decision === null) return
    const scenario = scenarioOfPending(ask.kind)
    const parts = noticeParts(ask.sessionId, undefined, scenario, plainSummary(ask.summary))
    if (isSoundOnly(settings)) {
      // The sound-only mode never raises anything: the decision's sound goes to
      // the host's sound-only route and the ask stays invisible.
      playSoundOnly(decision.sound)
    } else {
      const text = textFor(scenario, parts, fallbackBodyOf(scenario))
      showToast({
        title: text.title,
        body: text.body,
        tag: pendingTag(ask.sessionId, ask.requestId),
        sound: decision.sound,
        // A sessionless ask can still raise the window, just not jump.
        onClick: ask.sessionId === ''
          ? () => {
            void focusWindowRequest()
          }
          : () => {
            activate(ask.sessionId)
          },
      })
    }
    rememberDecision(recent, ask.sessionId + ':request:' + ask.requestId, now)
    if (fallback) rememberDecision(recent, (projected ? 'projection:' : 'host:') + shared, now, ASK_TWIN_MS)
  }

  /**
   * The host's OS-level answer to "is our window the foreground window?".
   *
   * `document.hasFocus()` alone is not enough: measured twice in six seconds it
   * claimed "unfocused" while the user was looking at the window, and every
   * toast that decision produced was one the user was already staring at. When
   * the document says unfocused the host's answer gets the final say.
   */
  let hostFocused = false

  /**
   * When the document last held focus.
   *
   * The document loses focus for reasons that do not mean the user left — the
   * question view and the settings panel are separate views — so a focus the
   * document held moments ago still counts as "the user is here". The cost is a
   * notification raised in the first seconds after the user really does switch
   * away being suppressed, which is the harmless direction.
   */
  let lastFocusAt = 0

  /** How long a document focus keeps counting after the document lost it. */
  const FOCUS_GRACE_MS = 5000

  /** Whether the user is plausibly looking at the app right now. */
  const isFocused = (): boolean =>
    (typeof document !== 'undefined' && document.hasFocus())
    || hostFocused
    || Date.now() - lastFocusAt < FOCUS_GRACE_MS

  /**
   * Ask the host for the OS-level answer and remember it.
   * @param fresh - bypass the host's cache (the window just lost focus).
   */
  const refreshHostFocus = (fresh = false): void => {
    void appWindowFocused(fresh).then(focused => {
      hostFocused = focused
    }, () => undefined)
  }

  const tick = (): void => {
    const state = sessions.list.getSnapshot()
    const settings = store.getSnapshot()
    const now = Date.now()
    const focused = isFocused()
    // The viewed set comes straight from DSH's `mainView` retention on the
    // session list. That one source covers sidebar clicks, launch restoration,
    // new sessions/workspaces, subagent addresses and archive/clear. Other
    // sessions still notify while DSH is focused; the viewed mode governs only
    // the one session currently shown.
    const viewed = viewedSessionIdsOf(state as unknown as { byId: Readonly<Record<string, unknown>> })
    let exemptions = settings.exemptions
    for (const id of state.ids) {
      const summary = state.byId[id]
      if (summary === undefined) continue
      const isViewedSession = viewed.has(id)
      const sessionExempt = isExempt(exemptions, id)
      const sessionOrigin = (summary as unknown as SessionRowOrigin).origin
      const projection = summary.projectionValues?.[NOTIFY_PROJECTION_KEY]
      // The projection unit reuses its view reference while nothing it folds
      // changed, so a stable reference cannot yield a new notification input:
      // skip the whole per-session pass (most publishes during a turn only move
      // rows this plugin does not read).
      if (lastProjection.has(id) && lastProjection.get(id) === projection) continue
      lastProjection.set(id, projection)
      // The cheap shape is the whole comparison key. Building the pending id
      // list and the workspace name for every session on every tick was the
      // bulk of this loop's work, and neither is needed until something changed
      // or a toast is actually composed.
      const shape = projection === undefined
        ? 'absent'
        : projection.turn + '/' + projection.reason + '/pending:' + String(projection.pending.length)
      // Only sessions that actually carry state are reported: the host keeps a
      // bounded ring of client lines, and a scan of every idle session would
      // evict the interesting ones.
      if (projection !== undefined && seenShape.get(id) !== shape) {
        seenShape.set(id, shape)
        const ownList = projection.pending.map(entry => entry.kind + ':' + entry.requestId).join('|')
        report('scan ' + id.slice(0, 12) + ' projection=' + shape
          + ' own=[' + ownList + '] focused=' + String(focused))
      }

      // --- finished turns -------------------------------------------------
      const previousTurn = observedTurn.get(id)
      const advanced = turnAdvance(previousTurn, projection)
      observedTurn.set(id, advanced.nextTurn)
      // A turn the fold only just caught up with is history, not news.
      const turnIsFresh = projection !== undefined && isFresh(projection.updatedAt, now)
      if (advanced.fresh && projection !== undefined && !turnIsFresh) {
        report('turn ' + String(projection.turn) + ' reason=' + String(projection.reason)
          + ' stale (' + String(Math.max(0, Math.round((now - projection.updatedAt) / 1000))) + 's old) -> suppressed')
      }
      if (advanced.fresh && projection !== undefined && turnIsFresh) {
        const reason = asReason(projection.reason)
        const dedupeKey = id + ':turn:' + String(projection.turn)
        // The turn-level decision gets the mapped reason and the session's
        // origin/viewed/exemption state from the surrounding scope.
        const trigger = {
          kind: 'turn' as const,
          reason: reason as NonNullable<typeof reason>,
        }
        const decision = reason === undefined
          ? null
          : decideNotification({
            settings,
            trigger,
            sessionId: id,
            ...(sessionOrigin === undefined ? {} : { sessionOrigin }),
            viewedSessionIds: viewed,
            sessionExempt,
            focused,
            dedupeKey,
            now,
            recent,
          })
        const mutedSubagent = decision === null && !sessionExempt && sessionOrigin === 'subagent'
        const mutedViewed = decision === null && !sessionExempt && isViewedSession
          && viewedSessionSuppressed(settings, focused)
        const delivery = decision === null
          ? (mutedSubagent ? 'suppressed (subagent ' + settings.subagentMode + ')' : mutedViewed ? 'suppressed (viewed session)' : 'suppressed')
          : isSoundOnly(settings) ? 'sound-only' : 'toast'
        report('turn ' + String(projection.turn) + ' reason=' + String(reason)
          + ' focused=' + String(focused) + ' -> ' + delivery)
        if (decision !== null && reason !== undefined) {
          const scenario = scenarioOfReason(reason)
          const parts = noticeParts(id, summary as unknown as SessionRowOrigin, scenario, plainSummary(projection.body))
          if (isSoundOnly(settings)) {
            playSoundOnly(decision.sound)
          } else {
            const text = textFor(scenario, parts, fallbackBodyOf(scenario))
            showToast({
              title: text.title,
              body: text.body,
              tag: notificationTag(id, projection.turn),
              sound: decision.sound,
              onClick: () => {
                activate(id)
              },
            })
          }
          rememberDecision(recent, dedupeKey, now)
        }
      }
      // Exemption rounds count finished turns, not delivered toasts: consume for
      // every newly observed turn (even if stale, or its reason is not a
      // notifiable one), and by how many turns the projection advanced.
      if (sessionExempt && projection !== undefined && advanced.fresh && previousTurn !== undefined) {
        const completed = projection.turn - previousTurn
        if (completed > 0) {
          const nextExemptions = consumeExemptionRound(exemptions, id, completed)
          exemptions = nextExemptions
          store.update({ exemptions: nextExemptions })
        }
      }

      // --- blocking interactions ------------------------------------------
      // This fold covers approvals and tool-call questions (tool/call and
      // tool/ptc-dispatch*); service-level asks such as the plan review never
      // reach the session log and arrive through the host's queue instead.
      const pending = projection?.pending ?? []
      const previous = knownPending.get(id)
      if (previous === undefined) {
        // First observation seeds the baseline: history is never re-notified.
        const seeded = new Set<string>()
        for (const entry of pending) {
          seeded.add(entry.requestId)
          const key = waitKey(id, entry.requestId)
          if (resumeWait(key)) continue
          waits.set(key, {
            key,
            sessionId: id,
            requestId: entry.requestId,
            kind: entry.kind,
            summary: entry.summary,
            firstSeenAt: now,
            // History is seeded without a toast: do not replay a first source.
            notified: true,
            reminded: false,
            lastRemindedAt: 0,
          })
        }
        knownPending.set(id, seeded)
        continue
      }
      // An old projection must not produce a new toast. It can still confirm
      // a question we were already timing before a disconnect or timeout.
      const askIsFresh = projection !== undefined && isFresh(projection.updatedAt, now)
      const arrivals = newPending(previous, pending)
      for (const entry of arrivals) previous.add(entry.requestId)
      for (const entry of arrivals) {
        if (!askIsFresh) {
          if (resumeWait(waitKey(id, entry.requestId))) continue
          report('pending ' + entry.kind + ' ' + entry.requestId + ' (projection) stale -> suppressed')
          continue
        }
        notifyAsk({
          sessionId: id,
          requestId: entry.requestId,
          kind: entry.kind,
          summary: entry.summary,
          firstSeenAt: now,
          source: 'projection',
          ...(sessionOrigin === undefined ? {} : { sessionOrigin }),
        })
      }
      // A departure is the only way the observed set can outgrow the projection,
      // so the live-id set is built only when that actually happened.
      if (previous.size !== pending.length) {
        const live = new Set<string>()
        for (const entry of pending) live.add(entry.requestId)
        for (const requestId of previous) {
          if (live.has(requestId)) continue
          previous.delete(requestId)
          waits.delete(waitKey(id, requestId))
        }
      }
      knownPending.set(id, previous)
    }

    // Drop state for sessions that are gone, but only when the id set actually
    // changed: a streaming publish keeps the same ids and used to pay four map
    // sweeps plus one Set allocation per publish.
    const ids = state.ids
    let idsChanged = lastTickIds === undefined || lastTickIds.length !== ids.length
    if (!idsChanged) {
      for (let index = 0; index < ids.length; index += 1) {
        if (lastTickIds?.[index] !== ids[index]) {
          idsChanged = true
          break
        }
      }
    }
    if (idsChanged) {
      lastTickIds = ids
      const liveSessions = new Set<string>(ids)
      for (const id of [...observedTurn.keys()]) if (!liveSessions.has(id)) observedTurn.delete(id)
      for (const id of [...knownPending.keys()]) if (!liveSessions.has(id)) knownPending.delete(id)
      for (const id of [...seenShape.keys()]) if (!liveSessions.has(id)) seenShape.delete(id)
      for (const id of [...lastProjection.keys()]) if (!liveSessions.has(id)) lastProjection.delete(id)
      for (const entry of [...waits.values()]) {
        // A sessionless service ask still has a valid reminder clock.
        if (entry.sessionId !== '' && !liveSessions.has(entry.sessionId)) waits.delete(entry.key)
      }
    }
  }

  /*
   * The scan runs synchronously from the list subscription, never deferred to
   * a frame or a timer: Chromium stops animation frames (and throttles timers)
   * while the window is hidden, and a minimized DSH window is exactly when a
   * finished turn must still raise its toast. Deferring the scan there silently
   * disabled the plugin's main path (measured in a minimized-window smoke
   * test). The per-publish cost is held down inside tick instead: sessions
   * whose notify projection reference is unchanged are skipped, and the
   * dead-session sweep runs only when the id set changed.
   */

  /**
   * Poll the host's question queue and notify for every new open question.
   *
   * This is the only source of question notifications: a service-level ask
   * (the plan review) never reaches a projection, and a global client plugin
   * cannot subscribe to the agent-scoped waterfall that carries it (measured),
   * so the host observes and the client decides.
   */
  const pollQuestions = (): void => {
    // Keep the OS-level focus answer warm, but only while the document claims to
    // be unfocused: that is the only case where it can change a decision.
    if (typeof document === 'undefined' || !document.hasFocus()) {
      refreshHostFocus()
    } else {
      // Do not renew lastFocusAt from this 2 s poll. Doing so kept the 5 s
      // grace alive as long as the window stayed focused, which suppressed
      // turn-end notices for seconds after minimizing. Only a real window
      // focus event starts the grace; hostFocused covers a document blur
      // caused by switching views inside the still-foreground window.
      hostFocused = false
    }
    const fetchImpl = globalThis.fetch
    if (fetchImpl === undefined) return
    const poll = ++sentPoll
    void fetchImpl(QUESTIONS_ROUTE, { headers: { [FOCUS_HEADER]: '1' } })
      .then(response => (response.ok ? response.json() : undefined))
      .then((payload: unknown) => {
        if (poll <= acceptedPoll) return
        const items = (payload as { items?: unknown } | undefined)?.items
        if (!Array.isArray(items)) return
        acceptedPoll = poll
        const closed = new Map<string, PendingWait>()
        for (const raw of items) {
          const item = raw as {
            seq?: unknown
            key?: unknown
            sessionId?: unknown
            kind?: unknown
            summary?: unknown
            at?: unknown
            open?: unknown
          }
          const seq = typeof item.seq === 'number' ? item.seq : 0
          const key = typeof item.key === 'string' ? item.key : ''
          const sessionId = typeof item.sessionId === 'string' ? item.sessionId : ''
          // A service-level ask can lack a session and still deserves a toast.
          if (seq === 0 || key === '') continue
          const waitId = waitKey(sessionId, key)
          if (item.open !== true) {
            // The foreground wait ends on timeout too. The session owns any
            // continued question until a reply or a definitive failure.
            if (!knownPending.get(sessionId)?.has(key)) {
              const wait = waits.get(waitId) ?? closedWaits.get(waitId)
              if (wait !== undefined && !key.startsWith('q:')) closed.set(waitId, wait)
              waits.delete(waitId)
            }
            continue
          }
          if (seq <= questionSeq) continue
          questionSeq = seq
          notifyAsk({
            sessionId,
            requestId: key,
            // Preserve the host's classification: `approval` and `plan-review`
            // are their own `PendingKind`s and select their own preference /
            // scenario / template / sound. Downgrading `approval` to `question`
            // here made an approval follow the ordinary-question rule — wrong
            // scenario, wrong template, and silently suppressed when
            // `notifyQuestion` was off but `notifyApproval` was on.
            kind: item.kind === 'approval' || item.kind === 'plan-review' ? item.kind : 'question',
            summary: typeof item.summary === 'string' ? item.summary : '',
            firstSeenAt: typeof item.at === 'number' ? item.at : Date.now(),
            source: 'host queue',
          })
        }
        closedWaits = closed
        // The queue just confirmed every open service request. Any remaining
        // service clocks from before a reset are no longer needed.
        for (const [key, wait] of beforeReset) {
          if (wait.requestId.startsWith('q:')) beforeReset.delete(key)
        }
      })
      .catch(() => undefined)
  }

  const remind = (): void => {
    const settings = store.getSnapshot()
    const now = Date.now()
    const focused = isFocused()
    const viewed = viewedSessionIdsOf(sessions.list.getSnapshot() as unknown as { byId: Readonly<Record<string, unknown>> })
    const minutes = String(settings.remindAfterMinutes)
    for (const due of dueReminders([...waits.values()], settings, now)) {
      const wait = waits.get(due.key)
      if (wait === undefined) continue
      if (wait.reminded && settings.reminderMode !== 'repeat') continue
      // A child switched to `silent` after its wait was tracked is muted; a
      // foreground-gated or always-muted viewed session keeps its reminder
      // unconsumed until it can actually be delivered.
      const exempt = isExempt(settings.exemptions, due.sessionId)
      const subagentSilent = !exempt && settings.subagentMode === 'silent' && isSubagentSession(due.sessionId)
      const viewedMatch = viewed.has(due.sessionId)
      const { desktop: desktopFires } = reminderDelivery(
        settings,
        subagentSilent,
        viewedMatch,
        focused,
        exempt,
      )
      if (!desktopFires) continue
      waits.set(due.key, { ...wait, reminded: true, lastRemindedAt: now })
      const parts = noticeParts(due.sessionId, undefined, 'reminder', plainSummary(wait.summary), minutes)
      const sound = scenarioSound(settings, 'reminder')
      if (isSoundOnly(settings)) {
        playSoundOnly(sound)
        continue
      }
      const text = textFor('reminder', parts, fallbackBodyOf('reminder'))
      // The sticky mode is only worth its extra plumbing on the first reminder:
      // a toast that never leaves the screen must not be raised twice.
      const sticky = settings.reminderMode === 'sticky' && !wait.reminded
      showToast({
        title: text.title,
        body: text.body,
        tag: reminderTag(due.sessionId, due.requestId) + (sticky ? '-s' : ''),
        sound,
        sticky,
        ...(sticky ? { dismissLabel: t('notify.dismiss') } : {}),
        onClick: () => {
          activate(due.sessionId)
        },
      })
    }
  }

  /** The test toast: fixed copy, fixed default sound, immune to every setting below the master switch. */
  const sendTest = (): void => {
    // A fresh tag per click: a stale same-tag entry in the action center would
    // otherwise swallow the next test. previewToast always takes the host path
    // so the toast pops, focus or not.
    previewToast({
      title: t('notify.testTitle'),
      body: t('notify.testBody'),
      tag: 'dsh-notify-test-' + String(Date.now()),
      sound: 'system:default',
      onClick: () => {
        void focusWindowRequest()
      },
    })
  }

  /**
   * The placeholder values one preview renders with: a real workspace name when
   * there is one, and obvious sample text for everything else.
   * @param scenario - the situation being previewed.
   * @returns the values the chosen text is filled with.
   */
  const previewParts = (scenario: NotifyScenario): TemplateParts => {
    const ids = sessions.list.getSnapshot().ids
    const first = ids.length > 0 ? ids[0] : undefined
    const names = first === undefined ? { session: '', workspace: '', subagent: false } : sessionTitleById(first)
    const parts: TemplateParts = {
      session: names.session === '' ? t('notify.previewSession') : names.session,
      workspace: names.workspace === '' ? t('notify.previewWorkspace') : names.workspace,
      status: t(shortScenarioKey(scenario)),
      body: t('notify.previewSampleBody'),
    }
    // Only the reminder has a value for {分钟}; everywhere else the token must
    // vanish in the preview exactly like it does in a real notification.
    return scenario === 'reminder'
      ? { ...parts, minutes: String(store.getSnapshot().remindAfterMinutes) }
      : parts
  }

  /**
   * Audition one situation the way a real notification in the current mode
   * would deliver it: its chosen text and sound, toast + sound, muted toast, or
   * the sound alone.
   * @param scenario - the situation whose settings to show.
   */
  const previewScenario = (scenario: NotifyScenario): void => {
    const settings = store.getSnapshot()
    const sound = scenarioSound(settings, scenario)
    if (isSoundOnly(settings)) {
      report('preview sound-only: ' + scenario + ' sound=' + sound)
      playSoundOnly(sound)
      return
    }
    const parts = previewParts(scenario)
    const text = textFor(scenario, parts, fallbackBodyOf(scenario))
    report('preview ' + scenario + ' mode=' + settings.mode + ' sound=' + sound)
    previewToast({
      title: text.title,
      body: text.body,
      tag: 'dsh-notify-preview-' + scenario + '-' + String(Date.now()),
      sound,
      onClick: () => {
        void focusWindowRequest()
      },
    })
  }

  ctx.effect(() => {
    // Coming back to the window is the user answering the notification: a sound
    // that is still playing should stop right there. Same route as the sound
    // switch, and a no-op when nothing is playing.
    const onFocus = (): void => {
      lastFocusAt = Date.now()
      hostFocused = false
      void silenceSounds().then(() => undefined, () => {
        // The host reports a successful stop itself; only a failure needs a line.
        report('silence request failed')
      })
    }
    const onBlur = (): void => {
      // The document may have lost focus to another view of this same window,
      // so ask the OS before believing that the user walked away — and ask for a
      // fresh answer, because the cached one predates the switch.
      refreshHostFocus(true)
    }
    window.addEventListener('focus', onFocus)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
    }
  })

  // The saved popup texts live on disk; load them once, then finish any
  // template migration the previous shape left behind.
  void texts.load().then(() => migrateLegacyText(), () => undefined)

  ctx.effect(() => {
    const reseed = (): void => {
      // A second disconnect can precede either source's first snapshot.
      // Keep unconfirmed clocks dormant until that source actually returns.
      if (knownPending.size > 0) {
        for (const [key, wait] of beforeReset) {
          if (!wait.requestId.startsWith('q:')) beforeReset.delete(key)
        }
      }
      for (const [key, wait] of waits) beforeReset.set(key, wait)
      // A timed request whose host record closed but whose projection has not
      // confirmed the reply yet must keep its original clock across a reset too.
      for (const [key, wait] of closedWaits) if (!beforeReset.has(key)) beforeReset.set(key, wait)
      waits.clear()
      observedTurn.clear()
      knownPending.clear()
      acceptedPoll = sentPoll
      questionSeq = 0
      closedWaits.clear()
      lastProjection.clear()
    }
    const offReset = ctx.on('connection/reset', reseed)
    // Seed before subscribing so a pre-existing completion is not re-notified.
    tick()
    const off = sessions.list.subscribe(tick)
    return () => {
      off()
      offReset()
    }
  }, 'dsh-notify-desktop: session watcher')

  ctx.effect(() => {
    const timer = setInterval(remind, REMINDER_TICK_MS)
    return () => {
      clearInterval(timer)
    }
  }, 'dsh-notify-desktop: reminder timer')

  ctx.effect(() => {
    // Prime the OS-level foreground answer at startup: document.hasFocus() can be
    // false while DSH is still the foreground window (focus in an internal view),
    // and the first 2 s poll used to leave the plugin thinking the user was away.
    refreshHostFocus(true)
    const timer = setInterval(pollQuestions, QUESTION_POLL_MS)
    return () => {
      clearInterval(timer)
      acceptedPoll = sentPoll
    }
  }, 'dsh-notify-desktop: question poll')

  // Theme-aware bell for the settings navigation, next to the section entry.
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon',
    id: 'notify',
  }, NotifySectionIcon))

  // The settings navigation reads this entry's label, and a fresh registration is
  // what makes it re-read one — so a plugin-language change re-registers the
  // section instead of leaving an English "Notifications" beside Chinese copy.
  ctx.slots.inject('settings.section', () => {
    const register = (): (() => void) => ctx.slots.register({
      name: 'settings.section',
      id: 'notify',
      order: 60,
      label: () => t('nav'),
      locale: NS,
      inject: (): NotifySectionInjected => ({
        store,
        set,
        sendTest,
        previewScenario,
        texts,
        sessionChoices,
        subscribeSessionChoices,
        pickFile: pickSoundFile,
        loadLibrary: soundLibrary,
        importSound,
        deleteSound,
        renameSound,
        cacheInfo: soundCacheInfo,
        clearCache: clearSoundCache,
        tr: t,
        language,
        setLanguage: (value: PluginLanguage) => {
          set({ language: value })
        },
        subscribeLanguage: (listener: () => void) => {
          const offStore = store.subscribe(listener)
          const offLocale = ctx.locale.subscribe(listener)
          return () => {
            offStore()
            offLocale()
          }
        },
      }),
    }, NotifySettingsSection)
    let dispose = register()
    let current = language()
    /** Re-register only when the resolved language really changed. */
    const refresh = (): void => {
      const next = language()
      if (next === current) return
      current = next
      dispose()
      dispose = register()
    }
    const offStore = store.subscribe(refresh)
    const offLocale = ctx.locale.subscribe(refresh)
    return () => {
      offStore()
      offLocale()
      dispose()
    }
  })
}
