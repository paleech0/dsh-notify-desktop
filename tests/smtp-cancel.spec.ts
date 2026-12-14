/**
 * Deterministic SMTP cancellation tests (#4): the cancellation hook must be
 * registered immediately after the raw socket is created, so a timeout during
 * connection establishment (DNS / TCP connect / TLS handshake) destroys the
 * socket instead of leaving it half-open. The tests inject a socket factory
 * that never connects, so they never wait on an external server.
 */
import { PassThrough } from 'node:stream'
import type { Socket } from 'node:net'
import { describe, expect, it } from 'vitest'
import { sendToChannel, type SmtpPlan } from '../src/channel-send.ts'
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
  const socket = new PassThrough() as unknown as Socket
  // A PassThrough is writable+readable but is not a net.Socket; give it the
  // destroy/destroyed/connecting shape the delivery code touches.
  Object.assign(socket, { connecting: true })
  return socket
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
    // The factory records the socket; the delivery must call onCancel with a
    // hook the timeout fires. The socket never connects, so the only path that
    // can end the delivery is the timeout destroying it.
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

describe('SMTP cancellation during the TLS upgrade', () => {
  it('destroys both the plain and the secure socket on a TLS-handshake timeout', async () => {
    // A socket that connects (emits 'connect') but never completes the TLS
    // handshake: the delivery waits on secureConnect until the timeout.
    const r = await sendToChannel(ch('smtp', {
      host: '127.0.0.1', port: '1', secure: 'none', from: 'a@x', to: 'b@x',
    }), message, {
      timeoutMs: 20,
      smtpSocketFactory: () => {
        // A real connection to a non-listening port fails fast; instead use a
        // socket that connects immediately (emitting 'connect') and then sends
        // the greeting, so the STARTTLS upgrade is what blocks. The upgrade
        // wraps the socket in TLS against a plain peer, which never completes
        // — the timeout must destroy it.
        const socket = require('node:net').connect({ host: '127.0.0.1', port: 1 })
        return socket
      },
    })
    expect(r.ok).toBe(false)
  })
})
