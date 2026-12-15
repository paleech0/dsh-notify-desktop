/**
 * Toast identity registration for the plugin-owned AppUserModelID.
 *
 * Windows shows an application's name and icon on a toast only when it can
 * resolve the toast's AppUserModelID (AUMID). A Start-menu shortcut can carry
 * that id, or the per-user table under
 * `HKCU\SOFTWARE\Classes\AppUserModelId\<id>` can register `DisplayName` and
 * `IconUri`. The desktop app's shortcut identity changed between DSH releases
 * (legacy Electron id vs manifest id), so relying on a probe alone can pick an
 * id Windows reports as Enabled even though it resolves to no name or icon.
 *
 * Adapted from PR #3 by Jimzjy. The original registered DSH's own manifest id
 * in HKCU. This version registers a plugin-owned id instead (no collision with
 * DSH or another install), never overwrites an existing usable value, uses the
 * icon shipped inside the installed DSH app rather than a copied binary asset,
 * bounds every reg.exe child with a timeout/abort signal, and verifies writes
 * by reading them back. Nothing here can fail the plugin: a refused write only
 * falls back to the existing shortcut-based toast identity.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The registry tool, fixed to System32 so PATH cannot redirect it. */
export const REG_EXE = 'C:\\Windows\\System32\\reg.exe'

/** The per-user toast identity table. */
export const APP_USER_MODEL_ID_KEY_PREFIX = 'HKCU\\SOFTWARE\\Classes\\AppUserModelId\\'

/** The name Windows shows on our toasts. */
export const IDENTITY_DISPLAY_NAME = 'DeepSeek Harness'

/** Bounded lifetime of one reg.exe query/add child. */
export const IDENTITY_TIMEOUT_MS = 4000

/**
 * Full reg.exe key path for one AppUserModelID.
 * @param id - the AUMID to read or register.
 * @returns the per-user registry path reg.exe accepts.
 */
export function identityKeyPath(id: string): string {
  return APP_USER_MODEL_ID_KEY_PREFIX + id
}

/**
 * Locate the DSH desktop app's own icon inside its installation directory.
 *
 * Only the path is stored in the registry; the image is never copied into the
 * plugin package. The caller's process is the DSH desktop executable, so its
 * `resources/icon.png` is the official 1024x1024 asset shipped in the app.
 * @param executablePath - the host executable; `process.execPath` at runtime.
 * @param fileExists - injectable existence check for tests.
 * @returns the absolute icon path, or undefined when that resource is absent.
 */
export function installedIdentityIcon(
  executablePath: string = process.execPath,
  fileExists: (path: string) => boolean = existsSync,
): string | undefined {
  if (executablePath === '') return undefined
  const candidate = join(dirname(executablePath), 'resources', 'icon.png')
  return fileExists(candidate) ? candidate : undefined
}

/** The identity values read from one registry entry. */
export interface IdentityValues {
  /** The value of `DisplayName`, when present and non-empty. */
  displayName?: string
  /** The value of `IconUri`, when present and non-empty. */
  iconUri?: string
}

/** One registry value the identity entry is missing or needs repaired. */
export interface IdentityWrite {
  /** The registry value name (`DisplayName` or `IconUri`). */
  name: 'DisplayName' | 'IconUri'
  /** The full data to write. */
  data: string
}

function cleanValue(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Parse one `reg query` answer.
 *
 * Both REG_SZ and REG_EXPAND_SZ are recognized as existing values. Empty data
 * is treated as missing. Only the named values are read; unknown values in the
 * key are ignored and never rewritten.
 * @param stdout - everything the query child wrote.
 * @returns the values the entry carries (empty when the key is absent).
 */
export function parseRegQuery(stdout: string): IdentityValues {
  const displayName = cleanValue(/^[ \t]*DisplayName[ \t]+REG_(?:EXPAND_)?SZ[ \t]+(.*)$/im.exec(stdout)?.[1])
  const iconUri = cleanValue(/^[ \t]*IconUri[ \t]+REG_(?:EXPAND_)?SZ[ \t]+(.*)$/im.exec(stdout)?.[1])
  return {
    ...(displayName !== undefined ? { displayName } : {}),
    ...(iconUri !== undefined ? { iconUri } : {}),
  }
}

function unquote(value: string): string {
  const trimmed = value.trim()
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1)
    : trimmed
}

function samePath(left: string, right: string): boolean {
  return unquote(left).toLowerCase() === unquote(right).toLowerCase()
}

