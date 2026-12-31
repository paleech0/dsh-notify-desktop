import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { AUMID_RESOLVE_LINES, MEDIA_SCRIPT_LINES, TOAST_SCRIPT_LINES, buildToastXml, hostToastTag, planToastAudio, scaledCacheName } from '../src/index.ts'

describe('host toast tag', () => {
  it('hashes a client tag into a deterministic, bounded, path-safe Windows tag', () => {
    const tag = hostToastTag('dsh-notify-test-1760000000000')
    expect(tag).toMatch(/^dsh-notify-[0-9a-f]{32}$/)
    expect(tag.length).toBeLessThanOrEqual(64)
    expect(hostToastTag('dsh-notify-test-1760000000000')).toBe(tag)
    expect(hostToastTag('dsh-notify-test-1760000000001')).not.toBe(tag)
    expect(tag).not.toContain('1760000000000')
    expect(hostToastTag('')).toBe('')
    expect(hostToastTag(undefined)).toBe('')
  })

  it('sets ToastNotification.Tag from the host environment before showing', () => {
    const script = TOAST_SCRIPT_LINES.join('; ')
    const create = script.indexOf('New-Object Windows.UI.Notifications.ToastNotification')
    const setTag = script.indexOf('$toast.Tag = $env:DSH_NOTIFY_TAG')
    const show = script.indexOf('CreateToastNotifier($aumid).Show($toast)')
    expect(setTag).toBeGreaterThan(create)
    expect(show).toBeGreaterThan(setTag)
    expect(script).toContain('if ($env:DSH_NOTIFY_TAG) { $toast.Tag = $env:DSH_NOTIFY_TAG }')
  })
})

describe('host toast volume plan', () => {
  it('leaves the default 50% plan unchanged for event and file sounds', () => {
    expect(planToastAudio({ event: 'ms-winsoundevent:Notification.Default', wav: undefined }, undefined))
      .toEqual({ event: 'ms-winsoundevent:Notification.Default', wav: undefined, gain: 1, resolveEvent: false })
    expect(planToastAudio({ event: '', wav: 'C:/sounds/a.wav' }, 50))
      .toEqual({ event: '', wav: 'C:/sounds/a.wav', gain: 1, resolveEvent: false })
  })

  it('routes non-default volumes through the host player', () => {
    expect(planToastAudio({ event: '', wav: 'C:/sounds/a.wav' }, 75))
      .toEqual({ event: '', wav: 'C:/sounds/a.wav', gain: 1.5, resolveEvent: false })
    expect(planToastAudio({ event: 'ms-winsoundevent:Notification.IM', wav: undefined }, 75))
      .toEqual({ event: '', wav: undefined, gain: 1.5, resolveEvent: true })
    expect(planToastAudio({ event: 'ms-winsoundevent:Notification.IM', wav: undefined }, 100))
      .toEqual({ event: '', wav: undefined, gain: 2, resolveEvent: true })
  })

  it('clamps the stored volume and turns 0% into a silent toast', () => {
    expect(planToastAudio({ event: 'ms-winsoundevent:Notification.Default', wav: undefined }, 0))
      .toEqual({ event: '', wav: undefined, gain: 0, resolveEvent: false })
    expect(planToastAudio({ event: '', wav: 'C:/sounds/a.wav' }, -10))
      .toEqual({ event: '', wav: undefined, gain: 0, resolveEvent: false })
    expect(planToastAudio({ event: '', wav: 'C:/sounds/a.wav' }, 500).gain).toBe(2)
    expect(planToastAudio({ event: '', wav: undefined }, 75))
      .toEqual({ event: '', wav: undefined, gain: 1.5, resolveEvent: false })
  })
})

describe('volume cache keys', () => {
  it('keeps one cached wav per source and volume, separate from the transcode cache', () => {
    const a = scaledCacheName('C:/sounds/a.wav', 75)
    expect(a).toMatch(/^[0-9a-f]{16}-gain75\.wav$/)
    expect(scaledCacheName('C:/sounds/a.wav', 75)).toBe(a)
    expect(scaledCacheName('C:/sounds/a.wav', 100)).not.toBe(a)
    expect(scaledCacheName('C:/sounds/a.wav', 100)).toMatch(/-gain100\.wav$/)
    expect(scaledCacheName('C:/sounds/a.wav', 500)).toMatch(/-gain100\.wav$/)
    expect(a).not.toMatch(/^[0-9a-f]{16}\.wav$/)
  })
})

