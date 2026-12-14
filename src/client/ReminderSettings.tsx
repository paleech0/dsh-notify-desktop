import { useState } from 'react'
import type { ReactElement } from 'react'
import { REMINDER_MODES, type NotifySettings, type ReminderMode } from '../types.ts'
import type { NotifyKey } from './locales.ts'
import { Picker } from './Picker.tsx'
import type { NotifySectionInjected } from './SettingsSection.tsx'

export const REMIND_MODE_KEYS: Record<ReminderMode, NotifyKey> = {
  once: 'settings.remind.mode.once',
  repeat: 'settings.remind.mode.repeat',
  sticky: 'settings.remind.mode.sticky',
}

const DESCRIPTIONS: Record<ReminderMode, NotifyKey> = {
  once: 'settings.remind.mode.onceDesc',
  repeat: 'settings.remind.mode.repeatDesc',
  sticky: 'settings.remind.mode.stickyDesc',
}

/** Let the field be empty while replacing a number, without persisting a blank. */
function Minutes(props: {
  label: string
  unit: string
  disabled: boolean
  value: number
  onChange: (value: number) => void
}): ReactElement {
  const [draft, setDraft] = useState<string>()
  return (
    <label className="dsh_notify_remindRow">
      <span>{props.label}</span>
      <span className="dsh_notify_duration">
        <input
          className="dsh_notify_number"
          type="number" min={1} max={240}
          disabled={props.disabled}
          value={draft ?? props.value}
          onChange={event => {
            setDraft(event.target.value)
            if (event.target.value !== '') props.onChange(event.target.valueAsNumber)
          }}
          onBlur={() => setDraft(undefined)}
        />
        {props.unit}
      </span>
    </label>
  )
}

/** The reminder shares the waiting switches, with no extra on/off setting. */
export function ReminderSettings({ settings, tr: t, set }: Pick<NotifySectionInjected, 'set' | 'tr'> & {
  settings: NotifySettings
}): ReactElement {
  const mode = settings.reminderMode
  return (
    <div className="dsh_notify_remindBlock">
      <Minutes
        label={t('settings.remind.prefix')} unit={t('settings.remind.unit')}
        disabled={!settings.enabled} value={settings.remindAfterMinutes}
        onChange={remindAfterMinutes => set({ remindAfterMinutes })}
      />
      <div className="dsh_notify_remindRow">
        <span>{t('settings.remind.modeLabel')}</span>
        <Picker
          className="dsh_notify_remindPicker" panelClassName="dsh_notify_remindPanel"
          label={t('settings.remind.modeLabel')} value={t(REMIND_MODE_KEYS[mode])}
          disabled={!settings.enabled}
        >
          {close => REMINDER_MODES.map(choice => (
            <button
              key={choice}
              type="button"
              role="option"
              aria-selected={mode === choice}
              className="dsh_notify_pickerOption dsh_notify_remindOption"
              onClick={() => {
                set({ reminderMode: choice })
                close()
              }}
            >
              {t(REMIND_MODE_KEYS[choice])}
            </button>
          ))}
        </Picker>
      </div>
      {mode === 'repeat' && (
        <Minutes
          label={t('settings.remind.every')} unit={t('settings.remind.unit')}
          disabled={!settings.enabled} value={settings.remindEveryMinutes}
          onChange={remindEveryMinutes => set({ remindEveryMinutes })}
        />
      )}
      <div className="dsh_notify_rowDesc">{t(DESCRIPTIONS[mode])}</div>
    </div>
  )
}
