/**
 * UTF-8 chunk-boundary decoding for the two host-side body routes.
 *
 * `handleHostToast` and `handleReport` accumulate `body` from the request's
 * `data` events. A multi-byte UTF-8 character split across two HTTP chunks is
 * only reassembled correctly when the stream carries a `StringDecoder`
 * (`setEncoding('utf8')`) — appending `String(chunk)` per Buffer independently
 * turns every split character into U+FFFD (measured on this machine with
 * `Readable.from([first, second])`). These tests deliberately split a Chinese
 * character mid-sequence and assert each handler reassembles the exact text.
 *
 * Observability, chosen so no PowerShell spawn or toast is actually raised:
 * - `handleHostToast`'s only post-decode side effect is the `spawn` of the
 *   toast script with the XML in `DSH_NOTIFY_XML`; the child is mocked and the
 *   env is read from the captured call.
 * - `handleReport` pushes the raw body into the module-private client-report
 *   ring, which the diagnostics route (`/dsh-notify/debug`) mirrors as
 *   `report.client` — the route is driven to read the ring back.
 */
import { Readable } from 'node:stream'
import { spawn } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { apply, DEBUG_ROUTE } from '../src/index.ts'
import { FOCUS_HEADER, HOST_TOAST_ROUTE, REPORT_ROUTE } from '../src/protocol.ts'

vi.mock('node:child_process', async () => {
  const { EventEmitter: Emitter } = await import('node:events')
  const { PassThrough: Pass } = await import('node:stream')
  return {
    spawn: vi.fn((..._args: unknown[]) => {
      // The handler attaches `data` listeners, an `error`/`close` listener and
      // calls `unref`. Nothing emits, so the toast is never "shown" — the test
      // only reads the call's args back.
      const child = new Emitter()
      Object.assign(child, {
        stdout: new Pass(),
        stderr: new Pass(),
        unref: () => undefined,
      })
      return child
    }),
  }
})

/** A captured response: what the handler wrote. */
interface CapturedResponse {
  status: number | null
  body: string
  ended: boolean
  writes: number
}

/** A fake `ServerResponse` that records what it was given. */
function fakeResponse(): CapturedResponse & ServerResponse {
  const state: CapturedResponse = { status: null, body: '', ended: false, writes: 0 }
  return Object.assign(state, {
    writeHead: (status: number) => {
      state.writes += 1
      state.status = status
      return Object.assign(state, { statusCode: status })
    },
    end: (chunk?: string) => {
      state.ended = true
      if (chunk !== undefined) state.body = String(chunk)
      return Object.assign(state, { writableEnded: true })
    },
  } as never)
}

/** A fake request that streams raw Buffer chunks, ending when they are done. */
function fakeChunkedRequest(method: string, chunks: Buffer[]): IncomingMessage {
  const stream = Readable.from(chunks) as IncomingMessage
  stream.method = method
  stream.headers = { [FOCUS_HEADER]: '1' }
  return stream
}

/** One captured route table, keyed by path. */
type RouteTable = Map<string, (req: IncomingMessage, res: ServerResponse) => void>

/** Boot the host plugin and capture every registered route handler. */
async function captureRoutes(): Promise<RouteTable> {
  const routes = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>()
  const handle = { stateOf: () => ({ turn: 1 }) }
  const promise = Promise.resolve(handle)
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
          register: (route: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => void }) => {
            routes.set(route.path, route.handler)
            return () => undefined
          },
        },
      })
    },
    on: () => () => undefined,
    get: () => undefined,
  }
  await apply(ctx as never, { registerIdentity: false })
  return routes
}

/** Drive one route with Buffer chunks, waiting for the handler to answer. */
async function driveChunked(routes: RouteTable, path: string, chunks: Buffer[], method = 'POST'): Promise<CapturedResponse> {
  const handler = routes.get(path)
  if (handler === undefined) throw new Error('route not registered: ' + path)
  const res = fakeResponse()
  handler(fakeChunkedRequest(method, chunks), res)
  for (let spin = 0; spin < 200 && !res.ended; spin += 1) {
    await new Promise<void>(resolve => setImmediate(resolve))
  }
  return res
}

/** Drive the diagnostics route (GET) and return the parsed report. */
async function debug(routes: RouteTable): Promise<Record<string, unknown>> {
  const handler = routes.get(DEBUG_ROUTE)
  if (handler === undefined) throw new Error('route not registered: ' + DEBUG_ROUTE)
  const res = fakeResponse()
  const req = new Readable() as IncomingMessage
  req.method = 'GET'
  req.headers = {}
  handler(req, res)
  for (let spin = 0; spin < 200 && !res.ended; spin += 1) {
    await new Promise<void>(resolve => setImmediate(resolve))
  }
  return JSON.parse(res.body) as Record<string, unknown>
}

/**
 * Split a JSON body's UTF-8 bytes inside the first '中' (a 3-byte sequence),
 * so the character straddles the chunk boundary.
 */