describe('host toast identity resolution', () => {
  it('probes the candidate identities before showing the toast', () => {
    const script = TOAST_SCRIPT_LINES.join('; ')
    const probe = script.indexOf('$env:DSH_NOTIFY_AUMIDS')
    const show = script.indexOf('CreateToastNotifier($aumid).Show($toast)')
    expect(probe).toBeGreaterThanOrEqual(0)
    expect(show).toBeGreaterThan(probe)
  })

  it('verifies a complete registry registration before falling back to Setting', () => {
    const script = AUMID_RESOLVE_LINES.join('\n')
    const registry = script.indexOf('Test-Path -LiteralPath $key')
    const displayName = script.indexOf('Get-ItemProperty -LiteralPath $key -Name DisplayName')
    const iconUri = script.indexOf('Get-ItemProperty -LiteralPath $key -Name IconUri')
    const setting = script.indexOf('.Setting')
    expect(registry).toBeGreaterThanOrEqual(0)
    expect(displayName).toBeGreaterThan(registry)
    expect(iconUri).toBeGreaterThan(displayName)
    expect(setting).toBeGreaterThan(iconUri)
    // Both hives can hold a registration; neither is probed with wildcard paths.
    expect(script).toContain('@("HKCU:", "HKLM:")')
    // A built-in plugin id must not be chosen by the coarse Setting tier before
    // its registry entry is complete; the legacy fallback stays available.
    expect(script).toContain('$candidate -eq $env:DSH_NOTIFY_REGISTERED_ID')
  })

  it.skipIf(process.platform !== 'win32')('parses and falls back to the last candidate in Windows PowerShell', () => {
    const script = [
      '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
      ...AUMID_RESOLVE_LINES,
    ].join('; ')
    const result = spawnSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command', script,
    ], {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        DSH_NOTIFY_AUMIDS: 'dsh.notify.invalid.probe.id;another.invalid.probe.id',
        DSH_NOTIFY_REGISTERED_ID: 'paleech0.dsh-notify-desktop',
      },
    })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('DSH_NOTIFY_AUMID=another.invalid.probe.id')
  })

  it('transcodes into a .part file and only promotes a finished one', () => {
    const script = MEDIA_SCRIPT_LINES.join('; ')
    const write = script.indexOf('-acodec pcm_s16le -f wav $partial')
    const promote = script.indexOf('Move-Item -LiteralPath $partial')
    // A transcode killed by the eight-second cap must not become the cache.
    expect(write).toBeGreaterThanOrEqual(0)
    expect(promote).toBeGreaterThan(write)
    expect(script).not.toContain('-acodec pcm_s16le $cached')
    // ffmpeg picks the container from the extension, and ".wav.part" has none:
    // without "-f wav" every non-wav sound silently stops working (0.2.3 bug).
    expect(script).toContain('-f wav $partial')
  })

  it('builds an ordinary toast without a scenario or a button', () => {
    const xml = buildToastXml('任务完成', '正文', '<audio silent="true"/>')
    expect(xml).toContain('launch="dsh://open"')
    expect(xml).not.toContain('scenario=')
    expect(xml).not.toContain('<actions>')
  })

  it('uses the verified handler for ordinary and sticky bodies only', () => {
    for (const sticky of [undefined, { dismissLabel: '关闭' }]) {
      const xml = buildToastXml('test', '', '', sticky, true)
      expect(xml).toContain('activationType="protocol" launch="dsh-notify-desktop://activate"')
      if (sticky) expect(xml).toContain('activationType="system" arguments="dismiss"')
      expect(buildToastXml('test', '', '', sticky, false)).toContain('launch="dsh://open"')
    }
  })

  it('makes a sticky toast a reminder-scenario toast with a dismiss button', () => {
    const xml = buildToastXml('超时催办', '正文', '<audio silent="true"/>', { dismissLabel: '知道了' })
    // Measured: without scenario + a background/system action Windows shows an
    // ordinary five-second toast and silently drops the stickiness.
    expect(xml).toContain('scenario="reminder"')
    expect(xml).toContain('<action content="知道了"')
    expect(xml).toContain('activationType="system"')
    expect(xml).toContain('arguments="dismiss"')
  })

  it('escapes the title, the body and the button label', () => {
    const xml = buildToastXml('a<b>&"c"', 'x<y', '<audio silent="true"/>', { dismissLabel: 'a&b' })
    expect(xml).toContain('a&lt;b&gt;&amp;&quot;c&quot;')
    expect(xml).toContain('content="a&amp;b"')
  })

  it('keeps the identity list out of the script and never hard-codes one id', () => {
    const script = TOAST_SCRIPT_LINES.join('; ')
    expect(AUMID_RESOLVE_LINES.length).toBeGreaterThan(0)
    expect(script).not.toContain('electron.app.DeepSeek Harness')
    expect(script).not.toContain('com.deepseek.dsh')
  })
})
