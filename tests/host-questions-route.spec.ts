/**
 * Integration test for the real host question observer → poll route path.
 *
 * `apply()` registers `observeQuestion` on the `user-questions/request` waterfall
 * (via `ctx.on`) and the `/dsh-notify/questions` poll route (via the webserver
 * seam). Driving the captured waterfall listener with a real request and then
 * polling the captured route exercises exactly the code the host runs — the
 * pure `questionRecordOf` tests above do not prove the route and delivery path.
 */
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { beforeEach, describe, expect, it } from 'vitest'
import { apply } from '../src/index.ts'
import { QUESTIONS_ROUTE } from '../src/protocol.ts'

/** A captured poll response. */
interface PollResponse {
  status: number | null
  body: string
  ended: boolean
}

/** One captured waterfall listener (`observeQuestion`). */
type Observer = (request: unknown, next: () => Promise<unknown>) => Promise<unknown>

/** A captured route handler. */
type Handler = (req: IncomingMessage, res: ServerResponse) => void

/** The question-poll payload shape. */
interface PollPayload {
  seq: number
  items: Array<{ seq: number; key: string; kind: string; sessionId: string; summary: string; open: boolean }>
}

let observer: Observer | undefined
let pollHandler: Handler | undefined

beforeEach(async () => {
  observer = undefined
  pollHandler = undefined
  const promise = Promise.resolve({})
  const thenable = Object.assign(() => undefined, {
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
  })
  const ctx = {
    sessionProjections: { register: () => thenable },
    effect: (fn: () => unknown) => fn(),
    inject: (_deps: readonly string[], callback: (scoped: unknown) => void) => {
      callback({
        effect: (fn: () => unknown) => fn(),
        webServer: {
          register: (route: { path: string; handler: Handler }) => {
            if (route.path === QUESTIONS_ROUTE) pollHandler = route.handler
            return () => undefined
          },
        },
      })
    },
    on: (event: string, listener: unknown) => {
      if (event === 'user-questions/request') observer = listener as Observer
      return () => undefined
    },
    get: () => undefined,
  }
  await apply(ctx as never, { registerIdentity: false })
})

/** Drive the poll route (GET) and return the parsed payload. */
function poll(): PollPayload {
  const state: PollResponse = { status: null, body: '', ended: false }
  const res = Object.assign(state, {
    writeHead: (status: number) => {
      state.status = status
      return Object.assign(state, { statusCode: status })
    },
    end: (chunk?: string) => {
      state.ended = true
      if (chunk !== undefined) state.body = String(chunk)
      return Object.assign(state, { writableEnded: true })
    },
  }) as never as ServerResponse
  const req = new Readable() as IncomingMessage
  req.method = 'GET'
  req.headers = {}
  pollHandler?.(req, res)
  return JSON.parse(state.body) as PollPayload
}

/** The records added since a baseline seq (the module-level list is shared). */
function newSince(baseline: number, payload: PollPayload): PollPayload['items'] {
  return payload.items.filter(item => item.seq > baseline)
}

/** Run one observer call and return the records it added plus the new seq. */
async function observeAndPoll(request: unknown, next: () => Promise<unknown>): Promise<{ added: PollPayload['items']; seq: number }> {
  const baseline = poll().seq
  await observer!(request, next)
  const payload = poll()
  return { added: newSince(baseline, payload), seq: payload.seq }
}

describe('host question observer → poll route', () => {
  it('observes an approval and delivers it through the poll route', async () => {
    expect(observer).toBeDefined()
    const { added } = await observeAndPoll({
      questions: [{ id: 'perm', question: 'Allow this command?', intent: { kind: 'approval' } }],
      agent: { id: 'sess-1' },
      wait: { callId: 'call-1' },
    }, () => Promise.resolve('answer'))
    expect(added).toHaveLength(1)
    expect(added[0]?.kind).toBe('approval')
    expect(added[0]?.sessionId).toBe('sess-1')
    expect(added[0]?.key).toBe('call-1')
  })

  it('marks the record closed when the waterfall settles', async () => {
    const { added } = await observeAndPoll({ questions: [{ id: 'q1', question: 'Q?' }], wait: { callId: 'call-2' } }, () => Promise.resolve('answer'))
    expect(added[0]?.open).toBe(false)
  })

  it('does not duplicate the record across repeated polls', async () => {
    await observer!({ questions: [{ id: 'q1', question: 'Q?' }], wait: { callId: 'call-3' } }, () => Promise.resolve('answer'))
    const first = poll()
    const second = poll()
    const firstKeyed = first.items.filter(item => item.key === 'call-3')
    const secondKeyed = second.items.filter(item => item.key === 'call-3')
    expect(firstKeyed).toHaveLength(1)
    expect(secondKeyed).toHaveLength(1)
  })

  it('marks the record closed when the waterfall rejects', async () => {
    // `observeQuestion` settles the record on rejection and rethrows the
    // downstream error — the record must be closed even though the call fails.
    const baseline = poll().seq
    await expect(observer!({ questions: [{ id: 'q1', question: 'Q?' }], wait: { callId: 'call-4' } }, () => Promise.reject(new Error('no answer')))).rejects.toThrow('no answer')
    const added = newSince(baseline, poll())
    expect(added[0]?.open).toBe(false)
  })

  it('observes a programmatic CUA approval without a timed wait and keys it by question id', async () => {
    // DSH programmatic approvals (the CUA / allow-list ask) do not go through a
    // timed `wait`: the request carries no `wait.callId`, so the record must
    // fall back to the question-id key. The observer must still classify the
    // `intent.kind === 'approval'` item and deliver it through the poll route.
    expect(observer).toBeDefined()
    const baseline = poll().seq
    await observer!({
      questions: [{ id: 'perm', question: 'Allow this command?', intent: { kind: 'approval' } }],
      agent: { id: 'sess-approval' },
    }, () => Promise.resolve('answer'))
    const added = newSince(baseline, poll())
    expect(added).toHaveLength(1)
    expect(added[0]?.kind).toBe('approval')
    expect(added[0]?.sessionId).toBe('sess-approval')
    expect(added[0]?.key).toBe('q:' + String(added[0]?.seq) + ':perm')
    // The waterfall settled (answered), so the record is closed for the poller.
    expect(added[0]?.open).toBe(false)
  })
})
