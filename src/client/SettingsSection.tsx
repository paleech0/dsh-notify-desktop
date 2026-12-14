/** DSH desktop notification settings. One expandable row owns each rule. */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactElement, ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { DEFAULT_SETTINGS, type NotifyMode, type NotifySettings, type PluginLanguage, type SoundId, type SoundLibrary } from '../types.ts'
import {
  SCENARIO_IDS,
  type NotifyScenario,
} from '../scenarios.ts'
import { fmt, type NotifyKey } from './locales.ts'
import type { TemplateParts } from './template.ts'
import type { SoundCacheInfo } from './notifier.ts'
import { shortScenarioKey } from './notifier.ts'
import { SoundPicker } from './SoundPicker.tsx'
import { TextPicker } from './TextPicker.tsx'
import { ReminderSettings, REMIND_MODE_KEYS } from './ReminderSettings.tsx'
import { TextManager } from './TextManager.tsx'
import { scenarioEnabled } from './decision.ts'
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
  /** Read the transcoded-wav cache size (null when the host is unreachable). */
  cacheInfo: () => Promise<SoundCacheInfo | null>
  /** Empty the transcoded-wav cache. */
  clearCache: () => Promise<SoundCacheInfo | null>
  /** Translate one key in the plugin's own language (not the DSH locale seat). */
  tr: (key: NotifyKey, params?: Record<string, string>) => string
  /** The language the plugin copy uses right now. */
  language: () => ResolvedLanguage
  /** Pin the plugin language. */
  setLanguage: (value: PluginLanguage) => void
  /** Re-render when the effective language changes (the store or the DSH locale). */
  subscribeLanguage: (listener: () => void) => () => void
}

/** Full section props: runtime share + injected face + the locale seat. */
export type NotifySectionProps =
  & PropsRuntime<'settings.section'>
  & InjectFace<NotifySectionInjected>
  & PropsLocale<'notify'>

/** Inherit the settings navigation's size and selected colour. */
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

/** The checkbox owns delivery only. Opening a row never changes this value. */
function Toggle(props: {
  id: string
  checked: boolean
  label: string
  describedBy?: string
  disabled?: boolean
  onChange: (checked: boolean) => void
}): ReactElement {
  return (
    <input
      id={props.id}
      type="checkbox"
      role="switch"
      className="dsh_notify_switch"
      aria-label={props.label}
      aria-describedby={props.describedBy}
      checked={props.checked}
      disabled={props.disabled}
      onChange={event => props.onChange(event.target.checked)}
    />
  )
}

/** A rule and its editor stay together even when its switch is off. */
function ScenarioRow(props: {
  scenario: NotifyScenario
  title: string
  summary: string
  control: ReactNode
  children: ReactNode
}): ReactElement {
  const [open, setOpen] = useState(false)
  const id = 'dsh-notify-editor-' + props.scenario
  return (
    <div className="dsh_notify_scenarioRow" data-scenario={props.scenario}>
      <div className="dsh_notify_rule">
        <button
          type="button"
          className="dsh_notify_ruleHeader"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => setOpen(!open)}
        >
          <span className="dsh_notify_pickerCaretSmall" data-open={open} aria-hidden="true" />
          <span className="dsh_notify_scenarioName">{props.title}</span>
          {!open && props.summary && (
            <span className="dsh_notify_summary" title={props.summary}>{props.summary}</span>
          )}
        </button>
        {props.control}
      </div>
      {open && (
        <div id={id} className="dsh_notify_details" role="group" aria-label={props.title}>
          {props.children}
        </div>
      )}
    </div>
  )
}

/** An independently expandable library. */
function Collapse(props: {
  id: string
  title: string
  count: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}): ReactElement {
  return (
    <div className="dsh_notify_collapse">
      <button
        type="button"
        className="dsh_notify_collapseHeader"
        id={props.id}
        aria-controls={props.open ? props.id + '-body' : undefined}
        aria-expanded={props.open}
        onClick={props.onToggle}
      >
        <span className="dsh_notify_pickerCaretSmall" data-open={props.open} aria-hidden="true" />
        <span className="dsh_notify_collapseLabel">{props.title}</span>
        <span className="dsh_notify_collapseCount">{props.count}</span>
      </button>
      {props.open ? <div id={props.id + '-body'} className="dsh_notify_collapseBody">{props.children}</div> : null}
    </div>
  )
}

/** The switch-valued settings keys (everything but the reminder delay). */
type BooleanField = {
  [K in keyof NotifySettings]: NotifySettings[K] extends boolean ? K : never
}[keyof NotifySettings]

