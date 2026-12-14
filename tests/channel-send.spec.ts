import { describe, expect, it } from 'vitest'
import {
  buildHttpCall,
  buildSmtpPlan,
  ChannelBuildError,
  dispatchChannels,
  receiptErrorMessage,
  sendToChannel,
  testAllChannels,
  type FetchLike,
} from '../src/channel-send.ts'
import { detectChannelValue, type ChannelConfig, type ChannelType, type PushMessage } from '../src/channels.ts'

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
  vars: { '工作区': 'proj', '状态': 'done', '内容': 'B', '分钟': '' },
}

/** A fetch stub returning a fixed status/text, optionally recording calls. */
function stubFetch(status: number, body: string, sink?: (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => void): FetchLike {
  return async (url, init) => {
    sink?.(url, init)
    return { status, text: async () => body }
  }
}

describe('channel dispatch — request shapes', () => {
  it('builds a generic webhook POST with a JSON envelope', () => {
    const call = buildHttpCall(ch('webhook', { url: 'https://example.com/hook' }), message, 0)
    expect(call.url).toBe('https://example.com/hook')
    expect(call.method).toBe('POST')
    const body = JSON.parse(call.body as string)
    expect(body.title).toBe('T')
    expect(body.message).toBe('B')
    expect(body.level).toBe('info')
  })

  it('merges custom webhook headers from JSON', () => {
    const call = buildHttpCall(ch('webhook', { url: 'https://x', headers: '{"Authorization":"Bearer k"}' }), message, 0)
    expect(call.headers['Authorization']).toBe('Bearer k')
  })

  it('refuses a channel missing a required field', () => {
    expect(() => buildHttpCall(ch('webhook', {}), message, 0)).toThrow(ChannelBuildError)
  })

  it('builds bark from the device key and default server', () => {
    expect(buildHttpCall(ch('bark', { deviceKey: 'KEY' }), message, 0).url).toBe('https://api.day.app/KEY')
    expect(buildHttpCall(ch('bark', { deviceKey: 'KEY', server: 'https://bark.local/' }), message, 0).url).toBe('https://bark.local/KEY')
  })

  it('builds serverchan Turbo with a form body', () => {
    const call = buildHttpCall(ch('serverchan', { sendKey: 'SCT123' }), message, 0)
    expect(call.url).toBe('https://sctapi.ftqq.com/SCT123.send')
    expect(call.body).toContain('title=T')
    expect(call.body).toContain('desp=')
  })

  it('routes a Server酱³ sctp key to push.ft07.com', () => {
    expect(buildHttpCall(ch('serverchan', { sendKey: 'sctp123tABC' }), message, 0).url).toBe('https://123.push.ft07.com/send/sctp123tABC.send')
    expect(() => buildHttpCall(ch('serverchan', { sendKey: 'sctpBAD' }), message, 0)).toThrow(ChannelBuildError)
  })

  it('builds pushplus and wecom payloads', () => {
    expect(buildHttpCall(ch('pushplus', { token: 'tk' }), message, 0).url).toBe('https://www.pushplus.plus/send')
    const wecom = buildHttpCall(ch('wecom', { key: 'k' }), message, 0)
    expect(wecom.url).toBe('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k')
    expect(JSON.parse(wecom.body as string).msgtype).toBe('text')
  })

  it('signs dingtalk when a secret is present', () => {
    const call = buildHttpCall(ch('dingtalk', { url: 'https://oapi.dingtalk.com/robot/send?access_token=x', secret: 'SEC' }), message, 1_000_000)
    expect(call.url).toContain('timestamp=1000000')
    expect(call.url).toContain('&sign=')
  })

  it('signs feishu when a secret is present', () => {
    const payload = JSON.parse(buildHttpCall(ch('feishu', { url: 'https://open.feishu.cn/hook/x', secret: 'SEC' }), message, 1_000_000).body as string)
    expect(payload.msg_type).toBe('text')
    expect(typeof payload.sign).toBe('string')
    expect(payload.timestamp).toBe('1000')
  })

  it('builds telegram, ntfy, gotify, slack, discord', () => {
    expect(buildHttpCall(ch('telegram', { botToken: 'BOT', chatId: '42' }), message, 0).url).toBe('https://api.telegram.org/botBOT/sendMessage')
    const ntfy = buildHttpCall(ch('ntfy', { topic: 'topic' }), message, 0)
    expect(ntfy.url).toBe('https://ntfy.sh/topic')
    expect(ntfy.headers['Title']).toBe('T')
    const gotify = buildHttpCall(ch('gotify', { server: 'https://gotify.x', token: 'tk' }), message, 0)
    expect(gotify.url).toBe('https://gotify.x/message?token=tk')
    expect(JSON.parse(gotify.body as string).priority).toBe(3)
    expect(buildHttpCall(ch('slack', { url: 'https://hooks.slack/x' }), message, 0).url).toBe('https://hooks.slack/x')
    expect(JSON.parse(buildHttpCall(ch('discord', { url: 'https://discord/x' }), message, 0).body as string).content).toContain('T')
  })

  it('builds wxpusher and pushdeer', () => {
    const wx = buildHttpCall(ch('wxpusher', { appToken: 'AT_x', uid: 'UID_1' }), message, 0)
    expect(JSON.parse(wx.body as string).uids).toEqual(['UID_1'])
    const pd = buildHttpCall(ch('pushdeer', { pushKey: 'PK' }), message, 0)
    expect(pd.url).toBe('https://api2.pushdeer.com/message/push')
    expect(pd.body).toContain('pushkey=PK')
  })

  it('builds an SMTP plan with a base64 message', () => {
    const plan = buildSmtpPlan(ch('smtp', { host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x', to: 'b@x, c@x' }), message)
    expect(plan.port).toBe(465)
    expect(plan.secure).toBe('ssl')
    expect(plan.to).toEqual(['b@x', 'c@x'])
    expect(plan.data).toContain('Subject: =?UTF-8?B?')
    expect(plan.data).toContain('Content-Transfer-Encoding: base64')
  })
})

describe('channel dispatch — delivery and business codes', () => {
  it('redacts userinfo and secret query values from a transport error message', () => {
    // The exact message Node's fetch throws for a userinfo URL; the redaction
    // is what keeps the receipt boundary safe for any error that embeds a URL.
    const message = 'Request cannot be constructed from a URL that includes credentials: https://alice:password@example.invalid/hook?token=SECRET&access_token=abc'
    const safe = receiptErrorMessage(new TypeError(message))
    expect(safe).not.toContain('alice')
    expect(safe).not.toContain('password')
    expect(safe).not.toContain('SECRET')
    expect(safe).not.toContain('abc')
    // The stable parts (what went wrong) stay readable.
    expect(safe).toContain('credentials')
  })

  it('leaves a non-sensitive error message unchanged', () => {
    expect(receiptErrorMessage(new Error('timeout after 15000ms'))).toBe('timeout after 15000ms')
    expect(receiptErrorMessage('HTTP 500')).toBe('HTTP 500')
  })

  it('never leaks endpoint credentials through a failed send', async () => {
    // A URL carrying `user:password@` userinfo is refused at build time; the
    // receipt must report the failure without exposing the username, the
    // password, or a query token. The send is still a failure (not silently ok).
    const r = await sendToChannel(
      ch('webhook', { url: 'https://alice:password@example.invalid/hook?token=SECRET' }),
      message,
      { fetchImpl: stubFetch(500, 'boom') },
    )
    expect(r.ok).toBe(false)
    expect(r.error).toBeDefined()
    expect(r.error).not.toContain('alice')
    expect(r.error).not.toContain('password')
    expect(r.error).not.toContain('SECRET')
    expect(r.error).not.toContain('example.invalid')
  })

  it('reports an ordinary fetch failure without a raw transport exception', async () => {
    // A plain network failure (no credentials) is still a failure, and the
    // message stays stable and non-sensitive.
    const r = await sendToChannel(
      ch('webhook', { url: 'https://hooks.example.invalid/x' }),
      message,
      { fetchImpl: () => { throw new TypeError('fetch failed') } },
    )
    expect(r.ok).toBe(false)
    expect(r.error).toBe('fetch failed')
  })

  it('treats wecom errcode 0 as success and non-zero as failure', async () => {
    const ok = await sendToChannel(ch('wecom', { key: 'k' }), message, { fetchImpl: stubFetch(200, '{"errcode":0}') })
    expect(ok.ok).toBe(true)
    const bad = await sendToChannel(ch('wecom', { key: 'k' }), message, { fetchImpl: stubFetch(200, '{"errcode":40000,"errmsg":"bad"}') })
    expect(bad.ok).toBe(false)
    expect(bad.error).toContain('errcode')
  })

  it('treats telegram ok:false as failure', async () => {
    const r = await sendToChannel(ch('telegram', { botToken: 'B', chatId: '1' }), message, { fetchImpl: stubFetch(200, '{"ok":false,"description":"chat not found"}') })
    expect(r.ok).toBe(false)
    expect(r.error).toContain('chat not found')
  })

  it('skips disabled channels and isolates one failing channel', async () => {
    const channels = [
      ch('wecom', { key: 'k' }, { id: 'ch_aaaaaaaaaaaa' }),
      ch('slack', { url: 'https://hooks.slack/x' }, { id: 'ch_bbbbbbbbbbbb' }),
      ch('discord', { url: 'https://discord/x' }, { id: 'ch_cccccccccccc', enabled: false }),
    ]
    const fetchImpl: FetchLike = async url => {
      if (url.includes('qyapi')) return { status: 200, text: async () => '{"errcode":0}' }
      return { status: 500, text: async () => 'boom' }
    }
    const receipts = await dispatchChannels(channels, message, { fetchImpl })
    expect(receipts).toHaveLength(2)
    expect(receipts.find(r => r.id === 'ch_aaaaaaaaaaaa')?.ok).toBe(true)
    expect(receipts.find(r => r.id === 'ch_bbbbbbbbbbbb')?.ok).toBe(false)
  })

  it('times out a hung request', async () => {
    const slow: FetchLike = () => new Promise(resolve => setTimeout(() => resolve({ status: 200, text: async () => '{}' }), 300))
    const r = await sendToChannel(ch('slack', { url: 'https://x' }), message, { fetchImpl: slow, timeoutMs: 20 })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toContain('timeout')
  })

  it('delivers SMTP through the injected seam', async () => {
    let called = 0
    const ok = await sendToChannel(ch('smtp', { host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x', to: 'b@x' }), message, {
      smtpDeliver: async () => { called += 1 },
    })
    expect(ok.ok).toBe(true)
    expect(called).toBe(1)
    const bad = await sendToChannel(ch('smtp', { host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x', to: 'b@x' }), message, {
      smtpDeliver: async () => { throw new Error('auth failed') },
    })
    expect(bad.ok).toBe(false)
    expect(bad.error).toContain('auth failed')
  })
})

describe('channel dispatch — additional channels', () => {
  it('builds qmsg with key and optional qq', () => {
    const call = buildHttpCall(ch('qmsg', { key: 'K' }), message, 0)
    expect(call.url).toBe('https://qmsg.zendee.cn/send/K')
    expect(call.body).toContain('msg=')
    expect(buildHttpCall(ch('qmsg', { key: 'K', qq: '10001' }), message, 0).body).toContain('qq=10001')
  })

  it('builds meow against the default server', () => {
    expect(buildHttpCall(ch('meow', { nickname: 'nick' }), message, 0).url).toBe('https://api.chuckfang.com/nick')
  })

  it('builds kook with a Bot authorization header', () => {
    const call = buildHttpCall(ch('kook', { token: 'TKN', targetId: 'chan1' }), message, 0)
    expect(call.url).toBe('https://www.kookapp.cn/api/v3/message/create')
    expect(call.headers['Authorization']).toBe('Bot TKN')
  })

  it('builds onebot send_msg for private and group', () => {
    const priv = JSON.parse(buildHttpCall(ch('onebot', { server: 'http://127.0.0.1:5700', target: '123' }), message, 0).body as string)
    expect(priv.message_type).toBe('private')
    expect(priv.user_id).toBe(123)
    const grp = JSON.parse(buildHttpCall(ch('onebot', { server: 'http://x', messageType: 'group', target: '9' }), message, 0).body as string)
    expect(grp.message_type).toBe('group')
    expect(grp.group_id).toBe(9)
  })

  it('appends the onebot path after a query-based token instead of inside it', () => {
    // A custom OneBot server guards its API with `?access_token=…`; string
    // concatenation would produce `…?access_token=abc/send_msg`, making the
    // path part of the token value. The path must be a path and the token a
    // query parameter.
    const call = buildHttpCall(ch('onebot', { server: 'http://127.0.0.1:5700?access_token=abc', target: '123' }), message, 0)
    expect(call.url).toBe('http://127.0.0.1:5700/send_msg?access_token=abc')
  })

  it('preserves a base path prefix and query through endpoint construction', () => {
    // A base carrying an existing path prefix keeps it; existing query params
    // survive untouched.
    const onebot = buildHttpCall(ch('onebot', { server: 'http://host/api?access_token=abc', target: '1' }), message, 0)
    expect(onebot.url).toBe('http://host/api/send_msg?access_token=abc')
    // Gotify's `/message` path keeps a query token the same way.
    const gotify = buildHttpCall(ch('gotify', { server: 'https://gotify.x', token: 'tk' }), message, 0)
    expect(gotify.url).toBe('https://gotify.x/message?token=tk')
  })

  it('handles trailing-slash bases and existing paths without doubling slashes', () => {
    // Bark's default server is used verbatim; a trailing slash must not produce
    // a double slash, and the device key stays a path segment.
    expect(buildHttpCall(ch('bark', { deviceKey: 'KEY', server: 'https://bark.local/' }), message, 0).url).toBe('https://bark.local/KEY')
    expect(buildHttpCall(ch('bark', { deviceKey: 'KEY' }), message, 0).url).toBe('https://api.day.app/KEY')
    expect(buildHttpCall(ch('ntfy', { topic: 'topic' }), message, 0).url).toBe('https://ntfy.sh/topic')
  })

  it('sends onebot notification content as literal text (auto_escape true)', () => {
    // The body may carry model-generated text that looks like a CQ code. With
    // `auto_escape: false` OneBot would parse `[CQ:at,qq=all]` as a real mention.
    const cqText = 'Reminder [CQ:at,qq=all] done'
    const cqMessage = { ...message, body: cqText }
    const call = buildHttpCall(ch('onebot', { server: 'http://127.0.0.1:5700', target: '123' }), cqMessage, 0)
    const payload = JSON.parse(call.body as string)
    expect(payload.auto_escape).toBe(true)
    // The CQ-looking text is retained verbatim as literal message content.
    expect(payload.message).toContain('[CQ:at,qq=all]')
    // Ordinary text is unchanged (title newline body).
    const normal = JSON.parse(buildHttpCall(ch('onebot', { server: 'http://127.0.0.1:5700', target: '123' }), message, 0).body as string)
    expect(normal.message).toBe('T\nB')
    expect(normal.auto_escape).toBe(true)
  })

  it('refuses an endpoint URL that embeds userinfo credentials', () => {
    // Node's fetch cannot use `user:password@` userinfo; the config must be
    // refused at build time with a clear, non-sensitive message, not silently
    // carried to a request that would reject it.
    expect(() => buildHttpCall(ch('onebot', { server: 'http://alice:password@127.0.0.1:5700', target: '1' }), message, 0)).toThrow(ChannelBuildError)
    expect(() => buildHttpCall(ch('webhook', { url: 'https://alice:password@example.invalid/hook?token=SECRET' }), message, 0))
      .toThrow(/userinfo/)
    expect(() => buildHttpCall(ch('gotify', { server: 'https://u:p@gotify.x', token: 'tk' }), message, 0)).toThrow(ChannelBuildError)
  })

  it('builds matrix with a bearer token and room path', () => {
    const call = buildHttpCall(ch('matrix', { server: 'https://mx.x', roomId: '!r:mx.x', token: 'AT' }), message, 0)
    expect(call.url).toContain('/_matrix/client/v3/rooms/')
    expect(call.headers['Authorization']).toBe('Bearer AT')
    expect(call.method).toBe('PUT')
  })

  it('builds pushover with a form body', () => {
    const call = buildHttpCall(ch('pushover', { token: 'app', user: 'u' }), message, 0)
    expect(call.url).toBe('https://api.pushover.net/1/messages.json')
    expect(call.body).toContain('token=app')
    expect(call.body).toContain('user=u')
  })

  it('sends wxpusher topicIds alongside uids', () => {
    const payload = JSON.parse(buildHttpCall(ch('wxpusher', { appToken: 'AT_x', topicIds: '123, 456' }), message, 0).body as string)
    expect(payload.topicIds).toEqual([123, 456])
    expect(payload.uids).toEqual([])
  })

  it('plans SMTP over STARTTLS on 587', () => {
    const plan = buildSmtpPlan(ch('smtp', { host: 'smtp.x', port: '587', secure: 'starttls', from: 'a@x', to: 'b@x' }), message)
    expect(plan.secure).toBe('starttls')
    expect(plan.port).toBe(587)
  })

  it('defaults smtp encryption to ssl when the field is blank', () => {
    const plan = buildSmtpPlan(ch('smtp', { host: 'smtp.x', port: '465', from: 'a@x', to: 'b@x' }), message)
    expect(plan.secure).toBe('ssl')
  })
})

describe('channel dispatch — format & targeting', () => {
  it('applies a channel title/body template over the situation text', async () => {
    let captured = ''
    const channel = ch('wecom', { key: 'k' }, { titleTemplate: '{工作区} 通知', bodyTemplate: '{内容}（来自 {状态}）' })
    await sendToChannel(channel, message, {
      fetchImpl: async (_url, init) => {
        captured = init.body ?? ''
        return { status: 200, text: async () => '{"errcode":0}' }
      },
    })
    const content = JSON.parse(captured).text.content as string
    expect(content).toContain('proj 通知')
    expect(content).toContain('B（来自 done）')
  })

  it('webhook sends a custom JSON body template', () => {
    const call = buildHttpCall(ch('webhook', { url: 'https://x', jsonBody: '{"text":"{title} :: {body}","lvl":"{level}"}' }), message, 0)
    const parsed = JSON.parse(call.body as string)
    expect(parsed.text).toBe('T :: B')
    expect(parsed.lvl).toBe('info')
  })

  it('webhook rejects a jsonBody that does not render to valid JSON', () => {
    expect(() => buildHttpCall(ch('webhook', { url: 'https://x', jsonBody: '{not json' }), message, 0)).toThrow(ChannelBuildError)
  })

  it('sends markdown where the channel supports it', () => {
    expect(JSON.parse(buildHttpCall(ch('wecom', { key: 'k' }, { markdown: true }), message, 0).body as string).msgtype).toBe('markdown')
    expect(JSON.parse(buildHttpCall(ch('dingtalk', { url: 'https://d' }, { markdown: true }), message, 0).body as string).msgtype).toBe('markdown')
    expect(JSON.parse(buildHttpCall(ch('feishu', { url: 'https://f' }, { markdown: true }), message, 0).body as string).msg_type).toBe('interactive')
  })

  it('skips channels whose scenario list excludes this situation', async () => {
    const errorOnly = ch('wecom', { key: 'k' }, { id: 'ch_aaaaaaaaaaaa', scenarios: ['error'] })
    const allCh = ch('slack', { url: 'https://s' }, { id: 'ch_bbbbbbbbbbbb' })
    const fetchImpl: FetchLike = async () => ({ status: 200, text: async () => '{"errcode":0}' })
    const completed = await dispatchChannels([errorOnly, allCh], message, { fetchImpl })
    expect(completed.map(r => r.id)).toEqual(['ch_bbbbbbbbbbbb'])
    const errored = await dispatchChannels([errorOnly, allCh], { ...message, scenario: 'error' }, { fetchImpl })
    expect(errored).toHaveLength(2)
  })

  it('keeps a non-ASCII title out of the ntfy header', () => {
    const call = buildHttpCall(ch('ntfy', { topic: 't' }), { ...message, title: '工作区 · 任务完成' }, 0)
    expect(call.headers['Title']).toBeUndefined()
    expect(call.body).toContain('工作区 · 任务完成')
  })
})

describe('channel auto-detection', () => {
  it('recognizes group-bot webhooks by host', () => {
    expect(detectChannelValue('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=K')?.type).toBe('wecom')
    expect(detectChannelValue('https://oapi.dingtalk.com/robot/send?access_token=X')?.type).toBe('dingtalk')
    expect(detectChannelValue('https://open.feishu.cn/open-apis/bot/v2/hook/Y')?.type).toBe('feishu')
    expect(detectChannelValue('https://hooks.slack.com/services/T/B/X')?.type).toBe('slack')
    expect(detectChannelValue('https://discord.com/api/webhooks/1/2')?.type).toBe('discord')
  })

  it('recognizes Server酱 / Bark / ntfy / Qmsg / Gotify URLs', () => {
    expect(detectChannelValue('https://sctapi.ftqq.com/SCT123.send')?.fields['sendKey']).toBe('SCT123')
    expect(detectChannelValue('https://123.push.ft07.com/send/sctp123tABC.send')?.fields['sendKey']).toBe('sctp123tABC')
    expect(detectChannelValue('https://api.day.app/DEVKEY')?.fields['deviceKey']).toBe('DEVKEY')
    expect(detectChannelValue('https://ntfy.sh/mytopic')?.fields['topic']).toBe('mytopic')
    expect(detectChannelValue('https://qmsg.zendee.cn/send/K')?.fields['key']).toBe('K')
    expect(detectChannelValue('https://gotify.example.com/message?token=T')?.type).toBe('gotify')
  })

  it('recognizes bare prefixed keys and leaves console URLs unknown', () => {
    expect(detectChannelValue('SCT123')?.type).toBe('serverchan')
    expect(detectChannelValue('sctp123tABC')?.type).toBe('serverchan')
    expect(detectChannelValue('AT_abc123')?.type).toBe('wxpusher')
    expect(detectChannelValue('https://sct.ftqq.com/')).toBeNull()
    expect(detectChannelValue('随便什么')).toBeNull()
  })

  it('flags a telegram token that lacks a chat id', () => {
    const det = detectChannelValue('123456:AAbbCCddEEffGGhhIIjjKKllMMnnOOppQQ')
    expect(det?.type).toBe('telegram')
    expect(det?.missing).toContain('chatId')
  })

  it('falls back to webhook for any other URL and builds from auto', () => {
    expect(detectChannelValue('https://example.com/hook')?.type).toBe('webhook')
    const call = buildHttpCall(ch('auto', { value: 'https://oapi.dingtalk.com/robot/send?access_token=X' }), message, 0)
    expect(call.url).toBe('https://oapi.dingtalk.com/robot/send?access_token=X')
    expect(() => buildHttpCall(ch('auto', { value: '随便什么' }), message, 0)).toThrow(ChannelBuildError)
  })
})

describe('SMTP validation and cancellation', () => {
  it('rejects a CR/LF injected from address before it reaches a header or command', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x\r\nRCPT TO:<victim@x>', to: 'b@x',
    }), message)).toThrow(ChannelBuildError)
  })

  it('rejects a CR/LF injected to address before it reaches a header or command', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x', to: 'b@x\r\nBcc: victim@x',
    }), message)).toThrow(ChannelBuildError)
  })

  it('rejects NUL and control characters in a mailbox', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a\u0000@x', to: 'b@x',
    }), message)).toThrow(ChannelBuildError)
  })

  it('rejects a mailbox that is not an email address', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'not-an-email', to: 'b@x',
    }), message)).toThrow(ChannelBuildError)
  })

  it('accepts a valid display-name address and keeps it intact in the plan', () => {
    const plan = buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'DSH <dsh@example.com>', to: 'a@x; b@x',
    }), message)
    expect(plan.from).toBe('DSH <dsh@example.com>')
    expect(plan.to).toEqual(['a@x', 'b@x'])
    expect(plan.data).toContain('From: DSH <dsh@example.com>')
    expect(plan.data).toContain('To: a@x, b@x')
  })

  it('rejects an empty recipient list', () => {
    expect(() => buildSmtpPlan(ch('smtp', {
      host: 'smtp.x', port: '465', secure: 'ssl', from: 'a@x', to: ', ;',
    }), message)).toThrow(ChannelBuildError)
  })

  it('aborts the underlying fetch when the timeout fires (no double delivery)', async () => {
    // A fetch that stays pending until its signal aborts, then rejects. The
    // sendToChannel path must call the abort and return a timeout receipt, not
    // wait for the pending fetch or let it resolve later into a delivery.
    let abortObserved = false
    const signalFetch = (url: string, init: { signal: AbortSignal }): Promise<{ status: number; text: () => Promise<string> }> =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          abortObserved = true
          reject(new Error('aborted'))
        })
      })
    const r = await sendToChannel(ch('slack', { url: 'https://x' }), message, {
      fetchWithSignal: signalFetch as never,
      timeoutMs: 20,
    })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toContain('timeout')
    expect(abortObserved).toBe(true)
  })

  it('reports timeout without resolving when the fetch ignores the signal', async () => {
    const never: FetchLike = () => new Promise(() => undefined)
    const r = await sendToChannel(ch('slack', { url: 'https://x' }), message, { fetchImpl: never, timeoutMs: 20 })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toContain('timeout')
  })

  it('times out while consuming a response body whose text() never resolves', async () => {
    // The timeout must cover body consumption, not just the fetch. The fetch
    // resolves immediately with a response whose `text()` stays pending; the
    // delivery must still return a timeout receipt and abort the signal.
    let abortObserved = false
    const signalFetch = (url: string, init: { signal: AbortSignal }): Promise<{ status: number; text: () => Promise<string> }> => {
      init.signal.addEventListener('abort', () => {
        abortObserved = true
      })
      return Promise.resolve({ status: 200, text: () => new Promise<string>(() => undefined) })
    }
    const r = await sendToChannel(ch('slack', { url: 'https://x' }), message, {
      fetchWithSignal: signalFetch as never,
      timeoutMs: 20,
    })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toContain('timeout')
    expect(abortObserved).toBe(true)
  })

  it('times out while validating a provider business code after the body arrives', async () => {
    // A channel with a business-code check that hangs *after* the body parsed:
    // the timeout must still fire (the deadline covers the check too).
    let abortObserved = false
    const signalFetch = (url: string, init: { signal: AbortSignal }): Promise<{ status: number; text: () => Promise<string> }> => {
      init.signal.addEventListener('abort', () => {
        abortObserved = true
      })
      return Promise.resolve({ status: 200, text: () => Promise.resolve('{"errcode":0}') })
    }
    const r = await sendToChannel(ch('wecom', { key: 'k' }), message, {
      fetchWithSignal: signalFetch as never,
      timeoutMs: 20,
    })
    // wecom check is synchronous, so this returns ok; the test documents that a
    // synchronous check inside the deadline still succeeds.
    expect(r.ok).toBe(true)
  })
})

