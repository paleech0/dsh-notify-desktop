/**
 * The two-level sound picker.
 *
 * A native select cannot nest: its optgroups are one flat level, so the twenty
 * Windows sounds sat in the same list as everything else and made the control
 * unwieldy. This is a small popover instead - level one is the source (Windows /
 * author / custom), level two is that source's sounds - which keeps each row one
 * line tall and the list scannable.
 *
 * Right-clicking the trigger swaps the same popover to the situation's volume
 * control, so the row needs no extra column or permanent label.
 */
import { useEffect, useRef, useState } from 'react'
import { usePickerDismiss } from './use-picker-dismiss.ts'
import type { CSSProperties, ReactElement } from 'react'
import { SOUND_CHOICES, type SoundId, type SoundLibrary } from '../types.ts'
import { SOUND_VOLUME_DEFAULT, SOUND_VOLUME_MAX, SOUND_VOLUME_MIN, SOUND_VOLUME_STEP } from '../volume.ts'
import { fmt, type NotifyKey } from './locales.ts'

/** One sound offered by the picker. */
interface PickerItem {
  readonly id: SoundId
  readonly label: string
}

/** One collapsible group of sounds. */
interface PickerSection {
  readonly id: 'windows' | 'author' | 'custom'
  readonly label: string
  readonly items: readonly PickerItem[]
  /** Shown instead of the list when the group is empty. */
  readonly empty: string
}

/** Which group an id belongs to. */
function sectionOf(id: SoundId): PickerSection['id'] {
  if (id.startsWith('author:')) return 'author'
  if (id.startsWith('custom:')) return 'custom'
  return 'windows'
}

/** Props of {@link SoundPicker}. */
export interface SoundPickerProps {
  /** The chosen sound. */
  readonly value: SoundId
  /** The situation's current sound volume (0..100, default 50). */
  readonly volume: number
  /** Called with the new volume percentage from the right-click popover. */
  readonly onVolume: (volume: number) => void
  /** The library folders' current contents. */
  readonly library: SoundLibrary
  /** Resolve a sound id to its display label. */
  readonly labelOf: (id: SoundId) => string
  /** Locale lookup. */
  readonly t: (key: NotifyKey) => string
  /** Grey the trigger out (the master switch is off); the value stays. */
  readonly disabled?: boolean
  /** Called with the newly chosen sound. */
  readonly onPick: (id: SoundId) => void
}

/** Which popover the trigger currently shows. */
type PopoverMode = 'list' | 'volume' | null

/**
 * Render the picker.
 * @param props - see {@link SoundPickerProps}.
 * @returns the trigger and, while open, the grouped panel or volume panel.
 */
