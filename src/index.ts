/**
 * dsh-notify-desktop host half.
 *
 * Two effects, both additive:
 *  1. the `notify` session projection (the seam delivers it to every browser
 *     client for every session — no harness change);
 *  2. one tiny same-origin route the client calls when the user clicks a toast:
 *     it re-focuses the DSH window through the app's own `dsh://open` protocol
 *     handler (the renderer has no API to raise its own window).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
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
  RENAME_SOUND_ROUTE,
  SOUND_ROUTE,
  REPORT_LIMIT,
  REPORT_ROUTE,
  SILENCE_ROUTE,
  TEXT_TEMPLATES_ROUTE,
  CHANNELS_ROUTE,
  PUSH_ROUTE,
  TEST_PUSH_ROUTE,
} from './protocol.ts'
import { questionRecordOf, trimQuestions, type QuestionRecord } from './questions.ts'
import { parseEventWavs } from './event-wav.ts'
import { deleteTextTemplate, readTextLibrary, saveTextTemplate } from './text-store.ts'
// Type-only: brings the ctx.webServer Context merge into this program.
import type {} from '@deepseek-ai/dsh-host-webserver'
import { AUMID_OVERRIDE_ENV, aumidCandidates, parseAumidLine } from './aumid.ts'
import { notifyProjection } from './projection.ts'
import { deleteChannel, readChannels, saveChannel } from './channels-store.ts'
import { publicChannel } from './channels.ts'
import { dispatchChannels, sendToChannel, testAllChannels } from './channel-send.ts'
import type { PushMessage } from './channels.ts'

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

/** Client report lines this process has received, oldest first. */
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
    child.on('error', error => {
      note('file picker failed: ' + String(error))
    })
    child.on('close', () => {
      const path = picked.trim()
      note('file picker returned ' + (path === '' ? '(cancelled)' : path))
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ path }))
    })
  } catch (error) {
    note('file picker threw: ' + String(error))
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
      note('question observed ' + record.kind + ' session=' + record.sessionId.slice(0, 12))
    } else {
      questionSeq -= 1
    }
  } catch (error) {
    note('question observe failed: ' + String(error))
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

/** The folder holding transcoded wavs, one per source path. */
function soundCacheDir(): string {
  const root = process.env['LOCALAPPDATA'] ?? process.env['TEMP'] ?? '.'
  return join(root, 'dsh-notify', 'sounds')
}

/** Where transcoded wavs live: one per source path, reused on every later play. */
function wavCachePath(source: string): string {
  const key = createHash('sha1').update(source).digest('hex').slice(0, 16)
  return join(soundCacheDir(), key + '.wav')
}

/** A sound file name must be a plain name: no separators, no traversal. */
const SAFE_SOUND_NAME = /^[^\\/:*?"<>|]+$/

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
    names = readdirSync(dir)
  } catch {
    return []
  }
  const items: LibraryItem[] = []
  for (const file of names) {
    if (!SAFE_SOUND_NAME.test(file)) continue
    if (!CUSTOM_EXTENSIONS.some(extension => file.toLowerCase().endsWith(extension))) continue
    try {
      items.push({
        id: prefix + ':' + file,
        name: file.replace(/\.[^.]+$/, ''),
        file,
        bytes: statSync(join(dir, file)).size,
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
  const lower = source.toLowerCase()
  if (!CUSTOM_EXTENSIONS.some(extension => lower.endsWith(extension))) return { error: 'unsupported format' }
  const extension = extname(source)
  const base = soundNameStem(basename(source, extension)) || 'sound'
  const dir = customSoundDir()
  mkdirSync(dir, { recursive: true })
  let name = base + extension
  for (let index = 2; existsSync(join(dir, name)); index += 1) name = base + ' ' + String(index) + extension
  copyFileSync(source, join(dir, name))
  return { name }
}

/**
 * Delete one imported custom sound.
 * @param id - the 'custom:<file>' id.
 * @returns true when the file is gone afterwards.
 */
function deleteSound(id: unknown): boolean {
  if (typeof id !== 'string' || !id.startsWith('custom:')) return false
  const file = id.slice(7)
  if (!SAFE_SOUND_NAME.test(file)) return false
  try {
    rmSync(join(customSoundDir(), file), { force: true })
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
  if (!SAFE_SOUND_NAME.test(file)) return { problem: 'unknown sound' }
  const directory = customSoundDir()
  const source = join(directory, file)
  if (!existsSync(source)) return { problem: 'missing' }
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
    renameSync(source, join(directory, name))
  } catch {
    return { problem: 'rename failed' }
  }
  return { name }
}

/**
 * The hard cap on one request body (bytes of UTF-8 text).
 *
 * The push route's message and the channel save route's channel record are both
 * small by design; 256 KiB is far beyond any legitimate use while still small
 * enough that a hostile or buggy caller cannot make the host buffer an
 * unbounded body. The limit is enforced while streaming, not by trusting
 * `Content-Length`.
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
    note('import sound: ' + ('name' in result ? result.name : result.error))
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
    note('delete sound: ' + parsed.value.id + ' -> ' + String(ok))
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
    note('rename sound: ' + parsed.value.id + ' -> ' + parsed.value.name + ' = ' + String(ok))
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(ok ? { ok: true, name: result.name } : { ok: false, problem: result.problem }))
  })
}

/**
 * Answer the sound-cache route: GET reports what the cache costs, POST empties
 * it. These files are the plugin's own transcoding output, rebuildable on the
 * next play of the same file.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleSoundCache(req: IncomingMessage, res: ServerResponse): void {
  const directory = soundCacheDir()
  let files: string[] = []
  try {
    files = readdirSync(directory).filter(name => name.endsWith('.wav'))
  } catch {
    // No cache folder yet.
  }
  let bytes = 0
  for (const name of files) {
    try {
      bytes += statSync(join(directory, name)).size
    } catch {
      // Vanished between listing and measuring.
    }
  }
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ files: files.length, bytes }))
    return
  }
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  // A transcode interrupted by the eight-second cap leaves a ".part" behind;
  // the next play overwrites it, but the clear button should reclaim the space.
  let partials: string[] = []
  try {
    partials = readdirSync(directory).filter(name => name.endsWith('.wav.part'))
  } catch {
    // No cache folder yet.
  }
  let removed = 0
  for (const name of [...files, ...partials]) {
    try {
      rmSync(join(directory, name), { force: true })
      removed += 1
    } catch {
      // A file another process holds stays; the next clear gets it.
    }
  }
  note('sound cache cleared: ' + String(removed) + ' file(s), ' + String(bytes) + ' bytes')
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ removed, bytes }))
}

/** The app-data root every persisted file lives under (`%LOCALAPPDATA%`). */
function appDataRoot(): string {
  return process.env['LOCALAPPDATA'] ?? process.env['TEMP'] ?? '.'
}

/** The fixed message the "test channel" button pushes. */
function testPushMessage(): PushMessage {
  return {
    title: 'DSH 外部推送测试',
    body: '看到这条说明这个外部推送渠道配置正常。',
    level: 'info',
    scenario: 'test',
    source: '',
    timestamp: Date.now(),
    vars: { '工作区': '示例工作区', '状态': '测试', '内容': '这是一条测试通知', '分钟': '' },
  }
}

/**
 * Coerce a parsed JSON body into a PushMessage, or null when it is not a usable
 * message.
 *
 * The push route must not deliver a notification for a structurally invalid
 * request: a malformed body previously degraded to an empty title/body that
 * still dispatched to every channel. Field types are checked strictly and field
 * lengths are bounded to what a toast could plausibly carry.
 * @param parsed - the parsed request body.
 * @returns the message, or null when the body is invalid.
 */
export function pushMessageOf(parsed: unknown): PushMessage | null {
  if (!isObject(parsed)) return null
  const title = typeof parsed['title'] === 'string' ? parsed['title'] : ''
  const body = typeof parsed['body'] === 'string' ? parsed['body'] : ''
  if (title === '' && body === '') return null
  // A toast body is bounded in the renderer to a few hundred characters, and a
  // channel template can only reference these values; 4 KiB each is generous and
  // keeps a hostile caller from pushing a multi-megabyte string through every
  // channel and into an external service.
  const bounded = (value: string, limit: number): string => value.slice(0, limit)
  const level = parsed['level'] === 'error' ? 'error' : parsed['level'] === 'warning' ? 'warning' : 'info'
  const rawVars = parsed['vars']
  const vars: Record<string, string> = {}
  if (isObject(rawVars)) {
    for (const [key, value] of Object.entries(rawVars)) {
      if (typeof value === 'string' && vars[key] === undefined) vars[key] = bounded(value, 1024)
    }
  }
  const scenario = typeof parsed['scenario'] === 'string' ? parsed['scenario'] : ''
  const source = typeof parsed['source'] === 'string' ? parsed['source'] : ''
  const timestamp = typeof parsed['timestamp'] === 'number' && Number.isFinite(parsed['timestamp']) ? parsed['timestamp'] : Date.now()
  return {
    title: bounded(title, 2048),
    body: bounded(body, 4096),
    level,
    scenario: bounded(scenario, 64),
    source: bounded(source, 2048),
    timestamp,
    vars,
  }
}

/**
 * The external-push channel route: GET lists every channel, POST saves or
 * deletes one and answers with the whole list.
 *
 * Secret fields never reach the renderer: the response carries each channel's
 * public view (secrets replaced by a `secretConfigured` marker), so a page
 * script cannot read a stored token out of the DOM or state. The host keeps the
 * real values in `channels.json` and re-applies them when an edit leaves a
 * secret field blank.
 * @param req - the raw request.
 * @param res - the raw response.
 */
function handleChannels(req: IncomingMessage, res: ServerResponse): void {
  const root = appDataRoot()
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ channels: readChannels(root).map(publicChannel) }))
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
      const result = deleteChannel(root, parsed.value.id)
      note('delete channel: ' + String(parsed.value.id) + ' -> ' + String(result.ok))
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(result.ok
        ? { ok: true, channels: result.channels.map(publicChannel) }
        : { ok: false, problem: result.problem }))
      return
    }
    // The renderer posts `clearKeys` at the top level of the save envelope, but
    // `saveChannel` reads it from the channel candidate it is given. Fold the
    // top-level `clearKeys` into the candidate so the explicit "clear secret"
    // action actually reaches `candidateOf` — the UI's clear request was
    // silently dropped before, and `withPreservedSecrets` restored the old value.
    const channelData = parsed.value.clearKeys === undefined || !isObject(parsed.value.channel)
      ? parsed.value.channel
      : { ...parsed.value.channel, clearKeys: parsed.value.clearKeys }
    const result = saveChannel(root, channelData)
    note('save channel: ' + (result.ok ? result.channel.id : result.problem))
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(result.ok
      ? { ok: true, channels: result.channels.map(publicChannel), channel: publicChannel(result.channel) }
      : { ok: false, problem: result.problem, ...(result.missing === undefined ? {} : { missing: result.missing }) }))
  })
}

