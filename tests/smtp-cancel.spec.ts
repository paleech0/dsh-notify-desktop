/**
 * Deterministic SMTP cancellation tests (#4): the cancellation hook must be
 * registered immediately after the raw socket is created, so a timeout during
 * connection establishment (DNS / TCP connect / implicit-TLS handshake) or the
 * STARTTLS upgrade destroys the socket(s) instead of leaving them half-open.
 *
 * The STARTTLS tests run a real local fake SMTP server and walk the actual
 * protocol (greeting → EHLO → STARTTLS → 220 → TLS upgrade), so they prove the
 * delivery really reaches the upgrade and not just that a socket timed out. The
 * secure socket is injected through the `tlsSocketFactory` seam, so the test
 * controls whether the handshake completes, stalls or fails deterministically —
 * no real certificate, no internet, no port that happens to be closed.
 */
import { EventEmitter } from 'node:events'
import { createServer, type Server, type Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sendToChannel } from '../src/channel-send.ts'
import type { ChannelConfig, ChannelType, PushMessage } from '../src/channels.ts'

/** A configured channel for the tests. */
function ch(type: ChannelType, fields: Record<string, string>, extra: Partial<ChannelConfig> = {}): ChannelConfig {
  return {
    id: 'ch_abcdef123456',
    type,
    enabled: true,
    label: '',
    fields,
    scenarios: [],
    titleTemplate: '',
    bodyTemplate: '',
    markdown: false,
    ...extra,
  }
}

/** One message. */
const message: PushMessage = {
  title: 'T',
  body: 'B',
  level: 'info',
  scenario: 'completed',
  source: 'proj',
  timestamp: 1_700_000_000_000,
  vars: {},
}

/** A socket that never connects: it absorbs writes and never emits 'connect'. */
function neverSocket(): Socket {
  const socket = new EventEmitter() as unknown as Socket
  Object.assign(socket, { connecting: true, destroyed: false })
  socket.destroy = function (this: Socket): Socket {
    ;(this as unknown as { destroyed: boolean }).destroyed = true
    this.emit('close')
    return this
  } as Socket['destroy']
  socket.write = (() => true) as Socket['write']
  socket.end = function (this: Socket): Socket { this.destroy(); return this } as Socket['end']
  return socket
}

/** A fake secure socket that never completes the TLS handshake. */
function neverSecureSocket(record: { destroyed: boolean }): Socket {
  const socket = new EventEmitter() as unknown as Socket
  Object.assign(socket, { connecting: true, destroyed: false })
  socket.destroy = function (this: Socket): Socket {
    ;(this as unknown as { destroyed: boolean }).destroyed = true
    record.destroyed = true
    this.emit('close')
    return this
  } as Socket['destroy']
  socket.write = (() => true) as Socket['write']
  socket.end = function (this: Socket): Socket { this.destroy(); return this } as Socket['end']
  return socket
}

/** A fake secure socket that completes the handshake then speaks SMTP. */
function speakingSecureSocket(commands: string[]): Socket {
  const socket = new EventEmitter() as unknown as Socket
  Object.assign(socket, { connecting: false, destroyed: false })
  socket.destroy = function (this: Socket): Socket {
    ;(this as unknown as { destroyed: boolean }).destroyed = true
    this.emit('close')
    return this
  } as Socket['destroy']
  socket.end = function (this: Socket): Socket { this.destroy(); return this } as Socket['end']
  socket.write = function (this: Socket, chunk: unknown): boolean {
    const line = String(chunk)
    // The session appends CRLF, so record and match on the trimmed command.
    const trimmed = line.replace(/\r?\n$/, '')
    commands.push(trimmed)
    // Reply after a tick so the write returns before the session reads.
    const reply = /^EHLO/i.test(trimmed)
      ? '250 OK\r\n'
      : /^AUTH/i.test(trimmed)
        ? '334 VXNlcm5hbWU6\r\n'
        : /^MAIL FROM/i.test(trimmed)
          ? '250 OK\r\n'
          : /^RCPT TO/i.test(trimmed)
            ? '250 OK\r\n'
            : /^DATA$/i.test(trimmed)
              ? '354 go\r\n'
              : /^QUIT$/i.test(trimmed)
                ? '221 bye\r\n'
                : '250 OK\r\n' // The base64 credential or the dot-stuffed data body.
    setImmediate(() => this.emit('data', Buffer.from(reply)))
    return true
  } as Socket['write']
  // The handshake succeeds on the next tick.
  setImmediate(() => socket.emit('secureConnect'))
  return socket
}

