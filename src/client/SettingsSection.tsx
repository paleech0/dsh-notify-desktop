/**
 * The settings-page section, three cards.
 *
 *  1. Desktop notifications, delivery, session filters and exemptions.
 *  2. Eight situations, grouped by turn outcomes and pending requests.
 *  3. Per-situation sounds, text, reminders and the two custom libraries.
 *
 * Every control writes straight through to the persisted store, except the
 * sound and text libraries, which live in the host (a folder and a JSON file).
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePickerDismiss } from './use-picker-dismiss.ts'
import type { ReactElement, ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { DEFAULT_SETTINGS, REMINDER_MODES, SUBAGENT_MODES, type NotifyMode, type NotifySettings, type PluginLanguage, type ReminderMode, type SoundId, type SoundLibrary, type SubagentMode, type ViewedSessionMode } from '../types.ts'
import {
  SCENARIO_IDS,
  type NotifyScenario,
} from '../scenarios.ts'
import { fmt, type NotifyKey } from './locales.ts'
import type { TemplateParts } from './template.ts'
import type { SoundCacheKind } from '../protocol.ts'
import type { SoundCacheInfo } from './notifier.ts'
import { shortScenarioKey } from './notifier.ts'
import { SoundPicker } from './SoundPicker.tsx'
import { TextPicker } from './TextPicker.tsx'
import { TextManager } from './TextManager.tsx'
import { ExemptionManager } from './ExemptionManager.tsx'
import type { SessionChoiceData } from './session-choices.ts'
import { scenarioEnabled } from './decision.ts'
import { fallbackBody, OUTCOMES, PENDING, SCENARIOS } from './scenario-config.ts'
import type { SettingsStore } from './settings.ts'
import type { TextStore } from './texts.ts'
import type { ResolvedLanguage } from './language.ts'

/** Human-readable byte size for the cache row. */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return String(bytes) + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

/** Injected business face of the section. */
export interface NotifySectionInjected {
  /** The live settings store. */
  store: SettingsStore
  /** Persist one patch. */
  set: (patch: Partial<NotifySettings>) => void
  /** Show the test notification: fixed copy, fixed default sound. */
  sendTest: () => void
  /** Audition one situation the way the current delivery mode would. */
  previewScenario: (scenario: NotifyScenario) => void
  /** The saved popup texts, loaded from the host. */
  texts: TextStore
  /** Open the Windows file picker and return the chosen wav path ('' = cancelled). */
  pickFile: () => Promise<string>
  /** Read the sound library: the plugin's sounds and the user's imports. */
  loadLibrary: () => Promise<SoundLibrary>
  /** Copy one picked file into the custom-sound folder; its name, or null. */
  importSound: (file: string) => Promise<string | null>
  /** Delete one imported custom sound. */
  deleteSound: (id: string) => Promise<boolean>
  /** Rename one imported sound; resolves to its new id, or null when refused. */
  renameSound: (id: string, name: string) => Promise<string | null>
  /** Read just the selected cache (null for old or unreachable hosts). */
  cacheInfo: (kind: SoundCacheKind) => Promise<SoundCacheInfo | null>
  /** Clear just the selected cache. */
  clearCache: (kind: SoundCacheKind) => Promise<SoundCacheInfo | null>
  /** Translate one key in the plugin's own language (not the DSH locale seat). */
  tr: (key: NotifyKey, params?: Record<string, string>) => string
  /** The language the plugin copy uses right now. */
  language: () => ResolvedLanguage
  /** Pin the plugin language. */
  setLanguage: (value: PluginLanguage) => void
  /** Re-render when the effective language changes (the store or the DSH locale). */
  subscribeLanguage: (listener: () => void) => () => void
  /** Current selectable sessions for the temporary-exemption picker. */
  sessionChoices: () => SessionChoiceData
  /** Subscribe to session/workspace list changes. */
  subscribeSessionChoices: (listener: () => void) => () => void
}

/** Full section props: runtime share + injected face + the locale seat. */
export type NotifySectionProps =
  & PropsRuntime<'settings.section'>
  & InjectFace<NotifySectionInjected>
  & PropsLocale<'notify'>

/**
 * One native-checkbox preference row.
 *
 * The hit area is deliberately small: only the checkbox itself and the title
 * text toggle it. Wrapping the whole row in a label made a stray click anywhere
 * on the card flip a setting (user feedback: the target was too large).
 */
function Toggle(props: {
  id: string
  checked: boolean
  label: string
  desc?: string
  disabled?: boolean
  onChange: (checked: boolean) => void
}): ReactElement {
  return (
    <div className={props.disabled === true ? 'dsh_notify_row dsh_notify_rowDisabled' : 'dsh_notify_row'}>
      <input
        id={props.id}
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled === true}
        onChange={event => {
          props.onChange(event.target.checked)
        }}
      />
      <div className="dsh_notify_rowText">
        <label className="dsh_notify_rowLabel" htmlFor={props.id}>{props.label}</label>
        {props.desc === undefined ? null : <span className="dsh_notify_rowDesc">{props.desc}</span>}
      </div>
    </div>
  )
}

