/**
 * Client host-poll consumer: the `/dsh-notify/questions` queue → `notifyAsk`
 * path must preserve the host's `kind` classification.
 *
 * The Host observer distinguishes `approval` / `plan-review` / `question`, and
 * the poll route delivers those kinds. The client consumer used to downgrade
 * every kind other than `plan-review` to `question`, so an approval followed
 * the ordinary-question rule: wrong scenario / template / sound, and silently
 * suppressed when `notifyQuestion` was off but `notifyApproval` was on.
 *
 * These tests drive the real `apply()` → `setInterval(pollQuestions)` → fetch
 * → `notifyAsk` → `decideNotification` → `showToast` / `pushNotification` path,
 * with `fetch` stubbed to return a host-queue payload and the poll timer
 * advanced. The notification side-effects are spies so nothing touches the OS.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

vi.mock('../src/client/channels.ts', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/client/channels.ts')>()
  return {
    ...actual,
    pushNotification: vi.fn(),
  }
})

import { apply } from '../src/client/index.ts'
import { showToast } from '../src/client/notifier.ts'
import { pushNotification } from '../src/client/channels.ts'
import { DEFAULT_SETTINGS, type NotifySettings } from '../src/types.ts'
import { FOCUS_HEADER, QUESTIONS_ROUTE } from '../src/protocol.ts'
import { QUESTION_POLL_MS } from '../src/client/index.ts'

/** One host-queue item as the poll route serializes it. */
interface QueueItem {
  seq: number
  key: string
  sessionId: string
  kind: 'approval' | 'plan-review' | 'question'
  summary: string
  at: number
  open: boolean
}

/** Persist settings into localStorage so `apply`'s store reads them. */
function seedSettings(patch: Partial<NotifySettings>): void {
  localStorage.setItem('dsh-notify-desktop.v1', JSON.stringify({ ...DEFAULT_SETTINGS, ...patch }))
}

/** Mount the client against the smallest context. */
function mount(): () => void {
  const listeners: Array<() => void> = []
  const disposers: Array<() => void> = []
  const workspace = { openSession: (_target: unknown): void => undefined }
  const sessions = {
    list: {
      getSnapshot: () => ({ ids: [] as string[], byId: {}, phase: 'ready', projectionsBySession: {} }),
      subscribe(listener: () => void): () => void {
        listeners.push(listener)
        return () => undefined
      },
    },
  }
  const ctx = {
    effect(fn: () => unknown): () => void {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose as () => void)
      return () => undefined
    },
    on: () => () => undefined,
    get(name: string): unknown {
      return name === 'sessions' ? sessions : name === 'uiWorkspace' ? workspace : undefined
    },
    locale: {
      register: () => () => undefined,
      getSnapshot: () => ({ active: 'en' }),
      subscribe: () => () => undefined,
    },
    slots: {
      inject: () => () => undefined,
      register: () => () => undefined,
    },
  }
  apply(ctx as never)
  return () => {
    for (const dispose of disposers) dispose()
  }
}

/** Stub `fetch` to answer the questions route with one queue item. */
function stubQuestions(item: QueueItem): void {
  globalThis.fetch = (async (url: unknown) => {
    if (String(url).startsWith(QUESTIONS_ROUTE)) {
      return { ok: true, json: async () => ({ items: [item] }) } as Response
    }
    return { ok: false, json: async () => ({}) } as Response
  }) as unknown as typeof fetch
}

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('client host-poll consumer preserves the host kind', () => {
  it('delivers an approval with kind approval when notifyQuestion is off but notifyApproval is on', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    seedSettings({ notifyQuestion: false, notifyApproval: true, notifyPlanReview: true })
    stubQuestions({ seq: 1, key: 'perm', sessionId: 'sess-1', kind: 'approval', summary: 'Allow this command?', at: 1_000_000, open: true })
    const dispose = mount()
    try {
      await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
      // The approval must notify even though ordinary question notifications
      // are disabled — a downgrade to `question` would be suppressed here.
      expect(vi.mocked(showToast)).toHaveBeenCalled()
      expect(vi.mocked(pushNotification)).toHaveBeenCalled()
    } finally {
      dispose()
    }
  })

  it('does not notify an approval when notifyApproval is off', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    seedSettings({ notifyQuestion: true, notifyApproval: false, notifyPlanReview: true })
    stubQuestions({ seq: 2, key: 'perm-2', sessionId: 'sess-1', kind: 'approval', summary: 'Allow this command?', at: 1_000_000, open: true })
    const dispose = mount()
    try {
      await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
      expect(vi.mocked(showToast)).not.toHaveBeenCalled()
      expect(vi.mocked(pushNotification)).not.toHaveBeenCalled()
    } finally {
      dispose()
    }
  })

  it('keeps an ordinary question classified as question (notifyQuestion on)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    seedSettings({ notifyQuestion: true, notifyApproval: true, notifyPlanReview: true })
    stubQuestions({ seq: 3, key: 'q-1', sessionId: 'sess-1', kind: 'question', summary: 'Continue?', at: 1_000_000, open: true })
    const dispose = mount()
    try {
      await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
      expect(vi.mocked(showToast)).toHaveBeenCalled()
    } finally {
      dispose()
    }
  })

  it('keeps a plan review classified as plan-review', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    seedSettings({ notifyQuestion: false, notifyApproval: true, notifyPlanReview: true })
    stubQuestions({ seq: 4, key: 'plan', sessionId: 'sess-1', kind: 'plan-review', summary: 'Review the plan', at: 1_000_000, open: true })
    const dispose = mount()
    try {
      await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
      // plan-review has its own preference; with notifyQuestion off but
      // notifyPlanReview on it must still notify (a downgrade to question
      // would be suppressed).
      expect(vi.mocked(showToast)).toHaveBeenCalled()
    } finally {
      dispose()
    }
  })
})
