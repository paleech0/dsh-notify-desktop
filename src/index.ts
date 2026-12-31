/**
 * dsh-notify-desktop host half.
 *
 * Owns the notify projection, question observer and same-origin routes.
 * Windows handles native clicks via a verified per-user protocol, falling
 * back to dsh://open. Only the renderer fallback calls the focus route.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  FOCUS_HEADER,
  FOCUS_ROUTE,
  FOREGROUND_ROUTE,
  HOST_TOAST_ROUTE,
  DELETE_SOUND_ROUTE,
  IMPORT_SOUND_ROUTE,
  PICK_FILE_ROUTE,
  QUESTIONS_ROUTE,
  SOUND_LIBRARY_ROUTE,
  SOUND_CACHE_ROUTE,
  VOLUME_CACHE_ROUTE,
  type SoundCacheKind,
  RENAME_SOUND_ROUTE,
  SOUND_ROUTE,
  isClientEvent,
  REPORT_LIMIT,
  REPORT_ROUTE,
  SILENCE_ROUTE,
  TEXT_TEMPLATES_ROUTE,
} from './protocol.ts'
import { questionRecordOf, trimQuestions, type QuestionRecord } from './questions.ts'
import { parseEventWavs } from './event-wav.ts'
import { deleteTextTemplate, readTextLibrary, saveTextTemplate } from './text-store.ts'
// Type-only: brings the ctx.webServer Context merge into this program.
import type {} from '@deepseek-ai/dsh-host-webserver'
import { AUMID_CANDIDATES, AUMID_OVERRIDE_ENV, REGISTERED_IDENTITY_ID, aumidCandidates, parseAumidLine, shouldRegisterIdentity } from './aumid.ts'
import { REG_EXE, ensureToastIdentity, installedIdentityIcon, type IdentityState } from './identity.ts'
import { notifyProjection } from './projection.ts'
import { registerActivation, shouldRegisterActivation, type ActivationStatus } from './activation.ts'
import { clampSoundVolume, soundVolumeGain } from './volume.ts'
import { gainWav } from './wav-gain.ts'

/** Cordis plugin name (the Loader entry and the client bundle id). */
export const name = 'dsh-notify-desktop'

/** Services required before load: the projection registry. */
export const inject = ['sessionProjections']

// The wire vocabulary shared with the client half (re-exported for host-side
// consumers and tests).
export { FOCUS_HEADER, FOCUS_ROUTE } from './protocol.ts'

/**
 * Raise the DSH window. The desktop shell owns the window, and its second
 * instance path (`dsh://open` -> single-instance -> restore/show/focus) is the
 * only supported way to bring it back from the tray; the renderer cannot.
 */
export function focusDesktopWindow(): void {
  try {
    const child = spawn('cmd.exe', ['/c', 'start', '', 'dsh://open'], {
      windowsHide: true,
      detached: true,
      stdio: 'ignore',
    })
    child.on('error', () => {})
    child.unref()
  } catch {
    // A failing focus never breaks the notification itself.
  }
}

/**
 * Answer the focus route: POST only, same-origin header required.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleFocus(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  focusDesktopWindow()
  res.writeHead(204)
  res.end()
}

/** The diagnostics route (GET) used while bringing the projection seam up. */
export const DEBUG_ROUTE = '/dsh-notify/debug'

/** Sanitized host and client events, oldest first. */
const clientReports: string[] = []

/**
 * Every question this host observed, oldest first, bounded. The client polls
 * this list because no projection carries a service-level ask.
 */
const questionRecords: QuestionRecord[] = []

/** How many question records the host keeps for the client to poll. */
const QUESTION_LIMIT = 20

/** Serial number of the newest question record (0 = none yet). */
let questionSeq = 0

/** One log line for the diagnostics ring. */
function note(line: string): void {
  clientReports.push(new Date().toISOString().slice(11, 19) + ' ' + line)
  while (clientReports.length > REPORT_LIMIT) clientReports.shift()
}

/**
 * How long a file sound may play.
 *
 * A toast lives about five seconds; a sound used to run to the end of its file,
 * so a long custom sound kept playing with nothing on screen. Killing the
 * player child is the one reliable stop this machine offers (`PlaySync` ends
 * with the process), and it works for wav too, without ffmpeg.
 */
const SOUND_CAP_MS = 8000

/**
 * Children currently playing a notification sound.
 *
 * A file sound is played by a child PowerShell process, which outlives the
 * switch that asked for it; this registry is what `/dsh-notify/silence` kills
 * so that turning the sound off stops it immediately.
 */
const soundPlayers = new Set<ChildProcess>()

/** Cached "is our window the foreground window?" answer and its timestamp. */
let foregroundAnswer: { at: number; focused: boolean } | undefined

/**
 * How long one foreground answer is reused.
 *
 * The client polls every two seconds, so a TTL below that makes every poll
 * spawn a PowerShell child that compiles its C# helper on the spot. 2.5s lets
 * two consecutive polls share one answer; the staleness that buys is bounded by
 * the TTL and only matters while the document reports no focus. A caller that
 * knows the answer just changed (the window lost focus) asks for a fresh read
 * instead of the cache.
 */
const FOREGROUND_TTL_MS = 2500

/**
 * Whether this application's own window is the OS foreground window.
 *
 * The renderer's `document.hasFocus()` is not enough: measured, it reported
 * false while the user was looking straight at the window — the question view
 * takes document focus — and produced toasts the user was already staring at.
 * The OS answer is authoritative; it costs one short PowerShell child per
 * uncached call, and failures fall back to "not focused" so the renderer's own
 * signal keeps deciding.
 * @returns true when the foreground window belongs to this application.
 */
function appWindowFocused(fresh = false): Promise<boolean> {
  const cached = foregroundAnswer
  if (!fresh && cached !== undefined && Date.now() - cached.at < FOREGROUND_TTL_MS) {
    return Promise.resolve(cached.focused)
  }
  // The C# definition sits inside a single-quoted PowerShell string: it holds
  // only double quotes, so neither side needs escaping.
  const definition = '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); '
    + '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);'
  const script = [
    `Add-Type -Namespace DshNotify -Name Win -MemberDefinition '${definition}' | Out-Null`,
    '$handle = [DshNotify.Win]::GetForegroundWindow()',
    '$owner = 0',
    '[DshNotify.Win]::GetWindowThreadProcessId($handle, [ref]$owner) | Out-Null',
    '(Get-Process -Id $owner -ErrorAction SilentlyContinue).ProcessName',
  ].join('; ')
  return new Promise<boolean>(resolve => {
    let out = ''
    try {
      const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true })
      child.stdout?.on('data', chunk => {
        out += String(chunk)
      })
      child.stderr?.resume()
      child.on('error', () => {
        resolve(false)
      })
      child.on('close', () => {
        const name = out.trim()
        const focused = name !== '' && name === basename(process.execPath, '.exe')
        foregroundAnswer = { at: Date.now(), focused }
        resolve(focused)
      })
    } catch {
      resolve(false)
    }
  })
}

/**
 * Answer the foreground route with the OS-level focus answer.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleForeground(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  // `?fresh=1` skips the cache: the client sends it when the window just lost
  // focus, which is exactly the moment a cached "still focused" would be wrong.
  const fresh = (req.url ?? '').includes('fresh=1')
  void appWindowFocused(fresh).then(focused => {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ focused }))
  }, () => {
    res.writeHead(500)
    res.end()
  })
}

/**
 * Answer the silence route: stop every notification sound playing right now.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleSilence(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  let stopped = 0
  for (const child of [...soundPlayers]) {
    try {
      child.kill()
      stopped += 1
    } catch {
      // Already gone; nothing to stop.
    }
  }
  soundPlayers.clear()
  // The client posts here on every focus gain; logging an empty stop would push
  // the interesting lines out of the bounded diagnostics ring.
  if (stopped > 0) note('silence: stopped ' + String(stopped) + ' sound(s)')
  res.writeHead(204)
  res.end()
}

/**
 * Answer the file-picker route by asking Windows for a wav path.
 *
 * The picker runs in its own PowerShell child (WinForms needs a single-threaded
 * apartment); the chosen path comes back over stdout as UTF-8.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handlePickFile(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  const script = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
    '$dialog = New-Object System.Windows.Forms.OpenFileDialog',
    "$dialog.Filter = 'Sound files|*.wav;*.mp3;*.m4a;*.aac;*.wma|Wave (*.wav)|*.wav|All files|*.*'",
    "$dialog.Title = '选择一个 .wav 音效文件'",
    'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.FileName) }',
  ].join('; ')
  let picked = ''
  try {
    const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-STA', '-Command', script], {
      windowsHide: true,
    })
    child.stdout?.on('data', chunk => {
      picked += String(chunk)
    })
    child.stderr?.resume()
    child.on('error', () => {
      note('file picker failed')
    })
    child.on('close', () => {
      const path = picked.trim()
      note(path === '' ? 'file picker cancelled' : 'file picked')
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ path }))
    })
  } catch {
    note('file picker threw')
    res.writeHead(500)
    res.end()
  }
}

/**
 * Answer the question-poll route with everything the client has not seen yet.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleQuestions(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET') {
    res.writeHead(405)
    res.end()
    return
  }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ seq: questionSeq, items: questionRecords }))
}

/**
 * Observe one forwarded ask and hand it to the client through the poll route.
 *
 * Registered as a `{ global: true }` waterfall listener: the ask itself is
 * dispatched in the asking agent's scope, and only a global listener sees it.
 * The chain must stay untouched — this never returns a value and never throws.
 * @param request - the forwarded request.
 * @param next - the waterfall continuation.
 * @returns whatever the rest of the chain returns.
 */