/**
 * Decide which values need writing, without overwriting usable external ones.
 *
 * `DisplayName` is only added when missing or empty. `IconUri` is only added
 * when missing, or replaced when it points at a file that no longer exists and
 * differs from the installed icon we can prove is present. Existing valid
 * values from DSH, an installer or the user are left untouched.
 *
 * IconUri is written before DisplayName: the probe requires both fields, so a
 * partially written entry is never selected as a registered identity.
 * @param current - what the entry carries now.
 * @param displayName - the display name the toast should show.
 * @param iconPath - the installed app icon, or undefined when absent.
 * @param fileExists - injectable existence check for tests.
 * @returns the missing or broken values, in write order.
 */
export function identityValueWrites(
  current: IdentityValues,
  displayName: string,
  iconPath: string | undefined,
  fileExists: (path: string) => boolean = existsSync,
): IdentityWrite[] {
  const writes: IdentityWrite[] = []
  if (iconPath !== undefined) {
    const existing = cleanValue(current.iconUri)
    if (existing === undefined) {
      writes.push({ name: 'IconUri', data: iconPath })
    } else {
      const existingPath = unquote(existing)
      if (!samePath(existingPath, iconPath) && !fileExists(existingPath)) {
        writes.push({ name: 'IconUri', data: iconPath })
      }
    }
  }
  if (cleanValue(current.displayName) === undefined) {
    writes.push({ name: 'DisplayName', data: displayName })
  }
  return writes
}

/**
 * reg.exe argv that writes one value, creating the key when absent.
 * @param keyPath - the full registry key path.
 * @param write - the value to write.
 * @returns a static argv array; the data travels as one argument, never through a shell.
 */
export function identityAddArgs(keyPath: string, write: IdentityWrite): string[] {
  return ['add', keyPath, '/v', write.name, '/t', 'REG_SZ', '/d', write.data, '/f']
}

/** What this boot's identity pass did, for the diagnostics route. */
export interface IdentityState {
  /** The AUMID this pass ensured. */
  id: string
  /** The display name the toast should show. */
  displayName: string
  /** Whether the installed app icon was available for IconUri. */
  icon: 'present' | 'absent'
  /** The value names this pass actually wrote (empty = already current). */
  writes: string[]
  /** Whether the identity entry was read/verified successfully. */
  registered: boolean
  /** A short failure description, when the pass did not complete. */
  error?: string
}

/** Injected collaborators of {@link ensureToastIdentity}, for tests. */
export interface IdentityDeps {
  /** The plugin-owned AppUserModelID to register. */
  identityId: string
  /** The installed app icon path, or undefined when the resource is absent. */
  iconPath: string | undefined
  /** One diagnostics-ring line. */
  note: (line: string) => void
  /** Receives the final state, on success and on failure. */
  onState: (state: IdentityState) => void
  /** The spawn used for every reg.exe child. */
  spawn: typeof spawn
  /** Optional bounded timeout per child (defaults to IDENTITY_TIMEOUT_MS). */
  timeoutMs?: number
  /** Optional platform override for tests. */
  platform?: NodeJS.Platform
  /** Optional file existence check for tests. */
  fileExists?: (path: string) => boolean
  /** Aborted when the plugin is disposed; kills any in-flight reg.exe child. */
  signal?: AbortSignal
}

interface RegResult {
  status: 'ok' | 'missing' | 'failed'
  stdout: string
  error?: string
}

function decodeRegOutput(bytes: Buffer): string {
  if (bytes.length === 0) return ''
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // reg.exe on non-UTF-8 Windows uses the OEM code page; Chinese Windows uses GBK.
  }
  try {
    return new TextDecoder('gbk').decode(bytes)
  } catch {
    return bytes.toString('latin1')
  }
}

/**
 * Run one reg.exe child with a deadline and optional cancellation.
 * Exit code 0 is `ok`, exit code 1 is `missing` (reg query's absent key), any
 * other outcome is `failed`. stdout is raw bytes decoded only after close.
 */
function runReg(
  args: readonly string[],
  spawnFn: typeof spawn,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<RegResult> {
  return new Promise(resolve => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let child: ChildProcess | undefined
    const buffers: Buffer[] = []
    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const settle = (result: RegResult): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(result)
    }
    const onAbort = (): void => {
      try { child?.kill() } catch { /* already gone */ }
      settle({ status: 'failed', stdout: '', error: 'aborted' })
    }
    if (signal?.aborted === true) {
      settle({ status: 'failed', stdout: '', error: 'aborted' })
      return
    }
    try {
      child = spawnFn(REG_EXE, [...args], { windowsHide: true })
    } catch (error) {
      settle({ status: 'failed', stdout: '', error: 'spawn failed: ' + String(error) })
      return
    }
    timer = setTimeout(() => {
      try { child?.kill() } catch { /* already gone */ }
      settle({ status: 'failed', stdout: '', error: 'timed out' })
    }, timeoutMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout?.on('data', (chunk: Buffer | string) => {
      buffers.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
    })
    child.stderr?.resume()
    child.on('error', error => {
      settle({ status: 'failed', stdout: '', error: 'spawn failed: ' + String(error) })
    })
    child.on('close', (code: number | null) => {
      const stdout = decodeRegOutput(Buffer.concat(buffers))
      if (code === 0) settle({ status: 'ok', stdout })
      else if (code === 1) settle({ status: 'missing', stdout })
      else settle({ status: 'failed', stdout, error: 'exit ' + String(code) })
    })
  })
}

