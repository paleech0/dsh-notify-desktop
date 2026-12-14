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
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apply, type BodyParseResult, type BodyReadOutcome, parseJsonBody } from '../src/index.ts'
import { CHANNELS_ROUTE, PUSH_ROUTE, TEST_PUSH_ROUTE, FOCUS_HEADER, IMPORT_SOUND_ROUTE, DELETE_SOUND_ROUTE, RENAME_SOUND_ROUTE } from '../src/protocol.ts'
import { channelsFile, readChannels } from '../src/channels-store.ts'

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
  await apply(ctx as never)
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

/** Post a body to a route and return the parsed JSON payload, if any. */
async function post(routes: RouteTable, path: string, body: string): Promise<{ status: number | null; payload: unknown }> {
  const res = await drive(routes, path, body)
  let payload: unknown = null
  try {
    payload = res.body === '' ? null : JSON.parse(res.body)
  } catch {
    payload = null
  }
  return { status: res.status, payload }
}

let root = ''
let routes: RouteTable = new Map<string, (req: IncomingMessage, res: ServerResponse) => void>()
let savedLocalAppData: string | undefined

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'dsh-body-'))
  // The routes read `LOCALAPPDATA` for the channels store; point it at the
  // temp root so a valid save lands there and the test can assert on it.
  savedLocalAppData = process.env['LOCALAPPDATA']
  process.env['LOCALAPPDATA'] = root
  routes = await captureRoutes()
})