function observeQuestion<T>(request: unknown, next: () => Promise<T>): Promise<T> {
  let record: QuestionRecord | undefined
  try {
    questionSeq += 1
    record = questionRecordOf(request, questionSeq, Date.now())
    if (record !== undefined) {
      questionRecords.push(record)
      trimQuestions(questionRecords, QUESTION_LIMIT)
      note('question observed')
    } else {
      questionSeq -= 1
    }
  } catch {
    note('question observe failed')
  }
  const downstream = next()
  if (record === undefined) return downstream
  const tracked = record
  const settle = (): void => {
    tracked.open = false
  }
  return Promise.resolve(downstream).then(
    value => {
      settle()
      return value
    },
    error => {
      settle()
      throw error
    },
  )
}

/**
 * The sound catalog, mirroring `SOUND_CHOICES` in `src/types.ts`.
 *
 * The two halves ship as separate bundles and cannot share a value import, so
 * the list is duplicated deliberately. The client sends an id only — never a
 * path — so a compromised renderer cannot make the host play an arbitrary file:
 * the file name always comes from this table.
 */
const SOUND_CHOICES: ReadonlyArray<{ readonly id: string; readonly event?: string; readonly file?: string }> =
  Object.freeze([
    { id: 'system:default', event: 'ms-winsoundevent:Notification.Default' },
    { id: 'system:im', event: 'ms-winsoundevent:Notification.IM' },
    { id: 'system:mail', event: 'ms-winsoundevent:Notification.Mail' },
    { id: 'system:calendar', event: 'ms-winsoundevent:Notification.Reminder' },
    { id: 'file:ding', file: 'ding.wav' },
    { id: 'file:chimes', file: 'chimes.wav' },
    { id: 'file:notify', file: 'Windows Notify.wav' },
    { id: 'file:notify-legacy', file: 'notify.wav' },
    { id: 'file:message-nudge', file: 'Windows Message Nudge.wav' },
    { id: 'file:tada', file: 'tada.wav' },
    { id: 'file:exclamation', file: 'Windows Exclamation.wav' },
    { id: 'file:error', file: 'Windows Error.wav' },
    { id: 'file:critical-stop', file: 'Windows Critical Stop.wav' },
    { id: 'file:alarm-1', file: 'Alarm01.wav' },
    { id: 'file:alarm-2', file: 'Alarm02.wav' },
    { id: 'file:alarm-3', file: 'Alarm03.wav' },
    { id: 'file:ring-1', file: 'Ring01.wav' },
    { id: 'file:ring-2', file: 'Ring02.wav' },
    { id: 'file:ring-3', file: 'Ring03.wav' },
    { id: 'silent' },
  ])

/** The default event, used for an unknown id. */
const DEFAULT_EVENT = 'ms-winsoundevent:Notification.Default'

/** The ffmpeg found on PATH; undefined until the first lookup. */
let ffmpegPath: string | undefined

/**
 * Find ffmpeg on PATH.
 *
 * A hit is remembered for the life of the host. A miss is not: the user may
 * install ffmpeg while DSH runs, and the settings page should start working the
 * moment they come back to it instead of demanding a restart.
 * @returns the absolute executable path, or '' when there is none.
 */
function findFfmpeg(): string {
  if (ffmpegPath !== undefined && ffmpegPath !== '') return ffmpegPath
  ffmpegPath = ''
  for (const entry of (process.env['PATH'] ?? '').split(';')) {
    const directory = entry.trim()
    if (directory === '') continue
    const candidate = join(directory, 'ffmpeg.exe')
    if (existsSync(candidate)) {
      ffmpegPath = candidate
      break
    }
  }
  return ffmpegPath
}

/** Shared folder for transcoded and volume-adjusted WAVs. */
function soundCacheDir(): string {
  const root = process.env['LOCALAPPDATA'] ?? process.env['TEMP'] ?? '.'
  return join(root, 'dsh-notify', 'sounds')
}

/** The stable path key shared by both kinds of cache. */
function soundCacheKey(source: string): string {
  return createHash('sha1').update(source).digest('hex').slice(0, 16)
}

function wavCachePath(source: string): string {
  return join(soundCacheDir(), soundCacheKey(source) + '.wav')
}

// Both FFmpeg and the default-volume player can finish a transcode later.
// Keep the source in place until the last writer for its path has closed.
const cacheWriters = new Map<ChildProcess, string>()

function trackCacheWriter(child: ChildProcess, target: string): void {
  if (!target) return
  cacheWriters.set(child, target)
  child.once('close', () => cacheWriters.delete(child))
}

function discardPartial(partial: string): void {
  try {
    unlinkSync(partial)
  } catch {
    // A locked partial can be cleared later in Cache management.
  }
}

/**
 * Cache file name for a volume-scaled playback copy.
 * @param source - the source sound path.
 * @param volume - the volume percentage (clamped).
 * @returns a file name distinct from the baseline transcode entry.
 */
export function scaledCacheName(source: string, volume: unknown): string {
  return soundCacheKey(source) + '-gain' + String(clampSoundVolume(volume)) + '.wav'
}

/** Where volume-scaled copies live: one per source path and volume percentage. */
function scaledCachePath(source: string, volume: unknown): string {
  return join(soundCacheDir(), scaledCacheName(source, volume))
}

/**
 * Transcode one non-wav source into the existing transcode cache so a
 * volume-scaled copy can be built from the baseline wav.
 * @param source - the original media file.
 * @param target - the cache path the baseline wav lives at.
 * @param ffmpeg - the resolved ffmpeg executable.
 * @returns the cached wav path, or null when ffmpeg is missing or fails.
 */
function transcodeToWav(source: string, target: string, ffmpeg: string): Promise<string | null> {
  if (existsSync(target)) return Promise.resolve(target)
  return new Promise(resolve => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (value: string | null): void => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      resolve(value)
    }
    const partial = target + '.part'
    try {
      mkdirSync(dirname(target), { recursive: true })
      const child = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-i', source, '-ac', '2', '-ar', '44100', '-acodec', 'pcm_s16le', '-f', 'wav', partial], {
        windowsHide: true,
        stdio: 'ignore',
      })
      trackCacheWriter(child, target)
      timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // Already gone.
        }
        finish(null)
      }, 15000)
      child.on('error', () => {
        discardPartial(partial)
        finish(null)
      })
      child.on('close', code => {
        if (code === 0 && existsSync(partial)) {
          try {
            renameSync(partial, target)
            finish(target)
          } catch {
            discardPartial(partial)
            finish(null)
          }
        } else {
          discardPartial(partial)
          finish(null)
        }
      })
    } catch {
      finish(null)
    }
  })
}

/**
 * Build a cached gain-adjusted playback copy of one sound, reusing the
 * existing file on later plays the same way the transcode cache is reused.
 * @param source - the wav (or media file transcoded first) to scale.
 * @param volume - the volume percentage; 50 and 0 are handled by callers.
 * @returns the cached wav path, or null when it cannot be produced.
 */