/** The turn-outcome switches, in presentation order. */
const OUTCOMES: ReadonlyArray<{ field: BooleanField; scenario: NotifyScenario }> = [
  { field: 'notifyCompleted', scenario: 'completed' },
  { field: 'notifyError', scenario: 'error' },
  { field: 'notifyAborted', scenario: 'aborted' },
  { field: 'notifyBlocked', scenario: 'blocked' },
  { field: 'notifyMaxTokens', scenario: 'max-tokens' },
]

/** The waiting-on-you switches, in presentation order. */
const PENDING: ReadonlyArray<{ field: BooleanField; scenario: NotifyScenario }> = [
  { field: 'notifyApproval', scenario: 'approval' },
  { field: 'notifyQuestion', scenario: 'question' },
  { field: 'notifyPlanReview', scenario: 'plan-review' },
]

/** The delivery modes, in presentation order. */
const MODES: ReadonlyArray<{ value: NotifyMode; labelKey: NotifyKey }> = [
  { value: 'both', labelKey: 'settings.mode.both' },
  { value: 'notify', labelKey: 'settings.mode.notify' },
  { value: 'sound', labelKey: 'settings.mode.sound' },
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

/** The display name of each situation. */
const SCENARIO_LABEL_KEYS: Readonly<Record<NotifyScenario, NotifyKey>> = {
  completed: 'settings.scenario.completed',
  error: 'settings.scenario.error',
  aborted: 'settings.scenario.aborted',
  blocked: 'settings.scenario.blocked',
  'max-tokens': 'settings.scenario.maxTokens',
  approval: 'settings.scenario.approval',
  question: 'settings.scenario.question',
  'plan-review': 'settings.scenario.planReview',
  reminder: 'settings.scenario.reminder',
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

/** The three language choices, in display order. */
const LANGUAGE_OPTIONS: readonly { readonly value: PluginLanguage; readonly labelKey: NotifyKey }[] = [
  { value: 'auto', labelKey: 'settings.language.auto' },
  { value: 'zh', labelKey: 'settings.language.zh' },
  { value: 'en', labelKey: 'settings.language.en' },
]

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
  const [previewError, setPreviewError] = useState<{ scenario: NotifyScenario; key: NotifyKey } | null>(null)
  const [cache, setCache] = useState<SoundCacheInfo | null>(null)
  const [cacheNote, setCacheNote] = useState<string | null>(null)
  const [library, setLibrary] = useState<SoundLibrary>({ author: [], custom: [], ffmpeg: true })
  const [libraryNote, setLibraryNote] = useState<string | null>(null)
  const [soundConfirm, setSoundConfirm] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [soundsOpen, setSoundsOpen] = useState(false)
  const [textsOpen, setTextsOpen] = useState(false)
  const t = props.tr
  const readCache = props.cacheInfo
  const wipeCache = props.clearCache
  const readLibrary = props.loadLibrary
  // Language and both libraries stay editable even when delivery is off.
  const formEnabled = settings.enabled

  useEffect(() => {
    void readCache().then(info => {
      setCache(info)
    }, () => undefined)
    void readLibrary().then(next => {
      setLibrary(next)
    }, () => undefined)
  }, [readCache, readLibrary])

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
      setLibraryNote(t('settings.soundLibrary.addFailed'))
      return
    }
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
    if (settings.mode !== 'notify' && fromLibrary && !known) {
      setPreviewError({ scenario, key: 'settings.soundLibrary.missing' })
      return
    }
    if (settings.mode !== 'notify' && !library.ffmpeg && needsFfmpeg(sound)) {
      setPreviewError({ scenario, key: 'settings.soundLibrary.ffmpegPreview' })
      return
    }
    setPreviewError(null)
    props.previewScenario(scenario)
  }

  /** The label of one situation. */
  const scenarioLabel = (scenario: NotifyScenario): string => t(SCENARIO_LABEL_KEYS[scenario])

  /** The placeholder values one editor preview renders with. */
  const previewParts = (scenario: NotifyScenario): TemplateParts => ({
    workspace: t('notify.previewWorkspace'),
    status: t(shortScenarioKey(scenario)),
    body: t('notify.previewSampleBody'),
    ...(scenario === 'reminder' ? { minutes: String(settings.remindAfterMinutes) } : {}),
  })

  /** The body fallback of one situation's built-in wording. */
  const previewFallback = (scenario: NotifyScenario): string => {
    switch (scenario) {
      case 'approval':
      case 'question':
      case 'plan-review':
        return t('notify.pendingBody')
      case 'reminder':
        return fmt(t('notify.reminderBody'), { minutes: String(settings.remindAfterMinutes) })
      default:
        return t('notify.emptyBody')
    }
  }

  const textCount = SCENARIO_IDS.reduce((sum, scenario) => sum + texts[scenario].length, 0)

  const summaryOf = (scenario: NotifyScenario): string => {
    if (scenario === 'reminder') {
      return fmt(t('settings.remind.summary'), { minutes: String(settings.remindAfterMinutes) })
        + ' · ' + t(REMIND_MODE_KEYS[settings.reminderMode])
    }
    const sound = settings.sounds[scenario]
    const text = texts[scenario].find(item => item.id === settings.texts[scenario])
    return [
      settings.mode !== 'notify' && sound !== DEFAULT_SETTINGS.sounds[scenario] && soundLabel(sound),
      settings.mode !== 'sound' && text?.name,
    ].filter(Boolean).join(' · ')
  }

  const rule = ({ scenario, field }: { scenario: NotifyScenario; field?: BooleanField }): ReactElement => {
    const title = scenarioLabel(scenario)
    const disabled = !formEnabled || !scenarioEnabled(settings, scenario)
    return (
      <ScenarioRow
        key={scenario} scenario={scenario} title={title} summary={summaryOf(scenario)}
        control={field && (
          <Toggle
            id={'dsh-notify-' + field}
            checked={settings[field]}
            disabled={!formEnabled}
            label={title}
            onChange={checked => props.set({ [field]: checked })}
          />
        )}
      >
        {scenario === 'completed' && (
          <div className="dsh_notify_completionOptions">
            <div className="dsh_notify_generalRow">
              <label htmlFor="dsh-notify-notifySubagentCompleted">{t('settings.subagentCompleted')}</label>
              <Toggle
                id="dsh-notify-notifySubagentCompleted"
                checked={settings.notifySubagentCompleted}
                disabled={disabled}
                label={t('settings.subagentCompleted')}
                onChange={notifySubagentCompleted => props.set({ notifySubagentCompleted })}
              />
            </div>
            <div>
              <div className="dsh_notify_generalRow">
                <label htmlFor="dsh-notify-silence-mnemon-idle-review">{t('settings.silenceMnemonIdleReview')}</label>
                <Toggle
                  id="dsh-notify-silence-mnemon-idle-review"
                  checked={settings.silenceMnemonIdleReview}
                  disabled={disabled}
                  label={t('settings.silenceMnemonIdleReview')}
                  describedBy="dsh-notify-mnemon-hint"
                  onChange={silenceMnemonIdleReview => props.set({ silenceMnemonIdleReview })}
                />
              </div>
              <div id="dsh-notify-mnemon-hint" className="dsh_notify_rowDesc">
                {t('settings.silenceMnemonIdleReviewDesc')}
              </div>
            </div>
          </div>
        )}
        {scenario === 'reminder' && <ReminderSettings settings={settings} set={props.set} tr={t} />}
        <div className="dsh_notify_choices">
          <div className="dsh_notify_field">
            <span>{t('settings.scenario.sound')}</span>
            <SoundPicker
              value={settings.sounds[scenario]}
              library={library}
              labelOf={soundLabel}
              t={t}
              disabled={disabled}
              onPick={chosen => {
                setPreviewError(null)
                props.set({ sounds: { ...settings.sounds, [scenario]: chosen } })
              }}
            />
          </div>
          <div className="dsh_notify_field">
            <span>{t('settings.scenario.text')}</span>
            <TextPicker
              value={settings.texts[scenario]}
              options={texts[scenario]}
              t={t}
              disabled={disabled}
              onPick={chosen => props.set({ texts: { ...settings.texts, [scenario]: chosen } })}
            />
          </div>
          <button
            type="button" className="dsh_notify_button dsh_notify_scenarioPreview"
            disabled={disabled}
            onClick={() => preview(scenario)}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4.5 2.8 13 8l-8.5 5.2z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
            {t('settings.scenario.preview')}
          </button>
        </div>
        {previewError?.scenario === scenario && (
          <div role="alert" className="dsh_notify_error">{t(previewError.key)}</div>
        )}
      </ScenarioRow>
    )
  }

  return (
    <section className="dsh_notify_section" lang={language === 'zh' ? 'zh-CN' : 'en'}>
      <header className="dsh_notify_header">
        <h2>{t('settings.title')}</h2>
        <div
          className="dsh_notify_segments dsh_notify_langSwitch"
          role="group"
          aria-label={t('settings.language.label')}
        >
          {LANGUAGE_OPTIONS.map(option => (
            <button
              key={option.value} type="button"
              className="dsh_notify_langOption"
              aria-pressed={settings.language === option.value}
              title={option.value === 'auto' ? t('settings.language.autoHint') : undefined}
              onClick={() => props.setLanguage(option.value)}
            >
              {t(option.labelKey)}
            </button>
          ))}
        </div>
      </header>
      <div className="dsh_notify_group">
        <div className="dsh_notify_general">
          <div className="dsh_notify_generalRow">
            <label htmlFor="dsh-notify-enabled">{t('settings.enabled')}</label>
            <button
              type="button"
              className="dsh_notify_button dsh_notify_test"
              disabled={!formEnabled}
              title={t('settings.test.desc')}
              aria-description={t('settings.test.desc')}
              onClick={props.sendTest}
            >
              {t('settings.test.button')}
            </button>
            <Toggle
              id="dsh-notify-enabled"
              checked={settings.enabled}
              label={t('settings.enabled')}
              onChange={enabled => props.set({ enabled })}
            />
          </div>
          <div className="dsh_notify_rowDesc">{t(formEnabled ? 'settings.subtitle' : 'settings.disabled')}</div>
        </div>
        <div className="dsh_notify_generalRow dsh_notify_delivery">
          <span>{t('settings.mode.label')}</span>
          <div className="dsh_notify_segments" role="radiogroup" aria-label={t('settings.mode.label')}>
            {MODES.map(mode => (
              <label key={mode.value} className="dsh_notify_mode">
                <input
                  type="radio"
                  name="dsh-notify-mode"
                  value={mode.value}
                  disabled={!formEnabled}
                  checked={settings.mode === mode.value}
                  onChange={() => {
                    setPreviewError(null)
                    props.set({ mode: mode.value })
                  }}
                />
                <span>{t(mode.labelKey)}</span>
              </label>
            ))}
          </div>
        </div>
      </div>

      <div className="dsh_notify_groupHead">
        <h3>{t('settings.situations.turnTitle')}</h3>
        <span className="dsh_notify_rowDesc">{t('settings.expandHint')}</span>
      </div>
      <div className="dsh_notify_group">{OUTCOMES.map(rule)}</div>

      <h3>{t('settings.situations.pendingTitle')}</h3>
      <div className="dsh_notify_group">
        {PENDING.map(rule)}
        {scenarioEnabled(settings, 'reminder') && rule({ scenario: 'reminder' })}
      </div>

      <h3>{t('settings.libraries')}</h3>
      <div className="dsh_notify_group">
        <Collapse
          id="dsh-notify-sounds"
          title={t('settings.soundLibrary.title')}
          count={fmt(t('settings.soundLibrary.count'), { count: String(library.custom.length) })}
          open={soundsOpen}
          onToggle={() => {
            setSoundsOpen(!soundsOpen)
          }}
        >
          <div className="dsh_notify_customControls">
            {library.custom.length === 0 && (
              <span className="dsh_notify_cacheText">{t('settings.soundLibrary.empty')}</span>
            )}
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

          <div className="dsh_notify_cacheBlock">
            <div className="dsh_notify_customControls">
              <span className="dsh_notify_soundLabel">{t('settings.cache.label')}</span>
              <span className="dsh_notify_cacheText">
                {cache === null || cache.files === 0
                  ? t('settings.cache.empty')
                  : fmt(t('settings.cache.inUse'), {
                    files: String(cache.files),
                    size: formatBytes(cache.bytes),
                  })}
              </span>
              <button
                type="button"
                className="dsh_notify_button"
                onClick={() => {
                  void wipeCache().then(result => {
                    if (result === null) {
                      setCacheNote(t('settings.cache.failed'))
                      return
                    }
                    setCache({ files: 0, bytes: 0 })
                    setCacheNote(fmt(t('settings.cache.cleared'), {
                      files: String(result.files),
                      size: formatBytes(result.bytes),
                    }))
                  }, () => undefined)
                }}
              >
                {t('settings.cache.clear')}
              </button>
            </div>
            <div className="dsh_notify_rowDesc">{t('settings.cache.desc')}</div>
            {cacheNote === null ? null : <div className="dsh_notify_note">{cacheNote}</div>}
          </div>
        </Collapse>

        <Collapse
          id="dsh-notify-texts"
          title={t('settings.textLibrary.title')}
          count={fmt(t('settings.textLibrary.count'), { count: String(textCount) })}
          open={textsOpen}
          onToggle={() => {
            setTextsOpen(!textsOpen)
          }}
        >
          <TextManager
            scenarios={SCENARIO_IDS}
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
    </section>
  )
}
