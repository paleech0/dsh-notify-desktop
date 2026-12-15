// Reminder/timed-question regression coverage adapted from PR #7's question-delivery suite.
// Uses the DSH 0.3.0-rc.2 runtime Agent shape ({ id }) for asked sessions.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, QUESTION_POLL_MS } from '../src/client/index.ts'
import { PERSIST_KEY } from '../src/client/settings.ts'
import { QUESTIONS_ROUTE, HOST_TOAST_ROUTE } from '../src/protocol.ts'
import { questionRecordOf, type QuestionRecord } from '../src/questions.ts'
import type { PendingInteraction } from '../src/types.ts'

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Run the real client with a session list and the desktop host's HTTP boundary. */
function mount(items: QuestionRecord[]) {
  vi.useFakeTimers()
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const toasts: string[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === HOST_TOAST_ROUTE) toasts.push(JSON.parse(String(init?.body)).title)
    return { ok: true, json: async () => url === QUESTIONS_ROUTE ? { items } : {} }
  })
  let change = (): void => {}
  let reset = (): void => {}
  const notify = (pending: PendingInteraction[]) => ({
    turn: 0, reason: '', body: '', updatedAt: Date.now(), pending,
  })
  const row = { id: 's', displayTitle: 'Task', retainedBy: { mainView: 1 }, projectionValues: { notify: notify([]) } }
  const list = {
    getSnapshot: () => ({ ids: ['s'], byId: { s: row } }),
    subscribe(fn: () => void) { change = fn; return () => {} },
  }
  apply({
    effect(run: () => unknown) {
      const dispose = run()
      if (typeof dispose === 'function') cleanups.push(dispose as () => void)
    },
    get: (key: string) => key === 'sessions' ? { list } : undefined,
    on(name: string, listener: () => void) {
      if (name === 'connection/reset') reset = listener
      return () => {}
    },
    locale: { register: () => () => {}, getSnapshot: () => ({ active: 'zh' }) },
    slots: { inject() {} },
  } as never)
  return {
    toasts,
    reset,
    setFocus(value: boolean) {
      focus.mockReturnValue(value)
    },
    publish(pending: PendingInteraction[], updatedAt = Date.now()) {
      row.projectionValues.notify = { ...notify(pending), updatedAt }
      change()
    },
  }
}

