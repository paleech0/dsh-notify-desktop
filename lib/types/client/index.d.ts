/**
 * dsh-notify-desktop client half.
 *
 * Reads the host `notify` projection off the session list (the projection seam
 * delivers it for every session, so a background session notifies exactly like
 * the visible one), decides whether the signal deserves a Windows toast, shows
 * it, and — on click — raises the window and jumps to that session.
 *
 * Every situation carries its own sound and popup text. The sounds are a plain
 * settings map; the texts are saved by the host to disk and cached here, with
 * only the chosen template id in the settings.
 *
 * Nothing here extends a harness allowlist: the projection, the session list,
 * the settings slot, and the locale registry are all ordinary plugin seams.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis';
import type { NotifySettings } from '../types.ts';
/**
 * Required client services: the session list, the slot registry, the locale
 * registry, and the remote channel that forwards questions.
 */
export declare const inject: string[];
/** How often unanswered waits are re-checked, in milliseconds. */
export declare const REMINDER_TICK_MS = 30000;
/** How often the client polls the host's question queue, in milliseconds. */
export declare const QUESTION_POLL_MS = 2000;
/**
 * Whether a due reminder may be delivered to the desktop notification.
 *
 * A reminder is consumed only when a delivery really happens. A wait that is due
 * while it is muted (the window focused on the viewed session, a subagent
 * switched to `silent` mid-wait) must stay unconsumed, so if the user later
 * backgrounds the window or changes the gear, the same reminder fires then.
 * `once` and `sticky` would otherwise lose the only reminder they are allowed.
 * An active exemption bypasses the two session-level rules; the caller's
 * `dueReminders` already enforces the master and situation switches.
 * @param settings - the live settings.
 * @param subagentSilent - whether the session is a non-exempt subagent on the `silent` gear.
 * @param viewedMatch - whether the session is the one being viewed.
 * @param focused - whether the window has focus.
 * @param exempt - whether the session has an active temporary exemption.
 * @returns whether the desktop notification should fire.
 */
export declare function reminderDelivery(settings: NotifySettings, subagentSilent: boolean, viewedMatch: boolean, focused: boolean, exempt?: boolean): {
    desktop: boolean;
};
/**
 * Compose the notification surface.
 * @param ctx - client root context.
 */
export declare function apply(ctx: ClientContext): void;