function splitInsideChinese(body: string): [Buffer, Buffer] {
  const bytes = Buffer.from(body, 'utf8')
  const at = bytes.indexOf(Buffer.from('中', 'utf8'))
  expect(at).toBeGreaterThanOrEqual(0)
  const cut = at + 1 // inside the 3-byte sequence, never on a boundary
  return [bytes.subarray(0, cut), bytes.subarray(cut)]
}

let routes: RouteTable = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>()

beforeEach(async () => {
  vi.mocked(spawn).mockClear()
  routes = await captureRoutes()
})

describe('handleHostToast — UTF-8 chunk boundary', () => {
  it('reassembles a Chinese title split mid-character and toasts the exact text', async () => {
    const body = JSON.stringify({ title: '中文标题', body: '正文内容', sound: false })
    const [first, second] = splitInsideChinese(body)
    const res = await driveChunked(routes, HOST_TOAST_ROUTE, [first, second])
    expect(res.status).toBe(204)
    expect(res.ended).toBe(true)
    const call = vi.mocked(spawn).mock.calls.at(-1)
    expect(call).toBeDefined()
    const env = (call?.[2] as { env?: Record<string, string> })?.env ?? {}
    const xml = env['DSH_NOTIFY_XML'] ?? ''
    expect(xml).toContain('中文标题')
    expect(xml).toContain('正文内容')
    // A broken decode (per-Buffer `String(chunk)`) leaves U+FFFD in the XML.
    expect(xml).not.toContain('\uFFFD')
  })

  it('reassembles a Chinese body split mid-character and keeps the text whole', async () => {
    // Split at a different character so the boundary lands in the body string.
    const body = JSON.stringify({ title: 'T', body: '通知正文内容', sound: false })
    const bytes = Buffer.from(body, 'utf8')
    const at = bytes.indexOf(Buffer.from('通', 'utf8'))
    expect(at).toBeGreaterThanOrEqual(0)
    const cut = at + 1
    const res = await driveChunked(routes, HOST_TOAST_ROUTE, [bytes.subarray(0, cut), bytes.subarray(cut)])
    expect(res.status).toBe(204)
    const env = (vi.mocked(spawn).mock.calls.at(-1)?.[2] as { env?: Record<string, string> })?.env ?? {}
    const xml = env['DSH_NOTIFY_XML'] ?? ''
    expect(xml).toContain('通知正文内容')
    expect(xml).not.toContain('\uFFFD')
  })

  it('forwards a hashed tag to the toast child so repeated test clicks do not share a Windows tag', async () => {
    const body = JSON.stringify({ title: '测试通知', body: '正文', sound: 'system:default', tag: 'dsh-notify-test-1760000000000' })
    const res = await driveChunked(routes, HOST_TOAST_ROUTE, [Buffer.from(body, 'utf8')])
    expect(res.status).toBe(204)
    const call = vi.mocked(spawn).mock.calls.at(-1)
    expect(call?.[0]).toContain('powershell.exe')
    const env = (call?.[2] as { env?: Record<string, string> })?.env ?? {}
    expect(env['DSH_NOTIFY_TAG']).toMatch(/^dsh-notify-[0-9a-f]{32}$/)
    expect(env['DSH_NOTIFY_TAG']).not.toContain('1760000000000')
  })

  it('rejects a malformed body split mid-character with one 400 and no toast', async () => {
    // The previous test with this name used `JSON.stringify(...)`, which is
    // valid JSON and gets 204 — so it was really repeating the success path.
    // A genuinely unterminated body (truncated mid-string, still split inside
    // the 中 sequence) must be rejected: one 400, no spawn, no toast. This is
    // the negative half of the decode contract: reassembly must not mask a
    // malformed body.
    const body = '{"title":"中'
    const [first, second] = splitInsideChinese(body)
    const res = await driveChunked(routes, HOST_TOAST_ROUTE, [first, second])
    expect(res.status).toBe(400)
    expect(res.ended).toBe(true)
    expect(vi.mocked(spawn)).not.toHaveBeenCalled()
  })
})

describe('diagnostics route identity field', () => {
  it('reports identity as null when no registration pass ran (test-disabled)', async () => {
    const report = await debug(routes)
    expect(Object.prototype.hasOwnProperty.call(report, 'identity')).toBe(true)
    expect(report['identity']).toBeNull()
  })
})

describe('handleReport — UTF-8 chunk boundary', () => {
  it('reassembles a split Chinese body and lands the exact text in the report ring', async () => {
    const body = JSON.stringify({ title: '中文标题', body: '正文内容', sound: false })
    const [first, second] = splitInsideChinese(body)
    const res = await driveChunked(routes, REPORT_ROUTE, [first, second])
    expect(res.status).toBe(204)
    expect(res.ended).toBe(true)
    const report = await debug(routes)
    const client = (report['client'] as string[]) ?? []
    const last = client.at(-1) ?? ''
    expect(last).toContain('中文标题')
    expect(last).not.toContain('\uFFFD')
  })
})
