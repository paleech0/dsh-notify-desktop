/**
 * Real scheduler integration tests: session-list publishes flow through the
 * real `apply()` → `sessions.list.subscribe` → `tick()` path, and the final
 * notification outputs (desktop toast / sound) are captured.
 *
 * Unlike the pure `decision.spec.ts` cases, these exercise the caller path end
 * to end. The harness is the same smallest DSH client context the plugin reads, with
 * the notification side-effects replaced by spies so nothing touches the OS.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The notification side-effects are spies; the pure tag/key helpers stay real.
vi.mock('../src/client/notifier.ts', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/client/notifier.ts')>()
  return {
    ...actual,
    report: vi.fn(),
    ensureNotificationPermission: vi.fn(async () => 'granted' as NotificationPermission),
    appWindowFocused: vi.fn(async () => false),
    silenceSounds: vi.fn(async () => undefined),
    showToast: vi.fn(() => true),
    playSoundOnly: vi.fn(() => true),
    previewToast: vi.fn(() => true),
    requestHostToast: vi.fn(() => true),
    soundLibrary: vi.fn(async () => ({})),
    importSound: vi.fn(async () => null),
    renameSound: vi.fn(async () => null),
    deleteSound: vi.fn(async () => true),
    soundCacheInfo: vi.fn(async () => null),
    clearSoundCache: vi.fn(async () => null),
    pickSoundFile: vi.fn(async () => ''),
  }
})


import { apply } from '../src/client/index.ts'
import { showToast, playSoundOnly } from '../src/client/notifier.ts'
import { DEFAULT_SETTINGS, type NotifyProjectionValue, type NotifySettings } from '../src/types.ts'

/** One controllable session row. */
interface Row {
  id: string
  origin?: 'subagent'
  displayTitle?: string
  cwd?: string
  /** True when DSH retains this row as the main view's session. */
  viewed?: boolean
  projection: NotifyProjectionValue
}

/** Build a notify projection for one row. */
function proj(patch: Partial<NotifyProjectionValue> = {}): NotifyProjectionValue {
  return {
    turn: 0,
    reason: '',
    body: '',
    pending: [],
    updatedAt: Date.now(),
    ...patch,
  }
}

/** A snapshot built from rows, in the exact `SessionListState` shape `tick` reads. */
function snapshotOf(rows: readonly Row[]): {
  ids: readonly string[]
  byId: Record<string, {
    id: string
    origin?: 'subagent'
    displayTitle: string
    cwd?: string
    retainedBy: Record<string, number>
    projectionValues: { notify: NotifyProjectionValue }
  }>
  phase: string
  projectionsBySession: Record<string, never>
} {
  const byId: Record<string, {
    id: string
    origin?: 'subagent'
    displayTitle: string
    cwd?: string
    retainedBy: Record<string, number>
    projectionValues: { notify: NotifyProjectionValue }
  }> = {}
  for (const row of rows) {
    byId[row.id] = {
      id: row.id,
      ...(row.origin === undefined ? {} : { origin: row.origin }),
      displayTitle: row.displayTitle ?? row.id,
      ...(row.cwd === undefined ? {} : { cwd: row.cwd }),
      retainedBy: row.viewed === true ? { mainView: 1 } : {},
      projectionValues: { notify: row.projection },
    }
  }
  return { ids: rows.map(row => row.id), byId, phase: 'ready', projectionsBySession: {} }
}

interface Harness {
  /** Replace the snapshot and fire every subscription listener (a real publish). */
  publish(rows: readonly Row[]): void
  /** The settings currently persisted; write before `mount` to control decisions. */
  setSettings(patch: Partial<NotifySettings>): void
  /** Fire every registered `connection/reset` listener (the reseed hook). */
  reset(): void
  /** The latest persisted settings (the store writes synchronously). */
  settings(): NotifySettings
  /** The spies, cleared per test by `beforeEach`. */
  toast: ReturnType<typeof vi.mocked<typeof showToast>>
  sound: ReturnType<typeof vi.mocked<typeof playSoundOnly>>
  dispose(): void
}

/** Persist settings into localStorage so `apply`'s store reads them. */
function seedSettings(patch: Partial<NotifySettings>): void {
  localStorage.setItem('dsh-notify-desktop.v1', JSON.stringify({ ...DEFAULT_SETTINGS, ...patch }))
}