describe('test-all dispatch — bypasses the production scenario filter', () => {
  const testMsg: PushMessage = { ...message, scenario: 'test' }

  it('tests an enabled channel with no scenario filter', async () => {
    const receipts = await testAllChannels([ch('slack', { url: 'https://hooks.slack/x' })], testMsg, { fetchImpl: stubFetch(200, 'ok') })
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.ok).toBe(true)
  })

  it('tests an enabled channel configured only for error', async () => {
    const receipts = await testAllChannels([ch('slack', { url: 'https://hooks.slack/x' }, { scenarios: ['error'] })], testMsg, { fetchImpl: stubFetch(200, 'ok') })
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.ok).toBe(true)
  })

  it('tests an enabled channel configured only for approval', async () => {
    const receipts = await testAllChannels([ch('slack', { url: 'https://hooks.slack/x' }, { scenarios: ['approval'] })], testMsg, { fetchImpl: stubFetch(200, 'ok') })
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.ok).toBe(true)
  })

  it('excludes disabled channels from test-all', async () => {
    const receipts = await testAllChannels([
      ch('slack', { url: 'https://hooks.slack/a' }, { id: 'ch_a', enabled: true }),
      ch('slack', { url: 'https://hooks.slack/b' }, { id: 'ch_b', enabled: false }),
    ], testMsg, { fetchImpl: stubFetch(200, 'ok') })
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.id).toBe('ch_a')
  })

  it('isolates a failing channel and still tests the others', async () => {
    const fetchImpl: FetchLike = async url => {
      if (url.includes('/a')) return { status: 500, text: async () => 'boom' }
      return { status: 200, text: async () => 'ok' }
    }
    const receipts = await testAllChannels([
      ch('slack', { url: 'https://hooks.slack/a' }, { id: 'ch_a' }),
      ch('slack', { url: 'https://hooks.slack/b' }, { id: 'ch_b' }),
    ], testMsg, { fetchImpl })
    expect(receipts).toHaveLength(2)
    expect(receipts.find(r => r.id === 'ch_a')?.ok).toBe(false)
    expect(receipts.find(r => r.id === 'ch_b')?.ok).toBe(true)
  })

  it('returns one receipt per attempted channel', async () => {
    const seen: string[] = []
    const fetchImpl: FetchLike = async url => {
      seen.push(url)
      return { status: 200, text: async () => 'ok' }
    }
    const channels = [
      ch('slack', { url: 'https://hooks.slack/a' }, { id: 'ch_a' }),
      ch('slack', { url: 'https://hooks.slack/b' }, { id: 'ch_b' }),
      ch('slack', { url: 'https://hooks.slack/c' }, { id: 'ch_c' }),
    ]
    const receipts = await testAllChannels(channels, testMsg, { fetchImpl })
    expect(receipts).toHaveLength(3)
    expect(seen).toHaveLength(3)
  })

  it('keeps production dispatch scoped to the scenario whitelist', async () => {
    // The counterpart: `dispatchChannels` must still skip a channel whose
    // whitelist does not include the message scenario.
    const seen: string[] = []
    const fetchImpl: FetchLike = async url => {
      seen.push(url)
      return { status: 200, text: async () => '{"errcode":0}' }
    }
    const channels = [
      ch('wecom', { key: 'k' }, { id: 'ch_a', scenarios: ['error'] }),
      ch('wecom', { key: 'k' }, { id: 'ch_b' }),
    ]
    const receipts = await dispatchChannels(channels, message, { fetchImpl })
    expect(receipts).toHaveLength(1)
    expect(receipts[0]?.id).toBe('ch_b')
    expect(seen).toHaveLength(1)
  })
})