export function SoundPicker(props: SoundPickerProps): ReactElement {
  const [mode, setMode] = useState<PopoverMode>(null)
  // Collapsed by default: the Windows section alone holds twenty entries, and
  // an expanded one would push the other two sections out of the panel.
  const [expanded, setExpanded] = useState<PickerSection['id'] | null>(null)
  const root = useRef<HTMLDivElement | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const slider = useRef<HTMLInputElement | null>(null)

  usePickerDismiss(mode !== null, root, () => setMode(null))

  // Focusing the slider makes the arrow keys, Home and End adjust the volume;
  // closing the popover while the master switch is off follows the row state.
  useEffect(() => {
    if (mode === 'volume') slider.current?.focus()
  }, [mode])
  useEffect(() => {
    if (props.disabled === true && mode !== null) setMode(null)
  }, [props.disabled, mode])

  // The three sections carry twenty labels and two linear library lookups;
  // building them while the panel is closed was pure waste on every render.
  const sections: readonly PickerSection[] = mode !== 'list' ? [] : [
    {
      id: 'windows',
      label: props.t('settings.sounds.groupWindows'),
      items: SOUND_CHOICES.map(choice => ({ id: choice.id, label: props.labelOf(choice.id) })),
      empty: '',
    },
    {
      id: 'author',
      label: props.t('settings.sounds.groupAuthor'),
      // labelOf, not item.name: the shipped sounds carry Chinese file names and
      // borrow their display name from the locale table.
      items: props.library.author.map(item => ({ id: item.id, label: props.labelOf(item.id) })),
      empty: props.t('settings.sounds.authorEmpty'),
    },
    {
      id: 'custom',
      label: props.t('settings.sounds.groupCustom'),
      items: props.library.custom.map(item => ({ id: item.id, label: item.name })),
      empty: props.t('settings.sounds.customEmpty'),
    },
  ]

  const title = fmt(props.t('settings.volume.hint'), { percent: String(props.volume) })

  return (
    <div className="dsh_notify_picker" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="dsh_notify_pickerTrigger"
        aria-haspopup={mode === 'volume' ? 'dialog' : 'listbox'}
        aria-expanded={mode !== null}
        title={mode === 'list' ? undefined : title}
        disabled={props.disabled}
        onClick={() => {
          if (mode !== 'list') setExpanded(null)
          setMode(mode === 'list' ? null : 'list')
        }}
        onContextMenu={event => {
          event.preventDefault()
          if (props.disabled === true) return
          setMode(mode === 'volume' ? null : 'volume')
        }}
      >
        <span className="dsh_notify_pickerValue">{props.labelOf(props.value)}</span>
        <span className="dsh_notify_pickerCaret" aria-hidden="true" />
        {props.volume === SOUND_VOLUME_DEFAULT ? null : (
          <span className="dsh_notify_volumeDot" aria-hidden="true" />
        )}
      </button>
      {mode !== 'volume' ? null : (
        <div
          className="dsh_notify_pickerPanel dsh_notify_volumePanel"
          role="dialog"
          aria-label={props.t('settings.volume.title')}
          onKeyDown={event => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            setMode(null)
            trigger.current?.focus()
          }}
        >
          <div className="dsh_notify_volumeHead">
            <span className="dsh_notify_volumeTitle">{props.t('settings.volume.title')}</span>
            <span className="dsh_notify_volumeValue">{String(props.volume)}%</span>
          </div>
          <input
            ref={slider}
            type="range"
            className="dsh_notify_volumeSlider"
            min={SOUND_VOLUME_MIN}
            max={SOUND_VOLUME_MAX}
            step={SOUND_VOLUME_STEP}
            value={props.volume}
            disabled={props.disabled}
            aria-label={props.t('settings.volume.title')}
            aria-valuetext={String(props.volume) + '%'}
            style={{ '--dsh-notify-fill': String(props.volume) + '%' } as CSSProperties}
            onChange={event => {
              props.onVolume(Number(event.target.value))
            }}
          />
          <div className="dsh_notify_volumeFoot">
            <span className="dsh_notify_volumeBaseline">{props.t('settings.volume.baseline')}</span>
            <button
              type="button"
              className="dsh_notify_volumeReset"
              disabled={props.disabled === true || props.volume === SOUND_VOLUME_DEFAULT}
              onClick={() => {
                props.onVolume(SOUND_VOLUME_DEFAULT)
              }}
            >
              {props.t('settings.volume.reset')}
            </button>
          </div>
        </div>
      )}
      {mode !== 'list' ? null : (
        <div className="dsh_notify_pickerPanel" role="listbox" aria-label={props.t('settings.sounds.pickerLabel')}>
          {sections.map(section => (
            <div className="dsh_notify_pickerSection" key={section.id}>
              <button
                type="button"
                className="dsh_notify_pickerHeader"
                aria-expanded={expanded === section.id}
                onClick={() => {
                  setExpanded(expanded === section.id ? null : section.id)
                }}
              >
                <span className="dsh_notify_pickerCaretSmall" data-open={expanded === section.id} aria-hidden="true" />
                <span className="dsh_notify_pickerHeaderLabel">{section.label}</span>
                <span className="dsh_notify_pickerCount">{section.items.length}</span>
              </button>
              {expanded !== section.id ? null : section.items.length === 0 ? (
                <div className="dsh_notify_pickerEmpty">{section.empty}</div>
              ) : (
                <ul className="dsh_notify_pickerList">
                  {section.items.map(item => (
                    <li key={item.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={item.id === props.value}
                        className={'dsh_notify_pickerOption' + (item.id === props.value ? ' is-selected' : '')}
                        onClick={() => {
                          props.onPick(item.id)
                          setMode(null)
                        }}
                      >
                        {item.label}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}