/** A collapsed/expanded block inside the customization card. */
function Collapse(props: {
  id: string
  title: string
  /** One short line shown beside the section title; optional. */
  description?: string
  count: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}): ReactElement {
  return (
    <div className="dsh_notify_customRow dsh_notify_collapse">
      <button
        type="button"
        className="dsh_notify_collapseHeader"
        id={props.id}
        aria-expanded={props.open}
        aria-controls={props.open ? props.id + '-body' : undefined}
        onClick={props.onToggle}
      >
        <span className="dsh_notify_pickerCaretSmall" data-open={props.open} aria-hidden="true" />
        <span className="dsh_notify_collapseLabel">{props.title}</span>
        <span className="dsh_notify_collapseCount">{props.count}</span>
      </button>
      {props.description === undefined ? null : (
        <div className="dsh_notify_collapseDesc">{props.description}</div>
      )}
      {props.open ? <div id={props.id + '-body'} className="dsh_notify_collapseBody">{props.children}</div> : null}
    </div>
  )
}

/** The delivery modes, in presentation order. */
const MODES: ReadonlyArray<{ value: NotifyMode; labelKey: NotifyKey }> = [
  { value: 'both', labelKey: 'settings.mode.both' },
  { value: 'notify', labelKey: 'settings.mode.notify' },
  { value: 'sound', labelKey: 'settings.mode.sound' },
]

/** The subagent gears, in presentation order; SUBAGENT_MODES is the domain. */
const SUBAGENT_GEARS: ReadonlyArray<{ value: SubagentMode; labelKey: NotifyKey; descKey: NotifyKey }> = [
  { value: 'silent', labelKey: 'settings.situations.subagentSilent', descKey: 'settings.situations.subagentSilentDesc' },
  { value: 'quiet', labelKey: 'settings.situations.subagentQuiet', descKey: 'settings.situations.subagentQuietDesc' },
  { value: 'all', labelKey: 'settings.situations.subagentAll', descKey: 'settings.situations.subagentAllDesc' },
]

/** The viewed-session choices, in presentation order. */
const VIEWED_OPTIONS: ReadonlyArray<{ value: ViewedSessionMode; labelKey: NotifyKey; descKey: NotifyKey }> = [
  { value: 'background', labelKey: 'settings.scope.viewedBackground', descKey: 'settings.scope.viewedBackgroundDesc' },
  { value: 'always', labelKey: 'settings.scope.viewedAlways', descKey: 'settings.scope.viewedAlwaysDesc' },
  { value: 'none', labelKey: 'settings.scope.none', descKey: 'settings.scope.noneDesc' },
  { value: 'current', labelKey: 'settings.scope.current', descKey: 'settings.scope.currentDesc' },
]

/** The locale key of each selectable sound; an unknown id falls back to the first. */
const SOUND_LABEL_KEYS: Readonly<Record<string, NotifyKey>> = {
  'system:default': 'settings.sound.systemDefault',
  'system:im': 'settings.sound.systemIm',
  'system:mail': 'settings.sound.systemMail',
  'system:calendar': 'settings.sound.systemCalendar',
  'file:ding': 'settings.sound.fileDing',
  'file:chimes': 'settings.sound.fileChimes',
  'file:notify': 'settings.sound.fileNotify',
  'file:notify-legacy': 'settings.sound.fileNotifyLegacy',
  'file:message-nudge': 'settings.sound.fileMessageNudge',
  'file:tada': 'settings.sound.fileTada',
  'file:exclamation': 'settings.sound.fileExclamation',
  'file:error': 'settings.sound.fileError',
  'file:critical-stop': 'settings.sound.fileCriticalStop',
  'file:alarm-1': 'settings.sound.fileAlarm1',
  'file:alarm-2': 'settings.sound.fileAlarm2',
  'file:alarm-3': 'settings.sound.fileAlarm3',
  'file:ring-1': 'settings.sound.fileRing1',
  'file:ring-2': 'settings.sound.fileRing2',
  'file:ring-3': 'settings.sound.fileRing3',
  silent: 'settings.sound.silent',
}

/**
 * Whether playing this sound needs ffmpeg.
 * @param id - a stored sound id.
 * @returns true for a library file that is not a wav.
 */
function needsFfmpeg(id: SoundId): boolean {
  if (!id.startsWith('custom:') && !id.startsWith('author:')) return false
  return !id.toLowerCase().endsWith('.wav')
}

/**
 * Locale keys for the sounds shipped in the plugin's `sounds/` folder.
 *
 * Keyed by the stored id, which is the file name the host reports, so only the
 * four shipped files are translated and anything else falls back to its name.
 */
const AUTHOR_SOUND_KEYS: Readonly<Record<string, NotifyKey>> = {
  'author:1-任务正常结束.wav': 'settings.sounds.author.completed',
  'author:2-任务出错.wav': 'settings.sounds.author.error',
  'author:3-需要你处理.wav': 'settings.sounds.author.attention',
  'author:4-超时催办.wav': 'settings.sounds.author.reminder',
}

/** Display label of each reminder style. */
const REMIND_MODE_KEYS: Record<ReminderMode, NotifyKey> = {
  once: 'settings.remind.mode.once',
  repeat: 'settings.remind.mode.repeat',
  sticky: 'settings.remind.mode.sticky',
}

/** One-line explanation of each reminder style. */
const REMIND_MODE_DESC: Record<ReminderMode, NotifyKey> = {
  once: 'settings.remind.mode.onceDesc',
  repeat: 'settings.remind.mode.repeatDesc',
  sticky: 'settings.remind.mode.stickyDesc',
}

