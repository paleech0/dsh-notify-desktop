// @vitest-environment jsdom
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { apply } from '../src/client/index.ts'
import type { NotifySectionInjected } from '../src/client/SettingsSection.tsx'
import { PERSIST_KEY } from '../src/client/settings.ts'
import { HOST_TOAST_ROUTE, SOUND_ROUTE, TEXT_TEMPLATES_ROUTE } from '../src/protocol.ts'

interface Row {
  id: string
  displayTitle: string
  origin?: string
  parentId?: string
  projectionValues: { notify: unknown }
}

/** One session row's shape, as far as the scan test needs it. */
function snapshotOf(ids: readonly string[]): {
  ids: readonly string[]
  byId: Record<string, Row>
  phase: string
  projectionsBySession: Record<string, never>
} {
  const byId: Record<string, Row> = {}
  for (const id of ids) {
    byId[id] = {
      id,
      displayTitle: id,
      projectionValues: { notify: { turn: 0, reason: '', body: '', pending: [], updatedAt: 0 } },
    }
  }
  return { ids, byId, phase: 'ready', projectionsBySession: {} }
}

interface Harness {
  publish(next?: ReturnType<typeof snapshotOf>): void
  set: NotifySectionInjected['set']
  reset(): void
  getSnapshotCalls(): number
  dispose(): void
}

/**
 * Apply the client half against the smallest DSH client context this plugin
 * reads, and hand back the publish control the assertions need.
 * @returns the harness.
 */
function mount(snapshot = snapshotOf([])): Harness {
  let set!: NotifySectionInjected['set']
  let reset!: () => void
  let getSnapshotCalls = 0
  const listeners: Array<() => void> = []
  const disposers: Array<() => void> = []
  const sessions = {
    list: {
      getSnapshot(): unknown {
        getSnapshotCalls += 1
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
      if (name === 'connection/reset') reset = listener
      return () => {}
    },
    get(name: string): unknown {
      return name === 'sessions' ? sessions : undefined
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
      register(slot: { name: string; inject: () => NotifySectionInjected }) {
        if (slot.name === 'settings.section') set = slot.inject().set
        return () => {}
      },
    },
  }
  apply(ctx as never)
  return {
    set, reset,
    publish(next = snapshotOf(['s-a', 's-b'])): void {
      snapshot = next
      for (const listener of listeners) listener()
    },
    getSnapshotCalls: () => getSnapshotCalls,
    dispose(): void {
      for (const dispose of disposers) dispose()
    },
  }
}

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function captureDeliveries(library = {}) {
  const deliveries: { url: string; sound: string; body?: string; title?: string }[] = []
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === HOST_TOAST_ROUTE || url === SOUND_ROUTE) {
      deliveries.push({ url, ...JSON.parse(String(init?.body)) })
    }
    return { ok: true, json: async () => url === TEXT_TEMPLATES_ROUTE ? { library } : {} }
  })
  return deliveries
}

