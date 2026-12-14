import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { channelsFile, deleteChannel, readChannels, saveChannel } from '../src/channels-store.ts'
import { publicChannel } from '../src/channels.ts'

let root = ''

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dsh-channels-'))
})

afterEach(() => {
  try {
    rmSync(root, { recursive: true, force: true })
  } catch {
    // best effort
  }
})

describe('channels store', () => {
  it('reads an absent file as an empty list', () => {
    expect(readChannels(root)).toEqual([])
  })

  it('saves a valid channel, generating an id, and persists it', () => {
    const result = saveChannel(root, { type: 'webhook', enabled: true, label: 'mine', fields: { url: 'https://x' } })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.channel.id.startsWith('ch_')).toBe(true)
    expect(result.channel.label).toBe('mine')
    const reread = readChannels(root)
    expect(reread).toHaveLength(1)
    expect(reread[0]?.fields['url']).toBe('https://x')
    expect(channelsFile(root).endsWith('channels.json')).toBe(true)
  })

  it('refuses a channel missing a required field', () => {
    const result = saveChannel(root, { type: 'webhook', enabled: true, fields: {} })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.problem).toBe('fields')
    expect(result.missing).toContain('url')
  })

  it('refuses an unknown channel type', () => {
    const result = saveChannel(root, { type: 'carrier-pigeon', fields: {} })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.problem).toBe('type')
  })

  it('updates an existing channel by id', () => {
    const first = saveChannel(root, { type: 'bark', enabled: true, label: 'a', fields: { deviceKey: 'K' } })
    if (!first.ok) throw new Error('seed failed')
    const updated = saveChannel(root, { id: first.channel.id, type: 'bark', enabled: false, label: 'b', fields: { deviceKey: 'K2' } })
    expect(updated.ok).toBe(true)
    const list = readChannels(root)
    expect(list).toHaveLength(1)
    expect(list[0]?.label).toBe('b')
    expect(list[0]?.enabled).toBe(false)
  })

  it('deletes by id and reports a missing one', () => {
    const first = saveChannel(root, { type: 'slack', enabled: true, fields: { url: 'https://x' } })
    if (!first.ok) throw new Error('seed failed')
    const removed = deleteChannel(root, first.channel.id)
    expect(removed.ok).toBe(true)
    expect(readChannels(root)).toHaveLength(0)
    expect(deleteChannel(root, 'ch_doesnotexist').ok).toBe(false)
  })

  it('drops unknown fields and keeps known ones', () => {
    const result = saveChannel(root, { type: 'bark', enabled: true, fields: { deviceKey: 'K', bogus: 'x' } })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.channel.fields['deviceKey']).toBe('K')
    expect('bogus' in result.channel.fields).toBe(false)
  })

  it('tolerates a UTF-8 BOM written by an external editor', () => {
    const seeded = saveChannel(root, { type: 'bark', enabled: true, fields: { deviceKey: 'K' } })
    if (!seeded.ok) throw new Error('seed failed')
    const file = channelsFile(root)
    writeFileSync(file, '\uFEFF' + readFileSync(file, 'utf8'), 'utf8')
    expect(readChannels(root).map(channel => channel.id)).toEqual([seeded.channel.id])
  })
})

describe('secret handling', () => {
  it('preserves a stored secret when an edit leaves the field blank', () => {
    const first = saveChannel(root, { type: 'telegram', enabled: true, label: 'tg', fields: { botToken: 'SECRET', chatId: '1' } })
    if (!first.ok) throw new Error('seed failed')
    // An edit (e.g. renaming the label) posts a blank botToken: the host keeps it.
    const edited = saveChannel(root, {
      id: first.channel.id,
      type: 'telegram',
      enabled: true,
      label: 'renamed',
      fields: { botToken: '', chatId: '1' },
    })
    expect(edited.ok).toBe(true)
    const list = readChannels(root)
    expect(list[0]?.label).toBe('renamed')
    expect(list[0]?.fields['botToken']).toBe('SECRET')
  })

  it('clears a secret only when the renderer explicitly asks to', () => {
    const first = saveChannel(root, { type: 'telegram', enabled: true, fields: { botToken: 'SECRET', chatId: '1' } })
    if (!first.ok) throw new Error('seed failed')
    const cleared = saveChannel(root, {
      id: first.channel.id,
      type: 'telegram',
      enabled: true,
      fields: { botToken: '', chatId: '1' },
      clearKeys: { botToken: true },
    })
    expect(cleared.ok).toBe(true)
    expect(readChannels(root)[0]?.fields['botToken']).toBe('')
  })

  it('never lets a secret value into the public DTO and reports it configured', () => {
    const first = saveChannel(root, { type: 'telegram', enabled: true, fields: { botToken: 'SECRET', chatId: '1' } })
    if (!first.ok) throw new Error('seed failed')
    const publicView = publicChannel(first.channel)
    expect(publicView.fields['botToken']).toBeUndefined()
    expect(publicView.secretConfigured['botToken']).toBe(true)
    expect(publicView.fields['chatId']).toBe('1')
    expect(JSON.stringify(publicView)).not.toContain('SECRET')
  })
})