async function prepareScaledWav(source: string, volume: unknown): Promise<string | null> {
  const volumePercent = clampSoundVolume(volume)
  const gain = soundVolumeGain(volumePercent)
  if (gain <= 0 || gain === 1) return null
  const target = scaledCachePath(source, volumePercent)
  if (existsSync(target)) return target
  let baseline = source
  if (!source.toLowerCase().endsWith('.wav')) {
    const ffmpeg = findFfmpeg()
    if (ffmpeg === '') return null
    const transcoded = await transcodeToWav(source, wavCachePath(source), ffmpeg)
    if (transcoded === null) return null
    baseline = transcoded
  }
  let scaled: Uint8Array | null
  try {
    scaled = gainWav(readFileSync(baseline), gain)
  } catch {
    return null
  }
  if (scaled === null) return null
  const partial = target + '.part'
  try {
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(partial, scaled)
    try {
      renameSync(partial, target)
    } catch {
      if (!existsSync(target)) throw new Error('cache rename failed')
      discardPartial(partial)
    }
    return target
  } catch {
    discardPartial(partial)
    return null
  }
}

/** A sound file name must be a plain name: no separators, no traversal. */
const SAFE_SOUND_NAME = /^[^\\/:*?"<>|]+$/

function isSoundFileName(file: string): boolean {
  return SAFE_SOUND_NAME.test(file) && CUSTOM_EXTENSIONS.includes(extname(file).toLowerCase())
}

// Windows accepts aliases and casing variants. Only the listed spelling
// identifies the exact path key used for playback and cache invalidation.
function isLibraryFile(directory: string, file: string): boolean {
  try {
    return lstatSync(directory).isDirectory() && readdirSync(directory).includes(file)
      && lstatSync(join(directory, file)).isFile()
  } catch {
    return false
  }
}

/** The characters Windows refuses in a file name, plus control codes. */
const UNSAFE_FILE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g

/**
 * Turn a display name into a file-name stem.
 *
 * Only the characters Windows refuses are replaced: a Chinese name stays
 * Chinese, which matters because the sounds are the user's own files.
 * @param raw - the name to clean.
 * @returns the stem, or '' when nothing usable is left.
 */
function soundNameStem(raw: string): string {
  const cleaned = raw.replace(UNSAFE_FILE_CHARS, '_').replaceAll(/\s+/g, ' ').trim().slice(0, 60)
  // Nothing but replacements left means the name carried no usable character.
  if (cleaned === '.' || cleaned === '..' || /^[\s_]*$/.test(cleaned)) return ''
  return cleaned
}

/** Where the user's imported sounds live: one playable file per sound. */
function customSoundDir(): string {
  const root = process.env['LOCALAPPDATA'] ?? process.env['TEMP'] ?? '.'
  return join(root, 'dsh-notify', 'custom')
}

/** The sounds shipped with the plugin, beside the built bundle. */
function authorSoundDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'sounds')
}

/** One sound in a library folder. */
interface LibraryItem {
  /** The id the settings store, e.g. 'custom:chime.mp3'. */
  readonly id: string
  /** The display name: the file name without its extension. */
  readonly name: string
  /** The file name on disk. */
  readonly file: string
  /** Size in bytes. */
  readonly bytes: number
}

/**
 * List one sound folder.
 * @param dir - the folder to read.
 * @param prefix - the id prefix for its sounds ('custom' | 'author').
 * @returns the playable files it holds, sorted by name.
 */
function listSoundFolder(dir: string, prefix: string): LibraryItem[] {
  let names: string[] = []
  try {
    if (!lstatSync(dir).isDirectory()) return []
    names = readdirSync(dir)
  } catch {
    return []
  }
  const items: LibraryItem[] = []
  for (const file of names) {
    if (!isSoundFileName(file)) continue
    try {
      const entry = lstatSync(join(dir, file))
      if (!entry.isFile()) continue
      items.push({
        id: prefix + ':' + file,
        name: file.replace(/\.[^.]+$/, ''),
        file,
        bytes: entry.size,
      })
    } catch {
      // Vanished between listing and measuring.
    }
  }
  return items.sort((left, right) => left.name.localeCompare(right.name))
}

/**
 * Copy one picked file into the user's custom-sound folder.
 * @param source - the absolute path the picker returned.
 * @returns the imported file's name, or an error string.
 */
function importSound(source: string): { name: string } | { error: string } {
  if (!isAbsolute(source) || !existsSync(source)) return { error: 'file not found' }
  if (!CUSTOM_EXTENSIONS.includes(extname(source).toLowerCase())) return { error: 'unsupported format' }
  const extension = extname(source)
  const base = soundNameStem(basename(source, extension)) || 'sound'
  const dir = customSoundDir()
  try {
    mkdirSync(dir, { recursive: true })
    if (!lstatSync(dir).isDirectory()) return { error: 'invalid directory' }
    let name = base + extension
    for (let index = 2; existsSync(join(dir, name)); index += 1) name = base + ' ' + String(index) + extension
    const target = join(dir, name)
    if (!invalidateSoundCaches(target)) return { error: 'cache busy' }
    copyFileSync(source, target, constants.COPYFILE_EXCL)
    return { name }
  } catch {
    return { error: 'import failed' }
  }
}

/**
 * Delete one imported custom sound.
 * @param id - the 'custom:<file>' id.
 * @returns true when the file is gone afterwards.
 */
function deleteSound(id: unknown): boolean {
  if (typeof id !== 'string' || !id.startsWith('custom:')) return false
  const file = id.slice(7)
  if (!isSoundFileName(file)) return false
  const directory = customSoundDir()
  const source = join(directory, file)
  try {
    if (existsSync(source) && !isLibraryFile(directory, file)) return false
    if (!invalidateSoundCaches(source)) return false
    rmSync(source, { force: true })
    return true
  } catch {
    return false
  }
}
/**
 * Rename one imported custom sound, keeping its extension.
 * @param id - the 'custom:<file>' id to rename.
 * @param raw - the new display name the user typed.
 * @returns the file's new name, or a problem code.
 */
export function renameSound(id: unknown, raw: unknown): { name: string } | { problem: string } {
  if (typeof id !== 'string' || !id.startsWith('custom:')) return { problem: 'unknown sound' }
  const file = id.slice(7)
  if (!isSoundFileName(file)) return { problem: 'unknown sound' }
  const directory = customSoundDir()
  const source = join(directory, file)
  if (!isLibraryFile(directory, file)) return { problem: 'missing' }
  if (typeof raw !== 'string') return { problem: 'bad name' }
  const extension = extname(file)
  const typed = raw.toLowerCase().endsWith(extension.toLowerCase())
    ? raw.slice(0, -extension.length)
    : raw
  const base = soundNameStem(typed)
  if (base === '') return { problem: 'bad name' }
  let name = base + extension
  if (name !== file) {
    for (let index = 2; existsSync(join(directory, name)); index += 1) {
      name = base + ' ' + String(index) + extension
    }
  }
  if (name === file) return { name: file }
  try {
    const target = join(directory, name)
    if (!invalidateSoundCaches(source, target)) return { problem: 'cache busy' }
    renameSync(source, target)
  } catch {
    return { problem: 'rename failed' }
  }
  return { name }
}

/**
 * The hard cap on one request body (bytes of UTF-8 text).
 *
 * The route bodies are small by design; 256 KiB is far beyond any legitimate
 * use while still small enough that a hostile or buggy caller cannot make the
 * host buffer an unbounded body. The limit is enforced while streaming, not by
 * trusting `Content-Length`.
 */
export const MAX_BODY_BYTES = 256 * 1024

/**
 * How reading a request body ended.
 *
 * The caller's `done` receives exactly one of these: the full body, or the
 * failure that stopped the read. `too-large` and `stream-error` are distinct so
 * the parser can answer each with the right status instead of collapsing both
 * into one "invalid" answer.
 */
export type BodyReadOutcome =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly problem: 'too-large' | 'stream-error' }

/**
 * Read a request body as UTF-8 text, bounded while streaming.
 *
 * Once the body exceeds {@link MAX_BODY_BYTES} the request is abandoned: the
 * remaining chunks are discarded rather than buffered, and the caller's `done`
 * receives `{ ok: false, problem: 'too-large' }` so it can answer a 413. The
 * connection is not destroyed here — the caller still owns the response — but no
 * more data is accumulated. A stream that errors before it ends reports
 * `'stream-error'`.
 * @param req - the raw request.
 * @param done - called once with the read outcome.
 */
