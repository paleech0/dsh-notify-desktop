import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  APP_USER_MODEL_ID_KEY_PREFIX,
  IDENTITY_DISPLAY_NAME,
  REG_EXE,
  ensureToastIdentity,
  identityAddArgs,
  identityKeyPath,
  identityValueWrites,
  installedIdentityIcon,
  parseRegQuery,
  type IdentityDeps,
  type IdentityState,
  type IdentityValues,
} from '../src/identity.ts'

const PLUGIN_ID = 'paleech0.dsh-notify-desktop'
const KEY = identityKeyPath(PLUGIN_ID)
const ICON = join('C:\\DSH app', 'resources', 'icon.png')

/** One spawn call the fake recorded, so tests can pin argv shapes. */
interface FakeSpawnCall {
  file: string
  args: string[]
}

/** What one fake reg.exe child answers. */
interface SpawnAnswer {
  /** Bytes written to stdout before close (ignored for error/hang). */
  out?: string
  /** Exit code: 0 ok, 1 missing key, anything else failure. */
  code?: number | null
  /** Emit an 'error' event instead of closing. */
  error?: Error
  /** Never close on its own (timeout/abort gets exercised). */
  hang?: boolean
}

interface FakeChild extends EventEmitter {
  stdout: EventEmitter & { resume: () => void }
  stderr: EventEmitter & { resume: () => void }
  kill: () => boolean
  killed: boolean
}

/**
 * A spawn stand-in: every child consumes the next canned answer (the last one
 * repeats) and records its argv. Hung children are tracked so a test can check
 * that timeout/abort killed them.
 */
function fakeSpawn(answers: SpawnAnswer[], calls: FakeSpawnCall[], children: FakeChild[] = []): IdentityDeps['spawn'] {
  let index = 0
  const spawnFn = ((file: string, args: string[]) => {
    calls.push({ file, args })
    const answer = answers[Math.min(index, answers.length - 1)] ?? { out: '', code: 0 }
    index += 1
    const stdout = Object.assign(new EventEmitter(), { resume: () => {} })
    const stderr = Object.assign(new EventEmitter(), { resume: () => {} })
    const child = Object.assign(new EventEmitter(), {
      stdout,
      stderr,
      killed: false,
      kill: () => {
        child.killed = true
        return true
      },
    }) as FakeChild
    children.push(child)
    if (!answer.hang) {
      setImmediate(() => {
        if (answer.error !== undefined) {
          child.emit('error', answer.error)
          return
        }
        if (answer.out !== undefined && answer.out !== '') stdout.emit('data', Buffer.from(answer.out, 'utf8'))
        child.emit('close', answer.code ?? 0)
      })
    }
    return child
  }) as unknown as IdentityDeps['spawn']
  return spawnFn
}

interface RunOptions {
  iconPath?: string | undefined
  timeoutMs?: number
  fileExists?: (path: string) => boolean
  platform?: NodeJS.Platform
  signal?: AbortSignal
  spawn?: IdentityDeps['spawn']
}

async function run(answers: SpawnAnswer[], options: RunOptions = {}): Promise<{
  calls: FakeSpawnCall[]
  notes: string[]
  state: IdentityState | undefined
  children: FakeChild[]
}> {
  const calls: FakeSpawnCall[] = []
  const notes: string[] = []
  const children: FakeChild[] = []
  let state: IdentityState | undefined
  const iconPath = 'iconPath' in options ? options.iconPath : ICON
  await ensureToastIdentity({
    identityId: PLUGIN_ID,
    iconPath,
    note: line => notes.push(line),
    onState: reported => { state = reported },
    spawn: options.spawn ?? fakeSpawn(answers, calls, children),
    platform: options.platform ?? 'win32',
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.fileExists !== undefined ? { fileExists: options.fileExists } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  })
  return { calls, notes, state, children }
}

const QUERY_ABSENT: SpawnAnswer = { out: '', code: 1 }

function regOutput(displayName?: string, iconUri?: string): string {
  const lines = ['', 'HKEY_CURRENT_USER\\SOFTWARE\\Classes\\AppUserModelId\\' + PLUGIN_ID]
  if (displayName !== undefined) lines.push('    DisplayName    REG_SZ    ' + displayName)
  if (iconUri !== undefined) lines.push('    IconUri    REG_SZ    ' + iconUri)
  return lines.join('\r\n') + '\r\n'
}

describe('identity constants and paths', () => {
  it('uses the plugin-owned AppUserModelId, never DSH own ids', () => {
    expect(REG_EXE).toMatch(/reg\.exe$/)
    expect(KEY).toBe(APP_USER_MODEL_ID_KEY_PREFIX + PLUGIN_ID)
    expect(KEY).toContain('AppUserModelId')
    expect(PLUGIN_ID).not.toBe('com.deepseek.dsh')
    expect(PLUGIN_ID).not.toBe('electron.app.DeepSeek Harness')
  })

  it('resolves the installed app icon without shipping a copied asset', () => {
    const installed = join('C:\\DSH app', 'resources', 'icon.png')
    expect(installedIdentityIcon('C:\\DSH app\\DeepSeek Harness.exe', path => path === installed)).toBe(installed)
    expect(installedIdentityIcon('C:\\DSH app\\DeepSeek Harness.exe', () => false)).toBeUndefined()
    expect(installedIdentityIcon('', () => true)).toBeUndefined()
  })
})