describe('clearKeys restriction', () => {
  it('clears a Telegram bot token only when explicitly requested', () => {
    const first = saveChannel(root, { type: 'telegram', enabled: true, fields: { botToken: 'SECRET', chatId: '1' } })
    if (!first.ok) throw new Error('seed failed')
    const cleared = saveChannel(root, {
      id: first.channel.id,
      type: 'telegram',
      enabled: true,
      fields: { botToken: '', chatId: '1' },
      clearKeys: { botToken: true },
    })
    expect(cleared.ok).toBe(true)
    expect(readChannels(root)[0]?.fields['botToken']).toBe('')
  })

  it('does not let clearKeys exempt a required non-secret field from validation', () => {
    // Telegram chatId is required and not a secret: posting clearKeys for it
    // must NOT bypass the required-field check.
    const first = saveChannel(root, { type: 'telegram', enabled: true, fields: { botToken: 'SECRET', chatId: '1' } })
    if (!first.ok) throw new Error('seed failed')
    const refused = saveChannel(root, {
      id: first.channel.id,
      type: 'telegram',
      enabled: true,
      fields: { botToken: 'SECRET', chatId: '' },
      clearKeys: { chatId: true },
    })
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.problem).toBe('fields')
      expect(refused.missing).toContain('chatId')
    }
    // The stored channel is untouched.
    expect(readChannels(root)[0]?.fields['chatId']).toBe('1')
  })

  it('ignores clearKeys entries for unknown keys and still enforces required secrets', () => {
    // A brand-new webhook with an empty url: clearKeys naming a bogus (non-secret)
    // key must NOT exempt the required url from validation.
    const refused = saveChannel(root, {
      type: 'webhook',
      enabled: true,
      fields: { url: '' },
      clearKeys: { bogus: true },
    })
    expect(refused.ok).toBe(false)
    if (!refused.ok) {
      expect(refused.problem).toBe('fields')
      expect(refused.missing).toContain('url')
    }
  })

  it('still lets an explicitly cleared required secret through (new channel)', () => {
    // Clearing a required secret is a deliberate act: the user knowingly emptied
    // it, and delivery will fail with a clear "missing" error instead.
    const cleared = saveChannel(root, {
      type: 'webhook',
      enabled: true,
      fields: { url: '' },
      clearKeys: { url: true },
    })
    expect(cleared.ok).toBe(true)
  })

  it('preserves existing secrets on an ordinary edit that leaves them blank', () => {
    const first = saveChannel(root, { type: 'telegram', enabled: true, fields: { botToken: 'SECRET', chatId: '1' } })
    if (!first.ok) throw new Error('seed failed')
    const edited = saveChannel(root, {
      id: first.channel.id,
      type: 'telegram',
      enabled: true,
      label: 'renamed',
      fields: { botToken: '', chatId: '1' },
    })
    expect(edited.ok).toBe(true)
    expect(readChannels(root)[0]?.fields['botToken']).toBe('SECRET')
    expect(readChannels(root)[0]?.label).toBe('renamed')
  })
})