function readBody(req: IncomingMessage, done: (outcome: BodyReadOutcome) => void): void {
  let body = ''
  let overflow = false
  req.setEncoding('utf8')
  req.on('data', chunk => {
    if (overflow) return
    body += String(chunk)
    if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) {
      overflow = true
      body = ''
    }
  })
  req.on('end', () => {
    done(overflow ? { ok: false, problem: 'too-large' } : { ok: true, body })
  })
  req.on('error', () => {
    done({ ok: false, problem: 'stream-error' })
  })
}

/**
 * The outcome of parsing one request body.
 *
 * This is the one place the four possible results are told apart: a successful
 * parse of *any* JSON value (JSON `null` included), a malformed body, a body
 * over {@link MAX_BODY_BYTES}, and a body whose stream failed. A handler can
 * therefore never mistake `null` — a legal JSON value — for a parse failure, and
 * never write a second response after the parser already answered one.
 */
export type BodyParseResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly problem: 'too-large' | 'malformed-json' | 'stream-error' }

/**
 * Parse a request body's JSON, or answer the refusal and return the failure.
 *
 * On any failure this writes exactly one response (413 for an oversized body,
 * 400 for malformed JSON or a stream error) and returns `{ ok: false }`, so the
 * caller must stop immediately — the parser owns the response now. On success it
 * returns `{ ok: true, value }` with `value` being whatever JSON held, `null`
 * included, and writes nothing; the caller owns the response from there.
 * @param outcome - the read outcome from {@link readBody}.
 * @param res - the response to answer a refusal on.
 * @returns the parse result.
 */
export function parseJsonBody(outcome: BodyReadOutcome, res: ServerResponse): BodyParseResult {
  if (!outcome.ok) {
    res.writeHead(outcome.problem === 'too-large' ? 413 : 400, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: false, problem: outcome.problem }))
    return { ok: false, problem: outcome.problem }
  }
  try {
    return { ok: true, value: JSON.parse(outcome.body) }
  } catch {
    res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: false, problem: 'malformed-json' }))
    return { ok: false, problem: 'malformed-json' }
  }
}

/** Whether a value is a plain non-array object (the only JSON shape a route body may be). */
function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Answer the sound-library route: what the plugin ships and what the user added.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleSoundLibrary(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'GET') {
    res.writeHead(405)
    res.end()
    return
  }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({
    author: listSoundFolder(authorSoundDir(), 'author'),
    custom: listSoundFolder(customSoundDir(), 'custom'),
    // The settings page needs this to explain why an imported mp3 plays
    // nothing: without ffmpeg the host has no way to make it a wav.
    ffmpeg: findFfmpeg() !== '',
  }))
}

/**
 * Answer the import route: copy one picked file into the custom folder.
 *
 * The body must be an object carrying a string `file`; any other JSON value
 * (null, an array, a string, a number) is not a usable request and is answered
 * with a single 400 before any filesystem work happens.
 * @param req - the raw request (JSON body: { file }).
 * @param res - the raw response.
 */
function handleImportSound(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  readBody(req, outcome => {
    const parsed = parseJsonBody(outcome, res)
    if (!parsed.ok) return
    if (!isObject(parsed.value) || typeof parsed.value.file !== 'string') {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, problem: 'invalid-body' }))
      return
    }
    const result = importSound(parsed.value.file)
    note('name' in result ? 'sound imported' : 'sound import failed')
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(result))
  })
}

/**
 * Answer the delete route: drop one imported custom sound.
 *
 * The body must be an object carrying a string `id`; any other JSON value is a
 * single 400 before any filesystem work happens.
 * @param req - the raw request (JSON body: { id }).
 * @param res - the raw response.
 */
function handleDeleteSound(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  readBody(req, outcome => {
    const parsed = parseJsonBody(outcome, res)
    if (!parsed.ok) return
    if (!isObject(parsed.value) || typeof parsed.value.id !== 'string') {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, problem: 'invalid-body' }))
      return
    }
    const ok = deleteSound(parsed.value.id)
    note(ok ? 'sound deleted' : 'sound delete failed')
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok }))
  })
}
/**
 * Answer the rename route: give one imported custom sound a new display name.
 *
 * The body must be an object carrying string `id` and `name`; any other JSON
 * value is a single 400 before any filesystem work happens.
 * @param req - the raw request (JSON body: { id, name }).
 * @param res - the raw response.
 */
function handleRenameSound(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  readBody(req, outcome => {
    const parsed = parseJsonBody(outcome, res)
    if (!parsed.ok) return
    if (!isObject(parsed.value) || typeof parsed.value.id !== 'string' || typeof parsed.value.name !== 'string') {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, problem: 'invalid-body' }))
      return
    }
    const result = renameSound(parsed.value.id, parsed.value.name)
    const ok = 'name' in result
    note(ok ? 'sound renamed' : 'sound rename failed')
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(ok ? { ok: true, name: result.name } : { ok: false, problem: result.problem }))
  })
}

// Keep the existing on-disk keys, including interrupted writes. Neither
// route accepts a file name or a directory from the caller.
const CACHE_NAMES: Record<SoundCacheKind, RegExp> = {
  transcode: /^[0-9a-f]{16}\.wav(?:\.part)?$/,
  volume: /^[0-9a-f]{16}-gain(?!50\.)(?:[1-9][0-9]?|100)\.wav(?:\.part)?$/,
}