afterEach(() => {
  if (savedLocalAppData === undefined) delete process.env['LOCALAPPDATA']
  else process.env['LOCALAPPDATA'] = savedLocalAppData
  savedLocalAppData = undefined
  try {
    rmSync(root, { recursive: true, force: true })
  } catch {
    // best effort
  }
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

describe('push route — one response, no dispatch on invalid bodies', () => {
  it('rejects malformed JSON with one 400', async () => {
    const { status, payload } = await post(routes, PUSH_ROUTE, '{oops')
    expect(status).toBe(400)
    expect((payload as { problem?: string }).problem).toBe('malformed-json')
  })

  it('rejects JSON null with one 400 and never dispatches', async () => {
    const { status, payload } = await post(routes, PUSH_ROUTE, 'null')
    expect(status).toBe(400)
    expect((payload as { problem?: string }).problem).toBe('invalid-message')
    expect((payload as { receipts?: unknown[] }).receipts).toEqual([])
  })

  it('rejects arrays, strings and numbers with one 400', async () => {
    for (const body of ['[]', '"hello"', '42']) {
      const { status, payload } = await post(routes, PUSH_ROUTE, body)
      expect(status).toBe(400)
      expect((payload as { problem?: string }).problem).toBe('invalid-message')
    }
  })

  it('rejects an object with no title and no body', async () => {
    const { status, payload } = await post(routes, PUSH_ROUTE, '{"level":"info"}')
    expect(status).toBe(400)
    expect((payload as { problem?: string }).problem).toBe('invalid-message')
  })

  it('answers a valid push with 200 receipts', async () => {
    const { status, payload } = await post(routes, PUSH_ROUTE, '{"title":"T","body":"B"}')
    expect(status).toBe(200)
    expect((payload as { receipts?: unknown[] }).receipts).toEqual([])
  })

  it('rejects an oversized body with one 413 and never dispatches', async () => {
    const { status, payload } = await post(routes, PUSH_ROUTE, '{"title":"' + 'x'.repeat(300 * 1024) + '"}')
    expect(status).toBe(413)
    expect((payload as { problem?: string }).problem).toBe('too-large')
  })
})

describe('channels route — one response, no write on invalid bodies', () => {
  it('rejects malformed JSON with one 400', async () => {
    const { status, payload } = await post(routes, CHANNELS_ROUTE, '{oops')
    expect(status).toBe(400)
    expect((payload as { problem?: string }).problem).toBe('malformed-json')
  })

  it('rejects JSON null with one 400 and never writes configuration', async () => {
    const { status, payload } = await post(routes, CHANNELS_ROUTE, 'null')
    expect(status).toBe(400)
    expect((payload as { problem?: string }).problem).toBe('malformed-json')
    // The store is untouched.
    expect(readChannels(root)).toEqual([])
  })

  it('rejects arrays, strings and numbers with one 400', async () => {
    for (const body of ['[]', '"hello"', '42']) {
      const { status } = await post(routes, CHANNELS_ROUTE, body)
      expect(status).toBe(400)
    }
  })

  it('saves a valid channel and persists it', async () => {
    const { status, payload } = await post(routes, CHANNELS_ROUTE, JSON.stringify({
      action: 'save',
      channel: { type: 'webhook', enabled: true, fields: { url: 'https://x' } },
    }))
    expect(status).toBe(200)
    expect((payload as { ok?: boolean }).ok).toBe(true)
    expect(readChannels(root)).toHaveLength(1)
  })

  it('never writes configuration for an oversized body', async () => {
    const { status } = await post(routes, CHANNELS_ROUTE, '{"action":"save","channel":' + 'x'.repeat(300 * 1024) + '}')
    expect(status).toBe(413)
    expect(readChannels(root)).toEqual([])
  })
})

describe('test-push route — no accidental test-all', () => {
  it('rejects JSON null without dispatching anything', async () => {
    const { status, payload } = await post(routes, TEST_PUSH_ROUTE, 'null')
    expect(status).toBe(400)
    expect((payload as { receipts?: unknown[] }).receipts).toEqual([])
  })

  it('rejects arrays, strings and numbers with one 400', async () => {
    for (const body of ['[]', '"hello"', '42']) {
      const { status } = await post(routes, TEST_PUSH_ROUTE, body)
      expect(status).toBe(400)
    }
  })

  it('rejects a non-string id with one 400', async () => {
    const { status } = await post(routes, TEST_PUSH_ROUTE, '{"id":123}')
    expect(status).toBe(400)
  })

  it('accepts an object without an id (test all) with 200', async () => {
    const { status, payload } = await post(routes, TEST_PUSH_ROUTE, '{}')
    expect(status).toBe(200)
    expect((payload as { receipts?: unknown[] }).receipts).toEqual([])
  })

  it('test-all reaches an enabled channel even when its scenario filter excludes normal events', async () => {
    // A channel configured only for `error` must still be tested by "test all
    // enabled channels": the test run selects on `enabled` alone and bypasses
    // the production scenario whitelist. The route's `sendToChannel` uses
    // `globalThis.fetch`, so stub it and record whether the channel was hit.
    await post(routes, CHANNELS_ROUTE, JSON.stringify({
      action: 'save',
      channel: { type: 'slack', enabled: true, label: 's', fields: { url: 'https://hooks.slack/x' }, scenarios: ['error'] },
    }))
    const seen: string[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (url: unknown) => {
      seen.push(String(url))
      return { status: 200, text: async () => 'ok' }
    }) as unknown as typeof fetch
    try {
      const { status, payload } = await post(routes, TEST_PUSH_ROUTE, '{}')
      expect(status).toBe(200)
      const receipts = (payload as { receipts?: Array<{ ok?: boolean }> }).receipts ?? []
      expect(receipts).toHaveLength(1)
      expect(receipts[0]?.ok).toBe(true)
      expect(seen).toHaveLength(1)
      expect(seen[0]).toContain('hooks.slack')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('excludes disabled channels from test-all at the route', async () => {
    await post(routes, CHANNELS_ROUTE, JSON.stringify({
      action: 'save',
      channel: { type: 'slack', enabled: false, label: 'off', fields: { url: 'https://hooks.slack/off' }, scenarios: [] },
    }))
    const seen: string[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (url: unknown) => {
      seen.push(String(url))
      return { status: 200, text: async () => 'ok' }
    }) as unknown as typeof fetch
    try {
      const { status, payload } = await post(routes, TEST_PUSH_ROUTE, '{}')
      expect(status).toBe(200)
      expect((payload as { receipts?: unknown[] }).receipts).toEqual([])
      expect(seen).toHaveLength(0)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('tests a specified disabled channel by id, independent of test-all', async () => {
    // The user picks a disabled channel to verify it before switching it on; the
    // single-id test must reach it even though test-all (above) excludes it.
    // This is a separate semantics: test-all = enabled-only, single-id = the
    // one channel the user named.
    const { status: saved, payload: savedPayload } = await post(routes, CHANNELS_ROUTE, JSON.stringify({
      action: 'save',
      channel: { type: 'slack', enabled: false, label: 'off', fields: { url: 'https://hooks.slack/off' }, scenarios: [] },
    }))
    expect(saved).toBe(200)
    const disabledId = (savedPayload as { channel?: { id?: string } })?.channel?.id ?? ''
    expect(disabledId).not.toBe('')

    const seen: string[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (url: unknown) => {
      seen.push(String(url))
      return { status: 200, text: async () => 'ok' }
    }) as unknown as typeof fetch
    try {
      const { status, payload } = await post(routes, TEST_PUSH_ROUTE, JSON.stringify({ id: disabledId }))
      expect(status).toBe(200)
      const receipts = (payload as { receipts?: Array<{ id?: string; ok?: boolean }> }).receipts ?? []
      expect(receipts).toHaveLength(1)
      expect(receipts[0]?.id).toBe(disabledId)
      expect(receipts[0]?.ok).toBe(true)
      expect(seen).toHaveLength(1)
      expect(seen[0]).toContain('hooks.slack/off')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('never leaks a credential-bearing endpoint through the test-send response', async () => {
    // The user configures a webhook URL carrying `user:password@` userinfo and
    // a query token. The failure must be reported (not silently ok) but the
    // serialized response must not expose the username, the password, or the
    // token — the same masking boundary the secret URL field keeps for values
    // must hold for error text.
    const { status: saved, payload: savedPayload } = await post(routes, CHANNELS_ROUTE, JSON.stringify({
      action: 'save',
      channel: { type: 'webhook', enabled: true, label: 'cred', fields: { url: 'https://alice:password@example.invalid/hook?token=SECRET' }, scenarios: [] },
    }))
    expect(saved).toBe(200)
    const id = (savedPayload as { channel?: { id?: string } })?.channel?.id ?? ''
    expect(id).not.toBe('')

    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      // The real fetch rejects a userinfo URL with the URL in the message.
      throw new TypeError('Request cannot be constructed from a URL that includes credentials: https://alice:password@example.invalid/hook?token=SECRET')
    }) as unknown as typeof fetch
    try {
      const { status, payload } = await post(routes, TEST_PUSH_ROUTE, JSON.stringify({ id }))
      expect(status).toBe(200)
      const text = JSON.stringify(payload)
      expect(text).not.toContain('alice')
      expect(text).not.toContain('password')
      expect(text).not.toContain('SECRET')
      const receipts = (payload as { receipts?: Array<{ ok?: boolean; error?: string }> }).receipts ?? []
      expect(receipts).toHaveLength(1)
      // The send is a failure — the user must know it did not go out.
      expect(receipts[0]?.ok).toBe(false)
      expect(receipts[0]?.error).toBeDefined()
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

describe('every body route answers exactly once', () => {
  it('never leaves a response open on a malformed body', async () => {
    for (const path of [PUSH_ROUTE, CHANNELS_ROUTE, TEST_PUSH_ROUTE]) {
      const res = await drive(routes, path, '{oops')
      expect(res.ended).toBe(true)
      expect(res.writes).toBe(1)
    }
  })

  it('never writes headers after the parser answered a 400', async () => {
    const res = await drive(routes, PUSH_ROUTE, 'null')
    expect(res.writes).toBe(1)
    expect(res.status).toBe(400)
    expect(res.ended).toBe(true)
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

describe('channels route — secret-clear data flow (top-level clearKeys)', () => {
  /** Save a Telegram channel through the real route and return its id. */
  async function saveTelegram(fields: Record<string, string>, clearKeys?: Record<string, boolean>, id?: string): Promise<{ id: string; payload: { channel?: { id?: string; secretConfigured?: Record<string, boolean>; fields?: Record<string, string> } } }> {
    const body = {
      action: 'save',
      channel: { id, type: 'telegram', enabled: true, label: 'tg', fields, scenarios: [] },
      ...(clearKeys === undefined ? {} : { clearKeys }),
    }
    const { status, payload } = await post(routes, CHANNELS_ROUTE, JSON.stringify(body))
    if (status !== 200) throw new Error('save failed: ' + String(status))
    const savedId = (payload as { channel?: { id?: string } })?.channel?.id ?? id ?? ''
    return { id: savedId, payload: payload as never }
  }

  it('clears an existing secret when the top-level clearKeys names it', async () => {
    // 1. Create a channel with a stored secret.
    const { id } = await saveTelegram({ botToken: 'old-token', chatId: '123' })
    // 2. Save again with the UI's top-level clearKeys format and an empty field.
    const { payload } = await saveTelegram({ botToken: '', chatId: '123' }, { botToken: true }, id)
    // 3. The persisted value is actually empty (not restored from storage).
    const stored = readChannels(root).find(channel => channel.id === id)
    expect(stored?.fields['botToken']).toBe('')
    // 4. The public view reports the secret is no longer configured.
    expect(payload.channel?.secretConfigured?.['botToken']).toBe(false)
    // 5. The response carries no secret value at all.
    expect(payload.channel?.fields?.['botToken']).toBeUndefined()
  })

  it('keeps the old secret on an ordinary blank edit (no clear request)', async () => {
    const { id } = await saveTelegram({ botToken: 'old-token', chatId: '123' })
    const { payload } = await saveTelegram({ botToken: '', chatId: '123' }, undefined, id)
    const stored = readChannels(root).find(channel => channel.id === id)
    expect(stored?.fields['botToken']).toBe('old-token')
    expect(payload.channel?.secretConfigured?.['botToken']).toBe(true)
  })

  it('replaces a secret with a new non-empty value', async () => {
    const { id } = await saveTelegram({ botToken: 'old-token', chatId: '123' })
    await saveTelegram({ botToken: 'new-token', chatId: '123' }, undefined, id)
    const stored = readChannels(root).find(channel => channel.id === id)
    expect(stored?.fields['botToken']).toBe('new-token')
  })

  it('does not let clearKeys bypass a required non-secret field', async () => {
    // Telegram chatId is required and not a secret: clearing it must still be
    // refused — the field stays required even when named in clearKeys. The
    // route carries the refusal in the body (`ok:false`, `problem:'fields'`),
    // per the route's established 200-with-business-error convention.
    const { id } = await saveTelegram({ botToken: 'old-token', chatId: '123' })
    const { status, payload } = await post(routes, CHANNELS_ROUTE, JSON.stringify({
      action: 'save',
      channel: { id, type: 'telegram', enabled: true, label: 'tg', fields: { botToken: '', chatId: '' }, scenarios: [] },
      clearKeys: { chatId: true },
    }))
    expect(status).toBe(200)
    expect((payload as { ok?: boolean }).ok).toBe(false)
    expect((payload as { problem?: string }).problem).toBe('fields')
  })

  it('clearing a required secret follows the deliberate-clear semantics', async () => {
    // A required secret named in clearKeys is exempt from the required check,
    // so the save succeeds and the value is genuinely empty.
    const { id } = await saveTelegram({ botToken: 'old-token', chatId: '123' })
    const { status, payload } = await post(routes, CHANNELS_ROUTE, JSON.stringify({
      action: 'save',
      channel: { id, type: 'telegram', enabled: true, label: 'tg', fields: { botToken: '', chatId: '123' }, scenarios: [] },
      clearKeys: { botToken: true },
    }))
    expect(status).toBe(200)
    const stored = readChannels(root).find(channel => channel.id === id)
    expect(stored?.fields['botToken']).toBe('')
    expect((payload as { channel?: { secretConfigured?: Record<string, boolean> } }).channel?.secretConfigured?.['botToken']).toBe(false)
  })

  it('preserves a credential-bearing endpoint field when it is not cleared', async () => {
    // Telegram apiBase may embed a credential (`https://user:pass@host`); an
    // edit that leaves it blank keeps the stored value unless cleared.
    const { id } = await saveTelegram({ botToken: 'old-token', chatId: '123', apiBase: 'https://user:pass@host' })
    await saveTelegram({ botToken: 'old-token', chatId: '123', apiBase: '' }, undefined, id)
    const stored = readChannels(root).find(channel => channel.id === id)
    expect(stored?.fields['apiBase']).toBe('https://user:pass@host')
  })

  it('clears a credential-bearing endpoint field on request', async () => {
    const { id } = await saveTelegram({ botToken: 'old-token', chatId: '123', apiBase: 'https://user:pass@host' })
    const { status } = await post(routes, CHANNELS_ROUTE, JSON.stringify({
      action: 'save',
      channel: { id, type: 'telegram', enabled: true, label: 'tg', fields: { botToken: 'old-token', chatId: '123', apiBase: '' }, scenarios: [] },
      clearKeys: { apiBase: true },
    }))
    expect(status).toBe(200)
    const stored = readChannels(root).find(channel => channel.id === id)
    expect(stored?.fields['apiBase']).toBe('')
  })

  it('ignores a clearKeys entry for an unknown key', async () => {
    const { id } = await saveTelegram({ botToken: 'old-token', chatId: '123' })
    const { status } = await post(routes, CHANNELS_ROUTE, JSON.stringify({
      action: 'save',
      channel: { id, type: 'telegram', enabled: true, label: 'tg', fields: { botToken: '', chatId: '123' }, scenarios: [] },
      clearKeys: { bogus: true },
    }))
    expect(status).toBe(200)
    // Unknown key does not clear the real secret; the blank field preserves it.
    const stored = readChannels(root).find(channel => channel.id === id)
    expect(stored?.fields['botToken']).toBe('old-token')
  })

  it('leaves secret values out of the persisted public view', async () => {
    await saveTelegram({ botToken: 'old-token', chatId: '123' })
    const { status, payload } = await post(routes, CHANNELS_ROUTE, '{"action":"save","channel":{"type":"telegram","enabled":true,"label":"tg","fields":{"botToken":"new","chatId":"123"},"scenarios":[]}}')
    expect(status).toBe(200)
    const fields = (payload as { channel?: { fields?: Record<string, string> } }).channel?.fields ?? {}
    expect(fields['botToken']).toBeUndefined()
    expect(fields['chatId']).toBe('123')
  })
})