describe('question delivery', () => {
  it.each(['neither', 'session', 'queue'])('keeps the original clocks across two resets (%s reconnected)', async first => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ remindAfterMinutes: 1 }))
    const item = questionRecordOf({
      questions: [{ id: 'perm', question: 'Allow?', intent: { kind: 'approval' } }],
    }, 1, Date.now())!
    const { toasts, reset, publish } = mount([item])
    const pending: PendingInteraction[] = [{ kind: 'question', requestId: 'call', summary: 'Continue?' }]
    publish(pending)
    await vi.advanceTimersByTimeAsync(30_000)
    reset()
    if (first === 'session') publish(pending)
    if (first === 'queue') await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
    reset()
    publish(pending)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(toasts).toEqual(['Task · 等待回答', '等待审批', 'Task · 仍未处理', '仍未处理'])
  })

  it.each(['reset', 'newer close', 'dispose'])('ignores a slow poll after %s', async reason => {
    const old = questionRecordOf({ questions: [{ id: 'old', question: 'Old question' }] }, 42, Date.now())!
    const { reset, toasts } = mount([{ ...old, open: false }])
    const original = globalThis.fetch
    let deliver!: (response: Response) => void
    const stale = new Promise<Response>(resolve => { deliver = resolve })
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
      url === QUESTIONS_ROUTE ? stale : original(url, init))
    await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
    vi.stubGlobal('fetch', original)
    if (reason === 'reset') reset()
    if (reason === 'newer close') await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
    if (reason === 'dispose') for (const dispose of cleanups.splice(0)) dispose()
    deliver({ ok: true, json: async () => ({ items: [old] }) } as Response)
    await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS * 2)
    expect(toasts).toEqual([])
  })

  it('resumes an older open question when the session list arrives before the projection', async () => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ remindAfterMinutes: 2 }))
    const { publish, reset, toasts } = mount([])
    const pending: PendingInteraction[] = [{ kind: 'question', requestId: 'call', summary: 'Continue?' }]
    const askedAt = Date.now()
    publish(pending, askedAt)
    await vi.advanceTimersByTimeAsync(70_000)
    reset()
    publish([])
    publish(pending, askedAt)
    await vi.advanceTimersByTimeAsync(50_000)
    expect(toasts).toEqual(['Task · 等待回答', 'Task · 仍未处理'])
  })

  it('keeps the original reminder deadlines for still-open requests across a reconnect', async () => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ remindAfterMinutes: 1 }))
    const item = questionRecordOf({
      agent: { id: 's' },
      questions: [{ id: 'review', question: 'Review?', intent: { kind: 'plan-review' } }],
    }, 1, Date.now())!
    const { toasts, publish, reset } = mount([item])
    const pending: PendingInteraction[] = [{ kind: 'question', requestId: 'call', summary: 'Continue?' }]
    publish(pending)
    await vi.advanceTimersByTimeAsync(30_000)
    reset()
    publish(pending)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(toasts).toEqual(['Task · 等待回答', 'Task · 等待计划评审', 'Task · 仍未处理', 'Task · 仍未处理'])
    reset()
    publish(pending)
    await vi.advanceTimersByTimeAsync(90_000)
    expect(toasts).toHaveLength(4)
  })

  it('accepts a new host queue after a restart without reminding for the old requests', async () => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ remindAfterMinutes: 1 }))
    const permission = { questions: [{ id: 'permission', question: 'Allow?', intent: { kind: 'approval' } }] }
    const items = [questionRecordOf(permission, 17, Date.now())!]
    const { toasts, reset, publish } = mount(items)
    await vi.advanceTimersByTimeAsync(20_000)
    reset()
    publish([])
    items[0] = questionRecordOf(permission, 1, Date.now())!
    await vi.advanceTimersByTimeAsync(40_000)
    expect(toasts).toEqual(['等待审批', '等待审批'])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(toasts).toEqual(['等待审批', '等待审批', '仍未处理'])
  })

  it.each(['host', 'projection'])('keeps one clock after the timed wait closes (%s first)', async first => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({
      remindAfterMinutes: 1, reminderMode: 'repeat', remindEveryMinutes: 1,
    }))
    const items: QuestionRecord[] = []
    const { toasts, publish } = mount(items)
    const item = questionRecordOf({
      agent: { id: 's' }, wait: { callId: 'call-1', timed: true },
      questions: [{ id: 'one', question: 'Continue?' }],
    }, 1, Date.now())!
    const pending = [{ kind: item.kind, requestId: item.key, summary: item.summary }]
    if (first === 'host') items.push(item)
    else publish(pending)
    await vi.advanceTimersByTimeAsync(10_000)
    if (first === 'host') publish(pending)
    else items.push(item)
    await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
    expect(toasts).toEqual(['Task · 等待回答'])
    item.open = false
    await vi.advanceTimersByTimeAsync(48_000)
    expect(toasts).toEqual(['Task · 等待回答', 'Task · 仍未处理'])
    publish([])
    await vi.advanceTimersByTimeAsync(120_000)
    expect(toasts).toHaveLength(2)
  })

  it('tracks separate calls even if their wording matches', () => {
    const { toasts, publish } = mount([])
    publish(['a', 'b'].map(requestId => ({ kind: 'question', requestId, summary: 'Continue?' })))
    expect(toasts).toEqual(['Task · 等待回答', 'Task · 等待回答'])
  })

  it('resumes the original wait if the projection arrives after the foreground timeout', async () => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ remindAfterMinutes: 1 }))
    const item = questionRecordOf({
      agent: { id: 's' }, wait: { callId: 'delayed', timed: true },
      questions: [{ id: 'one', question: 'Continue?' }],
    }, 1, Date.now())!
    const { toasts, publish } = mount([item])
    await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
    item.open = false
    await vi.advanceTimersByTimeAsync(10_000)
    publish([{ kind: 'question', requestId: item.key, summary: item.summary }])
    await vi.advanceTimersByTimeAsync(48_000)
    expect(toasts).toEqual(['Task · 等待回答', 'Task · 仍未处理'])
  })

  it('keeps reminding a later permission request that reuses the same question id', async () => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ remindAfterMinutes: 1 }))
    const request = {
      agent: { id: 's' },
      questions: [{ id: 'permission', question: 'Allow?', intent: { kind: 'approval' } }],
    }
    const old = questionRecordOf(request, 1, Date.now() - 5_000)!
    old.open = false
    const { toasts } = mount([old, questionRecordOf(request, 2, Date.now())!])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(toasts).toEqual(['Task · 等待审批', 'Task · 仍未处理'])
  })

  it('stops a service-only plan review when the host closes it', async () => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ remindAfterMinutes: 1 }))
    const item = questionRecordOf({
      agent: { id: 's' },
      questions: [{ id: 'plan', question: 'Review?', intent: { kind: 'plan-review' } }],
    }, 1, Date.now())!
    const { toasts } = mount([item])
    await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
    item.open = false
    await vi.advanceTimersByTimeAsync(90_000)
    expect(toasts).toEqual(['Task · 等待计划评审'])
  })

  it('allows the other source to deliver a first toast after a viewed-session suppression', async () => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ viewedSessionMode: 'background', remindAfterMinutes: 1 }))
    const items: QuestionRecord[] = []
    const { toasts, publish, setFocus } = mount(items)
    // Projection arrives while DSH is focused and this is the viewed session:
    // the initial toast is suppressed, but its wait clock starts.
    setFocus(true)
    const pending: PendingInteraction[] = [{ kind: 'question', requestId: 'call', summary: 'Continue?' }]
    publish(pending)
    expect(toasts).toEqual([])
    await vi.advanceTimersByTimeAsync(10_000)
    // The user switches away and the 5 s document-focus grace expires; the
    // host queue then confirms the same timed request.
    setFocus(false)
    await vi.advanceTimersByTimeAsync(6_000)
    items.push(questionRecordOf({
      agent: { id: 's' },
      wait: { callId: 'call', timed: true },
      questions: [{ id: 'one', question: 'Continue?' }],
    }, 1, Date.now())!)
    await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS)
    expect(toasts).toEqual(['Task · 等待回答'])
    // The duplicate projection keeps the same clock; its reminder fires on the
    // original 60-second deadline, not 60 seconds after the second observation.
    await vi.advanceTimersByTimeAsync(50_000)
    expect(toasts).toEqual(['Task · 等待回答', 'Task · 仍未处理'])
  })

  it('routes permission requests through the approval preference exactly once', async () => {
    localStorage.setItem(PERSIST_KEY, JSON.stringify({ notifyApproval: true, notifyQuestion: false }))
    const items = ['approval', 'question'].map((kind, index) => questionRecordOf({
      questions: [{ id: kind, question: kind, intent: { kind } }],
      agent: { id: 's' },
    }, index + 1, Date.now())!)
    const { toasts } = mount(items)
    await vi.advanceTimersByTimeAsync(QUESTION_POLL_MS * 3)
    expect(toasts).toEqual(['Task · 等待审批'])
  })
})
