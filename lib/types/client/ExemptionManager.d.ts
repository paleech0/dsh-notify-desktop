import type { ReactElement } from 'react';
import type { NotifySettings } from '../types.ts';
import type { NotifyKey } from './locales.ts';
import { type SessionChoiceData } from './session-choices.ts';
/** Props of {@link ExemptionManager}. */
export interface ExemptionManagerProps {
    readonly settings: NotifySettings;
    readonly set: (patch: Partial<NotifySettings>) => void;
    readonly t: (key: NotifyKey, params?: Record<string, string>) => string;
    /** Current picker model (stable reference until sessions/workspaces change). */
    readonly sessionChoices: () => SessionChoiceData;
    readonly subscribeSessionChoices: (listener: () => void) => () => void;
    /** True while the master switch is off; mirrors the other delivery controls. */
    readonly disabled?: boolean;
}
/**
 * Render active exemptions and the add-session picker.
 * @param props - settings, setter, translator and live picker model.
 * @returns the block.
 */
export declare function ExemptionManager(props: ExemptionManagerProps): ReactElement;
