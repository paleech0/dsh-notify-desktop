import { afterEach, describe, expect, it, vi } from 'vitest'
import { HOST_TOAST_ROUTE, REPORT_ROUTE, SOUND_ROUTE } from '../src/protocol.ts'
import { clearSoundCache, soundCacheInfo, appWindowFocused, notificationTag, pendingTag, playSoundOnly, reminderTag, previewToast, requestHostToast, shortScenarioKey, showToast, soundLibrary } from '../src/client/notifier.ts'
import { FOREGROUND_ROUTE } from '../src/protocol.ts'

/** What the fake platform saw. */
interface FakePlatform {
  titles: string[]
  options: NotificationOptions[]
  /** Fire the click handler the toast registered, if any. */
  click(index: number): void
}

/** Install a fake Notification constructor for one test. */
function installFake(permission: NotificationPermission = 'granted'): FakePlatform {
  const titles: string[] = []
  const options: NotificationOptions[] = []
  const handlers: Array<(() => void) | null> = []
  class Fake {
    static permission: NotificationPermission = permission
    static requestPermission = (): Promise<NotificationPermission> => Promise.resolve(permission)
    onclick: (() => void) | null = null
    constructor(title: string, settings?: NotificationOptions) {
      titles.push(title)
      options.push(settings ?? {})
      handlers.push(null)
      const index = titles.length - 1
      Object.defineProperty(this, 'onclick', {
        get: () => handlers[index] ?? null,
        set: (value: (() => void) | null) => {
          handlers[index] = value
        },
      })
    }
  }
  ;(globalThis as { Notification?: unknown }).Notification = Fake
  // Renderer tests are the host-unreachable fallback; leave no real fetch around.
  ;(globalThis as { fetch?: unknown }).fetch = undefined
  return {
    titles,
    options,
    click(index) {
      handlers[index]?.()
    },
  }
}

const originalFetch = globalThis.fetch

afterEach(() => {
  delete (globalThis as { Notification?: unknown }).Notification
  delete (globalThis as { document?: unknown }).document
  ;(globalThis as { fetch?: unknown }).fetch = originalFetch
})

describe('sound cache transport', () => {
  it('uses the route for the selected cache for both reads and clears', async () => {
    const calls: string[] = []
    globalThis.fetch = async (url, init) => {
      calls.push((init?.method ?? 'GET') + ' ' + String(url))
      return Response.json({ kind: String(url).endsWith('/volume-cache') ? 'volume' : 'transcode', files: 1, removed: 1, bytes: 5 })
    }
    for (const kind of ['volume', 'transcode'] as const) {
      expect(await soundCacheInfo(kind)).toMatchObject({ files: 1, bytes: 5 })
      expect(await clearSoundCache(kind)).toEqual({ files: 1, bytes: 5 })
    }
    expect(calls).toEqual([
      'GET /dsh-notify/volume-cache', 'POST /dsh-notify/volume-cache',
      'GET /dsh-notify/sound-cache', 'POST /dsh-notify/sound-cache',
    ])
  })

  it('does not enable clearing from the combined totals of an older host', async () => {
    globalThis.fetch = async () => Response.json({ files: 3, bytes: 42 })
    expect(await soundCacheInfo('transcode')).toBeNull()
  })
})

