import type { ReactElement } from 'react';
import { type NotifySettings, type ReminderMode } from '../types.ts';
import type { NotifyKey } from './locales.ts';
import type { NotifySectionInjected } from './SettingsSection.tsx';
export declare const REMIND_MODE_KEYS: Record<ReminderMode, NotifyKey>;
/** The reminder shares the waiting switches, with no extra on/off setting. */
export declare function ReminderSettings({ settings, tr: t, set }: Pick<NotifySectionInjected, 'set' | 'tr'> & {
    settings: NotifySettings;
}): ReactElement;
