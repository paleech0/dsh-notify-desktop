import type { Context } from '@deepseek-ai/cordis';
import type { ServerResponse } from 'node:http';
/** Cordis plugin name (the Loader entry and the client bundle id). */
export declare const name = "dsh-notify-desktop";
/** Services required before load: the projection registry. */
export declare const inject: string[];
export { FOCUS_HEADER, FOCUS_ROUTE } from './protocol.ts';
/**
 * Raise the DSH window. The desktop shell owns the window, and its second
 * instance path (`dsh://open` -> single-instance -> restore/show/focus) is the
 * only supported way to bring it back from the tray; the renderer cannot.
 */
export declare function focusDesktopWindow(): void;
/** The diagnostics route (GET) used while bringing the projection seam up. */
export declare const DEBUG_ROUTE = "/dsh-notify/debug";
/**
 * Cache file name for a volume-scaled playback copy.
 * @param source - the source sound path.
 * @param volume - the volume percentage (clamped).
 * @returns a file name distinct from the baseline transcode entry.
 */
export declare function scaledCacheName(source: string, volume: unknown): string;
/**
 * Rename one imported custom sound, keeping its extension.
 * @param id - the 'custom:<file>' id to rename.
 * @param raw - the new display name the user typed.
 * @returns the file's new name, or a problem code.
 */
export declare function renameSound(id: unknown, raw: unknown): {
    name: string;
} | {
    problem: string;
};
/**
 * The hard cap on one request body (bytes of UTF-8 text).
 *
 * The route bodies are small by design; 256 KiB is far beyond any legitimate
 * use while still small enough that a hostile or buggy caller cannot make the
 * host buffer an unbounded body. The limit is enforced while streaming, not by
 * trusting `Content-Length`.
 */
export declare const MAX_BODY_BYTES: number;
/**
 * How reading a request body ended.
 *
 * The caller's `done` receives exactly one of these: the full body, or the
 * failure that stopped the read. `too-large` and `stream-error` are distinct so
 * the parser can answer each with the right status instead of collapsing both
 * into one "invalid" answer.
 */
export type BodyReadOutcome = {
    readonly ok: true;
    readonly body: string;
} | {
    readonly ok: false;
    readonly problem: 'too-large' | 'stream-error';
};
/**
 * The outcome of parsing one request body.
 *
 * This is the one place the four possible results are told apart: a successful
 * parse of *any* JSON value (JSON `null` included), a malformed body, a body
 * over {@link MAX_BODY_BYTES}, and a body whose stream failed. A handler can
 * therefore never mistake `null` — a legal JSON value — for a parse failure, and
 * never write a second response after the parser already answered one.
 */
export type BodyParseResult = {
    readonly ok: true;
    readonly value: unknown;
} | {
    readonly ok: false;
    readonly problem: 'too-large' | 'malformed-json' | 'stream-error';
};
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
export declare function parseJsonBody(outcome: BodyReadOutcome, res: ServerResponse): BodyParseResult;
/** One sound, resolved for the toast. */
interface HostSound {
    /** The event for the toast XML ('' when the toast stays silent). */
    readonly event: string;
    /** The absolute media path for the host to play, when the sound is a file. */
    readonly wav: string | undefined;
}
/** How one sound should be delivered for a requested volume. */
export interface ToastAudioPlan {
    /** The Windows toast audio event, or '' to keep the toast silent. */
    readonly event: string;
    /** The source wav to play (or scale first), if any. */
    readonly wav: string | undefined;
    /** Linear gain (1 = the historical level). */
    readonly gain: number;
    /** True when a system event must be resolved to its scheme wav first. */
    readonly resolveEvent: boolean;
}
/**
 * Decide how to play one sound at one volume.
 *
 * At the default 50% the existing toast path is kept byte for byte. A
 * different volume moves the sound to the host player, which needs the
 * scheme wav for `system:*` events because Windows toast audio has no volume.
 * @param chosen - the sound resolved by {@link hostSoundOf}.
 * @param volume - the requested percentage; clamped, defaulting to 50.
 * @returns the playback plan.
 */
export declare function planToastAudio(chosen: HostSound, volume: unknown): ToastAudioPlan;
/**
 * Convert a renderer toast tag into a short, Windows-safe Tag value.
 *
 * Windows identifies an Action Center entry by AppUserModelID + Tag + Group;
 * reusing the same tag replaces the old entry and can swallow the new banner.
 * Hashing keeps the resulting tag within Windows' 64-character limit and also
 * avoids persisting raw session/request ids in the Action Center database.
 * @param tag - the renderer's tag, when it sent one.
 * @returns a deterministic `dsh-notify-<32 hex>` tag, or '' when there was no tag.
 */
export declare function hostToastTag(tag: unknown): string;
/**
 * The identity half of the child script: pick the first candidate Windows can
 * actually resolve to a name and icon, or fall back safely.
 *
 * Tier 1 reads the registry entry the host itself registered (or an official
 * one): a key is only accepted when it carries a non-empty DisplayName and an
 * IconUri whose file exists. Tier 2 falls back to CreateToastNotifier().Setting
 * for shortcut-registered ids. Setting is coarse — DSH 0.3.0-rc.2 reports
 * Enabled for both its shortcut ids even when only one resolves — so the
 * plugin-owned id is skipped here until its registry entry passed tier 1;
 * that keeps the current legacy shortcut as the safe fallback while the
 * registration is absent, failed or still in flight. If neither tier matches,
 * the last candidate is used anyway because the sound can still play.
 *
 * The candidates arrive through the environment (never in the command text),
 * and the winner is printed so the host can put it in the diagnostics ring.
 */
export declare const AUMID_RESOLVE_LINES: readonly string[];
/**
 * The toast half of the child script: resolve the identity, build the XML from
 * the environment variable, show it through that identity.
 */
export declare const TOAST_SCRIPT_LINES: readonly string[];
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
export declare const MEDIA_SCRIPT_LINES: readonly string[];
/**
 * Build the toast XML for one notification.
 *
 * Split out from the spawn so the sticky shape (and its load-bearing dismiss
 * button) can be asserted without starting PowerShell.
 * @param title - toast headline.
 * @param body - toast body, already reduced to one line.
 * @param audio - the `<audio>` element chosen for this toast.
 * @param sticky - the dismiss-button label when the toast must stay on screen.
 * @param enhanced - true only after the plugin protocol was verified.
 * @returns the complete toast XML.
 */
export declare function buildToastXml(title: string, body: string, audio: string, sticky?: {
    readonly dismissLabel: string;
}, enhanced?: boolean): string;
/** Host-only options; normal host load calls apply(ctx) with the defaults. */
export interface HostApplyOptions {
    /** Set false in unit tests so apply never touches the real HKCU registry. */
    readonly registerIdentity?: boolean;
}
/**
 * Register the projection and the routes.
 *
 * Async on purpose: 0.2.2 returns an awaitable registration handle, and awaiting
 * it is the documented replacement for the deprecated `stateOf(session, key)`
 * read. The owning fiber still releases the registration on unload.
 * @param ctx - host cordis context.
 * @param options - host-only switches; tests disable the real registry pass.
 * The default also skips it under NODE_ENV=test so a future apply() test cannot
 * accidentally touch the developer's HKCU registry.
 */
export declare function apply(ctx: Context, options?: HostApplyOptions): Promise<void>;