describe('toast rendering', () => {
  it('keeps titles, tags and sound names in delivery only, including the renderer fallback', () => {
    const platform = installFake()
    const reports: string[] = []
    const logs = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      const request = { title: 'private-title', body: 'private-body', tag: 'private-tag', sound: 'custom:private-sound.wav' as const, onClick: () => {} }
      globalThis.fetch = async (url, init) => {
        if (url === REPORT_ROUTE) reports.push(String(init?.body))
        return new Response(null, { status: 204 })
      }
      showToast(request)
      previewToast(request)
      globalThis.fetch = undefined as never
      showToast(request)
      platform.click(0)
      expect(platform.titles).toEqual(['private-title'])
      expect(reports.length).toBeGreaterThanOrEqual(2)
      expect(JSON.stringify([reports, logs.mock.calls])).not.toContain('private-')
    } finally {
      logs.mockRestore()
    }
  })

  it('maps all nine scenarios to their short titles', () => {
    expect(shortScenarioKey('completed')).toBe('notify.shortCompleted')
    expect(shortScenarioKey('error')).toBe('notify.shortError')
    expect(shortScenarioKey('aborted')).toBe('notify.shortAborted')
    expect(shortScenarioKey('blocked')).toBe('notify.shortBlocked')
    expect(shortScenarioKey('max-tokens')).toBe('notify.shortMaxTokens')
    expect(shortScenarioKey('approval')).toBe('notify.shortApproval')
    expect(shortScenarioKey('question')).toBe('notify.shortQuestion')
    expect(shortScenarioKey('plan-review')).toBe('notify.shortPlanReview')
    expect(shortScenarioKey('reminder')).toBe('notify.shortReminder')
  })

  it.each(['missing', 'throws', 'rejected', 'ok'])('dispatches a preview once with fetch %s', async mode => {
    const platform = installFake()
    let attempts = 0
    let clicks = 0
    if (mode !== 'missing') {
      globalThis.fetch = url => {
        if (url === HOST_TOAST_ROUTE) {
          attempts++
          if (mode === 'throws') throw new Error('sync failure')
          if (mode === 'rejected') return Promise.reject(new Error('unknown delivery'))
        }
        return Promise.resolve(new Response(null, { status: 204 }))
      }
    }
    expect(previewToast({ title: 'test', body: 'body', tag: 'p', sound: 'silent', onClick: () => { clicks++ } })).toBe(true)
    await Promise.resolve()
    expect(attempts).toBe(mode === 'missing' ? 0 : 1)
    const fallback = mode === 'missing' || mode === 'throws'
    expect(platform.titles).toEqual(fallback ? ['test'] : [])
    if (fallback) platform.click(0)
    expect(clicks).toBe(fallback ? 1 : 0)
  })

  it('keeps tags unique per turn, per request, and per reminder', () => {
    expect(notificationTag('s', 1)).not.toBe(notificationTag('s', 2))
    expect(pendingTag('s', 'r1')).not.toBe(pendingTag('s', 'r2'))
    expect(reminderTag('s', 'r1')).not.toBe(pendingTag('s', 'r1'))
  })

  it('silences the system sound only when the sound switch is off', () => {
    const platform = installFake()
    expect(showToast({ title: 't', body: 'b', tag: 'g', sound: 'default', onClick: () => {} })).toBe(true)
    expect(showToast({ title: 't', body: 'b', tag: 'g2', sound: 'silent', onClick: () => {} })).toBe(true)
    expect(platform.options[0]?.silent).toBe(false)
    expect(platform.options[1]?.silent).toBe(true)
  })

  it('carries title, body and tag onto the toast', () => {
    const platform = installFake()
    showToast({ title: 'DSH 完成', body: 'hello', tag: 'tag-1', sound: 'default', onClick: () => {} })
    expect(platform.titles).toEqual(['DSH 完成'])
    expect(platform.options[0]?.body).toBe('hello')
    expect(platform.options[0]?.tag).toBe('tag-1')
  })

  it('forwards the tag to the host so a fresh test toast gets a fresh Windows tag', async () => {
    const calls: Array<{ url: string; body: string }> = []
    const original = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = ((url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? '') })
      return Promise.resolve(new Response(null, { status: 204 }))
    }) as typeof fetch
    try {
      expect(requestHostToast({
        title: '测试通知',
        body: '正文',
        tag: 'dsh-notify-test-123',
        sound: 'system:default',
        onClick: () => {},
      })).toBe(true)
      await Promise.resolve()
      expect(calls).toHaveLength(1)
      const payload = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>
      expect(payload['tag']).toBe('dsh-notify-test-123')
      expect(payload['title']).toBe('测试通知')
      expect(payload['sound']).toBe('system:default')
      expect(payload['volume']).toBe(50)
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = original
    }
  })


  it('uses the host toast channel for an allowed notification while the renderer is focused', async () => {
    // Regression: a background session completing while DSH is in the foreground was
    // routed to `new Notification()`, which reports creation but never raises a
    // Windows toast in DSH desktop 0.3.0-rc.2. The host channel works while focused.
    const calls: Array<{ url: string; body: string }> = []
    installFake()
    ;(globalThis as { document?: unknown }).document = { hasFocus: () => true }
    ;(globalThis as { fetch?: unknown }).fetch = ((url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? '') })
      return Promise.resolve(new Response(null, { status: 204 }))
    }) as typeof fetch
    expect(showToast({ title: '后台完成', body: '正文', tag: 'dsh-notify-s1-t2', sound: 'system:default', onClick: () => {} })).toBe(true)
    await Promise.resolve()
    const hostCalls = calls.filter(call => call.url === HOST_TOAST_ROUTE)
    expect(hostCalls).toHaveLength(1)
    expect(JSON.parse(hostCalls[0]?.body ?? '{}')).toMatchObject({ title: '后台完成', body: '正文', tag: 'dsh-notify-s1-t2' })
  })

  it('routes the click to the caller', () => {
    const platform = installFake()
    let clicks = 0
    showToast({ title: 't', body: 'b', tag: 'g', sound: 'default', onClick: () => { clicks += 1 } })
    expect(clicks).toBe(0)
    platform.click(0)
    expect(clicks).toBe(1)
  })

  it('still attempts the toast when the permission string is not granted', () => {
    // Electron reports 'default' for a freshly started app; gating on the
    // string silently swallowed the first toast of every run, so the plugin
    // constructs anyway and lets onshow/onerror answer.
    const platform = installFake('denied')
    expect(showToast({ title: 't', body: 'b', tag: 'g', sound: 'default', onClick: () => {} })).toBe(true)
    expect(platform.titles).toHaveLength(1)
  })

  it('falls back to the renderer when the host is unavailable and never throws without a platform', () => {
    delete (globalThis as { Notification?: unknown }).Notification
    ;(globalThis as { fetch?: unknown }).fetch = undefined
    expect(showToast({ title: 't', body: 'b', tag: 'g', sound: 'default', onClick: () => {} })).toBe(false)
  })
})

