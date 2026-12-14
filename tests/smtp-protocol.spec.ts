/**
 * Protocol-level SMTP tests: a local fake SMTP server records the commands a
 * real `defaultSmtpDeliver` sends, so the envelope (`MAIL FROM:<...>`,
 * `RCPT TO:<...>`) is verified against what the plan builds — not just the
 * request plan.
 */
import { createServer, type Server, type Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildSmtpPlan, ChannelBuildError, sendToChannel } from '../src/channel-send.ts'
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

/** The recorded SMTP dialog. */
interface Dialog {
  commands: string[]
  data: string
  closed: boolean
}

let server: Server | undefined
let port = 0
let dialog: Dialog | undefined

/** A fake SMTP server that records what it receives and answers success. */
function startFakeSmtp(): Promise<number> {
  dialog = { commands: [], data: '', closed: false }
  const recorded = dialog
  return new Promise(resolve => {
    server = createServer((socket: Socket) => {
      socket.setEncoding('utf8')
      let buffer = ''
      let inData = false
      const send = (line: string): void => {
        socket.write(line + '\r\n')
      }
      socket.on('data', chunk => {
        buffer += chunk
        let index = buffer.indexOf('\n')
        while (index >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, '')
          buffer = buffer.slice(index + 1)
          if (inData) {
            if (line === '.') {
              inData = false
              send('250 ok')
            } else {
              recorded.data += line + '\n'
            }
          } else {
            recorded.commands.push(line)
            if (/^DATA$/i.test(line)) {
              inData = true
              send('354 go')
            } else if (/^MAIL FROM:/i.test(line)) {
              send('250 ok')
            } else if (/^RCPT TO:/i.test(line)) {
              send('250 ok')
            } else if (/^QUIT$/i.test(line)) {
              send('221 bye')
              socket.end()
            } else if (/^EHLO|^HELO/i.test(line)) {
              send('250-fake')
              send('250 OK')
            } else if (/^AUTH/i.test(line)) {
              send('334 VXNlcm5hbWU6')
            } else if (/^[A-Za-z0-9+/=]+$/.test(line) && line.length > 0) {
              // The base64 username/password challenge answer.
              send('235 ok')
            } else if (/^STARTTLS/i.test(line)) {
              send('220 go')
            } else {
              send('220 hi')
            }
          }
          index = buffer.indexOf('\n')
        }
      })
      socket.on('close', () => {
        recorded.closed = true
      })
      send('220 fake ready')
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server?.address()
      if (address !== null && typeof address === 'object') resolve(address.port)
    })
  })
}

beforeEach(async () => {
  port = await startFakeSmtp()
})

afterEach(() => {
  server?.close()
  server = undefined
})

describe('SMTP envelope vs RFC822 header', () => {
  it('puts the bare address in MAIL FROM and the display form in the From header', async () => {
    const plan = buildSmtpPlan(ch('smtp', {
      host: '127.0.0.1', port: String(port), secure: 'none',
      from: 'DSH <dsh@example.com>', to: 'me@example.com',
    }), message)
    expect(plan.from).toBe('DSH <dsh@example.com>')
    expect(plan.fromEnvelope).toBe('dsh@example.com')
    expect(plan.to).toEqual(['me@example.com'])
    const receipt = await sendToChannel(ch('smtp', {
      host: '127.0.0.1', port: String(port), secure: 'none',
      from: 'DSH <dsh@example.com>', to: 'me@example.com',
    }), message)
    expect(receipt.ok).toBe(true)
    const mail = dialog?.commands.find(line => line.startsWith('MAIL FROM:'))
    expect(mail).toBe('MAIL FROM:<dsh@example.com>')
    // The display name must never leak into the envelope command.
    expect(dialog?.commands.some(line => line.includes('DSH'))).toBe(false)
    // The RFC822 header keeps the display form.
    expect(dialog?.data).toContain('From: DSH <dsh@example.com>')
  })

  it('uses the extracted address for a display-name recipient RCPT TO', async () => {
    const receipt = await sendToChannel(ch('smtp', {
      host: '127.0.0.1', port: String(port), secure: 'none',
      from: 'a@x', to: '同事 <colleague@example.com>, other@example.com',
    }), message)
    expect(receipt.ok).toBe(true)
    const rcpts = dialog?.commands.filter(line => line.startsWith('RCPT TO:')) ?? []
    expect(rcpts).toEqual([
      'RCPT TO:<colleague@example.com>',
      'RCPT TO:<other@example.com>',
    ])
    expect(dialog?.data).toContain('To: 同事 <colleague@example.com>, other@example.com')
  })

  it('encodes a UTF-8 display name correctly in the RFC822 header', () => {
    const plan = buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl',
      from: '通知 <notify@example.com>', to: 'me@example.com',
    }), message)
    expect(plan.from).toBe('通知 <notify@example.com>')
    expect(plan.fromEnvelope).toBe('notify@example.com')
    expect(plan.data).toContain('From: 通知 <notify@example.com>')
  })
})

describe('SMTP mailbox rejection', () => {
  it('rejects multiple unparsed @ symbols in one address', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@b@x', to: 'me@example.com',
    }), message)).toThrow(ChannelBuildError)
  })

  it('rejects an address with an empty local part', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: '@x', to: 'me@example.com',
    }), message)).toThrow(ChannelBuildError)
  })

  it('rejects a malformed angle bracket (no closing one)', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'DSH <dsh@example.com', to: 'me@example.com',
    }), message)).toThrow(ChannelBuildError)
  })

  it('rejects an unbalanced angle bracket (no opening one)', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'dsh@example.com>', to: 'me@example.com',
    }), message)).toThrow(ChannelBuildError)
  })

  it('rejects a display name carrying a double quote', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: '"Bad" <dsh@example.com>', to: 'me@example.com',
    }), message)).toThrow(ChannelBuildError)
  })

  it('rejects an empty address and an empty display-name address', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: '', to: 'me@example.com',
    }), message)).toThrow(ChannelBuildError)
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'DSH <>', to: 'me@example.com',
    }), message)).toThrow(ChannelBuildError)
  })

  it('rejects a recipient list with an empty mailbox between separators', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x', to: 'me@example.com,,other@example.com',
    }), message)).toThrow(ChannelBuildError)
  })

  it('rejects a comma inside one mailbox (unintended separator)', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x', to: 'me@example.com, other@example.com',
    }), message)).not.toThrow(ChannelBuildError)
    // A comma/semicolon inside a *display name* is not a separator — the whole
    // name belongs to one mailbox. The comma-split keeps it one address only
    // when it is the address part that is malformed; a bare `a,b@x` is rejected
    // because the split produces a non-address fragment.
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a,b@x', to: 'me@example.com',
    }), message)).toThrow(ChannelBuildError)
  })

  it('accepts a valid UTF-8 display name (not rejected unnecessarily)', () => {
    const plan = buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'Département <d@example.com>', to: 'me@example.com',
    }), message)
    expect(plan.fromEnvelope).toBe('d@example.com')
    expect(plan.data).toContain('From: Département <d@example.com>')
  })
})
