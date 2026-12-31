/**
 * Request-level tests for the JSON body parser and every route that reads a
 * body.
 *
 * The routes are reached through the same seam the host uses to register them:
 * `apply()` hands each handler to `webServer.register`, so a test that drives a
 * fake `IncomingMessage` / `ServerResponse` pair through the captured handler
 * exercises exactly the code the host runs — not a re-implementation. The focus
 * header and POST method are set the way the renderer sets them, so the only
 * free variables left are the body bytes and the handler's own validation.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { apply, parseJsonBody } from '../src/index.ts'
import { FOCUS_HEADER, IMPORT_SOUND_ROUTE, DELETE_SOUND_ROUTE, RENAME_SOUND_ROUTE } from '../src/protocol.ts'

/** A captured response: what the handler wrote, plus a second-write trap. */
interface CapturedResponse {
  status: number | null
  headers: Record<string, string | number>
  body: string
  ended: boolean
  writes: number
}

/** A fake `ServerResponse` that records what it was given. */
function fakeResponse(): CapturedResponse & ServerResponse {
  const state: CapturedResponse = { status: null, headers: {}, body: '', ended: false, writes: 0 }
  return Object.assign(state, {
    writeHead: (status: number, headers?: Record<string, string | number>) => {
      state.writes += 1
      state.status = status
      if (headers !== undefined) state.headers = { ...state.headers, ...headers }
      return Object.assign(state, { statusCode: status })
    },
    end: (chunk?: string) => {
      state.ended = true
      if (chunk !== undefined) state.body = String(chunk)
      return Object.assign(state, { writableEnded: true })
    },
  } as never)
}