/** Only remove this sound's regular, recognized WAVs and unfinished copies. */
function invalidateSoundCaches(...sources: string[]): boolean {
  const directory = soundCacheDir()
  const keys = new Set(sources.map(soundCacheKey))
  for (const target of cacheWriters.values()) {
    if (keys.has(basename(target, '.wav'))) return false
  }
  let names: string[]
  try {
    if (!lstatSync(directory).isDirectory()) return false
    names = readdirSync(directory)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
  }
  for (const name of names) {
    if (!keys.has(name.slice(0, 16))) continue
    if (!CACHE_NAMES.transcode.test(name) && !CACHE_NAMES.volume.test(name)) continue
    const path = join(directory, name)
    try {
      if (!lstatSync(path).isFile()) return false
      unlinkSync(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false
    }
  }
  return true
}

function handleSoundCache(kind: SoundCacheKind, req: IncomingMessage, res: ServerResponse): void {
  const clear = req.method === 'POST'
  if (req.method !== 'GET' && (!clear || req.headers[FOCUS_HEADER] === undefined)) {
    res.writeHead(405)
    res.end()
    return
  }

  const directory = soundCacheDir()
  let files = 0
  let bytes = 0
  try {
    if (!lstatSync(directory).isDirectory()) throw new Error('Invalid cache directory')
    for (const name of readdirSync(directory)) {
      if (!CACHE_NAMES[kind].test(name)) continue
      const path = join(directory, name)
      try {
        const entry = lstatSync(path)
        if (!entry.isFile()) continue
        if (clear) unlinkSync(path)
        files += 1
        bytes += entry.size
      } catch {
        // Vanished or locked. Only report space actually reclaimed.
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      res.writeHead(500)
      res.end()
      return
    }
  }
  if (clear) note(kind + ' cache cleared: ' + String(files) + ' file(s), ' + String(bytes) + ' bytes')
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(clear ? { kind, removed: files, bytes } : { kind, files, bytes }))
}

/** The app-data root every persisted file lives under (`%LOCALAPPDATA%`). */
function appDataRoot(): string {
  return process.env['LOCALAPPDATA'] ?? process.env['TEMP'] ?? '.'
}

/**
 * Answer the text-template route: GET returns every situation's library, POST
 * saves or deletes one entry and answers with the whole library.
 *
 * The body is validated and bounded here, next to the folder listing rules: the
 * renderer can only store templates the host accepted, and the per-situation
 * limit holds even if the renderer is out of date.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleTextTemplates(req: IncomingMessage, res: ServerResponse): void {
  const root = appDataRoot()
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ library: readTextLibrary(root) }))
    return
  }
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  readBody(req, outcome => {
    const parsed = parseJsonBody(outcome, res)
    if (!parsed.ok) return
    if (!isObject(parsed.value)) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, problem: 'malformed-json' }))
      return
    }
    if (parsed.value.action === 'delete') {
      const result = deleteTextTemplate(root, parsed.value.scenario, parsed.value.id)
      note(result.ok ? 'text deleted' : 'text delete failed')
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(result.ok
        ? { ok: true, library: result.library }
        : { ok: false, problem: result.problem }))
      return
    }
    const result = saveTextTemplate(root, parsed.value.scenario, parsed.value.template, parsed.value.id)
    note(result.ok ? 'text saved' : 'text save failed')
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(result.ok
      ? { ok: true, library: result.library, template: result.template }
      : { ok: false, problem: result.problem }))
  })
}

/** A media file name may only be a plain wav name, whatever the table says. */
const SAFE_WAV = /^[A-Za-z0-9 ._-]+\.wav$/

/**
 * Extensions a custom sound may use.
 *
 * Everything except wav is transcoded to wav first (see {@link ffmpegPath}):
 * this machine's WinRT/WPF/WMP media stacks never open a file from a spawned
 * child (measured: MediaPlayer stays at state=None/open=False even in an STA
 * Windows PowerShell with a dispatcher pump), while `SoundPlayer` always works.
 */
const CUSTOM_EXTENSIONS = ['.wav', '.mp3', '.m4a', '.aac', '.wma', '.flac', '.ogg', '.opus']

/** One sound, resolved for the toast. */
interface HostSound {
  /** The event for the toast XML ('' when the toast stays silent). */
  readonly event: string
  /** The absolute media path for the host to play, when the sound is a file. */
  readonly wav: string | undefined
}

/**
 * Resolve a client sound id into the toast event and the file to play.
 * @param sound - the id the client sent (a legacy boolean is still accepted).
 * @returns the event for the XML and the wav to play afterwards, if any.
 */
function hostSoundOf(sound: unknown, customFile?: unknown): HostSound {
  if (sound === false || sound === 'silent') return { event: '', wav: undefined }
  // The library ids: the file name always comes from the folder listing, so a
  // compromised renderer can only name a file inside those two folders.
  if (typeof sound === 'string' && (sound.startsWith('custom:') || sound.startsWith('author:'))) {
    const author = sound.startsWith('author:')
    const file = sound.slice(7)
    if (!isSoundFileName(file)) return { event: DEFAULT_EVENT, wav: undefined }
    const directory = author ? authorSoundDir() : customSoundDir()
    const path = join(directory, file)
    if (!isLibraryFile(directory, file)) {
      note('sound missing')
      return { event: DEFAULT_EVENT, wav: undefined }
    }
    return { event: '', wav: path }
  }
  if (sound === 'custom') {
    const file = typeof customFile === 'string' ? customFile.trim() : ''
    // The user picked this path, so it may live anywhere; it still has to be an
    // absolute .wav that exists, and it reaches PowerShell through an
    // environment variable rather than the command text.
    const lower = file.toLowerCase()
    if (file === '' || !isAbsolute(file) || !CUSTOM_EXTENSIONS.some(extension => lower.endsWith(extension))) {
      return { event: DEFAULT_EVENT, wav: undefined }
    }
    if (!existsSync(file)) {
      note('custom sound missing')
      return { event: DEFAULT_EVENT, wav: undefined }
    }
    return { event: '', wav: file }
  }
  if (sound === true || sound === undefined) return { event: DEFAULT_EVENT, wav: undefined }
  const choice = typeof sound === 'string' ? SOUND_CHOICES.find(entry => entry.id === sound) : undefined
  if (choice === undefined) return { event: DEFAULT_EVENT, wav: undefined }
  if (choice.file !== undefined && SAFE_WAV.test(choice.file)) {
    const root = process.env['SystemRoot'] ?? 'C:\\Windows'
    return { event: '', wav: join(root, 'Media', choice.file) }
  }
  return { event: choice.event ?? DEFAULT_EVENT, wav: undefined }
}

/** How one sound should be delivered for a requested volume. */
export interface ToastAudioPlan {
  /** The Windows toast audio event, or '' to keep the toast silent. */
  readonly event: string
  /** The source wav to play (or scale first), if any. */
  readonly wav: string | undefined
  /** Linear gain (1 = the historical level). */
  readonly gain: number
  /** True when a system event must be resolved to its scheme wav first. */
  readonly resolveEvent: boolean
}

/**
 * Decide how to play one sound at one volume.
 *
 * At the default 50% the existing toast path is kept byte for byte. A
 * different volume moves the sound to the host player, which needs the
 * scheme wav for `system:*` events because Windows toast audio has no volume.
 * @param chosen - the sound resolved by {@link hostSoundOf}.
 * @param volume - the requested percentage; clamped, defaulting to 50.
 * @returns the playback plan.
 */
export function planToastAudio(chosen: HostSound, volume: unknown): ToastAudioPlan {
  const clamped = clampSoundVolume(volume)
  if (clamped <= 0) return { event: '', wav: undefined, gain: 0, resolveEvent: false }
  const gain = soundVolumeGain(clamped)
  if (gain === 1) return { event: chosen.event, wav: chosen.wav, gain: 1, resolveEvent: false }
  if (chosen.wav !== undefined) return { event: '', wav: chosen.wav, gain, resolveEvent: false }
  if (chosen.event !== '') return { event: '', wav: undefined, gain, resolveEvent: true }
  return { event: '', wav: undefined, gain, resolveEvent: false }
}

/** The Windows PowerShell 5.1 host this machine has (pwsh may be absent). */
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

/** Escape one string for the toast XML. */
function xmlEscape(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

/**
 * Convert a renderer toast tag into a short, Windows-safe Tag value.
 *
 * Windows identifies an Action Center entry by AppUserModelID + Tag + Group;
 * reusing the same tag replaces the old entry and can swallow the new banner.
 * Hashing keeps the resulting tag within Windows' 64-character limit and also
 * avoids persisting raw session/request ids in the Action Center database.
 * @param tag - the renderer's tag, when it sent one.
 * @returns a deterministic `dsh-notify-<32 hex>` tag, or '' when there was no tag.
 */
export function hostToastTag(tag: unknown): string {
  if (typeof tag !== 'string') return ''
  const trimmed = tag.trim()
  if (trimmed === '') return ''
  return 'dsh-notify-' + createHash('sha256').update(trimmed).digest('hex').slice(0, 32)
}

/**
 * The identity half of the child script: pick the first candidate Windows can
 * actually resolve to a name and icon, or fall back safely.
 *
 * Tier 1 reads the registry entry the host itself registered (or an official
 * one): a key is only accepted when it carries a non-empty DisplayName and an
 * IconUri whose file exists. Tier 2 falls back to CreateToastNotifier().Setting
 * for shortcut-registered ids. Setting is coarse — DSH 0.3.0-rc.2 reports
 * Enabled for both its shortcut ids even when only one resolves — so the
 * plugin-owned id is skipped here until its registry entry passed tier 1;
 * that keeps the current legacy shortcut as the safe fallback while the
 * registration is absent, failed or still in flight. If neither tier matches,
 * the last candidate is used anyway because the sound can still play.
 *
 * The candidates arrive through the environment (never in the command text),
 * and the winner is printed so the host can put it in the diagnostics ring.
 */
export const AUMID_RESOLVE_LINES: readonly string[] = [
  '$rawIds = [string]$env:DSH_NOTIFY_AUMIDS',
  '$candidates = @($rawIds -split ";" | Where-Object { $_ -ne "" })',
  '$aumid = $null',
  'foreach ($candidate in $candidates) {',
  '  foreach ($hive in @("HKCU:", "HKLM:")) {',
  '    try {',
  '      $key = $hive + "\\SOFTWARE\\Classes\\AppUserModelId\\" + $candidate',
  '      if (Test-Path -LiteralPath $key) {',
  '        $name = (Get-ItemProperty -LiteralPath $key -Name DisplayName -ErrorAction SilentlyContinue).DisplayName',
  '        $icon = (Get-ItemProperty -LiteralPath $key -Name IconUri -ErrorAction SilentlyContinue).IconUri',
  '        if (-not [string]::IsNullOrWhiteSpace($name) -and -not [string]::IsNullOrWhiteSpace($icon) -and (Test-Path -LiteralPath ([string]$icon))) { $aumid = $candidate; break }',
  '      }',
  '    } catch { }',
  '  }',
  '  if ($null -ne $aumid) { break }',
  '}',
  'if ($null -eq $aumid) {',
  '  foreach ($candidate in $candidates) {',
  '    if ($candidate -eq $env:DSH_NOTIFY_REGISTERED_ID) { continue }',
  '    try {',
  '      $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($candidate)',
  '      if ($null -ne $notifier -and $null -ne $notifier.Setting) { $aumid = $candidate; break }',
  '    } catch { }',
  '  }',
  '}',
  'if ($null -eq $aumid) { $aumid = @($candidates)[-1] }',
  '[Console]::Out.WriteLine("DSH_NOTIFY_AUMID=" + $aumid)',
]

/**
 * The toast half of the child script: resolve the identity, build the XML from
 * the environment variable, show it through that identity.
 */
export const TOAST_SCRIPT_LINES: readonly string[] = [
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
  ...AUMID_RESOLVE_LINES,
  '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
  '$xml.LoadXml($env:DSH_NOTIFY_XML)',
  '$toast = New-Object Windows.UI.Notifications.ToastNotification $xml',
  'if ($env:DSH_NOTIFY_TAG) { $toast.Tag = $env:DSH_NOTIFY_TAG }',
  '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid).Show($toast)',
]

/**
 * The media half of the child script: the toast is muted and the host plays the
 * sound itself, in this same child, always through .NET's SoundPlayer — the
 * only player that works here (the WinRT/WPF/WMP stacks never open a file from
 * a spawned child; measured with a dispatcher pump too). A non-wav source is
 * transcoded to a cached wav first, so the audio path never touches the media
 * stack. PlaySync keeps the process alive until the sound ends, and every path
 * arrives through an environment variable, never in the command.
 *
 * Exported so the sound-only spawn's encoded copy can be pinned to it by a test.
 */
export const MEDIA_SCRIPT_LINES: readonly string[] = [
  'if ($env:DSH_NOTIFY_MEDIA) {',
  '  try {',
  '    $media = $env:DSH_NOTIFY_MEDIA',
  '    if (-not $media.ToLower().EndsWith(".wav")) {',
  '      $cached = $env:DSH_NOTIFY_WAVCACHE',
  '      if ($cached -and -not (Test-Path -LiteralPath $cached) -and $env:DSH_NOTIFY_FFMPEG) {',
  '        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $cached) | Out-Null',
  '        $partial = $cached + ".part"',
  '        & $env:DSH_NOTIFY_FFMPEG -y -loglevel error -i $media -ac 2 -ar 44100 -acodec pcm_s16le -f wav $partial | Out-Null',
  '        if ((Test-Path -LiteralPath $partial) -and -not (Test-Path -LiteralPath $cached)) { Move-Item -LiteralPath $partial -Destination $cached -Force }',
  '      }',
  '      if ($cached -and (Test-Path -LiteralPath $cached)) { $media = $cached }',
  '    }',
  '    if ($media.ToLower().EndsWith(".wav") -and (Test-Path -LiteralPath $media)) {',
  '      (New-Object System.Media.SoundPlayer $media).PlaySync()',
  '    }',
  '  } catch { }',
  '}',
]

/**
 * Track one child that is playing a notification sound so "sound off" and the
 * window regaining focus can stop it mid-file, and cap it so a long file never
 * outlives its toast.
 */
function trackSoundPlayer(child: ChildProcess): void {
  soundPlayers.add(child)
  const cap = setTimeout(() => {
    try {
      child.kill()
    } catch {
      // Already gone; nothing to stop.
    }
  }, SOUND_CAP_MS)
  const forget = (): void => {
    clearTimeout(cap)
    soundPlayers.delete(child)
  }
  child.on('close', forget)
  child.on('error', forget)
}

/**
 * Build the toast XML for one notification.
 *
 * Split out from the spawn so the sticky shape (and its load-bearing dismiss
 * button) can be asserted without starting PowerShell.
 * @param title - toast headline.
 * @param body - toast body, already reduced to one line.
 * @param audio - the `<audio>` element chosen for this toast.
 * @param sticky - the dismiss-button label when the toast must stay on screen.
 * @param enhanced - true only after the plugin protocol was verified.
 * @returns the complete toast XML.
 */
export function buildToastXml(
  title: string,
  body: string,
  audio: string,
  sticky?: { readonly dismissLabel: string },
  enhanced = false,
): string {
  // A sticky toast is a Windows "reminder" scenario toast: it stays on screen
  // until the user dismisses it. Measured on this machine: the scenario is
  // silently ignored unless the toast also carries a background/system action,
  // so the dismiss button is load-bearing, not decoration. `system` needs no
  // COM activator registered for the app's identity, which a plugin cannot do.
  const launch = enhanced ? 'dsh-notify-desktop://activate' : 'dsh://open'
  const head = '<toast' + (sticky ? ' scenario="reminder"' : '') + ' activationType="protocol" launch="' + launch + '">'
  const actions = sticky === undefined
    ? ''
    : '<actions><action content="' + xmlEscape(sticky.dismissLabel.slice(0, 40))
      + '" activationType="system" arguments="dismiss"/></actions>'
  return head + '<visual><binding template="ToastGeneric">'
    + '<text>' + xmlEscape(title.slice(0, 120)) + '</text>'
    + '<text>' + xmlEscape(body.replaceAll(/\s+/g, ' ').slice(0, 300)) + '</text>'
    + '</binding></visual>' + audio + actions + '</toast>'
}

/** What this boot's toast identity pass did, for the diagnostics route. */
let identityState: IdentityState | undefined
let activationStatus: ActivationStatus = 'disabled'

/**
 * Raise a Windows toast from the host process.
 *
 * The shell routes clicks to the verified helper or the original dsh://open
 * protocol. The XML travels in an environment variable so no quoting
 * ever reaches PowerShell's parser.
 * @param title - toast headline.
 * @param body - toast body (single line).
 * @param sound - the sound id the client chose, or a legacy boolean.
 * @param volume - sound volume percentage (default 50 = historical level).
 */
async function showHostToast(
  title: string,
  body: string,
  sound: unknown,
  customFile?: unknown,
  sticky?: { readonly dismissLabel: string },
  tag = '',
  volume?: unknown,
): Promise<void> {
  const chosen = hostSoundOf(sound, customFile)
  const plan = planToastAudio(chosen, volume)
  let event = plan.event
  let source = plan.wav
  if (plan.resolveEvent) {
    const resolved = await resolveEventWav(chosen.event)
    if (resolved === '') {
      // No scheme wav: keep the audible event toast rather than silence.
      event = chosen.event
      source = undefined
      note('sound event unresolved for volume')
    } else {
      source = resolved
    }
  }
  let media = source
  if (media !== undefined && plan.gain !== 1 && plan.gain > 0) {
    const scaled = await prepareScaledWav(media, volume)
    if (scaled !== null) {
      media = scaled
    } else {
      note('volume scale unavailable, playing original')
    }
  }
  const audio = event === '' ? '<audio silent="true"/>' : '<audio src="' + event + '"/>'
  // Only a file sound needs these; resolving them lazily keeps the common
  // event-sound path free of any filesystem work.
  const ffmpeg = media === undefined ? '' : findFfmpeg()
  const wavCache = media === undefined || media.toLowerCase().endsWith('.wav')
    ? ''
    : wavCachePath(media)
  const xml = buildToastXml(title, body, audio, sticky, activationStatus === 'ready')
  const candidates = aumidCandidates(process.env[AUMID_OVERRIDE_ENV])
  const script = [...TOAST_SCRIPT_LINES, ...MEDIA_SCRIPT_LINES].join('; ')
  try {
    // Absolute path first: the desktop host process does not necessarily carry
    // System32 on PATH, and a bare-name spawn fails with an error event that
    // nothing would show. Not detached: a DETACHED_PROCESS without a console
    // association is what made the first implementation report success while
    // Windows never displayed anything (measured).
    const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      env: {
        ...process.env,
        DSH_NOTIFY_XML: xml,
        DSH_NOTIFY_MEDIA: media ?? '',
        DSH_NOTIFY_WAVCACHE: wavCache,
        DSH_NOTIFY_FFMPEG: ffmpeg,
        DSH_NOTIFY_AUMIDS: candidates.join(';'),
        DSH_NOTIFY_REGISTERED_ID: REGISTERED_IDENTITY_ID,
        DSH_NOTIFY_TAG: tag,
      },
    })
    // Piped stdio, drained rather than ignored: with `stdio: 'ignore'` the
    // child starts and exits cleanly but Windows never shows its toast
    // (measured on this machine, three variants, one toast).
    let output = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-4096)
    })
    // Errors can contain paths and notification content. Drain without logging.
    child.stderr?.resume()
    child.on('close', (code, signal) => {
      const used = parseAumidLine(output)
      const label = used === undefined ? 'unknown' : AUMID_CANDIDATES.includes(used) ? used : 'other'
      note('host-toast aumid=' + label)
      if (signal === null && typeof code === 'number' && code !== 0) {
        note('host-toast failed exit=' + String(code))
      }
    })
    child.on('error', () => {
      note('host-toast spawn failed')
    })
    trackCacheWriter(child, wavCache)
    if (media !== undefined) trackSoundPlayer(child)
    child.unref()
  } catch {
    note('host-toast threw')
  }
}

