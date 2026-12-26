import { REG_EXE } from './identity.ts'
import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AUMID_OVERRIDE_ENV, shouldRegisterIdentity } from './aumid.ts'

export type ActivationStatus = 'disabled' | 'pending' | 'ready' | 'fallback'

export function shouldRegisterActivation(env: NodeJS.ProcessEnv, enabled: boolean): boolean {
  return enabled && env['DSH_NOTIFY_ACTIVATION'] !== 'off' && shouldRegisterIdentity(env[AUMID_OVERRIDE_ENV])
}

// These labels go to the host log. Never log the command, paths or PID.
const registrationErrors: Record<number, string> = {
  1: 'helper-error', 2: 'invalid-arguments', 10: 'parent-unavailable', 11: 'session-mismatch',
  12: 'image-query-failed', 13: 'image-mismatch', 14: 'process-time-invalid',
  15: 'parent-access-denied', 16: 'invalid-desktop', 20: 'protocol-conflict',
  21: 'registry-verification-failed', 22: 'association-mismatch',
  23: 'registry-write-failed', 24: 'registry-access-denied',
}

/** The host writes only fixed, plugin-owned values. No registry command comes
 * from URI input, child output or a shell. Verify the effective handler last. */
export async function registerActivation(
  signal: AbortSignal,
  desktop = process.execPath,
  run = execFile,
  report: (reason: string) => void = () => {},
): Promise<ActivationStatus> {
  if (signal.aborted) return 'disabled'
  if (basename(desktop).toLowerCase() !== 'deepseek harness.exe') {
    report('unexpected-host')
    return 'disabled'
  }
  const helper = fileURLToPath(new URL('./dsh-notify-activate.exe', import.meta.url))
  const pid = String(process.ppid)
  const key = 'HKCU\\Software\\Classes\\dsh-notify-desktop'
  const execute = (file: string, args: string[]) => new Promise<string>((resolve, reject) => {
    signal.throwIfAborted()
    run(file, args, { windowsHide: true, timeout: 4000, signal }, (error, output) => {
      if (error) reject(error)
      else resolve(String(output).trim())
    })
  })
  let writing = false
  try {
    const plan = await execute(helper, ['--prepare', desktop, pid])
    // Keep the 64-bit Windows FILETIME as decimal text throughout.
    const parsed = /^(install|refresh|current) ([1-9][0-9]{0,18})$/.exec(plan)
    if (!parsed) {
      report('invalid-registration-plan')
      return 'fallback'
    }
    const [, mode, started] = parsed
    const put = (name: string, value: string, type = 'REG_SZ', path = key) =>
      execute(REG_EXE, ['add', path, ...(name ? ['/v', name] : ['/ve']), '/t', type, '/d', value, '/f'])
    writing = true
    if (mode === 'install') {
      await put('Owner', 'paleech0.dsh-notify-desktop/v1')
      await put('Handler', helper)
    }
    if (mode !== 'current') {
      await put('Parent', pid, 'REG_DWORD')
      await put('Started', started!, 'REG_QWORD')
    }
    if (mode === 'install') {
      await put('Desktop', desktop)
      await put('', 'URL:DSH Notify Desktop')
      await put('', '"' + helper + '" --activate "%1"', 'REG_SZ', key + '\\shell\\open\\command')
      await put('URL Protocol', '')
    }
    writing = false
    await execute(helper, ['--verify', desktop, pid])
    return signal.aborted ? 'fallback' : 'ready'
  } catch (error) {
    if (!signal.aborted) {
      const failure = error as { code?: number; killed?: boolean }
      const reason = typeof failure.code === 'number' ? registrationErrors[failure.code] : undefined
      report(writing ? 'registry-write-failed' : reason ?? (failure.killed ? 'helper-timeout' : 'helper-launch-failed'))
    }
    return 'fallback'
  }
}