/** The three language choices, in display order. */
const LANGUAGE_OPTIONS: readonly { readonly value: PluginLanguage; readonly labelKey: NotifyKey }[] = [
  { value: 'auto', labelKey: 'settings.language.auto' },
  { value: 'zh', labelKey: 'settings.language.zh' },
  { value: 'en', labelKey: 'settings.language.en' },
]

/** Inherit the settings navigation's size and selected colour: a small bell. */
export function NotifySectionIcon({ size = 16 }: { size?: number }): ReactElement {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
    >
      <path d="M4 16.8h16c-1.1-.8-1.8-2-1.8-3.3V9.8a6.2 6.2 0 1 0-12.4 0v3.7c0 1.3-.7 2.5-1.8 3.3Z" />
      <path d="M10 18.6a2.1 2.1 0 0 0 4 0" />
    </svg>
  )
}

/** Keep display preferences separate from notification state. */
function useLayoutFlag(name: string): [boolean, () => void] {
  const key = 'dsh-notify-desktop.layout.' + name
  const [active, setActive] = useState(() => {
    try { return localStorage.getItem(key) === '1' } catch { return false }
  })
  return [active, () => {
    setActive(!active)
    try { localStorage.setItem(key, active ? '0' : '1') } catch { /* Session only. */ }
  }]
}

function CardHeading({ title, children, id, folded, toggle, t }: {
  title: string
  children?: ReactNode
  id: string
  folded: boolean
  toggle: () => void
  t: NotifySectionInjected['tr']
}): ReactElement {
  return (
    <div className="dsh_notify_cardHead">
      <div className="dsh_notify_cardTitle">{title}</div>
      <div className="dsh_notify_tools">
        {children}
        <button type="button" className="dsh_notify_outline" aria-expanded={!folded}
          aria-controls={id} onClick={toggle}>
          {t(folded ? 'settings.cards.expand' : 'settings.cards.collapse')}
          <span aria-hidden="true" className="dsh_notify_pickerCaretSmall" data-open={!folded} />
        </button>
      </div>
    </div>
  )
}

/** Each instance owns its requests, usage and feedback, even with both panels open. */
function useCacheControls(kind: SoundCacheKind, open: boolean, props: NotifySectionProps) {
  const { tr: t, cacheInfo, clearCache } = props
  const [info, setInfo] = useState<SoundCacheInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SoundCacheInfo | 'failed' | 'empty' | null>(null)
  const revision = useRef(0)

  useEffect(() => {
    if (!open && kind === 'transcode') return
    const request = ++revision.current
    void cacheInfo(kind).catch(() => null).then(next => {
      if (request === revision.current) setInfo(next)
    })
  }, [cacheInfo, kind, open])

  async function clear(): Promise<void> {
    if (busy || info === null) return
    if (!info.files) {
      setResult('empty')
      return
    }
    revision.current++
    setBusy(true)
    setResult(null)
    const removed = await clearCache(kind).catch(() => null)
    setResult(removed ?? 'failed')
    if (removed !== null) {
      const request = ++revision.current
      const remaining = await cacheInfo(kind).catch(() => null)
      if (request === revision.current) setInfo(remaining)
    }
    setBusy(false)
  }

  const summary = (key: 'settings.cache.count' | 'settings.cache.inUse'): string => {
    if (info === null) return t('settings.cache.unavailable')
    if (!info.files) return t('settings.cache.empty')
    return fmt(t(key), { files: String(info.files), size: formatBytes(info.bytes) })
  }
  const label = t(kind === 'volume' ? 'settings.cache.label' : 'settings.cache.transcode')
  const note = result === null ? null
    : result === 'failed' ? t('settings.cache.failed')
    : result === 'empty' ? t('settings.cache.emptyResult')
    : fmt(t('settings.cache.cleared'), { files: String(result.files), size: formatBytes(result.bytes) })

  return {
    count: summary('settings.cache.count'),
    controls: (
      <div className="dsh_notify_cacheBlock">
        <div className="dsh_notify_customControls">
          {kind === 'transcode' && <span className="dsh_notify_soundLabel">{label}</span>}
          <span className="dsh_notify_cacheText">{summary('settings.cache.inUse')}</span>
          <button
            type="button"
            className="dsh_notify_button"
            aria-label={t('settings.cache.clear') + ' · ' + label}
            aria-disabled={busy || !info?.files}
            aria-busy={busy}
            onClick={() => { void clear() }}
          >
            {busy ? t('settings.cache.clearing') : t('settings.cache.clear')}
          </button>
        </div>
        <div className="dsh_notify_rowDesc">
          {t(kind === 'volume' ? 'settings.cache.desc' : 'settings.cache.transcodeDesc')}
        </div>
        {note !== null && <div role="status" className={result === 'failed' ? 'dsh_notify_warn' : 'dsh_notify_note'}>{note}</div>}
      </div>
    ),
  }
}

/**
 * The notification settings section.
 * @param props - section props supplied by the settings slot.
 * @returns the rendered section.
 */