/**
 * Answer the host-toast route: read one JSON toast request and raise it.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleHostToast(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  let body = ''
  // `setEncoding('utf8')` makes Node decode each incoming Buffer through a
  // `StringDecoder`, so a multi-byte UTF-8 character split across two HTTP
  // chunks is reassembled correctly — appending `String(chunk)` per Buffer
  // independently would mangle Chinese text and diagnostics. The size limit
  // stays a character budget; a chunk larger than the remaining budget is
  // truncated to it rather than allowed to overflow.
  req.setEncoding('utf8')
  req.on('data', chunk => {
    if (body.length >= 8192) return
    body += String(chunk)
    if (body.length > 8192) body = body.slice(0, 8192)
  })
  req.on('end', () => {
    try {
      const parsed = JSON.parse(body) as {
        title?: unknown
        body?: unknown
        tag?: unknown
        sound?: unknown
        volume?: unknown
        sticky?: unknown
        dismissLabel?: unknown
      }
      const title = typeof parsed.title === 'string' ? parsed.title : 'DeepSeek Harness'
      const text = typeof parsed.body === 'string' ? parsed.body : ''
      const sticky = parsed.sticky === true
        ? { dismissLabel: typeof parsed.dismissLabel === 'string' && parsed.dismissLabel !== '' ? parsed.dismissLabel : 'OK' }
        : undefined
      void showHostToast(title, text, parsed.sound, (parsed as { file?: unknown }).file, sticky, hostToastTag(parsed.tag), parsed.volume)
        .catch(() => {
          note('host-toast failed')
        })
      res.writeHead(204)
      res.end()
    } catch {
      res.writeHead(400)
      res.end()
    }
  })
}

/** Resolved wav per event name (e.g. 'Notification.IM'), present only when a wav exists. */
const eventWavs = new Map<string, string>()