describe('sound-only playback', () => {
  it('reports failure when there is no fetch at all', () => {
    const original = (globalThis as { fetch?: unknown }).fetch
    ;(globalThis as { fetch?: unknown }).fetch = undefined
    try {
      expect(playSoundOnly('file:ding')).toBe(false)
    } finally {
      ;(globalThis as { fetch?: unknown }).fetch = original
    }
  })

  it('posts the sound id and volume to the sound-only route', async () => {
    const calls: Array<{ url: string; body: string }> = []
    ;(globalThis as { fetch?: unknown }).fetch = ((url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? '') })
      return Promise.resolve(new Response(null, { status: 204 }))
    }) as typeof fetch
    try {
      expect(playSoundOnly('file:ding')).toBe(true)
      expect(playSoundOnly('file:chimes', 80)).toBe(true)
      expect(playSoundOnly('file:tada', 500)).toBe(true)
      await Promise.resolve()
      expect(calls).toHaveLength(3)
      expect(calls[0]?.url).toBe(SOUND_ROUTE)
      expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ sound: 'file:ding', volume: 50 })
      expect(JSON.parse(calls[1]?.body ?? '{}')).toEqual({ sound: 'file:chimes', volume: 80 })
      expect(JSON.parse(calls[2]?.body ?? '{}')).toEqual({ sound: 'file:tada', volume: 100 })
    } finally {
      delete (globalThis as { fetch?: unknown }).fetch
    }
  })

  it('forwards a per-situation volume with a host toast request', async () => {
    const calls: Array<{ url: string; body: string }> = []
    ;(globalThis as { fetch?: unknown }).fetch = ((url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? '') })
      return Promise.resolve(new Response(null, { status: 204 }))
    }) as typeof fetch
    try {
      expect(requestHostToast({ title: 't', body: 'b', tag: 'g', sound: 'file:ding', volume: 75, onClick: () => {} })).toBe(true)
      await Promise.resolve()
      expect(calls[0]?.url).toBe(HOST_TOAST_ROUTE)
      expect(JSON.parse(calls[0]?.body ?? '{}')).toMatchObject({ sound: 'file:ding', volume: 75 })
    } finally {
      delete (globalThis as { fetch?: unknown }).fetch
    }
  })
})

describe('sound library', () => {
  it('treats only an explicit false as a missing ffmpeg', async () => {
    const answer = (payload: unknown): void => {
      ;(globalThis as { fetch?: unknown }).fetch = (() => Promise.resolve(
        new Response(JSON.stringify(payload), { status: 200 }),
      )) as typeof fetch
    }
    try {
      answer({ author: [], custom: [], ffmpeg: false })
      expect((await soundLibrary()).ffmpeg).toBe(false)
      // An older host does not send the field: no warning for what it cannot know.
      answer({ author: [], custom: [] })
      expect((await soundLibrary()).ffmpeg).toBe(true)
      answer({ author: [], custom: [], ffmpeg: true })
      expect((await soundLibrary()).ffmpeg).toBe(true)
    } finally {
      delete (globalThis as { fetch?: unknown }).fetch
    }
  })
})

describe('foreground probe', () => {
  it('asks for a cached answer by default and a fresh one when told to', async () => {
    const urls: string[] = []
    ;(globalThis as { fetch?: unknown }).fetch = ((url: string | URL) => {
      urls.push(String(url))
      return Promise.resolve(new Response(JSON.stringify({ focused: true }), { status: 200 }))
    }) as typeof fetch
    try {
      expect(await appWindowFocused()).toBe(true)
      expect(await appWindowFocused(true)).toBe(true)
      expect(urls).toEqual([FOREGROUND_ROUTE, FOREGROUND_ROUTE + '?fresh=1'])
    } finally {
      delete (globalThis as { fetch?: unknown }).fetch
    }
  })
})