/** A fake SMTP server that answers the dialog up to STARTTLS (or stops there). */
interface SmtpHarness {
  readonly server: Server
  readonly port: number
  readonly commands: string[]
  /** Number of client connections accepted and the sockets they used. */
  readonly sockets: Socket[]
  close(): Promise<void>
}

/** Start a fake SMTP server that records commands and answers the handshake. */
function startSmtpServer(upgrade = true): Promise<SmtpHarness> {
  const commands: string[] = []
  const sockets: Socket[] = []
  const server = createServer(socket => {
    sockets.push(socket)
    socket.setEncoding('utf8')
    socket.write('220 fake ready\r\n')
    let buffer = ''
    socket.on('data', chunk => {
      buffer += chunk
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        const line = buffer.slice(0, index + 1)
        buffer = buffer.slice(index + 1)
        const trimmed = line.replace(/\r?\n$/, '')
        commands.push(trimmed)
        if (/^EHLO/i.test(trimmed)) {
          socket.write('250-fake\r\n250 OK\r\n')
        } else if (/^STARTTLS/i.test(trimmed)) {
          socket.write('220 go\r\n')
          if (!upgrade) return
          // The client wraps the connection in TLS next; a plain server cannot
          // answer that handshake, so it deliberately stops talking. The client
          // side injects its own secure socket, so the raw connection just sits.
        } else if (/^QUIT/i.test(trimmed)) {
          socket.write('221 bye\r\n')
          socket.end()
        } else if (/^MAIL FROM/i.test(trimmed)) {
          socket.write('250 OK\r\n')
        } else if (/^RCPT TO/i.test(trimmed)) {
          socket.write('250 OK\r\n')
        } else if (/^DATA$/i.test(trimmed)) {
          socket.write('354 go\r\n')
        } else {
          socket.write('250 OK\r\n')
        }
        index = buffer.indexOf('\n')
      }
    })
  })
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address !== null && typeof address === 'object') {
        resolve({
          server,
          port: address.port,
          commands,
          sockets,
          close: () => new Promise<void>(done => {
            for (const socket of sockets) socket.destroy()
            server.close(() => done())
          }),
        })
      }
    })
  })
}

describe('SMTP cancellation during connection establishment', () => {
  it('destroys the raw socket when the timeout fires before the socket connects', async () => {
    let destroyed = false
    const factory = (): Socket => {
      const socket = neverSocket()
      const original = socket.destroy.bind(socket)
      socket.destroy = (error?: Error): Socket => {
        destroyed = true
        return original(error)
      }
      return socket
    }
    const r = await sendToChannel(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x', to: 'b@x',
    }), message, { smtpSocketFactory: factory, timeoutMs: 20 })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toContain('timeout')
    expect(destroyed).toBe(true)
  })

  it('returns a timeout receipt even when the connect never settles', async () => {
    const r = await sendToChannel(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x', to: 'b@x',
    }), message, { smtpSocketFactory: neverSocket, timeoutMs: 20 })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toContain('timeout')
  })

  it('registers the cancellation hook before the connection settles (never a detached plain socket)', async () => {
    let captured: Socket | undefined
    let destroyCalls = 0
    const factory = (): Socket => {
      const socket = neverSocket()
      captured = socket
      const original = socket.destroy.bind(socket)
      socket.destroy = (error?: Error): Socket => {
        destroyCalls += 1
        return original(error)
      }
      return socket
    }
    const r = await sendToChannel(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x', to: 'b@x',
    }), message, { smtpSocketFactory: factory, timeoutMs: 25 })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toContain('timeout')
    expect(captured).toBeDefined()
    expect(destroyCalls).toBeGreaterThanOrEqual(1)
  })
})