describe('credential field isolation', () => {
  it('never exposes credential-bearing webhook URLs or headers to the renderer', () => {
    const cases: Array<{ type: string; fields: Record<string, string>; secrets: string[] }> = [
      { type: 'dingtalk', fields: { url: 'https://oapi.dingtalk.com/robot/send?access_token=SEC', secret: 'SIG' }, secrets: ['url', 'secret'] },
      { type: 'feishu', fields: { url: 'https://open.feishu.cn/open-apis/bot/v2/hook/SEC', secret: 'SIG' }, secrets: ['url', 'secret'] },
      { type: 'slack', fields: { url: 'https://hooks.slack.com/services/T/SEC' }, secrets: ['url'] },
      { type: 'discord', fields: { url: 'https://discord.com/api/webhooks/1/SEC' }, secrets: ['url'] },
      { type: 'webhook', fields: { url: 'https://user:pass@example.com/hook', headers: '{"Authorization":"Bearer SEC"}' }, secrets: ['url', 'headers'] },
    ]
    for (const entry of cases) {
      const result = saveChannel(root, { type: entry.type, enabled: true, fields: entry.fields })
      expect(result.ok).toBe(true)
      if (!result.ok) continue
      const publicView = publicChannel(result.channel)
      for (const secret of entry.secrets) {
        expect(publicView.fields[secret]).toBeUndefined()
        expect(publicView.secretConfigured[secret]).toBe(true)
      }
      expect(JSON.stringify(publicView)).not.toContain('SEC')
    }
  })

  it('reports a credential-bearing webhook URL as configured without its value', () => {
    const result = saveChannel(root, { type: 'dingtalk', enabled: true, fields: { url: 'https://oapi.dingtalk.com/robot/send?access_token=TOK' } })
    if (!result.ok) throw new Error('seed failed')
    const publicView = publicChannel(result.channel)
    expect(publicView.fields['url']).toBeUndefined()
    expect(publicView.secretConfigured['url']).toBe(true)
    expect(publicView.secretConfigured['secret']).toBe(false)
    expect(publicView.secretConfigured['url']).toBe(true)
  })

  it('hides the auto-detect value from the renderer too', () => {
    const result = saveChannel(root, { type: 'auto', enabled: true, fields: { value: 'https://oapi.dingtalk.com/robot/send?access_token=TOK' } })
    if (!result.ok) throw new Error('seed failed')
    const publicView = publicChannel(result.channel)
    expect(publicView.fields['value']).toBeUndefined()
    expect(publicView.secretConfigured['value']).toBe(true)
  })

  it('keeps non-secret SMTP fields visible while the password stays hidden', () => {
    const result = saveChannel(root, {
      type: 'smtp',
      enabled: true,
      fields: { host: 'smtp.x', port: '465', from: 'a@x', to: 'b@x', user: 'u', pass: 'PW' },
    })
    if (!result.ok) throw new Error('seed failed')
    const publicView = publicChannel(result.channel)
    expect(publicView.fields['host']).toBe('smtp.x')
    expect(publicView.fields['from']).toBe('a@x')
    expect(publicView.fields['pass']).toBeUndefined()
    expect(publicView.secretConfigured['pass']).toBe(true)
    expect(publicView.fields['user']).toBe('u')
  })

  it('never exposes any user-controlled endpoint URL to the renderer', () => {
    // Every endpoint field that may embed a credential (userinfo, query token or
    // path credential) is a secret: the value must never ride a public DTO. Each
    // field is exercised with a URL that would leak a credential if it did.
    const cases: Array<{ type: string; fields: Record<string, string>; secrets: string[] }> = [
      { type: 'bark', fields: { deviceKey: 'K', server: 'https://user:pass@bark.local' }, secrets: ['deviceKey', 'server'] },
      { type: 'telegram', fields: { botToken: 'BOT', chatId: '1', apiBase: 'https://api.telegram.org?key=SEC' }, secrets: ['botToken', 'apiBase'] },
      { type: 'ntfy', fields: { topic: 't', server: 'https://ntfy.local/token/SEC' }, secrets: ['server'] },
      { type: 'gotify', fields: { server: 'https://user:pass@gotify.local', token: 'TK' }, secrets: ['server', 'token'] },
      { type: 'pushdeer', fields: { pushKey: 'PK', server: 'https://pushdeer.local?key=SEC' }, secrets: ['pushKey', 'server'] },
      { type: 'meow', fields: { nickname: 'n', server: 'https://meow.local/secret/SEC' }, secrets: ['server'] },
      { type: 'onebot', fields: { server: 'http://127.0.0.1:5700?token=SEC', target: '1' }, secrets: ['server'] },
      { type: 'matrix', fields: { server: 'https://user:pass@matrix.local', roomId: '!r:x', token: 'AT' }, secrets: ['server', 'token'] },
    ]
    for (const entry of cases) {
      const result = saveChannel(root, { type: entry.type, enabled: true, fields: entry.fields })
      expect(result.ok, entry.type + ' save').toBe(true)
      if (!result.ok) continue
      const publicView = publicChannel(result.channel)
      for (const secret of entry.secrets) {
        expect(publicView.fields[secret], entry.type + ' .' + secret + ' hidden').toBeUndefined()
        expect(publicView.secretConfigured[secret], entry.type + ' .' + secret + ' configured').toBe(true)
      }
      expect(JSON.stringify(publicView), entry.type + ' serialized').not.toContain('SEC')
      expect(JSON.stringify(publicView), entry.type + ' serialized').not.toContain('pass')
    }
  })

  it('preserves, replaces and clears a secret endpoint field correctly', () => {
    // A gotify server is a required secret endpoint field. Editing the label with
    // a blank server keeps the stored value; typing a new one replaces it;
    // clearKeys forces the empty value through.
    const first = saveChannel(root, { type: 'gotify', enabled: true, label: 'g', fields: { server: 'https://s1', token: 'TK' } })
    if (!first.ok) throw new Error('seed failed')
    // Edit label, leave server blank -> preserved.
    const preserved = saveChannel(root, {
      id: first.channel.id, type: 'gotify', enabled: true, label: 'renamed',
      fields: { server: '', token: '' },
    })
    expect(preserved.ok).toBe(true)
    expect(readChannels(root)[0]?.fields['server']).toBe('https://s1')
    expect(readChannels(root)[0]?.fields['token']).toBe('TK')
    // Replace: a non-blank server wins over the stored one.
    const replaced = saveChannel(root, {
      id: first.channel.id, type: 'gotify', enabled: true, label: 'renamed',
      fields: { server: 'https://s2', token: 'TK2' },
    })
    expect(replaced.ok).toBe(true)
    expect(readChannels(root)[0]?.fields['server']).toBe('https://s2')
    expect(readChannels(root)[0]?.fields['token']).toBe('TK2')
    // Clear: clearKeys forces the empty value through (allowed for a secret).
    const cleared = saveChannel(root, {
      id: first.channel.id, type: 'gotify', enabled: true, label: 'renamed',
      fields: { server: '', token: '' },
      clearKeys: { server: true, token: true },
    })
    expect(cleared.ok).toBe(true)
    expect(readChannels(root)[0]?.fields['server']).toBe('')
    expect(readChannels(root)[0]?.fields['token']).toBe('')
  })

  it('keeps the list response and the save response free of any secret endpoint value', () => {
    // The store only hands back normalized configs; the route layer maps them
    // through publicChannel, but this test pins the store's own read path: a
    // channel saved with a credential-bearing endpoint never comes back with it
    // when read through the public view used by the routes.
    const saved = saveChannel(root, {
      type: 'onebot', enabled: true,
      fields: { server: 'http://127.0.0.1:5700?access_token=SEC', target: '1' },
    })
    if (!saved.ok) throw new Error('seed failed')
    const publicList = readChannels(root).map(publicChannel)
    const publicSaved = publicChannel(saved.channel)
    for (const view of [...publicList, publicSaved]) {
      expect(view.fields['server']).toBeUndefined()
      expect(view.secretConfigured['server']).toBe(true)
      expect(JSON.stringify(view)).not.toContain('SEC')
    }
  })

  it('does not hide non-credential fields next to a secret endpoint (bark sound/group, telegram chatId)', () => {
    const bark = saveChannel(root, { type: 'bark', enabled: true, fields: { deviceKey: 'K', server: 'https://s', sound: 'ping', group: 'g' } })
    if (!bark.ok) throw new Error('seed failed')
    const barkPublic = publicChannel(bark.channel)
    expect(barkPublic.fields['server']).toBeUndefined()
    expect(barkPublic.fields['sound']).toBe('ping')
    expect(barkPublic.fields['group']).toBe('g')
    const tg = saveChannel(root, { type: 'telegram', enabled: true, fields: { botToken: 'B', chatId: '42', apiBase: 'https://s' } })
    if (!tg.ok) throw new Error('seed failed')
    const tgPublic = publicChannel(tg.channel)
    expect(tgPublic.fields['apiBase']).toBeUndefined()
    expect(tgPublic.fields['chatId']).toBe('42')
  })
})
