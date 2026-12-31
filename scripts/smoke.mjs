/**
 * Bundle smoke test: the built artefacts still carry every feature this release
 * claims, and the host half imports nothing outside Node's builtin set.
 *
 * Run after `node build.mjs`; exits non-zero on the first failure so it can sit
 * in a release checklist.
 */
import { readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
const host = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
const helperPath = fileURLToPath(new URL('../lib/dsh-notify-activate.exe', import.meta.url))
const helper = readFileSync(helperPath)

// Exercise cross-process lookup in the built executable. --probe never
// registers a scheme, launches DSH or interacts with a desktop window.
function probeParent(path, pid) {
  return spawnSync(helperPath, ['--probe', path, String(pid)], { windowsHide: true, timeout: 4000 }).status
}

/** What the release notes promise, as a fact about the shipped bytes. */
const checks = [
  ...(process.platform === 'win32' ? [
    ['helper: identifies its real Node parent', probeParent(process.execPath, process.pid) === 0],
    ['helper: rejects mismatched image', probeParent(process.execPath + '.wrong', process.pid) === 13],
    ['helper: rejects invalid PID', probeParent(process.execPath, 0) === 10],
  ] : []),
  ['host: ships Windows click handler and both protocols', helper.toString('ascii', 0, 2) === 'MZ'
    && host.includes('dsh-notify-activate.exe') && host.includes('dsh-notify-desktop://activate') && host.includes('dsh://open')],
  ['client: empty custom-sound copy', client.includes('展开下方的 自定义音效 以添加音效')],
  ['client: author sounds in English', client.includes('Task completed') && client.includes('Task failed')],
  ['client: author sounds in Chinese', client.includes('任务正常结束')],
  ['client: three reminder styles', client.includes('只提醒一次') && client.includes('反复提醒') && client.includes('常驻提醒')],
  ['client: rename action', client.includes('重命名')],
  ['client: two-line sound row', client.includes('dsh_notify_soundItemActions')],
  ['client: reminder-style picker', client.includes('dsh_notify_number') && client.includes('dsh_notify_remindOption')],
  ['client: sticky reminder copy', client.includes('一直留在屏幕上')],
  ['client: placeholder target follows the active field', client.includes('将插入到：') && client.includes('Inserts into:')],
  ['client: unsuitable placeholder confirmation copy', client.includes('只在「超时催办」里有值') && client.includes('仍要插入到标题吗')],
  ['client: confirmation still allows insertion', client.includes('仍然插入') && client.includes('Insert anyway')],
  ['client: custom-text section guidance', client.includes('每个情况最多保存 3 套自定义标题和正文')],
  ['client: custom-sound summary at its library', client.includes('音效来自内置列表，或「自定义音效」里导入的文件') && client.includes('from the files imported here')],
  ['client: custom-sound copy removed from setup intro', !client.includes('或下方「自定义音效」里导入的文件') && !client.includes('imported under "Custom sounds"')],
  ['client: budgeted title fields', client.includes('{类型}{会话} · {工作区} · {状态}') && client.includes('....')],
  ['client: subagent title prefix', client.includes('子代理 · ') && client.includes('Subagent · ')],
  ['client: clarified scope and exemption copy', client.includes('每跑完一轮扣 1 轮，不管这一轮有没有发提醒') && client.includes('总开关和通知情况开关仍然对其生效') && client.includes('子代理同时受上方会话范围与下方勾选的通知情况等多项设置的约束。') && client.includes('同时豁免该会话派出的子代理') && client.includes('同时豁免多级子代理') && client.includes('上述子代理沿用此处设定的通知形式；另有单独豁免的子代理除外。仅父会话完成一轮时扣减 1 轮。')],
  ['client: clarified English copy', client.includes('whether or not a notification went out') && client.includes('multiple settings: the session scope above') && client.includes('The previous version’s setting is still in effect.') && client.includes('Also exempt multi-level subagents')],
  ['client: exemption delivery label and subagent section', client.includes('dsh_notify_exemptModeLabel') && client.includes('dsh_notify_exemptChildrenTitle')],
  ['client: compact radio hit area', client.includes('dsh_notify_modeHit') && client.includes('dsh_notify_modeDesc')],
  ['client: per-situation volume popover', client.includes('dsh_notify_volumePanel') && client.includes('dsh_notify_volumeSlider') && client.includes('dsh_notify_volumeDot') && client.includes('右键调节音量') && client.includes('right-click to adjust its volume') && client.includes('右键音效选择框可调节音量') && client.includes('如果想新增情况') && client.includes('Right-click a sound picker to adjust its volume') && client.includes('50% 为默认') && client.includes('Default is 50%')],
  ['client: cache management', client.includes('dsh-notify-cache') && client.includes('缓存管理') && client.includes('Cache management') && client.includes('音量缓存') && client.includes('Volume cache') && client.includes('转换缓存') && client.includes('Transcode cache')],
  ['host and client: separate cache routes', [host, client].every(bundle => bundle.includes('/dsh-notify/sound-cache') && bundle.includes('/dsh-notify/volume-cache'))],
  ['client: list format hint removed', !client.includes('列表格式：会话名') && !client.includes('Row format: session name')],
  // The bundle keeps the quotes escaped inside its string literals.
  ['host: reminder-scenario toast', host.includes('scenario=\\"reminder\\"') && host.includes('<actions><action content=')],
  ['host: transcode names its format', host.includes('pcm_s16le -f wav $partial')],
  ['host: rename route', host.includes('rename-sound')],
  ['host: ffmpeg reported to the client', host.includes('ffmpeg:')],
  ['host: volume-scaled playback pipeline', host.includes('-gain') && host.includes('volume scale unavailable')],
  [
    'host: registers the plugin-owned toast identity',
    host.includes('paleech0.dsh-notify-desktop') && host.includes('AppUserModelId') && host.includes('identity verification failed'),
  ],
  [
    'host: validates a registry identity before the Setting probe',
    host.includes('DSH_NOTIFY_REGISTERED_ID') && host.includes('Test-Path -LiteralPath $key') && host.includes('Get-ItemProperty -LiteralPath $key -Name DisplayName'),
  ],
  [
    'host: sets ToastNotification.Tag from the forwarded client tag',
    host.includes('DSH_NOTIFY_TAG') && host.includes('$toast.Tag = $env:DSH_NOTIFY_TAG'),
  ],
]

let failed = 0
for (const [name, ok] of checks) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name)
  if (!ok) failed += 1
}

// Rule 6: the host bundle may import node builtins only. Anything else cannot
// resolve from a profile that links the plugin instead of installing it.
const allowed = new Set(builtinModules.flatMap(entry => [entry, 'node:' + entry]))
const specifiers = [...host.matchAll(/(?:require\("([^"]+)"\)|from\s+"([^"]+)")/g)]
  .map(match => match[1] ?? match[2])
  .filter(specifier => specifier !== undefined)
const external = [...new Set(specifiers)].filter(specifier => !allowed.has(specifier))
console.log(external.length === 0 ? 'PASS  host imports node builtins only' : 'FAIL  host imports: ' + external.join(', '))
if (external.length > 0) failed += 1

console.log('\n' + (failed === 0 ? 'smoke: all checks passed' : 'smoke: ' + String(failed) + ' failed'))
process.exitCode = failed === 0 ? 0 : 1