/** Whether the sound scheme has been read successfully this process. */
let eventWavsRead = false

/**
 * The sound scheme's wav per notification event.
 *
 * A sound-only notification has no toast to carry the `<audio>` element, so the
 * scheme's own wav files are what the SoundPlayer plays (spike S3: all five
 * notification events resolve and exist). The whole branch is read in one go
 * with a fixed executable and a fully static argument list — no part of the
 * command is ever built from data; the parsing happens here — so the scheme
 * costs one `reg.exe` child per process, not one per play. A read that yields
 * no notification events is not cached, so a machine that fixes its scheme
 * recovers on the next play without an app restart.
 * @returns the event-name → wav map (empty when the query never succeeded).
 */
function eventWavMap(): Promise<Map<string, string>> {
  if (eventWavsRead) return Promise.resolve(eventWavs)
  return new Promise(resolve => {
    let out = ''
    try {
      const child = spawn(REG_EXE, ['query', 'HKCU\\AppEvents\\Schemes\\Apps\\.Default', '/s', '/ve'], {
        windowsHide: true,
      })
      child.stdout?.on('data', chunk => {
        out += String(chunk)
      })
      child.stderr?.resume()
      child.on('error', () => resolve(eventWavs))
      child.on('close', () => {
        for (const hit of parseEventWavs(out, existsSync)) eventWavs.set(hit.event, hit.wav)
        if (eventWavs.size > 0) eventWavsRead = true
        resolve(eventWavs)
      })
    } catch {
      resolve(eventWavs)
    }
  })
}

/**
 * The wav the sound scheme maps one toast event to, for the sound-only route.
 * @param event - the full event value, e.g. `ms-winsoundevent:Notification.IM`.
 * @returns the absolute wav path, or '' when it cannot be resolved.
 */
function resolveEventWav(event: string): Promise<string> {
  return eventWavMap().then(map => map.get(event.replace('ms-winsoundevent:', '')) ?? '')
}

/**
 * Play one resolved sound in its own child, without raising anything: the
 * sound-only path (notification mode `sound`, and the audition in that mode).
 * The exact media half of the toast child — same script, same env-var rule,
 * same transcode-then-PlaySync pipeline — tracked and capped the same way.
 * Non-default playback reuses a cached WAV per source and volume.
 * @param chosen - the sound the host catalog resolved; a sound without a wav
 * is a no-op here.
 * @param volume - the requested percentage; clamped, defaulting to 50.
 */
async function playHostSound(chosen: HostSound, volume?: unknown): Promise<void> {
  if (chosen.wav === undefined) return
  const gain = soundVolumeGain(volume)
  if (gain <= 0) return
  let media = chosen.wav
  if (gain !== 1) {
    const scaled = await prepareScaledWav(media, volume)
    if (scaled !== null) {
      media = scaled
    } else {
      note('volume scale unavailable, playing original')
    }
  }
  const ffmpeg = media.toLowerCase().endsWith('.wav') ? '' : findFfmpeg()
  const wavCache = media.toLowerCase().endsWith('.wav') ? '' : wavCachePath(media)
  const script = MEDIA_SCRIPT_LINES.join('; ')
  try {
    // Same spawn shape as the toast child: absolute PowerShell path, not
    // detached, piped stdio drained — the measured constraints.
    const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      env: {
        ...process.env,
        DSH_NOTIFY_MEDIA: media,
        DSH_NOTIFY_WAVCACHE: wavCache,
        DSH_NOTIFY_FFMPEG: ffmpeg,
      },
    })
    child.stdout?.resume()
    child.stderr?.resume()
    child.on('error', () => {
      note('sound spawn failed')
    })
    trackCacheWriter(child, wavCache)
    trackSoundPlayer(child)
    child.unref()
  } catch {
    note('sound spawn threw')
  }
}

/**
 * Answer the sound-only route: play one catalog sound without raising a toast.
 *
 * The id resolves exactly as it does for a toast — catalog id only, never a
 * path — so a compromised renderer can name nothing outside the catalog. A
 * `system:*` event has no wav of its own; the sound scheme resolves it (and a
 * failure stays silent, visible in the debug route).
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleSound(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  readBody(req, outcome => {
    const parsed = parseJsonBody(outcome, res)
    if (!parsed.ok) return
    // The sound body is `{ sound?: string | boolean, volume?: number }`. A
    // JSON null, array or string is not a usable request; only an object may
    // name a sound.
    if (!isObject(parsed.value)) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, problem: 'invalid-body' }))
      return
    }
    const sound: unknown = parsed.value.sound
    const volume: unknown = parsed.value.volume
    if (clampSoundVolume(volume) <= 0) {
      note('sound-only: volume is 0, staying silent')
      res.writeHead(204)
      res.end()
      return
    }
    const chosen = hostSoundOf(sound)
    if (chosen.wav !== undefined) {
      void playHostSound(chosen, volume)
        .catch(() => {
          note('sound failed')
        })
        .finally(() => {
          res.writeHead(204)
          res.end()
        })
      return
    }
    if (chosen.event === '') {
      note('sound-only: silent, nothing to play')
      res.writeHead(204)
      res.end()
      return
    }
    void resolveEventWav(chosen.event).then(wav => {
      if (wav === '') {
        note('sound-only: event unresolved, staying silent')
        res.writeHead(204)
        res.end()
        return
      }
      void playHostSound({ event: '', wav }, volume)
        .catch(() => {
          note('sound failed')
        })
        .finally(() => {
          res.writeHead(204)
          res.end()
        })
    })
  })
}

/**
 * Answer the diagnostics-report route: the client posts one plain-text line per
 * decision or platform answer, and the debug route serves the tail. Nothing is
 * persisted and nothing leaves the machine.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleReport(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  let body = ''
  req.setEncoding('utf8')
  req.on('data', (chunk: string) => {
    // Reject oversized messages in full, even if they start with a valid event.
    if (body.length <= 128) body += chunk.slice(0, 129 - body.length)
  })
  req.on('end', () => {
    if (isClientEvent(body)) note(body)
    res.writeHead(204)
    res.end()
  })
}

/** The loose face of the projection registry this probe reads. */
interface RegistryProbe {
  snapshot?(session: unknown, values?: readonly string[]): { values?: Record<string, unknown> } | undefined
}