/**
 * The push route: deliver one notification to every enabled channel.
 * @param req - the raw request (JSON body: { title, body, level, scenario, source, timestamp }).
 * @param res - the raw response ({ receipts }).
 */
function handlePush(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  readBody(req, outcome => {
    const parsed = parseJsonBody(outcome, res)
    if (!parsed.ok) return
    const message = pushMessageOf(parsed.value)
    if (message === null) {
      // An invalid request must not deliver anything: a malformed body used to
      // degrade to an empty notification that still dispatched to every channel.
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, problem: 'invalid-message', receipts: [] }))
      return
    }
    void dispatchChannels(readChannels(appDataRoot()), message).then(receipts => {
      note('push: ' + String(receipts.filter(entry => entry.ok).length) + '/' + String(receipts.length) + ' ok')
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ receipts }))
    }, error => {
      note('push failed: ' + String(error))
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ receipts: [] }))
    })
  })
}

/**
 * The test route: deliver a fixed message to one channel (by id) or all enabled.
 * @param req - the raw request (JSON body: { id? }).
 * @param res - the raw response ({ receipts }).
 */
function handleTestPush(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST' || req.headers[FOCUS_HEADER] === undefined) {
    res.writeHead(405)
    res.end()
    return
  }
  readBody(req, outcome => {
    const parsed = parseJsonBody(outcome, res)
    if (!parsed.ok) return
    // The test-push body is `{ id?: string }`. Anything that is not an object,
    // or carries a non-string id, is invalid — a JSON null or a bare string must
    // never degrade to "test all enabled channels".
    if (!isObject(parsed.value)) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, problem: 'invalid-body', receipts: [] }))
      return
    }
    if (parsed.value.id !== undefined && typeof parsed.value.id !== 'string') {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, problem: 'invalid-body', receipts: [] }))
      return
    }
    const id = typeof parsed.value.id === 'string' ? parsed.value.id : ''
    const message = testPushMessage()
    const channels = readChannels(appDataRoot())
    // Test-all selects on `enabled` alone and bypasses the production scenario
    // whitelist: a channel configured only for `error` must still be reachable
    // by "test all enabled channels". The single-channel test below keeps its
    // explicit behaviour (it reaches a disabled channel the user picked).
    const task = id === ''
      ? testAllChannels(channels, message)
      : (() => {
        const target = channels.find(channel => channel.id === id)
        // A single test reaches a disabled channel too, so the user can verify it
        // before switching it on.
        return target === undefined ? Promise.resolve([]) : Promise.all([sendToChannel(target, message)])
      })()
    void task.then(receipts => {
      note('test push: ' + String(receipts.filter(entry => entry.ok).length) + '/' + String(receipts.length) + ' ok')
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ receipts }))
    }, () => {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ receipts: [] }))
    })
  })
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
      note('delete text: ' + String(parsed.value.scenario) + ' ' + String(parsed.value.id) + ' -> ' + String(result.ok))
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(result.ok
        ? { ok: true, library: result.library }
        : { ok: false, problem: result.problem }))
      return
    }
    const result = saveTextTemplate(root, parsed.value.scenario, parsed.value.template, parsed.value.id)
    note('save text: ' + String(parsed.value.scenario) + ' -> ' + (result.ok ? result.template.id : result.problem))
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
    const file = sound.slice(author ? 7 : 7)
    if (!SAFE_SOUND_NAME.test(file)) return { event: DEFAULT_EVENT, wav: undefined }
    const path = join(author ? authorSoundDir() : customSoundDir(), file)
    if (!existsSync(path)) {
      note('sound missing: ' + sound)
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
      note('custom sound missing: ' + file)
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

/** The Windows PowerShell 5.1 host this machine has (pwsh may be absent). */
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

/** The registry query tool, fixed the same way {@link POWERSHELL} is. */
const REG_EXE = 'C:\\Windows\\System32\\reg.exe'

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
 * The identity half of the child script: pick the first candidate the OS
 * actually knows.
 *
 * `CreateToastNotifier` answers for any string, but only a registered identity
 * reports a `Setting` value; an unregistered one reports null. The candidates
 * arrive newest-first through the environment (never in the command text), and
 * the winner is printed so the host can put it in the diagnostics ring. When
 * none is registered the last candidate (the legacy identity) is used anyway:
 * failing explicitly buys nothing here, and the sound still plays.
 */
export const AUMID_RESOLVE_LINES: readonly string[] = [
  '$rawIds = [string]$env:DSH_NOTIFY_AUMIDS',
  '$candidates = @($rawIds -split ";" | Where-Object { $_ -ne "" })',
  '$aumid = $null',
  'foreach ($candidate in $candidates) {',
  '  try {',
  '    $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($candidate)',
  '    if ($null -ne $notifier -and $null -ne $notifier.Setting) { $aumid = $candidate; break }',
  '  } catch { }',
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
 * @returns the complete toast XML.
 */
export function buildToastXml(
  title: string,
  body: string,
  audio: string,
  sticky?: { readonly dismissLabel: string },
): string {
  // A sticky toast is a Windows "reminder" scenario toast: it stays on screen
  // until the user dismisses it. Measured on this machine: the scenario is
  // silently ignored unless the toast also carries a background/system action,
  // so the dismiss button is load-bearing, not decoration. `system` needs no
  // COM activator registered for the app's identity, which a plugin cannot do.
  const head = sticky === undefined
    ? '<toast activationType="protocol" launch="dsh://open">'
    : '<toast scenario="reminder" activationType="protocol" launch="dsh://open">'
  const actions = sticky === undefined
    ? ''
    : '<actions><action content="' + xmlEscape(sticky.dismissLabel.slice(0, 40))
      + '" activationType="system" arguments="dismiss"/></actions>'
  return head + '<visual><binding template="ToastGeneric">'
    + '<text>' + xmlEscape(title.slice(0, 120)) + '</text>'
    + '<text>' + xmlEscape(body.replaceAll(/\s+/g, ' ').slice(0, 300)) + '</text>'
    + '</binding></visual>' + audio + actions + '</toast>'
}

/**
 * Raise a Windows toast from the host process.
 *
 * The shell hands the click back through the app's own protocol handler
 * (`dsh://open`), which restores and focuses the window — the same path the
 * tray icon uses. The XML travels in an environment variable so no quoting
 * ever reaches PowerShell's parser.
 * @param title - toast headline.
 * @param body - toast body (single line).
 * @param sound - the sound id the client chose, or a legacy boolean.
 */
function showHostToast(
  title: string,
  body: string,
  sound: unknown,
  customFile?: unknown,
  sticky?: { readonly dismissLabel: string },
): void {
  const chosen = hostSoundOf(sound, customFile)
  const audio = chosen.event === '' ? '<audio silent="true"/>' : '<audio src="' + chosen.event + '"/>'
  // Only a file sound needs these; resolving them lazily keeps the common
  // event-sound path free of any filesystem work.
  const ffmpeg = chosen.wav === undefined ? '' : findFfmpeg()
  const wavCache = chosen.wav === undefined || chosen.wav.toLowerCase().endsWith('.wav')
    ? ''
    : wavCachePath(chosen.wav)
  const xml = buildToastXml(title, body, audio, sticky)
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
        DSH_NOTIFY_MEDIA: chosen.wav ?? '',
        DSH_NOTIFY_WAVCACHE: wavCache,
        DSH_NOTIFY_FFMPEG: ffmpeg,
        DSH_NOTIFY_AUMIDS: candidates.join(';'),
      },
    })
    // Piped stdio, drained rather than ignored: with `stdio: 'ignore'` the
    // child starts and exits cleanly but Windows never shows its toast
    // (measured on this machine, three variants, one toast).
    let output = ''
    let errors = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-4096)
    })
    // Drained, but remembered: a transcode or playback error only ever shows up
    // here, and swallowing it made a broken audio path indistinguishable from a
    // working one.
    child.stderr?.on('data', (chunk: Buffer) => {
      errors = (errors + chunk.toString()).slice(-2048)
    })
    child.stderr?.resume()
    child.on('close', (code, signal) => {
      const used = parseAumidLine(output) ?? 'unknown'
      note('host-toast aumid=' + used + ' candidates=' + candidates.join('|'))
      if (signal === null && typeof code === 'number' && code !== 0) {
        note('host-toast failed exit=' + String(code) + ' ' + errors.replaceAll(/\s+/g, ' ').trim().slice(0, 240))
      }
    })
    child.on('error', error => {
      clientReports.push(new Date().toISOString().slice(11, 19) + ' host-toast spawn failed: ' + String(error))
      while (clientReports.length > REPORT_LIMIT) clientReports.shift()
    })
    if (chosen.wav !== undefined) trackSoundPlayer(child)
    child.unref()
  } catch (error) {
    clientReports.push(new Date().toISOString().slice(11, 19) + ' host-toast threw: ' + String(error))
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
        sound?: unknown
        sticky?: unknown
        dismissLabel?: unknown
      }
      const title = typeof parsed.title === 'string' ? parsed.title : 'DeepSeek Harness'
      const text = typeof parsed.body === 'string' ? parsed.body : ''
      const sticky = parsed.sticky === true
        ? { dismissLabel: typeof parsed.dismissLabel === 'string' && parsed.dismissLabel !== '' ? parsed.dismissLabel : 'OK' }
        : undefined
      showHostToast(title, text, parsed.sound, (parsed as { file?: unknown }).file, sticky)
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
 * @param chosen - the sound the host catalog resolved; a sound without a wav
 * is a no-op here.
 */