/** Build a fake request that streams one body then ends (or errors). */
function fakeRequest(method: string, body: string | null, error = false): IncomingMessage {
  // `Readable.from` implements `_read` (a bare `Readable` throws "not
  // implemented" asynchronously after 'end'). It flows on its own once the
  // handler attaches a `data` listener, so no manual emit is needed.
  const stream = error
    ? new Readable({
      read() {
        this.destroy(new Error('stream failed'))
      },
    })
    : Readable.from([body ?? ''])
  const req = stream as IncomingMessage
  req.method = method
  req.headers = { [FOCUS_HEADER]: '1' }
  return req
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

/** Drive one route with a body, waiting for the handler to finish, and return what it wrote. */
async function drive(routes: RouteTable, path: string, body: string | null, method = 'POST'): Promise<CapturedResponse> {
  const handler = routes.get(path)
  if (handler === undefined) throw new Error('route not registered: ' + path)
  const res = fakeResponse()
  handler(fakeRequest(method, body), res)
  // Wait until the handler answered (it may dispatch asynchronously).
  for (let spin = 0; spin < 200 && !res.ended; spin += 1) {
    await new Promise<void>(resolve => setImmediate(resolve))
  }
  return res
}

let routes: RouteTable = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>()

beforeEach(async () => {
  routes = await captureRoutes()
})

describe('sound cache isolation', () => {
  const transcode = '/dsh-notify/sound-cache'
  const volume = '/dsh-notify/volume-cache'
  const key = '0123456789abcdef'
  const plain = key + '.wav'
  const scaled = key + '-gain75.wav'

  it.each([transcode, volume])('counts and clears only its own WAVs and partials on %s', async path => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-notify-cache-'))
    vi.stubEnv('LOCALAPPDATA', root)
    try {
      const dir = join(root, 'dsh-notify', 'sounds')
      mkdirSync(dir, { recursive: true })
      const keep = ['mine.wav', 'mine.wav.part', key + '-gain999.wav', key + '-gain50.wav']
      for (const name of keep) writeFileSync(join(dir, name), 'untouched')
      writeFileSync(join(dir, plain), 'abc')
      writeFileSync(join(dir, plain + '.part'), 'a')
      writeFileSync(join(dir, scaled), '12345')
      writeFileSync(join(dir, scaled + '.part'), '12')
      const bytes = path === volume ? 7 : 4
      const other = path === volume ? plain : scaled
      const info = await drive(routes, path, null, 'GET')
      expect(JSON.parse(info.body)).toMatchObject({ files: 2, bytes })
      const denied = fakeResponse()
      const req = fakeRequest('POST', null)
      req.headers = {}
      routes.get(path)!(req, denied)
      expect(denied.status).toBe(405)
      const result = await drive(routes, path, null)
      expect(JSON.parse(result.body)).toMatchObject({ removed: 2, bytes })
      expect(readdirSync(dir).sort()).toEqual([...keep, other, other + '.part'].sort())
      expect(JSON.parse((await drive(routes, path, null, 'GET')).body)).toMatchObject({ files: 0, bytes: 0 })
    } finally {
      vi.unstubAllEnvs()
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('parseJsonBody result type', () => {
  it('distinguishes a successful null parse from a failure', () => {
    const res = fakeResponse()
    const ok = parseJsonBody({ ok: true, body: 'null' }, res)
    expect(ok).toEqual({ ok: true, value: null })
    expect(res.ended).toBe(false)
  })

  it('answers a malformed body with a single 400 and never a second response', () => {
    const res = fakeResponse()
    const failed = parseJsonBody({ ok: true, body: '{nope' }, res)
    expect(failed).toEqual({ ok: false, problem: 'malformed-json' })
    expect(res.writes).toBe(1)
    expect(res.status).toBe(400)
    expect(JSON.parse(res.body).problem).toBe('malformed-json')
  })

  it('answers an oversized body with a single 413', () => {
    const res = fakeResponse()
    const failed = parseJsonBody({ ok: false, problem: 'too-large' }, res)
    expect(failed).toEqual({ ok: false, problem: 'too-large' })
    expect(res.writes).toBe(1)
    expect(res.status).toBe(413)
    expect(JSON.parse(res.body).problem).toBe('too-large')
  })

  it('answers a stream error with a 400', () => {
    const res = fakeResponse()
    const failed = parseJsonBody({ ok: false, problem: 'stream-error' }, res)
    expect(failed).toEqual({ ok: false, problem: 'stream-error' })
    expect(res.status).toBe(400)
  })

  it('accepts any JSON value: objects, arrays, strings, numbers, null', () => {
    for (const text of ['{}', '[]', '"hi"', '42', 'null', 'true']) {
      const res = fakeResponse()
      const result = parseJsonBody({ ok: true, body: text }, res)
      expect(result.ok).toBe(true)
      expect(res.ended).toBe(false)
    }
  })
})

describe('sound CRUD routes — object-shaped bodies only', () => {
  // A JSON null, array, string or number is a legal JSON value but not a usable
  // request for these routes; each must answer a single 400 and never run the
  // underlying operation (which would degrade the value to an empty field).
  const badBodies = ['null', '[]', '"hello"', '42']

  it('rejects a non-object body on the import route with one 400', async () => {
    for (const body of badBodies) {
      const res = await drive(routes, IMPORT_SOUND_ROUTE, body)
      expect(res.status, body).toBe(400)
      expect(res.writes).toBe(1)
      expect(JSON.parse(res.body).problem).toBe('invalid-body')
    }
  })

  it('rejects a non-object body on the delete route with one 400', async () => {
    for (const body of badBodies) {
      const res = await drive(routes, DELETE_SOUND_ROUTE, body)
      expect(res.status, body).toBe(400)
      expect(res.writes).toBe(1)
      expect(JSON.parse(res.body).problem).toBe('invalid-body')
    }
  })

  it('rejects a non-object body on the rename route with one 400', async () => {
    for (const body of badBodies) {
      const res = await drive(routes, RENAME_SOUND_ROUTE, body)
      expect(res.status, body).toBe(400)
      expect(res.writes).toBe(1)
      expect(JSON.parse(res.body).problem).toBe('invalid-body')
    }
  })

  it('rejects a missing or wrong-typed field on each route with one 400', async () => {
    const cases: Array<[string, string]> = [
      [IMPORT_SOUND_ROUTE, '{}'],
      [IMPORT_SOUND_ROUTE, '{"file":123}'],
      [DELETE_SOUND_ROUTE, '{}'],
      [DELETE_SOUND_ROUTE, '{"id":123}'],
      [RENAME_SOUND_ROUTE, '{}'],
      [RENAME_SOUND_ROUTE, '{"id":"x"}'],
      [RENAME_SOUND_ROUTE, '{"id":"x","name":123}'],
    ]
    for (const [path, body] of cases) {
      const res = await drive(routes, path, body)
      expect(res.status, path + ' ' + body).toBe(400)
      expect(res.writes).toBe(1)
    }
  })

  it('never runs the operation when the body is a non-object (no side effect)', async () => {
    // The delete route with a non-object body must not attempt a filesystem
    // delete (which would silently report ok:false on an empty id). A 400 with
    // exactly one write is the proof the operation was not reached.
    for (const body of badBodies) {
      const res = await drive(routes, DELETE_SOUND_ROUTE, body)
      expect(res.status).toBe(400)
      expect(res.writes).toBe(1)
      expect(res.ended).toBe(true)
    }
  })
})