/** Mount the client against the smallest context, returning publish control. */
function mount(): Harness {
  let snapshot = snapshotOf([])
  const listeners: Array<() => void> = []
  const resetListeners: Array<() => void> = []
  const disposers: Array<() => void> = []
  const originalOpen = vi.fn((target: unknown): void => { void target })
  const workspace = { openSession: originalOpen }
  const sessions = {
    list: {
      getSnapshot(): unknown {
        return snapshot
      },
      subscribe(listener: () => void): () => void {
        listeners.push(listener)
        return () => {}
      },
    },
  }
  const ctx = {
    effect(fn: () => unknown): () => void {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose as () => void)
      return () => {}
    },
    on(name: string, listener: () => void): () => void {
      if (name === 'connection/reset') resetListeners.push(listener)
      return () => {}
    },
    get(name: string): unknown {
      return name === 'sessions' ? sessions : name === 'uiWorkspace' ? workspace : undefined
    },
    locale: {
      register: () => () => {},
      getSnapshot: () => ({ active: 'en' }),
      subscribe: () => () => {},
    },
    slots: {
      inject(_name: string, run: () => unknown): () => void {
        const dispose = run()
        if (typeof dispose === 'function') disposers.push(dispose as () => void)
        return () => {}
      },
      register: () => () => {},
    },
  }
  apply(ctx as never)
  const toast = vi.mocked(showToast)
  const sound = vi.mocked(playSoundOnly)
  return {
    publish(rows: readonly Row[]): void {
      snapshot = snapshotOf(rows)
      for (const listener of listeners) listener()
    },
    setSettings(patch: Partial<NotifySettings>): void {
      seedSettings(patch)
    },
    reset(): void {
      for (const listener of resetListeners) listener()
    },
    settings(): NotifySettings {
      return JSON.parse(localStorage.getItem('dsh-notify-desktop.v1') ?? '{}') as NotifySettings
    },
    toast,
    sound,
    dispose(): void {
      for (const dispose of disposers) dispose()
    },
  }
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  // `Date.now()` is real; the harness publishes with `updatedAt = now`, so a
  // fresh turn always lands inside the 60 s freshness window.
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('tick() integration — multi-level parallel subagents (quiet / silent / all)', () => {
  it('A: single-level subagents are silent in quiet; the root completes normally', () => {
    seedSettings({ subagentMode: 'quiet' })
    const h = mount()
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'child-A2', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'child-A3', origin: 'subagent', projection: proj({ turn: 0 }) },
    ])
    // The children complete one after another: each must stay silent.
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A2', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'child-A3', origin: 'subagent', projection: proj({ turn: 0 }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A3', origin: 'subagent', projection: proj({ turn: 0 }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A3', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    // The root completes: ordinary root rules notify once.
    h.publish([
      { id: 'root-A', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A3', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
    ])
    expect(h.toast).toHaveBeenCalledTimes(1)
    h.dispose()
  })

  it('B: nested grandchild subagents are silent too; no storm from a multi-level tree', () => {
    seedSettings({ subagentMode: 'quiet' })
    const h = mount()
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'grandchild-A1', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'grandchild-A2', origin: 'subagent', projection: proj({ turn: 0 }) },
    ])
    // Grandchildren finish first, then the child, then the root.
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'grandchild-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'grandchild-A2', origin: 'subagent', projection: proj({ turn: 0 }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'grandchild-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'grandchild-A2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'grandchild-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'grandchild-A2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    // The root completes; only its own turn notifies.
    h.publish([
      { id: 'root-A', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'grandchild-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'grandchild-A2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
    ])
    expect(h.toast).toHaveBeenCalledTimes(1)
    h.dispose()
  })

  it('C: interleaved multi-level completion never leaks another session or duplicates', () => {
    seedSettings({ subagentMode: 'quiet' })
    const h = mount()
    const tree: Row[] = [
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'grandchild-A1', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'grandchild-A2', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'child-A2', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'child-A3', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'grandchild-A3', origin: 'subagent', projection: proj({ turn: 0 }) },
    ]
    h.publish(tree)
    // Interleaved completion, the task's exact order.
    const updates: Array<Record<string, Partial<NotifyProjectionValue>>> = [
      { 'grandchild-A1': { turn: 1, reason: 'completed' } },
      { 'child-A2': { turn: 1, reason: 'completed' } },
      { 'grandchild-A3': { turn: 1, reason: 'completed' } },
      { 'child-A1': { turn: 1, reason: 'completed' } },
      { 'grandchild-A2': { turn: 1, reason: 'completed' } },
      { 'child-A3': { turn: 1, reason: 'completed' } },
    ]
    const rows: Row[] = tree.map(row => ({ ...row }))
    for (const update of updates) {
      for (const [id, patch] of Object.entries(update)) {
        const row = rows.find(r => r.id === id)
        if (row !== undefined) row.projection = proj({ ...row.projection, ...patch })
      }
      h.publish(rows)
      // Every step in quiet must stay silent (subagent origin), never a leak.
      expect(h.toast).not.toHaveBeenCalled()
    }
    // The root completes at the very end; exactly one notification.
    const rootRow = rows.find(r => r.id === 'root-A')
    if (rootRow !== undefined) rootRow.projection = proj({ ...rootRow.projection, turn: 1, reason: 'completed' })
    h.publish(rows)
    expect(h.toast).toHaveBeenCalledTimes(1)
    h.dispose()
  })

  it('D: two independent roots never block or cross-notify each other', () => {
    seedSettings({ subagentMode: 'quiet' })
    const h = mount()
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'child-A2', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'root-B', projection: proj({ turn: 0 }) },
      { id: 'child-B1', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'child-B2', origin: 'subagent', projection: proj({ turn: 0 }) },
    ])
    // A's children finish; B is untouched.
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'root-B', projection: proj({ turn: 0 }) },
      { id: 'child-B1', origin: 'subagent', projection: proj({ turn: 0 }) },
      { id: 'child-B2', origin: 'subagent', projection: proj({ turn: 0 }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    // B's children finish; A's finished children are not re-notified.
    h.publish([
      { id: 'root-A', projection: proj({ turn: 0 }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'root-B', projection: proj({ turn: 0 }) },
      { id: 'child-B1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-B2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    // Both roots complete: exactly two notifications, one per root.
    h.publish([
      { id: 'root-A', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-A2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'root-B', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-B1', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'child-B2', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
    ])
    expect(h.toast).toHaveBeenCalledTimes(2)
    h.dispose()
  })

  it('E: quiet still notifies a subagent approval (only the turn is silent)', () => {
    seedSettings({ subagentMode: 'quiet' })
    const h = mount()
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: proj({ turn: 0, pending: [] }) },
    ])
    // A child approval arrives: quiet keeps waits audible.
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: proj({
        turn: 0,
        pending: [{ kind: 'approval', requestId: 'req-1', summary: 'Approve the plan' }],
      }) },
    ])
    expect(h.toast).toHaveBeenCalledTimes(1)
    h.dispose()
  })

  it('does not turn a rejected subagent ask_user_question into a phantom waiting toast', () => {
    // DSH rejects ask_user_question calls whose agent is a delegated child. The
    // projection briefly reports the tool as pending before that error arrives;
    // it must never become a user-visible 'Waiting for an answer' toast.
    seedSettings({ subagentMode: 'quiet' })
    const h = mount()
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: proj({ turn: 0, pending: [] }) },
    ])
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: proj({
        turn: 0,
        pending: [{ kind: 'question', requestId: 'call-1', summary: '子代理请求测试' }],
      }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    h.dispose()
  })

  it('G: silent drops every subagent signal — turn and approval', () => {
    seedSettings({ subagentMode: 'silent' })
    const h = mount()
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: proj({ turn: 0, pending: [] }) },
    ])
    // The child's turn completes.
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed', pending: [] }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    // A child approval arrives after the turn: silent still mutes it.
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: proj({
        turn: 1,
        reason: 'completed',
        pending: [{ kind: 'approval', requestId: 'req-1', summary: 'Approve the plan' }],
      }) },
    ])
    expect(h.toast).not.toHaveBeenCalled()
    h.dispose()
  })

  it('H: all notifies a subagent turn like an ordinary session', () => {
    seedSettings({ subagentMode: 'all' })
    const h = mount()
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: proj({ turn: 0 }) },
    ])
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: proj({ turn: 1, reason: 'completed' }) },
    ])
    expect(h.toast).toHaveBeenCalledTimes(1)
    h.dispose()
  })

  it('repeated publishes of the same state never re-notify (dedupe + stable reference)', () => {
    seedSettings({ subagentMode: 'all' })
    const h = mount()
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: proj({ turn: 0 }) },
    ])
    const childDone = proj({ turn: 1, reason: 'completed' })
    // First publish advances the turn.
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: childDone },
    ])
    expect(h.toast).toHaveBeenCalledTimes(1)
    // Re-publishing the SAME reference (no change) must not re-notify.
    h.publish([
      { id: 'root', projection: proj({ turn: 0 }) },
      { id: 'child', origin: 'subagent', projection: childDone },
    ])
    expect(h.toast).toHaveBeenCalledTimes(1)
    h.dispose()
  })

  it('F: quiet still fires a subagent reminder when the wait goes stale', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000_000)
      seedSettings({ subagentMode: 'quiet', remindAfterMinutes: 1 })
      const h = mount()
      // A subagent approval arrives; its wait is tracked.
      h.publish([
        { id: 'root', projection: proj({ turn: 0 }) },
        { id: 'child', origin: 'subagent', projection: proj({ turn: 0, pending: [] }) },
      ])
      h.publish([
        { id: 'root', projection: proj({ turn: 0 }) },
        { id: 'child', origin: 'subagent', projection: proj({
          turn: 0,
          pending: [{ kind: 'approval', requestId: 'req-1', summary: 'Approve the plan' }],
        }) },
      ])
      expect(h.toast).toHaveBeenCalledTimes(1)
      // Advance past the 1-minute reminder delay: the timer fires `remind()`.
      vi.advanceTimersByTime(60_000)
      // The reminder is due: quiet mutes only the finished turn, not the wait,
      // so the reminder fires.
      expect(h.toast).toHaveBeenCalledTimes(2)
      h.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('connection/reset reseeds the baseline so a pre-reset turn is not re-notified', () => {
    seedSettings({ subagentMode: 'all' })
    const h = mount()
    // A turn completes and notifies.
    h.publish([{ id: 'root', projection: proj({ turn: 0 }) }])
    h.publish([{ id: 'root', projection: proj({ turn: 1, reason: 'completed' }) }])
    expect(h.toast).toHaveBeenCalledTimes(1)
    // Connection reset clears the observed baseline (reseed).
    h.reset()
    // Re-publishing the SAME already-notified turn after a reset must NOT notify
    // again: the reset seeded the baseline at turn 1, so turn 1 is history.
    h.publish([{ id: 'root', projection: proj({ turn: 1, reason: 'completed' }) }])
    expect(h.toast).toHaveBeenCalledTimes(1)
    h.dispose()
  })
})