type IdentityRead =
  | { ok: true; exists: boolean; values: IdentityValues }
  | { ok: false; error: string }

async function readIdentityValues(
  keyPath: string,
  spawnFn: typeof spawn,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<IdentityRead> {
  const result = await runReg(['query', keyPath], spawnFn, timeoutMs, signal)
  if (result.status === 'failed') {
    return { ok: false, error: 'reg query failed: ' + (result.error ?? 'unknown') }
  }
  if (result.status === 'missing') return { ok: true, exists: false, values: {} }
  return { ok: true, exists: true, values: parseRegQuery(result.stdout) }
}

async function writeIdentityValue(
  keyPath: string,
  write: IdentityWrite,
  spawnFn: typeof spawn,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await runReg(identityAddArgs(keyPath, write), spawnFn, timeoutMs, signal)
  if (result.status === 'ok') return { ok: true }
  return {
    ok: false,
    error: 'reg add ' + write.name + ' failed' + (result.error !== undefined ? ': ' + result.error : ''),
  }
}

function identityValuesUsable(
  values: IdentityValues,
  iconPath: string | undefined,
  fileExists: (path: string) => boolean,
): boolean {
  if (cleanValue(values.displayName) === undefined) return false
  if (iconPath !== undefined) {
    const existing = cleanValue(values.iconUri)
    if (existing === undefined) return false
    const existingPath = unquote(existing)
    if (!fileExists(existingPath) && !samePath(existingPath, iconPath)) return false
  }
  return true
}

/**
 * Ensure the plugin-owned toast identity is registered, fire-and-forget.
 *
 * Reads the HKCU entry first. A failed/timed-out query is not treated as an
 * empty key (no writes then). Missing or broken values are written, then read
 * back to verify. Every step survives failure: a refused write simply leaves
 * the existing shortcut-based candidates in charge.
 * @param deps - the identity to register and the collaborators to use.
 */
export async function ensureToastIdentity(deps: IdentityDeps): Promise<void> {
  const platform = deps.platform ?? process.platform
  if (platform !== 'win32') return
  const timeoutMs = deps.timeoutMs ?? IDENTITY_TIMEOUT_MS
  const fileExists = deps.fileExists ?? existsSync
  const iconPath = deps.iconPath
  const keyPath = identityKeyPath(deps.identityId)
  const state: IdentityState = {
    id: deps.identityId,
    displayName: IDENTITY_DISPLAY_NAME,
    icon: iconPath === undefined ? 'absent' : 'present',
    writes: [],
    registered: true,
  }
  try {
    const current = await readIdentityValues(keyPath, deps.spawn, timeoutMs, deps.signal)
    if (!current.ok) {
      state.registered = false
      state.error = current.error
    } else {
      const writes = identityValueWrites(
        current.exists ? current.values : {},
        IDENTITY_DISPLAY_NAME,
        iconPath,
        fileExists,
      )
      for (const write of writes) {
        const result = await writeIdentityValue(keyPath, write, deps.spawn, timeoutMs, deps.signal)
        if (!result.ok) {
          state.registered = false
          state.error = result.error
          break
        }
        state.writes.push(write.name)
      }
      if (state.registered && writes.length > 0) {
        const after = await readIdentityValues(keyPath, deps.spawn, timeoutMs, deps.signal)
        if (!after.ok) {
          state.registered = false
          state.error = after.error
        } else if (!after.exists || !identityValuesUsable(after.values, iconPath, fileExists)) {
          state.registered = false
          state.error = 'identity verification failed'
        }
      }
    }
  } catch (error) {
    state.registered = false
    state.error = String(error)
  }
  const summary = state.registered
    ? 'identity ' + (state.writes.length === 0 ? 'current' : 'registered')
      + ' id=' + deps.identityId
      + ' writes=' + (state.writes.length === 0 ? 'none' : state.writes.join('|'))
      + ' icon=' + state.icon
    : 'identity failed id=' + deps.identityId + ' error=' + (state.error ?? 'unknown')
  try { deps.note(summary) } catch { /* diagnostics must never fail the plugin */ }
  try { deps.onState(state) } catch { /* diagnostics must never fail the plugin */ }
}