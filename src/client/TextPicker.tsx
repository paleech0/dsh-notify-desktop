/**
 * The popup-text picker for one situation.
 *
 * Same shape as {@link SoundPicker}: a trigger that shows the current choice and
 * a floating panel with two level-one groups — the built-in default wording and
 * the situation's own saved texts (at most {@link TEXT_LIMIT_PER_SCENARIO}).
 * The panel is flat (no second click to expand a group): with two short lists
 * the extra fold only costs a click.
 */
import { Picker } from './Picker.tsx'
import type { ReactElement } from 'react'
import { DEFAULT_TEXT_CHOICE } from '../types.ts'
import { TEXT_LIMIT_PER_SCENARIO, type TextTemplate } from '../scenarios.ts'
import type { NotifyKey } from './locales.ts'

/** Props of {@link TextPicker}. */
export interface TextPickerProps {
  /** The stored choice: 'default' or a template id. */
  readonly value: string
  /** The situation's saved templates. */
  readonly options: readonly TextTemplate[]
  /** Locale lookup. */
  readonly t: (key: NotifyKey) => string
  /** Grey the trigger out (the master switch is off); the value stays. */
  readonly disabled?: boolean
  /** Called with the newly chosen choice id. */
  readonly onPick: (choice: string) => void
}

/**
 * Render the picker.
 * @param props - see {@link TextPickerProps}.
 * @returns the trigger and, while open, the two-section panel.
 */
export function TextPicker(props: TextPickerProps): ReactElement {
  const chosen = props.value === DEFAULT_TEXT_CHOICE
    ? undefined
    : props.options.find(entry => entry.id === props.value)
  const label = props.value === DEFAULT_TEXT_CHOICE
    ? props.t('settings.text.default')
    : chosen === undefined
      ? props.t('settings.text.missing')
      : chosen.name

  const choose = (id: string, close: () => void): void => {
    props.onPick(id)
    close()
  }

  return (
    <Picker
      className="dsh_notify_textPicker"
      label={props.t('settings.text.pickerLabel')}
      value={label}
      disabled={props.disabled}
    >
      {close => (
        <>
          <button
            type="button" role="option"
            aria-selected={props.value === DEFAULT_TEXT_CHOICE}
            className="dsh_notify_pickerOption"
            onClick={() => choose(DEFAULT_TEXT_CHOICE, close)}
          >
            {props.t('settings.text.default')}
          </button>
          <div className="dsh_notify_pickerHeaderStatic" role="presentation">
            <span>{props.t('settings.text.custom')}</span>
            <span className="dsh_notify_pickerCount">{props.options.length + '/' + TEXT_LIMIT_PER_SCENARIO}</span>
          </div>
          {props.options.length === 0 ? (
            <div className="dsh_notify_pickerEmpty">{props.t('settings.text.empty')}</div>
          ) : props.options.map(option => (
            <button
              key={option.id}
              type="button" role="option"
              aria-selected={option.id === props.value}
              className="dsh_notify_pickerOption"
              title={option.title}
              onClick={() => choose(option.id, close)}
            >
              {option.name}
            </button>
          ))}
        </>
      )}
    </Picker>
  )
}