function playHostSound(chosen: HostSound): void {
  if (chosen.wav === undefined) return
  // Same lazy resolution as the toast path: only a file sound looks for ffmpeg.
  const ffmpeg = chosen.wav === undefined ? '' : findFfmpeg()
  const wavCache = chosen.wav.toLowerCase().endsWith('.wav') ? '' : wavCachePath(chosen.wav)
  const script = MEDIA_SCRIPT_LINES.join('; ')
  try {
    // Same spawn shape as the toast child: absolute PowerShell path, not
    // detached, piped stdio drained — the measured constraints.
    const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      env: {
        ...process.env,
        DSH_NOTIFY_MEDIA: chosen.wav ?? '',
        DSH_NOTIFY_WAVCACHE: wavCache,
        DSH_NOTIFY_FFMPEG: ffmpeg,
      },
    })
    child.stdout?.resume()
    child.stderr?.resume()
    child.on('error', error => {
      note('sound spawn failed: ' + String(error))
    })
    trackSoundPlayer(child)
    child.unref()
  } catch (error) {
    note('sound spawn threw: ' + String(error))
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
    // The sound body is `{ sound?: string | boolean }`. A JSON null, array or
    // string is not a usable request; only an object may name a sound.
    if (!isObject(parsed.value)) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, problem: 'invalid-body' }))
      return
    }
    const sound: unknown = parsed.value.sound
    const chosen = hostSoundOf(sound)
    if (chosen.wav !== undefined) {
      playHostSound(chosen)
      res.writeHead(204)
      res.end()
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
        note('sound-only: event unresolved, staying silent: ' + chosen.event)
      } else {
        playHostSound({ event: '', wav })
      }
      res.writeHead(204)
      res.end()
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
  // Same `StringDecoder` requirement as `handleHostToast`: a multi-byte UTF-8
  // character split across chunks must be decoded as one unit, and the size
  // budget must hold even when one chunk is larger than what remains.
  req.setEncoding('utf8')
  req.on('data', chunk => {
    if (body.length >= 2048) return
    body += String(chunk)
    if (body.length > 2048) body = body.slice(0, 2048)
  })
  req.on('end', () => {
    const stamp = new Date().toISOString().slice(11, 19)
    clientReports.push(stamp + ' ' + body.slice(0, 300))
    while (clientReports.length > REPORT_LIMIT) clientReports.shift()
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
 * registry the session controller reads, and what keys does that registry
 * publish for the newest sessions?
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
      const row: Record<string, unknown> = { id: String((session as { id?: unknown }).id) }
      try {
        row['notifyState'] = handle?.stateOf(session) === undefined ? 'absent' : 'present'
      } catch (error) {
        row['notifyState'] = 'error: ' + String(error)
      }
      try {
        // The snapshot is the non-deprecated read face; the title unit belongs to
        // another plugin, so its presence is read off the keys rather than asked
        // for by name.
        const keys = Object.keys(registry?.snapshot?.(session)?.values ?? {})
        row['snapshotKeys'] = keys
        row['titleState'] = keys.includes('title') ? 'present' : 'absent'
      } catch (error) {
        row['snapshotKeys'] = 'error: ' + String(error)
      }
      rows.push(row)
    }
    report['sessions'] = rows
    report['client'] = [...clientReports]
    // Sound plumbing: without ffmpeg a non-wav custom sound has no way to play,
    // and this is the only place that fact is visible.
    report['media'] = {
      ffmpeg: findFfmpeg() === '' ? null : findFfmpeg(),
      soundPlayers: soundPlayers.size,
    }
  } catch (error) {
    report['error'] = String(error)
  }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(report))
}