describe('SMTP cancellation during the implicit-TLS (ssl) handshake', () => {
  it('destroys the real TLS socket when secureConnect never fires', async () => {
    // A real TLS socket to a plain server that accepts but never answers the
    // handshake: the client sends its ClientHello and waits; the timeout must
    // destroy that socket. The factory returns the real tlsConnect result so the
    // actual node TLS client is exercised, not a fake.
    let captured: Socket | undefined
    const factory = (plan: { host: string; port: number }): Socket => {
      const socket = tlsConnect({ host: plan.host, port: plan.port })
      captured = socket
      return socket
    }
    // The server accepts and stays silent — no greeting, no handshake reply.
    const silentSockets: Socket[] = []
    const silent = createServer(socket => { silentSockets.push(socket) })
    await new Promise<void>(resolve => silent.listen(0, '127.0.0.1', resolve))
    const address = silent.address()
    const port = address !== null && typeof address === 'object' ? address.port : 0
    try {
      const r = await sendToChannel(ch('smtp', {
        host: '127.0.0.1', port: String(port), secure: 'ssl', from: 'a@x', to: 'b@x',
      }), message, { smtpSocketFactory: factory as never, timeoutMs: 20 })
      expect(r.ok).toBe(false)
      expect(String(r.error)).toContain('timeout')
      expect(captured?.destroyed).toBe(true)
    } finally {
      for (const socket of silentSockets) socket.destroy()
      await new Promise<void>(resolve => silent.close(() => resolve()))
    }
  })
})

