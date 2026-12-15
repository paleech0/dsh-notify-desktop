// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply } from '../src/client/index.ts'

/** One session row's shape, as far as the scan test needs it. */
function snapshotOf(ids: readonly string[]): {
  ids: readonly string[]
  byId: Record<string, { id: string; displayTitle: string; projectionValues: { notify: unknown } }>
  phase: string
  projectionsBySession: Record<string, never>
} {
  const byId: Record<string, { id: string; displayTitle: string; projectionValues: { notify: unknown } }> = {}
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
  publish(): void
  getSnapshotCalls(): number
  openSession(target: unknown): void
  workspaceOpenSession(): unknown
  workspaceObject(): { openSession: unknown }
  originalOpenSession(): unknown
  dispose(): void
}

/**
 * Apply the client half against the smallest DSH client context this plugin
 * reads, and hand back the publish control the assertions need.
 * @returns the harness.
 */
function mount(): Harness {
  let snapshot = snapshotOf([])
  let getSnapshotCalls = 0
  const listeners: Array<() => void> = []
  const disposers: Array<() => void> = []
  const originalOpen = vi.fn((target: unknown): void => { void target })
  const workspace = { openSession: originalOpen }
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
    on(): () => void {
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
  return {
    publish(): void {
      snapshot = snapshotOf(['s-a', 's-b'])
      for (const listener of listeners) listener()
    },
    getSnapshotCalls: () => getSnapshotCalls,
    openSession(target: unknown): void {
      ;(workspace.openSession as (target: unknown) => void)(target)
    },
    workspaceOpenSession: () => workspace.openSession,
    workspaceObject: () => workspace as unknown as { openSession: unknown },
    originalOpenSession: () => originalOpen,
    dispose(): void {
      for (const dispose of disposers) dispose()
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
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

describe('openSession wrapper lifecycle', () => {
  it('wraps openSession once and forwards every navigation to the original', () => {
    const harness = mount()
    const original = harness.originalOpenSession() as ReturnType<typeof vi.fn>
    const wrapped = harness.workspaceOpenSession() as (target: unknown) => void
    expect(wrapped).not.toBe(original)
    harness.openSession('s-a')
    harness.openSession({ sessionId: 's-b' })
    harness.openSession('s-c')
    expect(original).toHaveBeenCalledTimes(3)
    harness.dispose()
  })

  it('restores the original openSession on dispose (no wrapper stacking)', () => {
    const harness = mount()
    const original = harness.originalOpenSession() as ReturnType<typeof vi.fn>
    const before = harness.workspaceOpenSession() as (target: unknown) => void
    harness.dispose()
    const after = harness.workspaceOpenSession()
    // The wrapper is gone; the service carries the original again.
    expect(after).not.toBe(before)
    expect(after).toBe(original)
  })

  it('does not overwrite a later wrapper installed by another component', () => {
    const harness = mount()
    const original = harness.originalOpenSession() as ReturnType<typeof vi.fn>
    const obj = harness.workspaceObject()
    // Another component wraps the property after this plugin.
    const thirdParty = vi.fn((target: unknown): void => { void target })
    Object.defineProperty(obj, 'openSession', { configurable: true, writable: true, value: thirdParty })
    // Disposal must not restore the original over the third party's wrapper.
    harness.dispose()
    expect(obj.openSession).toBe(thirdParty)
    expect(obj.openSession).not.toBe(original)
  })
})