describe('reg query parsing', () => {
  it('reads both values from a populated entry', () => {
    const out = regOutput(IDENTITY_DISPLAY_NAME, 'C:\\Users\\me\\AppData\\Local\\Programs\\DSH\\resources\\icon.png')
    expect(parseRegQuery(out)).toEqual({
      displayName: IDENTITY_DISPLAY_NAME,
      iconUri: 'C:\\Users\\me\\AppData\\Local\\Programs\\DSH\\resources\\icon.png',
    })
  })

  it('answers empty for an absent or empty entry', () => {
    expect(parseRegQuery('')).toEqual({})
    expect(parseRegQuery('ERROR: The system was unable to find the specified registry key or value.')).toEqual({})
    expect(parseRegQuery('    DisplayName    REG_SZ    \r\n    IconUri    REG_SZ    \r\n')).toEqual({})
  })

  it('reads a partial entry and REG_EXPAND_SZ data', () => {
    expect(parseRegQuery('    IconUri    REG_SZ    C:\\icon.png\r\n')).toEqual({ iconUri: 'C:\\icon.png' })
    expect(parseRegQuery('    DisplayName    REG_EXPAND_SZ    DeepSeek Harness\r\n')).toEqual({
      displayName: 'DeepSeek Harness',
    })
  })
})

describe('identity value writes', () => {
  it('adds missing values in IconUri-then-DisplayName order', () => {
    expect(identityValueWrites({}, IDENTITY_DISPLAY_NAME, ICON, () => true)).toEqual([
      { name: 'IconUri', data: ICON },
      { name: 'DisplayName', data: IDENTITY_DISPLAY_NAME },
    ])
  })

  it('never overwrites an existing usable display name or icon', () => {
    const current: IdentityValues = {
      displayName: 'My custom DSH name',
      iconUri: 'C:\\custom\\icon.png',
    }
    expect(identityValueWrites(current, IDENTITY_DISPLAY_NAME, ICON, path => path === 'C:\\custom\\icon.png')).toEqual([])
  })

  it('adds DisplayName alone when the installed icon asset is absent', () => {
    expect(identityValueWrites({}, IDENTITY_DISPLAY_NAME, undefined, () => true)).toEqual([
      { name: 'DisplayName', data: IDENTITY_DISPLAY_NAME },
    ])
    expect(identityValueWrites({ iconUri: 'C:\\other.png' }, IDENTITY_DISPLAY_NAME, undefined, () => true)).toEqual([
      { name: 'DisplayName', data: IDENTITY_DISPLAY_NAME },
    ])
  })

  it('repairs a missing IconUri or one whose file no longer exists', () => {
    expect(identityValueWrites({ displayName: IDENTITY_DISPLAY_NAME }, IDENTITY_DISPLAY_NAME, ICON, () => true)).toEqual([
      { name: 'IconUri', data: ICON },
    ])
    expect(
      identityValueWrites(
        { displayName: IDENTITY_DISPLAY_NAME, iconUri: 'C:\\moved\\icon.png' },
        IDENTITY_DISPLAY_NAME,
        ICON,
        path => path === ICON,
      ),
    ).toEqual([{ name: 'IconUri', data: ICON }])
  })

  it('does not duplicate the same icon path with different case', () => {
    expect(
      identityValueWrites(
        { displayName: IDENTITY_DISPLAY_NAME, iconUri: ICON.toUpperCase() },
        IDENTITY_DISPLAY_NAME,
        ICON,
        () => true,
      ),
    ).toEqual([])
  })

  it('builds a static argv array for reg.exe', () => {
    expect(identityAddArgs(KEY, { name: 'DisplayName', data: 'DeepSeek Harness' })).toEqual([
      'add', KEY, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', 'DeepSeek Harness', '/f',
    ])
  })
})