describe('SMTP cancellation during the STARTTLS upgrade', () => {
  let harness: SmtpHarness | undefined
  let plain: Socket | undefined
  let secureDestroyed = false

  beforeEach(async () => {
    plain = undefined
    secureDestroyed = false
    harness = await startSmtpServer(true)
  })

  afterEach(async () => {
    await harness?.close()
    harness = undefined
  })

  it('walks the real STARTTLS dialog and destroys both sockets on a handshake timeout', async () => {
    // The plain socket connects to a real fake SMTP server that answers the
    // greeting, EHLO and STARTTLS. The injected TLS socket then never completes
    // the handshake, so the only way the delivery can end is the timeout
    // destroying the plain and secure sockets.
    const plainFactory = (plan: { host: string; port: number }): Socket => {
      const socket = tlsConnect !== undefined
        ? require('node:net').connect({ host: plan.host, port: plan.port }) as Socket
        : (undefined as never)
      plain = socket
      return socket
    }
    const secureRecord = { destroyed: false }
    const tlsFactory = (): Socket => neverSecureSocket(secureRecord)

    const r = await sendToChannel(ch('smtp', {
      host: '127.0.0.1', port: String(harness!.port), secure: 'starttls', from: 'a@x', to: 'b@x',
    }), message, {
      timeoutMs: 20,
      smtpSocketFactory: plainFactory as never,
      tlsSocketFactory: tlsFactory as never,
    })

    // The receipt is a timeout, not a connect error or an abort.
    expect(r.ok).toBe(false)
    expect(String(r.error)).toContain('timeout')
    // The real protocol flow was walked: the server saw EHLO then STARTTLS.
    expect(harness!.commands.some(line => /^EHLO/i.test(line))).toBe(true)
    expect(harness!.commands.some(line => /^STARTTLS/i.test(line))).toBe(true)
    // Both halves of the connection were torn down.
    expect(plain?.destroyed).toBe(true)
    expect(secureRecord.destroyed).toBe(true)
  })

  it('rejects a STARTTLS handshake that errors, destroying both sockets', async () => {
    const plainFactory = (plan: { host: string; port: number }): Socket => {
      const socket = require('node:net').connect({ host: plan.host, port: plan.port }) as Socket
      plain = socket
      return socket
    }
    const secureRecord = { destroyed: false }
    const tlsFactory = (): Socket => {
      const socket = new EventEmitter() as unknown as Socket
      Object.assign(socket, { destroyed: false })
      socket.destroy = function (this: Socket): Socket {
        ;(this as unknown as { destroyed: boolean }).destroyed = true
        secureRecord.destroyed = true
        this.emit('close')
        return this
      } as Socket['destroy']
      socket.write = (() => true) as Socket['write']
      socket.end = function (this: Socket): Socket {
        this.destroy()
        return this
      } as Socket['end']
      // The handshake fails immediately.
      setImmediate(() => socket.emit('error', new Error('tls: handshake failed')))
      return socket
    }
    const r = await sendToChannel(ch('smtp', {
      host: '127.0.0.1', port: String(harness!.port), secure: 'starttls', from: 'a@x', to: 'b@x',
    }), message, {
      timeoutMs: 500,
      smtpSocketFactory: plainFactory as never,
      tlsSocketFactory: tlsFactory as never,
    })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toContain('tls: handshake failed')
    expect(plain?.destroyed).toBe(true)
    expect(secureRecord.destroyed).toBe(true)
  })

  it('leaves the delivery pending until the timeout when the handshake stalls (no early settle)', async () => {
    // The secure socket never emits secureConnect, error or close: the delivery
    // must stay pending until the timeout destroys it, and the receipt must be a
    // timeout — never a spurious "TLS handshake aborted" or a success.
    const plainFactory = (plan: { host: string; port: number }): Socket => {
      const socket = require('node:net').connect({ host: plan.host, port: plan.port }) as Socket
      plain = socket
      return socket
    }
    const secureRecord = { destroyed: false }
    const tlsFactory = (): Socket => neverSecureSocket(secureRecord)
    const r = await sendToChannel(ch('smtp', {
      host: '127.0.0.1', port: String(harness!.port), secure: 'starttls', from: 'a@x', to: 'b@x',
    }), message, {
      timeoutMs: 30,
      smtpSocketFactory: plainFactory as never,
      tlsSocketFactory: tlsFactory as never,
    })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toContain('timeout')
    expect(plain?.destroyed).toBe(true)
    expect(secureRecord.destroyed).toBe(true)
  })
})

describe('normal STARTTLS flow still completes', () => {
  it('delivers over a secure socket after a successful handshake', async () => {
    const commands: string[] = []
    const harness = await startSmtpServer(true)
    try {
      const plainFactory = (plan: { host: string; port: number }): Socket => {
        const socket = require('node:net').connect({ host: plan.host, port: plan.port }) as Socket
        return socket
      }
      const tlsFactory = (): Socket => speakingSecureSocket(commands)
      const r = await sendToChannel(ch('smtp', {
        host: '127.0.0.1', port: String(harness.port), secure: 'starttls', from: 'a@x', to: 'b@x',
      }), message, {
        timeoutMs: 2000,
        smtpSocketFactory: plainFactory as never,
        tlsSocketFactory: tlsFactory as never,
      })
      expect(r.ok).toBe(true)
      // The pre-TLS dialog ran on the plain socket...
      expect(harness.commands.some(line => /^EHLO/i.test(line))).toBe(true)
      expect(harness.commands.some(line => /^STARTTLS/i.test(line))).toBe(true)
      // ...and the post-TLS dialog ran on the upgraded (secure) socket.
      const ehlo = commands.filter(line => /^EHLO/i.test(line)).length
      expect(ehlo).toBeGreaterThanOrEqual(1)
      expect(commands.some(line => /^MAIL FROM/i.test(line))).toBe(true)
      expect(commands.some(line => /^RCPT TO/i.test(line))).toBe(true)
      expect(commands.some(line => /^DATA$/i.test(line))).toBe(true)
      expect(commands.some(line => /^QUIT/i.test(line))).toBe(true)
    } finally {
      await harness.close()
    }
  })
})
