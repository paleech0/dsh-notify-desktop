import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { registerActivation, shouldRegisterActivation } from '../src/activation.ts'
import type { execFile } from 'node:child_process'
import { join } from 'node:path'

it('honors both the identity override and the activation opt-out', () => {
  expect(shouldRegisterActivation({}, true)).toBe(true)
  expect(shouldRegisterActivation({ DSH_NOTIFY_AUMID: 'other' }, true)).toBe(false)
  expect(shouldRegisterActivation({ DSH_NOTIFY_ACTIVATION: 'off' }, true)).toBe(false)
  expect(shouldRegisterActivation({}, false)).toBe(false)
})

function runner(calls: string[][], plan = 'install 133553556677889900', fail = '', code = 1) {
  return ((path: string, args: string[], _: unknown, done: (error: Error | null, data: string) => void) => {
    calls.push([path, ...args])
    const error = fail && args.includes(fail) ? Object.assign(new Error('private path'), { code }) : null
    done(error, args[0] === '--prepare' ? plan : '')
  }) as unknown as typeof execFile
}

const desktop = join('Program Files', 'DeepSeek Harness.exe')

it('binds the protocol to the verified parent, preserves FILETIME and publishes last', async () => {
  const calls: string[][] = []
  const controller = new AbortController()
  const run = runner(calls)
  expect(await registerActivation(controller.signal, 'node.exe', run)).toBe('disabled')
  expect(await registerActivation(controller.signal, desktop, run)).toBe('ready')
  const helper = calls[0]![0]!
  expect(helper).toMatch(/dsh-notify-activate\.exe$/)
  expect(calls[0]?.slice(1)).toEqual(['--prepare', desktop, String(process.ppid)])
  const writes = calls.slice(1, -1)
  expect(writes).toHaveLength(8)
  expect(writes.every(args => args[0] === 'C:\\Windows\\System32\\reg.exe' && args[1] === 'add')).toBe(true)
  expect(writes[3]).toContain('133553556677889900')
  expect(writes[6]).toContain('"' + helper + '" --activate "%1"')
  expect(writes[7]).toContain('URL Protocol')
  expect(calls.at(-1)).toEqual([helper, '--verify', desktop, String(process.ppid)])
  controller.abort()
  expect(await registerActivation(controller.signal, desktop, run)).toBe('disabled')
  expect(calls).toHaveLength(10)
})

it.each([
  ['--prepare', 20, 'protocol-conflict', 1],
  ['--prepare', 13, 'image-mismatch', 1],
  ['--prepare', 24, 'registry-access-denied', 1],
  ['Started', 1, 'registry-write-failed', 5],
  ['--verify', 22, 'association-mismatch', 10],
] as const)('fails closed at %s with code %i', async (stage, code, reason, count) => {
  const calls: string[][] = []
  const diagnostics: string[] = []
  const status = await registerActivation(new AbortController().signal, desktop,
    runner(calls, undefined, stage, code), message => diagnostics.push(message))
  expect(status).toBe('fallback')
  expect(diagnostics).toEqual([reason])
  expect(calls).toHaveLength(count)
})

it('rejects invalid plans without running a registry command', async () => {
  const calls: string[][] = []
  expect(await registerActivation(new AbortController().signal, desktop, runner(calls, 'install bad'))).toBe('fallback')
  expect(calls).toHaveLength(1)
})

it('updates only the binding after restart and skips writes on reload', async () => {
  for (const plan of ['refresh', 'current']) {
    const calls: string[][] = []
    const run = runner(calls, plan + ' 133553556677889900')
    expect(await registerActivation(new AbortController().signal, desktop, run)).toBe('ready')
    expect(calls).toHaveLength(plan === 'current' ? 2 : 4)
    expect(calls.at(-1)).toContain('--verify')
  }
})

it('allows the inspected alpha without excluding the rc baseline or opening every alpha', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
  expect(manifest.engines.dsh.split(' || ')).toEqual(['^0.3.0-rc.1', '0.4.0-alpha.2'])
  expect(manifest.peerDependencies['@deepseek-ai/dsh']).toBe(manifest.engines.dsh)
})

it.skipIf(process.platform !== 'win32')('runs the Windows activation policy against fake windows only', () => {
  // Compile the actual helper with a simulated desktop. Never invoke its entry point.
  const result = spawnSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; Add-Type -TypeDefinition ((Get-Content -Raw -Encoding UTF8 src/Activation.cs) + [Environment]::NewLine + (Get-Content -Raw -Encoding UTF8 tests/ActivationChecks.cs)); [ActivationChecks]::Run()",
  ], { encoding: 'utf8', windowsHide: true, timeout: 15000 })
  expect(result.status, result.stderr || result.error?.message).toBe(0)
  expect(result.stdout.trim()).toBe('ok')
}, 20000)