/**
 * The registration handle the 0.2.2 runtime returns from `register`.
 *
 * The published devDependency types still describe the 0.2.0 shape (a disposer),
 * so the handle is read through this local face: awaiting the registration is
 * the documented replacement for the deprecated `stateOf(session, key)`.
 */
interface ProjectionHandleFace {
  stateOf(session: unknown): unknown
}

/** The loose face of the host session list this probe reads. */
interface SessionsProbe {
  list?(): readonly unknown[]
}

/**
 * Answer the diagnostics route: is the `notify` unit registered in the very
 * registry the session controller reads, and is title state available?
 * @param ctx - host cordis context.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleDebug(
  handle: ProjectionHandleFace | undefined,
  ctx: Context,
  req: IncomingMessage,
  res: ServerResponse,
): void {
  if (req.method !== 'GET') {
    res.writeHead(405)
    res.end()
    return
  }
  const report: Record<string, unknown> = {}
  try {
    const registry = ctx.get('sessionProjections') as RegistryProbe | undefined
    report['registryPresent'] = registry !== undefined
    const sessions = (ctx.get('sessions') as SessionsProbe | undefined)?.list?.() ?? []
    report['sessionCount'] = sessions.length
    const rows: Record<string, unknown>[] = []
    for (const session of sessions.slice(0, 3)) {
      const row: Record<string, unknown> = {}
      try {
        row['notifyState'] = handle?.stateOf(session) === undefined ? 'absent' : 'present'
      } catch {
        row['notifyState'] = 'error'
      }
      try {
        const values = registry?.snapshot?.(session)?.values ?? {}
        row['titleState'] = Object.hasOwn(values, 'title') ? 'present' : 'absent'
      } catch {
        row['titleState'] = 'error'
      }
      rows.push(row)
    }
    report['sessions'] = rows
    report['client'] = [...clientReports]
    // What the identity registration did this boot. Deliberately no icon path:
    // the state reports presence only, so no install/user path is exposed.
    report['identity'] = identityState ?? null
    report['activation'] = activationStatus
    // Sound plumbing: without ffmpeg a non-wav custom sound has no way to play,
    // and this is the only place that fact is visible.
    report['media'] = {
      ffmpeg: findFfmpeg() !== '',
      soundPlayers: soundPlayers.size,
    }
  } catch {
    report['error'] = 'diagnostics unavailable'
  }
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(report))
}

/** Host-only options; normal host load calls apply(ctx) with the defaults. */
export interface HostApplyOptions {
  /** Set false in unit tests so apply never touches the real HKCU registry. */
  readonly registerIdentity?: boolean
}

/**
 * Register the projection and the routes.
 *
 * Async on purpose: 0.2.2 returns an awaitable registration handle, and awaiting
 * it is the documented replacement for the deprecated `stateOf(session, key)`
 * read. The owning fiber still releases the registration on unload.
 * @param ctx - host cordis context.
 * @param options - host-only switches; tests disable the real registry pass.
 * The default also skips it under NODE_ENV=test so a future apply() test cannot
 * accidentally touch the developer's HKCU registry.
 */
export async function apply(ctx: Context, options: HostApplyOptions = {}): Promise<void> {
  // The 0.2.2 runtime returns a callable thenable; the 0.2.0 types still say
  // "disposer", hence the cast.
  const registration = ctx.sessionProjections.register(notifyProjection()) as unknown as Promise<ProjectionHandleFace>
  const handle = await registration
  identityState = undefined
  // Register the plugin-owned toast identity in the background: never await it,
  // never block host load, and abort any in-flight reg.exe when the plugin is
  // disposed. An explicit DSH_NOTIFY_AUMID list that omits our id is an opt-out
  // and skips the HKCU write entirely.
  const registerIdentity = options.registerIdentity ?? process.env['NODE_ENV'] !== 'test'
  activationStatus = 'disabled'
  if (process.platform === 'win32' && shouldRegisterActivation(process.env, registerIdentity)) {
    ctx.effect(() => {
      const controller = new AbortController()
      activationStatus = 'pending'
      let reason = ''
      console.info('[dsh-notify] activation pending')
      void registerActivation(controller.signal, process.execPath, undefined, detail => { reason = detail }).then(status => {
        if (controller.signal.aborted) return
        activationStatus = status
        const message = 'activation ' + status + (reason ? ' ' + reason : '')
        note(message)
        console.info('[dsh-notify] ' + message)
      })
      return () => { controller.abort() }
    }, 'dsh-notify-desktop: click activation')
  } else if (registerIdentity) {
    console.info('[dsh-notify] activation disabled')
  }
  if (registerIdentity && shouldRegisterIdentity(process.env[AUMID_OVERRIDE_ENV])) {
    ctx.effect(() => {
      const controller = new AbortController()
      void ensureToastIdentity({
        identityId: REGISTERED_IDENTITY_ID,
        iconPath: installedIdentityIcon(),
        note,
        onState: state => { identityState = state },
        spawn,
        signal: controller.signal,
      }).catch(() => { /* a refused identity write never fails host load */ })
      return () => { controller.abort() }
    }, 'dsh-notify-desktop: toast identity registration')
  }
  // Every question reaches this host-side global listener: the ask() service
  // fires the waterfall in the asking agent's scope, and only a global listener
  // sees scopes other than its own. Nothing here answers the question.
  // The registration is cast because the ambient event map types this
  // waterfall as answer-producing; this listener only observes and forwards.
  const onGlobal: (event: string, listener: unknown, options: { global: boolean }) => () => void =
    ctx.on.bind(ctx) as unknown as (event: string, listener: unknown, options: { global: boolean }) => () => void
  ctx.effect(
    () => onGlobal('user-questions/request', observeQuestion, { global: true }),
    'dsh-notify-desktop: question observer',
  )
  ctx.inject(['webServer'], scoped => {
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: FOCUS_ROUTE, handler: handleFocus }),
      'dsh-notify-desktop: focus route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: HOST_TOAST_ROUTE, handler: handleHostToast }),
      'dsh-notify-desktop: host toast route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: REPORT_ROUTE, handler: handleReport }),
      'dsh-notify-desktop: client report route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: QUESTIONS_ROUTE, handler: handleQuestions }),
      'dsh-notify-desktop: question poll route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: FOREGROUND_ROUTE, handler: handleForeground }),
      'dsh-notify-desktop: foreground route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: SILENCE_ROUTE, handler: handleSilence }),
      'dsh-notify-desktop: silence route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: SOUND_ROUTE, handler: handleSound }),
      'dsh-notify-desktop: sound-only route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: PICK_FILE_ROUTE, handler: handlePickFile }),
      'dsh-notify-desktop: file picker route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: SOUND_LIBRARY_ROUTE, handler: handleSoundLibrary }),
      'dsh-notify-desktop: sound library route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: IMPORT_SOUND_ROUTE, handler: handleImportSound }),
      'dsh-notify-desktop: sound import route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: DELETE_SOUND_ROUTE, handler: handleDeleteSound }),
      'dsh-notify-desktop: sound delete route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: RENAME_SOUND_ROUTE, handler: handleRenameSound }),
      'dsh-notify-desktop: sound rename route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: SOUND_CACHE_ROUTE, handler: (req, res) => handleSoundCache('transcode', req, res) }),
      'dsh-notify-desktop: transcode cache route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: VOLUME_CACHE_ROUTE, handler: (req, res) => handleSoundCache('volume', req, res) }),
      'dsh-notify-desktop: volume cache route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: TEXT_TEMPLATES_ROUTE, handler: handleTextTemplates }),
      'dsh-notify-desktop: text template route',
    )
    scoped.effect(
      () => scoped.webServer.register({
        kind: 'exact',
        path: DEBUG_ROUTE,
        handler: (req, res) => {
          handleDebug(handle, ctx, req, res)
        },
      }),
      'dsh-notify-desktop: diagnostics route',
    )
  })
}