export function NotifySettingsSection(props: NotifySectionProps): ReactElement {
  const settings = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
  // The plugin's own language: a store choice, or the DSH locale while it is
  // "auto". Subscribing to both is what makes the toggle (and a DSH language
  // switch) repaint the section without a reload.
  const language = useSyncExternalStore(props.subscribeLanguage, props.language)
  const texts = useSyncExternalStore(props.texts.subscribe, props.texts.getSnapshot)
  const [error, setError] = useState<string | null>(null)
  const [library, setLibrary] = useState<SoundLibrary>({ author: [], custom: [], ffmpeg: true })
  const [libraryNote, setLibraryNote] = useState<string | null>(null)
  const [soundConfirm, setSoundConfirm] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [situationsFolded, toggleSituations] = useLayoutFlag('situationsFolded')
  const [customFolded, toggleCustom] = useLayoutFlag('customFolded')
  const [parallel, toggleParallel] = useLayoutFlag('parallel')
  const [cacheOpen, setCacheOpen] = useState(false)
  const [soundsOpen, setSoundsOpen] = useState(false)
  const [textsOpen, setTextsOpen] = useState(false)
  const [reminderOpen, setReminderOpen] = useState(false)
  const reminderPicker = useRef<HTMLDivElement | null>(null)
  // The test button fires one fresh host PowerShell toast per click with no
  // throttle on the host side, so a burst of clicks spawns a pile of children
  // and looks like "nothing happened". Debounce: one click per cooldown window,
  // and show the wait so a second press is obviously ignored.
  const [testBusy, setTestBusy] = useState(false)
  const t = props.tr
  const volumeCache = useCacheControls('volume', cacheOpen, props)
  const transcodeCache = useCacheControls('transcode', soundsOpen, props)
  const readLibrary = props.loadLibrary
  // With the master switch off every delivery control is inert — the mode, the
  // per-situation sound and text pickers, the previews, the test, the reminder
  // delay and the situation switches. Only the configuration surfaces stay live:
  // the playback cache, the custom-sound library and the custom texts.
  const formEnabled = settings.enabled

  useEffect(() => {
    void readLibrary().then(next => {
      setLibrary(next)
    }, () => undefined)
  }, [readLibrary])

  usePickerDismiss(reminderOpen, reminderPicker, () => setReminderOpen(false))

  /**
   * The display label of one sound id.
   *
   * Built-ins come from the locale table; a library sound is shown by its file
   * name (without the extension), which is what the picker lists too.
   */
  const soundLabel = (id: SoundId): string => {
    if (id.startsWith('author:')) {
      // The shipped sounds are named in the repo's own language; their display
      // name comes from the locale table so an English UI does not show Chinese
      // file names. A file the user drops into sounds/ keeps its own name.
      const known = AUTHOR_SOUND_KEYS[id]
      if (known !== undefined) return t(known)
      const item = library.author.find(entry => entry.id === id)
      return item === undefined ? id : item.name
    }
    if (id.startsWith('custom:')) {
      const item = library.custom.find(entry => entry.id === id)
      return item === undefined ? id : item.name
    }
    const key = SOUND_LABEL_KEYS[id]
    return t(key ?? 'settings.sound.systemDefault')
  }

  /** Reload the library after the folder changed. */
  const refreshLibrary = (): Promise<void> =>
    readLibrary().then(next => {
      setLibrary(next)
    }, () => undefined)

  /** Pick a file, copy it into the custom folder, and reload the list. */
  const addCustomSound = async (): Promise<void> => {
    const file = await props.pickFile()
    if (file === '') return
    const name = await props.importSound(file)
    if (name === null) {
      setError(t('settings.soundLibrary.addFailed'))
      return
    }
    setError(null)
    setLibraryNote(fmt(t('settings.soundLibrary.added'), { name }))
    await refreshLibrary()
  }

  /** Remove one imported sound after the inline confirmation. */
  const removeCustomSound = async (id: string): Promise<void> => {
    const removed = await props.deleteSound(id)
    setSoundConfirm(null)
    setLibraryNote(removed ? t('settings.soundLibrary.removed') : t('settings.soundLibrary.addFailed'))
    if (!removed) return
    // A situation that still names the deleted file would quietly fall back to
    // the system chime at play time; reset it here, while the user can see it.
    const next: Record<NotifyScenario, SoundId> = { ...settings.sounds }
    let changed = false
    for (const scenario of SCENARIO_IDS) {
      if (next[scenario] === id) {
        next[scenario] = DEFAULT_SETTINGS.sounds[scenario]
        changed = true
      }
    }
    if (changed) props.set({ sounds: next })
    await refreshLibrary()
  }

  /** Rename one imported sound and carry the new id into every situation. */
  const commitRename = async (id: string): Promise<void> => {
    const next = renameDraft.trim()
    if (next === '') {
      setLibraryNote(t('settings.soundLibrary.renameEmpty'))
      return
    }
    const renamed = await props.renameSound(id, next)
    if (renamed === null) {
      setLibraryNote(t('settings.soundLibrary.renameFailed'))
      return
    }
    setRenaming(null)
    // The stored id names the file, so a rename has to follow it — otherwise the
    // situations would keep pointing at a file that no longer exists.
    const nextSounds: Record<NotifyScenario, SoundId> = { ...settings.sounds }
    let changed = false
    for (const scenario of SCENARIO_IDS) {
      if (nextSounds[scenario] === id) {
        nextSounds[scenario] = renamed
        changed = true
      }
    }
    if (changed) props.set({ sounds: nextSounds })
    setLibraryNote(t('settings.soundLibrary.renamed'))
    await refreshLibrary()
  }

  /**
   * Audition one situation.
   *
   * A library sound that is no longer in the folder (deleted, or the settings
   * outlived the file) must not silently preview the system chime instead.
   */
  const preview = (scenario: NotifyScenario): void => {
    const sound = settings.sounds[scenario]
    const fromLibrary = sound.startsWith('custom:') || sound.startsWith('author:')
    const known = library.custom.some(item => item.id === sound)
      || library.author.some(item => item.id === sound)
    if (fromLibrary && !known) {
      setError(t('settings.soundLibrary.missing'))
      return
    }
    setError(null)
    props.previewScenario(scenario)
  }

  /** The label of one situation. */
  const scenarioLabel = (scenario: NotifyScenario): string => t(SCENARIOS[scenario].label)

  /** The placeholder values one editor preview renders with. */
  const previewParts = (scenario: NotifyScenario): TemplateParts => ({
    session: t('notify.previewSession'),
    workspace: t('notify.previewWorkspace'),
    status: t(shortScenarioKey(scenario)),
    body: t('notify.previewSampleBody'),
    minutes: String(settings.remindAfterMinutes),
  })

  const previewFallback = (scenario: NotifyScenario): string => fallbackBody(scenario, t, settings.remindAfterMinutes)

  const renderSwitch = (scenario: Exclude<NotifyScenario, 'reminder'>): ReactElement => {
    const { field, label, example } = SCENARIOS[scenario]
    return (
      <Toggle
        key={field}
        id={'dsh-notify-' + field}
        checked={settings[field]}
        disabled={!formEnabled}
        label={t(label)}
        desc={t(example)}
        onChange={checked => props.set({ [field]: checked })}
      />
    )
  }

  // Only situations the user switched on get a row and a text group; the
  // reminder has no switch and rides along with the waiting situations.
  const visibleScenarios = SCENARIO_IDS.filter(scenario => scenarioEnabled(settings, scenario))
  const textCount = SCENARIO_IDS.reduce((sum, scenario) => sum + texts[scenario].length, 0)

  return (
    <section className="dsh_notify_section">
      <div className="dsh_notify_card">
        <div className="dsh_notify_cardHead">
          <div className="dsh_notify_cardHeadText">
            <div className="dsh_notify_tools dsh_notify_links">
              <div className="dsh_notify_cardTitle">{t('settings.title')}</div>
              <a className="dsh_notify_outline" href="https://github.com/paleech0/dsh-notify-desktop" target="_blank" rel="noopener noreferrer">
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 .8a11.4 11.4 0 0 0-3.6 22.2c.6.1.8-.25.8-.55v-2.1c-3.2.7-3.9-1.35-3.9-1.35-.5-1.3-1.27-1.65-1.27-1.65-1-.7.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.02 1.74 2.68 1.24 3.34.95.1-.74.4-1.24.73-1.52-2.56-.29-5.24-1.28-5.24-5.67 0-1.25.45-2.27 1.18-3.07-.12-.29-.51-1.46.12-3.04 0 0 .96-.31 3.15 1.17a11 11 0 0 1 5.74 0c2.19-1.48 3.15-1.17 3.15-1.17.63 1.58.24 2.75.12 3.04a4.4 4.4 0 0 1 1.18 3.07c0 4.4-2.69 5.38-5.25 5.67.42.36.78 1.05.78 2.13v3.06c0 .3.21.65.8.55A11.4 11.4 0 0 0 12 .8Z" />
                </svg>
                GitHub
              </a>
              <a className="dsh_notify_outline" href="https://github.com/paleech0/dsh-notify-desktop/issues/new/choose" target="_blank" rel="noopener noreferrer">
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
                  <path d="M10 20H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v5M7 8h9M7 12h5m1 6 6-6 3 3-6 6-4 1z" />
                </svg>
                {t('settings.feedback')}
              </a>
            </div>
            <div className="dsh_notify_cardDesc">{t('settings.subtitle')}</div>
          </div>
          <div
            className="dsh_notify_langSwitch"
            role="group"
            aria-label={t('settings.language.label')}
            data-language={language}
          >
            {LANGUAGE_OPTIONS.map(option => (
              <button
                key={option.value}
                type="button"
                className="dsh_notify_langOption"
                aria-pressed={settings.language === option.value}
                title={option.value === 'auto' ? t('settings.language.autoHint') : undefined}
                onClick={() => {
                  props.setLanguage(option.value)
                }}
              >
                {t(option.labelKey)}
              </button>
            ))}
          </div>
        </div>
        <div className="dsh_notify_master">
          <label className="dsh_notify_rowLabel" htmlFor="dsh-notify-enabled">{t('settings.enabled')}</label>
          <input type="checkbox" role="switch" id="dsh-notify-enabled" className="dsh_notify_switch"
            checked={settings.enabled} aria-describedby="dsh-notify-enabled-desc"
            onChange={event => props.set({ enabled: event.target.checked })} />
          <div id="dsh-notify-enabled-desc" className="dsh_notify_rowDesc">{t('settings.enabledDesc')}</div>
        </div>
        <div className="dsh_notify_testBlock">
          <button
            type="button"
            className="dsh_notify_button"
            disabled={!formEnabled || testBusy}
            onClick={() => {
              if (testBusy) return
              setTestBusy(true)
              props.sendTest()
              window.setTimeout(() => setTestBusy(false), 2000)
            }}
          >
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
              <path d="M22 2 15 22 10 14 2 9 22 2Zm0 0L10 14" />
            </svg>
            {testBusy ? t('settings.test.sending') : t('settings.test.button')}
          </button>
          <div className="dsh_notify_rowDesc">{t('settings.test.desc')}</div>
        </div>
        <div className="dsh_notify_modeBlock">
          <div className="dsh_notify_modeLabel">{t('settings.mode.label')}</div>
          {MODES.map(mode => (
            <div key={mode.value} className={formEnabled ? 'dsh_notify_modeRow' : 'dsh_notify_modeRow dsh_notify_modeRowDisabled'}>
              <label className="dsh_notify_modeHit">
                <input
                  type="radio"
                  name="dsh-notify-mode"
                  disabled={!formEnabled}
                  checked={settings.mode === mode.value}
                  onChange={() => {
                    props.set({ mode: mode.value })
                  }}
                />
                <span className="dsh_notify_rowLabel">{t(mode.labelKey)}</span>
              </label>
            </div>
          ))}
          <div className="dsh_notify_rowDesc">{t('settings.mode.desc')}</div>
        </div>
        <div className="dsh_notify_scopeBlock">
          <div className="dsh_notify_scopeTitle">{t('settings.scope.title')}</div>
          <div className="dsh_notify_scopeGroup">
            <div className="dsh_notify_scopeSubtitle">{t('settings.scope.viewedTitle')}</div>
            <div className="dsh_notify_rowDesc">{t('settings.scope.viewedDesc')}</div>
            {settings.viewedSessionMode === 'never' && <div className="dsh_notify_legacy">{t('settings.scope.legacy')}</div>}
            {VIEWED_OPTIONS.map(option => (
              <div key={option.value} className={formEnabled ? 'dsh_notify_modeRow' : 'dsh_notify_modeRow dsh_notify_modeRowDisabled'}>
                <label className="dsh_notify_modeHit">
                  <input
                    type="radio"
                    name="dsh-notify-viewed-session-mode"
                    id={'dsh-notify-viewed-' + option.value}
                    disabled={!formEnabled}
                    checked={settings.viewedSessionMode === option.value}
                    onChange={() => {
                      props.set({ viewedSessionMode: option.value })
                    }}
                  />
                  <span className="dsh_notify_rowLabel">{t(option.labelKey)}</span>
                </label>
                <div className="dsh_notify_rowDesc dsh_notify_modeDesc">{t(option.descKey)}</div>
              </div>
            ))}
          </div>
          <div className="dsh_notify_scopeGroup">
            <div className="dsh_notify_scopeSubtitle">{t('settings.situations.subagentTitle')}</div>
            <div className="dsh_notify_rowDesc">{t('settings.situations.subagentDesc')}</div>
            {SUBAGENT_GEARS.map(gear => (
              <div key={gear.value} className={formEnabled ? 'dsh_notify_modeRow' : 'dsh_notify_modeRow dsh_notify_modeRowDisabled'}>
                <label className="dsh_notify_modeHit">
                  <input
                    type="radio"
                    name="dsh-notify-subagent-mode"
                    id={'dsh-notify-subagent-' + gear.value}
                    disabled={!formEnabled}
                    checked={settings.subagentMode === gear.value}
                    onChange={() => {
                      props.set({ subagentMode: gear.value })
                    }}
                  />
                  <span className="dsh_notify_rowLabel">{t(gear.labelKey)}</span>
                </label>
                <div className="dsh_notify_rowDesc dsh_notify_modeDesc">{t(gear.descKey)}</div>
              </div>
            ))}
          </div>
          <ExemptionManager
            settings={settings}
            set={props.set}
            t={t}
            sessionChoices={props.sessionChoices}
            subscribeSessionChoices={props.subscribeSessionChoices}
            disabled={!formEnabled}
          />
        </div>
      </div>

      <div className="dsh_notify_card">
        <CardHeading title={t('settings.situations.title')} id="dsh-notify-events" folded={situationsFolded} toggle={toggleSituations} t={t}>
          <span className="dsh_notify_count">{t('settings.cards.count', {
            count: String(visibleScenarios.filter(id => id !== 'reminder').length),
          })}</span>
          <button type="button" className="dsh_notify_outline" aria-pressed={parallel} onClick={toggleParallel}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor">
              <rect x="1" y="2" width="14" height="12" rx="2" />
              <path d={parallel ? 'M1 8h14' : 'M8 2v12'} />
            </svg>
            {t(parallel ? 'settings.cards.stack' : 'settings.cards.parallel')}
          </button>
        </CardHeading>
        <div hidden={situationsFolded} id="dsh-notify-events" className="dsh_notify_cardBody">
          <div className="dsh_notify_cardDesc">{t('settings.situations.desc')}</div>
          <div className="dsh_notify_eventGroups" data-parallel={parallel}>
            <div className="dsh_notify_subcard">
              <div className="dsh_notify_subcardTitle">{t('settings.situations.turnTitle')}</div>
              <div className="dsh_notify_rowDesc">{t('settings.situations.turnDesc')}</div>
              {OUTCOMES.map(renderSwitch)}
            </div>
            <div className="dsh_notify_subcard">
              <div className="dsh_notify_subcardTitle">{t('settings.situations.pendingTitle')}</div>
              <div className="dsh_notify_rowDesc">{t('settings.situations.pendingDesc')}</div>
              {PENDING.map(renderSwitch)}
            </div>
          </div>
        </div>
      </div>

      <div className="dsh_notify_card">
        <CardHeading title={t('settings.customize.title')} id="dsh-notify-custom" folded={customFolded} toggle={() => {
          setReminderOpen(false)
          toggleCustom()
        }} t={t} />
        <div id="dsh-notify-custom" hidden={customFolded} className="dsh_notify_cardBody">
        <div className="dsh_notify_cardDesc">{t('settings.customize.desc')}</div>
        {error === null ? null : <div className="dsh_notify_error">{error}</div>}
        <div className="dsh_notify_scenarios">
          {visibleScenarios.map(scenario => (
            <div className="dsh_notify_scenarioRow" key={scenario}>
              <span className="dsh_notify_scenarioName">{scenarioLabel(scenario)}</span>
              <span className="dsh_notify_rowPrefix">{t('settings.scenario.sound')}</span>
              <SoundPicker
                value={settings.sounds[scenario]}
                volume={settings.volumes[scenario]}
                library={library}
                labelOf={soundLabel}
                t={t}
                disabled={!formEnabled}
                onPick={chosen => {
                  const nextSounds: Record<NotifyScenario, SoundId> = { ...settings.sounds, [scenario]: chosen }
                  props.set({ sounds: nextSounds })
                }}
                onVolume={volume => {
                  const nextVolumes: Record<NotifyScenario, number> = { ...settings.volumes, [scenario]: volume }
                  props.set({ volumes: nextVolumes })
                }}
              />
              <span className="dsh_notify_rowPrefix">{t('settings.scenario.text')}</span>
              <TextPicker
                value={settings.texts[scenario]}
                options={texts[scenario]}
                t={t}
                disabled={!formEnabled}
                onPick={chosen => {
                  const nextTexts: Record<NotifyScenario, string> = { ...settings.texts, [scenario]: chosen }
                  props.set({ texts: nextTexts })
                }}
              />
              <button
                type="button"
                className="dsh_notify_button dsh_notify_scenarioPreview"
                disabled={!formEnabled}
                onClick={() => {
                  // A non-wav library file with no ffmpeg on the machine plays
                  // nothing at all; saying why beats a button that looks broken.
                  if (!library.ffmpeg && needsFfmpeg(settings.sounds[scenario])) {
                    setError(t('settings.soundLibrary.ffmpegPreview'))
                    return
                  }
                  preview(scenario)
                }}
              >
                {t('settings.scenario.preview')}
              </button>
            </div>
          ))}
        </div>
        {visibleScenarios.includes('reminder') ? (
          <div className="dsh_notify_remindBlock">
            <div className="dsh_notify_remindRow">
              <span className="dsh_notify_remindLabel">{t('settings.remind.prefix')}</span>
              <div className="dsh_notify_remindControl">
                <input
                  className="dsh_notify_number"
                  type="number"
                  min={1}
                  max={240}
                  disabled={!formEnabled}
                  value={settings.remindAfterMinutes}
                  onChange={event => {
                    const next = Number(event.target.value)
                    if (Number.isFinite(next)) props.set({ remindAfterMinutes: next })
                  }}
                />
                <span className="dsh_notify_remindHint">{t('settings.remind.suffix')}</span>
              </div>
            </div>
            <div className="dsh_notify_remindRow">
              <span className="dsh_notify_remindLabel">{t('settings.remind.modeLabel')}</span>
              <div className="dsh_notify_remindControl">
                {/*
                  A self-drawn picker, not a native <select>: the 0.3.0 shell
                  paints a native select's popup with invisible options (also on
                  DSH's own read-aloud picker). This panel is ours, so every
                  option is readable and the active one carries a check mark.
                */}
                <div className="dsh_notify_picker dsh_notify_remindPicker" ref={reminderPicker}>
                  <button
                    type="button"
                    className="dsh_notify_pickerTrigger"
                    aria-haspopup="listbox"
                    aria-expanded={reminderOpen}
                    disabled={!formEnabled}
                    onClick={() => {
                      setReminderOpen(!reminderOpen)
                    }}
                  >
                    <span className="dsh_notify_pickerValue">{t(REMIND_MODE_KEYS[settings.reminderMode])}</span>
                    <span className="dsh_notify_pickerCaret" aria-hidden="true" />
                  </button>
                  {!reminderOpen ? null : (
                    <div
                      className="dsh_notify_pickerPanel dsh_notify_remindPanel"
                      role="listbox"
                      aria-label={t('settings.remind.modeLabel')}
                    >
                      {REMINDER_MODES.map(mode => (
                        <button
                          key={mode}
                          type="button"
                          role="option"
                          aria-selected={settings.reminderMode === mode}
                          className={'dsh_notify_pickerOption dsh_notify_remindOption'
                            + (settings.reminderMode === mode ? ' is-selected' : '')}
                          onClick={() => {
                            props.set({ reminderMode: mode })
                            setReminderOpen(false)
                          }}
                        >
                          <span className="dsh_notify_remindCheck" aria-hidden="true">
                            {settings.reminderMode === mode ? '✓' : ''}
                          </span>
                          <span className="dsh_notify_remindOptionLabel">{t(REMIND_MODE_KEYS[mode])}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {settings.reminderMode === 'repeat' ? (
                  <>
                    <span className="dsh_notify_remindHint">{t('settings.remind.every')}</span>
                    <input
                      className="dsh_notify_number"
                      type="number"
                      min={1}
                      max={240}
                      disabled={!formEnabled}
                      value={settings.remindEveryMinutes}
                      onChange={event => {
                        const next = Number(event.target.value)
                        if (Number.isFinite(next)) props.set({ remindEveryMinutes: next })
                      }}
                    />
                    <span className="dsh_notify_remindHint">{t('settings.remind.everySuffix')}</span>
                  </>
                ) : null}
              </div>
            </div>
            <div className="dsh_notify_remindDesc">{t(REMIND_MODE_DESC[settings.reminderMode])}</div>
          </div>
        ) : null}

        <Collapse
          id="dsh-notify-cache"
          title={t('settings.cache.label')}
          description={t('settings.cache.hint')}
          count={volumeCache.count}
          open={cacheOpen}
          onToggle={() => setCacheOpen(!cacheOpen)}
        >
          {volumeCache.controls}
        </Collapse>

        <Collapse
          id="dsh-notify-sounds"
          title={t('settings.soundLibrary.title')}
          description={t('settings.soundLibrary.hint')}
          count={fmt(t('settings.soundLibrary.count'), { count: String(library.custom.length) })}
          open={soundsOpen}
          onToggle={() => {
            setSoundsOpen(!soundsOpen)
          }}
        >
          <div className="dsh_notify_customControls">
            <span className="dsh_notify_cacheText">
              {library.custom.length === 0
                ? t('settings.soundLibrary.empty')
                : fmt(t('settings.soundLibrary.count'), { count: String(library.custom.length) })}
            </span>
            <button
              type="button"
              className="dsh_notify_button"
              onClick={() => {
                void addCustomSound()
              }}
            >
              {t('settings.soundLibrary.add')}
            </button>
          </div>
          {library.custom.length === 0 ? null : (
            <ul className="dsh_notify_soundList">
              {library.custom.map(item => (
                <li key={item.id} className="dsh_notify_soundItem">
                  <div className="dsh_notify_soundItemMain">
                    {renaming === item.id ? (
                      <input
                        className="dsh_notify_renameInput"
                        value={renameDraft}
                        maxLength={60}
                        autoFocus
                        aria-label={t('settings.soundLibrary.rename')}
                        onChange={event => {
                          setRenameDraft(event.target.value)
                        }}
                        onKeyDown={event => {
                          if (event.key === 'Enter') void commitRename(item.id)
                          if (event.key === 'Escape') setRenaming(null)
                        }}
                      />
                    ) : (
                      <>
                        <span className="dsh_notify_soundItemName" title={item.name}>{item.name}</span>
                        <span className="dsh_notify_soundItemSize">{formatBytes(item.bytes)}</span>
                      </>
                    )}
                  </div>
                  <div className="dsh_notify_soundItemActions">
                    {renaming === item.id ? (
                      <>
                        <button
                          type="button"
                          className="dsh_notify_iconButton"
                          onClick={() => {
                            void commitRename(item.id)
                          }}
                        >
                          {t('settings.soundLibrary.renameSave')}
                        </button>
                        <button
                          type="button"
                          className="dsh_notify_iconButton"
                          onClick={() => {
                            setRenaming(null)
                          }}
                        >
                          {t('settings.textEditor.cancel')}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="dsh_notify_iconButton"
                          onClick={() => {
                            setLibraryNote(null)
                            setRenaming(item.id)
                            setRenameDraft(item.name)
                          }}
                        >
                          {t('settings.soundLibrary.rename')}
                        </button>
                        <button
                          type="button"
                          className="dsh_notify_iconButton dsh_notify_danger"
                          onClick={() => {
                            setLibraryNote(null)
                            setSoundConfirm(item.id)
                          }}
                        >
                          {t('settings.soundLibrary.remove')}
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {soundConfirm === null ? null : (
            <div className="dsh_notify_confirm">
              <span>
                {fmt(t('settings.soundLibrary.removeConfirm'), {
                  name: library.custom.find(item => item.id === soundConfirm)?.name ?? soundConfirm,
                })}
              </span>
              <button
                type="button"
                className="dsh_notify_button dsh_notify_dangerButton"
                onClick={() => {
                  if (soundConfirm !== null) void removeCustomSound(soundConfirm)
                }}
              >
                {t('settings.textLibrary.delete')}
              </button>
              <button
                type="button"
                className="dsh_notify_button"
                onClick={() => {
                  setSoundConfirm(null)
                }}
              >
                {t('settings.textEditor.cancel')}
              </button>
            </div>
          )}
          <div className="dsh_notify_rowDesc">
            {fmt(t('settings.soundLibrary.desc'), { path: '%LOCALAPPDATA%\\dsh-notify\\custom' })}
          </div>
          {library.ffmpeg ? null : (
            <div className="dsh_notify_warn">
              <div>{t('settings.soundLibrary.ffmpegMissing')}</div>
              <div className="dsh_notify_warnHint">{t('settings.soundLibrary.ffmpegInstall')}</div>
            </div>
          )}
          {libraryNote === null ? null : <div className="dsh_notify_note">{libraryNote}</div>}
          {transcodeCache.controls}
        </Collapse>

        <Collapse
          id="dsh-notify-texts"
          title={t('settings.textLibrary.title')}
          description={t('settings.textLibrary.desc')}
          count={fmt(t('settings.textLibrary.count'), { count: String(textCount) })}
          open={textsOpen}
          onToggle={() => {
            setTextsOpen(!textsOpen)
          }}
        >
          <TextManager
            scenarios={visibleScenarios}
            library={texts}
            t={t}
            labelOf={scenarioLabel}
            partsOf={previewParts}
            fallbackOf={previewFallback}
            onSave={(scenario, draft, id) => props.texts.save(scenario, draft, id)}
            onDelete={(scenario, id) => props.texts.remove(scenario, id)}
          />
        </Collapse>
        </div>
      </div>

    </section>
  )
}