describe('subagent completions', () => {
  it('keeps the existing Mnemon preference independent of the general subagent opt-in', () => {
    const deliveries = captureDeliveries()
    const snapshot = snapshotOf(['review', 'child'])
    const client = mount(snapshot)
    onTestFinished(client.dispose)
    const finish = (turn: number) => {
      for (const row of Object.values(snapshot.byId)) {
        row.origin = 'subagent'
        row.projectionValues.notify = {
          turn, reason: 'completed', body: row.id, pending: [], updatedAt: Date.now(),
          mnemonIdleReview: row.id === 'review',
        }
      }
      client.publish(snapshot)
    }
    finish(1)
    expect(deliveries).toHaveLength(0)
    client.set({ silenceMnemonIdleReview: false })
    finish(2)
    expect(deliveries.map(d => d.body)).toEqual(['review'])
    client.set({ silenceMnemonIdleReview: true, notifySubagentCompleted: true })
    finish(3)
    expect(deliveries.map(d => d.body)).toEqual(['review', 'child'])
    client.set({ silenceMnemonIdleReview: false, notifyCompleted: false })
    finish(4)
    expect(deliveries).toHaveLength(2)
  })

  it('leaves ordinary forks, side sessions, background work and unknown origins alone', () => {
    const deliveries = captureDeliveries()
    const snapshot = snapshotOf(['manual', 'side', 'background', 'unknown'])
    snapshot.byId['manual']!.parentId = 'main'
    snapshot.byId['side']!.origin = 'side'
    snapshot.byId['side']!.parentId = 'main'
    snapshot.byId['unknown']!.origin = 'future-kind'
    const client = mount(snapshot)
    onTestFinished(client.dispose)
    for (const row of Object.values(snapshot.byId)) {
      row.projectionValues.notify = {
        turn: 1, reason: 'completed', body: row.id, pending: [], updatedAt: Date.now(),
      }
    }
    client.publish(snapshot)
    expect(deliveries.map(d => d.body)).toEqual(snapshot.ids)
  })

  it('uses the saved completion template for the parent and opted-in children', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    localStorage.setItem(PERSIST_KEY, JSON.stringify({
      notifySubagentCompleted: true, texts: { completed: 't_abc123' },
    }))
    const deliveries = captureDeliveries({
      completed: [{ id: 't_abc123', name: 'Done', title: 'Done · {workspace}', body: 'Result: {body}', updatedAt: 1 }],
    })
    const snapshot = snapshotOf(['child', 'parent'])
    snapshot.byId['child']!.origin = 'subagent'
    snapshot.byId['child']!.parentId = 'parent'
    const client = mount(snapshot)
    onTestFinished(client.dispose)
    await vi.advanceTimersByTimeAsync(0)
    for (const row of Object.values(snapshot.byId)) {
      row.projectionValues.notify = { turn: 1, reason: 'completed', body: 'ok', pending: [], updatedAt: Date.now() }
    }
    client.publish(snapshot)
    expect(deliveries.map(({ title, body }) => [title, body])).toEqual([
      ['Done · child', 'Result: ok'], ['Done · parent', 'Result: ok'],
    ])
  })

  it('keeps all non-success reasons, waiting prompts and their reminders on subagents', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const deliveries = captureDeliveries()
    const snapshot = snapshotOf(['child'])
    const child = snapshot.byId['child']!
    child.origin = 'subagent'
    const client = mount(snapshot)
    onTestFinished(client.dispose)
    client.set({ notifyAborted: true, remindAfterMinutes: 1 })
    for (const [index, reason] of ['error', 'aborted', 'blocked', 'max-tokens'].entries()) {
      child.projectionValues.notify = { turn: index + 1, reason, body: reason, pending: [], updatedAt: Date.now() }
      client.publish(snapshot)
    }
    child.projectionValues.notify = {
      turn: 5, reason: 'completed', body: 'silent', updatedAt: Date.now(),
      pending: ['approval', 'question', 'plan-review'].map(kind => ({ requestId: kind, kind, summary: kind })),
    }
    client.publish(snapshot)
    expect(deliveries.map(d => d.body)).toEqual([
      'error', 'aborted', 'blocked', 'max-tokens', 'approval', 'question', 'plan-review',
    ])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(deliveries.slice(7).map(d => d.title)).toEqual(Array(3).fill('child · still waiting'))
  })

  it.each(['both', 'notify', 'sound'])('delivers only the parent until opted in (%s)', mode => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ mode, sounds: { completed: 'system:im' } }))
    const deliveries = captureDeliveries()
    const snapshot = snapshotOf(['sub1', 'sub2', 'sub3', 'sub4', 'sub5', 'main'])
    for (const row of Object.values(snapshot.byId)) {
      if (row.id !== 'main') row.origin = 'subagent'
    }
    const client = mount(snapshot)
    onTestFinished(client.dispose)
    const finish = (turn: number) => {
      for (const row of Object.values(snapshot.byId)) {
        row.projectionValues.notify = {
          turn, reason: 'completed', body: row.id, pending: [], updatedAt: Date.now(),
        }
        client.publish(snapshot)
      }
    }
    finish(1)
    expect(deliveries).toHaveLength(1)
    if (mode !== 'sound') expect(deliveries[0]?.body).toBe('main')
    client.set({ notifySubagentCompleted: true })
    client.publish(snapshot)
    client.reset()
    client.publish(snapshot)
    expect(deliveries).toHaveLength(1)
    finish(2)
    expect(deliveries).toHaveLength(7)
    for (const delivery of deliveries) {
      expect(delivery.url).toBe(mode === 'sound' ? SOUND_ROUTE : HOST_TOAST_ROUTE)
      expect(delivery.sound).toBe(mode === 'notify' ? 'silent' : 'system:im')
    }
    client.set({ notifyCompleted: false })
    finish(3)
    expect(deliveries).toHaveLength(7)
  })
})

describe('session-list scanning', () => {
  it('scans synchronously on every list publish', () => {
    const harness = mount()
    const afterApply = harness.getSnapshotCalls()
    harness.publish()
    // The scan must not wait for a frame or a timer: a hidden (minimized) DSH
    // window receives no animation frames, and deferring the scan there loses
    // exactly the background notification the plugin exists for.
    expect(harness.getSnapshotCalls()).toBe(afterApply + 1)
    harness.publish()
    expect(harness.getSnapshotCalls()).toBe(afterApply + 2)
    harness.dispose()
  })

  it('keeps scanning after a frame-less hidden publish', () => {
    const harness = mount()
    // Nothing in this test ever provides animation frames or advances timers,
    // so a scan that happened only proves it ran inline from the subscription.
    const before = harness.getSnapshotCalls()
    harness.publish()
    harness.publish()
    expect(harness.getSnapshotCalls()).toBe(before + 2)
    harness.dispose()
  })
})
