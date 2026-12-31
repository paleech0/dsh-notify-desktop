import type { ReactElement } from 'react';
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import { type NotifySettings, type PluginLanguage, type SoundLibrary } from '../types.ts';
import { type NotifyScenario } from '../scenarios.ts';
import { type NotifyKey } from './locales.ts';
import type { SoundCacheKind } from '../protocol.ts';
import type { SoundCacheInfo } from './notifier.ts';
import type { SessionChoiceData } from './session-choices.ts';
import type { SettingsStore } from './settings.ts';
import type { TextStore } from './texts.ts';
import type { ResolvedLanguage } from './language.ts';
/** Injected business face of the section. */
export interface NotifySectionInjected {
    /** The live settings store. */
    store: SettingsStore;
    /** Persist one patch. */
    set: (patch: Partial<NotifySettings>) => void;
    /** Show the test notification: fixed copy, fixed default sound. */
    sendTest: () => void;
    /** Audition one situation the way the current delivery mode would. */
    previewScenario: (scenario: NotifyScenario) => void;
    /** The saved popup texts, loaded from the host. */
    texts: TextStore;
    /** Open the Windows file picker and return the chosen wav path ('' = cancelled). */
    pickFile: () => Promise<string>;
    /** Read the sound library: the plugin's sounds and the user's imports. */
    loadLibrary: () => Promise<SoundLibrary>;
    /** Copy one picked file into the custom-sound folder; its name, or null. */
    importSound: (file: string) => Promise<string | null>;
    /** Delete one imported custom sound. */
    deleteSound: (id: string) => Promise<boolean>;
    /** Rename one imported sound; resolves to its new id, or null when refused. */
    renameSound: (id: string, name: string) => Promise<string | null>;
    /** Read just the selected cache (null for old or unreachable hosts). */
    cacheInfo: (kind: SoundCacheKind) => Promise<SoundCacheInfo | null>;
    /** Clear just the selected cache. */
    clearCache: (kind: SoundCacheKind) => Promise<SoundCacheInfo | null>;
    /** Translate one key in the plugin's own language (not the DSH locale seat). */
    tr: (key: NotifyKey, params?: Record<string, string>) => string;
    /** The language the plugin copy uses right now. */
    language: () => ResolvedLanguage;
    /** Pin the plugin language. */
    setLanguage: (value: PluginLanguage) => void;
    /** Re-render when the effective language changes (the store or the DSH locale). */
    subscribeLanguage: (listener: () => void) => () => void;
    /** Current selectable sessions for the temporary-exemption picker. */
    sessionChoices: () => SessionChoiceData;
    /** Subscribe to session/workspace list changes. */
    subscribeSessionChoices: (listener: () => void) => () => void;
}
/** Full section props: runtime share + injected face + the locale seat. */
export type NotifySectionProps = PropsRuntime<'settings.section'> & InjectFace<NotifySectionInjected> & PropsLocale<'notify'>;
/** Inherit the settings navigation's size and selected colour: a small bell. */
export declare function NotifySectionIcon({ size }: {
    size?: number;
}): ReactElement;
/**
 * The notification settings section.
 * @param props - section props supplied by the settings slot.
 * @returns the rendered section.
 */
export declare function NotifySettingsSection(props: NotifySectionProps): ReactElement;