describe('ensureToastIdentity', () => {
  it('queries, fills a missing plugin key, and verifies by reading it back', async () => {
    const { calls, notes, state } = await run([
      QUERY_ABSENT,
      { code: 0 },
      { code: 0 },
      { out: regOutput(IDENTITY_DISPLAY_NAME, ICON), code: 0 },
    ])
    expect(calls[0]).toEqual({ file: REG_EXE, args: ['query', KEY] })
    expect(calls[1]?.args).toEqual(['add', KEY, '/v', 'IconUri', '/t', 'REG_SZ', '/d', ICON, '/f'])
    expect(calls[2]?.args).toEqual(['add', KEY, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', 'DeepSeek Harness', '/f'])
    expect(calls[3]?.args).toEqual(['query', KEY])
    expect(state).toMatchObject({
      id: PLUGIN_ID,
      displayName: IDENTITY_DISPLAY_NAME,
      icon: 'present',
      writes: ['IconUri', 'DisplayName'],
      registered: true,
    })
    expect(notes.join('\n')).toContain('identity registered')
    expect(notes.join('\n')).not.toContain(ICON)
    expect(notes.join('\n')).not.toContain('DSH app')
  })

  it('writes DisplayName alone when the installed app icon is absent', async () => {
    const { calls, notes, state } = await run([
      QUERY_ABSENT,
      { code: 0 },
      { out: regOutput(IDENTITY_DISPLAY_NAME), code: 0 },
    ], { iconPath: undefined })
    expect(calls.map(call => call.args[0])).toEqual(['query', 'add', 'query'])
    expect(calls[1]?.args).toContain('DisplayName')
    expect(calls[1]?.args).not.toContain('IconUri')
    expect(state?.writes).toEqual(['DisplayName'])
    expect(state?.icon).toBe('absent')
    expect(state?.registered).toBe(true)
    expect(notes.join('\n')).toContain('icon=absent')
  })

  it('writes nothing when the existing entry already resolves to a usable name and icon', async () => {
    const { calls, notes, state } = await run([
      { out: regOutput('Custom name', 'C:\\custom\\icon.png'), code: 0 },
    ], { fileExists: path => path === 'C:\\custom\\icon.png' })
    expect(calls).toHaveLength(1)
    expect(state?.writes).toEqual([])
    expect(state?.registered).toBe(true)
    expect(notes.join('\n')).toContain('identity current')
  })

  it('repairs only a broken IconUri and preserves an existing custom display name', async () => {
    const { calls, state } = await run([
      { out: regOutput('Custom name', 'C:\\gone\\icon.png'), code: 0 },
      { code: 0 },
      { out: regOutput('Custom name', ICON), code: 0 },
    ], { fileExists: path => path === ICON })
    expect(calls[1]?.args).toEqual(['add', KEY, '/v', 'IconUri', '/t', 'REG_SZ', '/d', ICON, '/f'])
    expect(state?.writes).toEqual(['IconUri'])
    expect(state?.registered).toBe(true)
  })

  it('reports failure when the write-back read does not verify', async () => {
    const { state } = await run([
      QUERY_ABSENT,
      { code: 0 },
      { code: 0 },
      { out: regOutput(IDENTITY_DISPLAY_NAME), code: 0 },
    ])
    expect(state?.registered).toBe(false)
    expect(state?.writes).toEqual(['IconUri', 'DisplayName'])
    expect(state?.error).toBe('identity verification failed')
  })

  it('stops at the first failed write and reports which value failed', async () => {
    const { calls, notes, state } = await run([
      QUERY_ABSENT,
      { code: 1 },
    ])
    expect(calls).toHaveLength(2)
    expect(state?.registered).toBe(false)
    expect(state?.writes).toEqual([])
    expect(state?.error).toContain('reg add IconUri failed')
    expect(notes.join('\n')).toContain('identity failed')
  })

  it('removes raw process errors from both identity diagnostics', async () => {
    const { notes, state } = await run([{ error: new Error('private-path') }])
    expect(state?.registered).toBe(false)
    expect(JSON.stringify({ notes, state })).not.toContain('private-path')
  })

  it('treats a query spawn error as an error, not as a missing key (no writes)', async () => {
    const { calls, state } = await run([{ error: new Error('reg.exe missing') }])
    expect(calls).toHaveLength(1)
    expect(calls[0]?.args[0]).toBe('query')
    expect(state?.registered).toBe(false)
    expect(state?.error).toContain('reg query failed')
  })

  it('treats an unexpected reg query exit code as an error and does not overwrite', async () => {
    const { calls, state } = await run([{ out: '', code: 5 }])
    expect(calls).toHaveLength(1)
    expect(state?.registered).toBe(false)
    expect(state?.error).toContain('exit 5')
  })

  it('kills a hung query child at the timeout and reports failure', async () => {
    const { calls, children, state } = await run([{ hang: true }], { timeoutMs: 25 })
    expect(calls).toHaveLength(1)
    expect(children).toHaveLength(1)
    expect(state?.registered).toBe(false)
    expect(state?.error).toContain('timed out')
    expect(children[0]?.killed).toBe(true)
  })

  it('aborts an in-flight query and resolves as aborted when disposed', async () => {
    const controller = new AbortController()
    const pending = run([{ hang: true }], { signal: controller.signal, timeoutMs: 5000 })
    setTimeout(() => controller.abort(), 5)
    const { state, calls, children } = await pending
    expect(calls).toHaveLength(1)
    expect(state?.registered).toBe(false)
    expect(state?.error).toContain('aborted')
    expect(children[0]?.killed).toBe(true)
  })

  it('does nothing on non-Windows platforms', async () => {
    const { calls, notes, state } = await run([], { platform: 'linux' })
    expect(calls).toHaveLength(0)
    expect(notes).toHaveLength(0)
    expect(state).toBeUndefined()
  })
})