describe('viewed-session modes and temporary exemptions', () => {
  it('background mode suppresses the mainView session while focused, but still notifies other sessions', () => {
    seedSettings({ viewedSessionMode: 'background' })
    const h = mount()
    window.dispatchEvent(new Event('focus'))
    h.publish([
      { id: 'A', viewed: true, projection: proj({ turn: 0 }) },
      { id: 'B', projection: proj({ turn: 0 }) },
    ])
    h.publish([
      { id: 'A', viewed: true, projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'B', projection: proj({ turn: 1, reason: 'completed' }) },
    ])
    // A is on screen and stays quiet; B is not on screen and notifies.
    expect(h.toast).toHaveBeenCalledTimes(1)
    h.dispose()
  })

  it('background mode notifies the viewed session once the window is unfocused', () => {
    seedSettings({ viewedSessionMode: 'background' })
    const h = mount()
    h.publish([{ id: 'A', viewed: true, projection: proj({ turn: 0 }) }])
    h.publish([{ id: 'A', viewed: true, projection: proj({ turn: 1, reason: 'completed' }) }])
    expect(h.toast).toHaveBeenCalledTimes(1)
    h.dispose()
  })

  it('does not let the 2s question poll renew the 5s focus grace after the window loses focus', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(1_000_000)
      seedSettings({ viewedSessionMode: 'background' })
      const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
      const h = mount()
      window.dispatchEvent(new Event('focus'))
      h.publish([{ id: 'A', viewed: true, projection: proj({ turn: 0 }) }])
      // While the window is genuinely focused, the question poll runs every 2 s.
      vi.advanceTimersByTime(10_000)
      hasFocus.mockReturnValue(false)
      window.dispatchEvent(new Event('blur'))
      await Promise.resolve()
      await Promise.resolve()
      h.publish([{ id: 'A', viewed: true, projection: proj({ turn: 1, reason: 'completed' }) }])
      // The focus event was 10 s ago: the poll must not keep extending its grace.
      expect(h.toast).toHaveBeenCalledTimes(1)
      h.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('never mode mutes the viewed session in the background too; always mode notifies it while focused', () => {
    seedSettings({ viewedSessionMode: 'never' })
    const never = mount()
    never.publish([{ id: 'A', viewed: true, projection: proj({ turn: 0 }) }])
    never.publish([{ id: 'A', viewed: true, projection: proj({ turn: 1, reason: 'completed' }) }])
    expect(never.toast).not.toHaveBeenCalled()
    never.dispose()

    seedSettings({ viewedSessionMode: 'always' })
    const always = mount()
    window.dispatchEvent(new Event('focus'))
    always.publish([{ id: 'A', viewed: true, projection: proj({ turn: 0 }) }])
    always.publish([{ id: 'A', viewed: true, projection: proj({ turn: 1, reason: 'completed' }) }])
    expect(always.toast).toHaveBeenCalledTimes(1)
    always.dispose()
  })

  it('tracks the viewed session by mainView retention as the snapshot changes (no openSession calls)', () => {
    seedSettings({ viewedSessionMode: 'background' })
    const h = mount()
    window.dispatchEvent(new Event('focus'))
    // A is viewed first; B replaces it in the main view before the turn ends.
    h.publish([
      { id: 'A', viewed: true, projection: proj({ turn: 0 }) },
      { id: 'B', projection: proj({ turn: 0 }) },
    ])
    h.publish([
      { id: 'A', projection: proj({ turn: 1, reason: 'completed' }) },
      { id: 'B', viewed: true, projection: proj({ turn: 1, reason: 'completed' }) },
    ])
    // A now notifies; B is on screen and silenced. If tracking were stale this
    // would be exactly reversed.
    expect(h.toast).toHaveBeenCalledTimes(1)
    h.dispose()
  })

  it('an exemption bypasses quiet subagent + viewed/focused rules for N turns, then expires', () => {
    seedSettings({
      subagentMode: 'quiet',
      viewedSessionMode: 'background',
      exemptions: [{ sessionId: 'child', roundsLeft: 2 }],
    })
    const h = mount()
    window.dispatchEvent(new Event('focus'))
    h.publish([{ id: 'child', origin: 'subagent', viewed: true, projection: proj({ turn: 0 }) }])
    // Round 1: exempt -> notifies despite quiet + on screen + focused.
    h.publish([{ id: 'child', origin: 'subagent', viewed: true, projection: proj({ turn: 1, reason: 'completed' }) }])
    expect(h.toast).toHaveBeenCalledTimes(1)
    expect(h.settings().exemptions).toEqual([{ sessionId: 'child', roundsLeft: 1 }])
    // Round 2: still exempt -> notifies; after this round the exemption is used up.
    h.publish([{ id: 'child', origin: 'subagent', viewed: true, projection: proj({ turn: 2, reason: 'completed' }) }])
    expect(h.toast).toHaveBeenCalledTimes(2)
    expect(h.settings().exemptions).toEqual([])
    // Round 3: back to normal rules -> quiet + focused viewed session is silent.
    h.publish([{ id: 'child', origin: 'subagent', viewed: true, projection: proj({ turn: 3, reason: 'completed' }) }])
    expect(h.toast).toHaveBeenCalledTimes(2)
    h.dispose()
  })

  it('an exemption does not bypass the master switch or a disabled situation', () => {
    seedSettings({
      enabled: false,
      exemptions: [{ sessionId: 'A', roundsLeft: 3 }],
    })
    const off = mount()
    off.publish([{ id: 'A', projection: proj({ turn: 0 }) }])
    off.publish([{ id: 'A', projection: proj({ turn: 1, reason: 'completed' }) }])
    expect(off.toast).not.toHaveBeenCalled()
    off.dispose()

    seedSettings({
      notifyCompleted: false,
      exemptions: [{ sessionId: 'A', roundsLeft: 3 }],
    })
    const situation = mount()
    situation.publish([{ id: 'A', projection: proj({ turn: 0 }) }])
    situation.publish([{ id: 'A', projection: proj({ turn: 1, reason: 'completed' }) }])
    expect(situation.toast).not.toHaveBeenCalled()
    situation.dispose()
  })
})

describe('exemption round accounting', () => {
  it('consumes the turn delta when one snapshot jumps several turns and reason is not notifiable', () => {
    seedSettings({ exemptions: [{ sessionId: 'A', roundsLeft: 3 }], subagentMode: 'all' })
    const h = mount()
    h.publish([{ id: 'A', projection: proj({ turn: 0 }) }])
    // Three turns finished; the last is interrupted (not a notifiable reason) and
    // the projection jumps straight from 0 to 3.
    h.publish([{ id: 'A', projection: proj({ turn: 3, reason: 'interrupted' }) }])
    expect(h.toast).not.toHaveBeenCalled()
    expect(h.settings().exemptions).toEqual([])
    h.dispose()
  })

  it('consumes a stale turn even though the stale toast is suppressed', () => {
    seedSettings({ exemptions: [{ sessionId: 'A', roundsLeft: 2 }], subagentMode: 'all' })
    const h = mount()
    h.publish([{ id: 'A', projection: proj({ turn: 0 }) }])
    h.publish([{ id: 'A', projection: proj({ turn: 1, reason: 'completed', updatedAt: Date.now() - 120_000 }) }])
    expect(h.toast).not.toHaveBeenCalled()
    expect(h.settings().exemptions).toEqual([{ sessionId: 'A', roundsLeft: 1 }])
    h.dispose()
  })

  it('does not consume rounds for pending approvals or questions', () => {
    seedSettings({ exemptions: [{ sessionId: 'child', roundsLeft: 2 }], subagentMode: 'silent' })
    const h = mount()
    h.publish([{ id: 'child', origin: 'subagent', projection: proj({ turn: 0, pending: [] }) }])
    h.publish([{ id: 'child', origin: 'subagent', projection: proj({ turn: 0, pending: [{ kind: 'approval', requestId: 'req-1', summary: 'Approve?' }] }) }])
    expect(h.toast).toHaveBeenCalledTimes(1)
    expect(h.settings().exemptions).toEqual([{ sessionId: 'child', roundsLeft: 2 }])
    h.dispose()
  })
})
describe('notification title fields', () => {
  it('shows session, workspace and status for an ordinary completion', () => {
    const h = mount()
    const base = { id: 'root', displayTitle: 'Fix login', cwd: 'E:/work/notification plugin' }
    h.publish([{ ...base, projection: proj({ turn: 0 }) }])
    h.publish([{ ...base, projection: proj({ turn: 1, reason: 'completed', body: 'Done' }) }])
    expect(h.toast).toHaveBeenCalledTimes(1)
    expect(h.toast.mock.calls[0]?.[0]?.title).toBe('Fix login · notification plugin · done')
    expect(h.toast.mock.calls[0]?.[0]?.tag).toBe('dsh-notify-root-t1')
    h.dispose()
  })

  it('prefixes every subagent toast with the localized subagent marker', () => {
    seedSettings({ subagentMode: 'all' })
    const h = mount()
    const child = { id: 'child', origin: 'subagent' as const, displayTitle: 'Fix tests', cwd: 'E:/work/notification plugin' }
    h.publish([{ ...child, projection: proj({ turn: 0 }) }])
    h.publish([{ ...child, projection: proj({ turn: 1, reason: 'completed', body: 'Tests pass' }) }])
    expect(h.toast).toHaveBeenCalledTimes(1)
    expect(h.toast.mock.calls[0]?.[0]?.title).toBe('Subagent · Fix tests · notification plugin · done')
    h.dispose()
  })

  it('keeps the subagent marker on approval toasts under the quiet gear', () => {
    seedSettings({ subagentMode: 'quiet' })
    const h = mount()
    const child = { id: 'child', origin: 'subagent' as const, displayTitle: 'Ask child', cwd: 'E:/work/planner' }
    h.publish([{ ...child, projection: proj({ turn: 0, pending: [] }) }])
    h.publish([{ ...child, projection: proj({ turn: 0, pending: [{ kind: 'approval', requestId: 'req-1', summary: 'Approve?' }] }) }])
    expect(h.toast).toHaveBeenCalledTimes(1)
    expect(h.toast.mock.calls[0]?.[0]?.title).toBe('Subagent · Ask child · planner · approval')
    h.dispose()
  })
})