/**
 * Register the projection and the routes.
 *
 * Async on purpose: 0.2.2 returns an awaitable registration handle, and awaiting
 * it is the documented replacement for the deprecated `stateOf(session, key)`
 * read. The owning fiber still releases the registration on unload.
 * @param ctx - host cordis context.
 */
export async function apply(ctx: Context): Promise<void> {
  // The 0.2.2 runtime returns a callable thenable; the 0.2.0 types still say
  // "disposer", hence the cast.
  const registration = ctx.sessionProjections.register(notifyProjection()) as unknown as Promise<ProjectionHandleFace>
  const handle = await registration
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
      () => scoped.webServer.register({ kind: 'exact', path: SOUND_CACHE_ROUTE, handler: handleSoundCache }),
      'dsh-notify-desktop: sound cache route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: TEXT_TEMPLATES_ROUTE, handler: handleTextTemplates }),
      'dsh-notify-desktop: text template route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: CHANNELS_ROUTE, handler: handleChannels }),
      'dsh-notify-desktop: channels route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: PUSH_ROUTE, handler: handlePush }),
      'dsh-notify-desktop: push route',
    )
    scoped.effect(
      () => scoped.webServer.register({ kind: 'exact', path: TEST_PUSH_ROUTE, handler: handleTestPush }),
      'dsh-notify-desktop: test push route',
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
