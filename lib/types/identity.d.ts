/**
 * Toast identity registration for the plugin-owned AppUserModelID.
 *
 * Windows shows an application's name and icon on a toast only when it can
 * resolve the toast's AppUserModelID (AUMID). A Start-menu shortcut can carry
 * that id, or the per-user table under
 * `HKCU\SOFTWARE\Classes\AppUserModelId\<id>` can register `DisplayName` and
 * `IconUri`. The desktop app's shortcut identity changed between DSH releases
 * (legacy Electron id vs manifest id), so relying on a probe alone can pick an
 * id Windows reports as Enabled even though it resolves to no name or icon.
 *
 * Adapted from PR #3 by Jimzjy. The original registered DSH's own manifest id
 * in HKCU. This version registers a plugin-owned id instead (no collision with
 * DSH or another install), never overwrites an existing usable value, uses the
 * icon shipped inside the installed DSH app rather than a copied binary asset,
 * bounds every reg.exe child with a timeout/abort signal, and verifies writes
 * by reading them back. Nothing here can fail the plugin: a refused write only
 * falls back to the existing shortcut-based toast identity.
 */
import { spawn } from 'node:child_process';
/** The registry tool, fixed to System32 so PATH cannot redirect it. */
export declare const REG_EXE = "C:\\Windows\\System32\\reg.exe";
/** The per-user toast identity table. */
export declare const APP_USER_MODEL_ID_KEY_PREFIX = "HKCU\\SOFTWARE\\Classes\\AppUserModelId\\";
/** The name Windows shows on our toasts. */
export declare const IDENTITY_DISPLAY_NAME = "DeepSeek Harness";
/** Bounded lifetime of one reg.exe query/add child. */
export declare const IDENTITY_TIMEOUT_MS = 4000;
/**
 * Full reg.exe key path for one AppUserModelID.
 * @param id - the AUMID to read or register.
 * @returns the per-user registry path reg.exe accepts.
 */
export declare function identityKeyPath(id: string): string;
/**
 * Locate the DSH desktop app's own icon inside its installation directory.
 *
 * Only the path is stored in the registry; the image is never copied into the
 * plugin package. The caller's process is the DSH desktop executable, so its
 * `resources/icon.png` is the official 1024x1024 asset shipped in the app.
 * @param executablePath - the host executable; `process.execPath` at runtime.
 * @param fileExists - injectable existence check for tests.
 * @returns the absolute icon path, or undefined when that resource is absent.
 */
export declare function installedIdentityIcon(executablePath?: string, fileExists?: (path: string) => boolean): string | undefined;
/** The identity values read from one registry entry. */
export interface IdentityValues {
    /** The value of `DisplayName`, when present and non-empty. */
    displayName?: string;
    /** The value of `IconUri`, when present and non-empty. */
    iconUri?: string;
}
/** One registry value the identity entry is missing or needs repaired. */
export interface IdentityWrite {
    /** The registry value name (`DisplayName` or `IconUri`). */
    name: 'DisplayName' | 'IconUri';
    /** The full data to write. */
    data: string;
}
/**
 * Parse one `reg query` answer.
 *
 * Both REG_SZ and REG_EXPAND_SZ are recognized as existing values. Empty data
 * is treated as missing. Only the named values are read; unknown values in the
 * key are ignored and never rewritten.
 * @param stdout - everything the query child wrote.
 * @returns the values the entry carries (empty when the key is absent).
 */
export declare function parseRegQuery(stdout: string): IdentityValues;
/**
 * Decide which values need writing, without overwriting usable external ones.
 *
 * `DisplayName` is only added when missing or empty. `IconUri` is only added
 * when missing, or replaced when it points at a file that no longer exists and
 * differs from the installed icon we can prove is present. Existing valid
 * values from DSH, an installer or the user are left untouched.
 *
 * IconUri is written before DisplayName: the probe requires both fields, so a
 * partially written entry is never selected as a registered identity.
 * @param current - what the entry carries now.
 * @param displayName - the display name the toast should show.
 * @param iconPath - the installed app icon, or undefined when absent.
 * @param fileExists - injectable existence check for tests.
 * @returns the missing or broken values, in write order.
 */
export declare function identityValueWrites(current: IdentityValues, displayName: string, iconPath: string | undefined, fileExists?: (path: string) => boolean): IdentityWrite[];
/**
 * reg.exe argv that writes one value, creating the key when absent.
 * @param keyPath - the full registry key path.
 * @param write - the value to write.
 * @returns a static argv array; the data travels as one argument, never through a shell.
 */
export declare function identityAddArgs(keyPath: string, write: IdentityWrite): string[];
/** What this boot's identity pass did, for the diagnostics route. */
export interface IdentityState {
    /** The AUMID this pass ensured. */
    id: string;
    /** The display name the toast should show. */
    displayName: string;
    /** Whether the installed app icon was available for IconUri. */
    icon: 'present' | 'absent';
    /** The value names this pass actually wrote (empty = already current). */
    writes: string[];
    /** Whether the identity entry was read/verified successfully. */
    registered: boolean;
    /** A short failure description, when the pass did not complete. */
    error?: string;
}
/** Injected collaborators of {@link ensureToastIdentity}, for tests. */
export interface IdentityDeps {
    /** The plugin-owned AppUserModelID to register. */
    identityId: string;
    /** The installed app icon path, or undefined when the resource is absent. */
    iconPath: string | undefined;
    /** One diagnostics-ring line. */
    note: (line: string) => void;
    /** Receives the final state, on success and on failure. */
    onState: (state: IdentityState) => void;
    /** The spawn used for every reg.exe child. */
    spawn: typeof spawn;
    /** Optional bounded timeout per child (defaults to IDENTITY_TIMEOUT_MS). */
    timeoutMs?: number;
    /** Optional platform override for tests. */
    platform?: NodeJS.Platform;
    /** Optional file existence check for tests. */
    fileExists?: (path: string) => boolean;
    /** Aborted when the plugin is disposed; kills any in-flight reg.exe child. */
    signal?: AbortSignal;
}
/**
 * Ensure the plugin-owned toast identity is registered, fire-and-forget.
 *
 * Reads the HKCU entry first. A failed/timed-out query is not treated as an
 * empty key (no writes then). Missing or broken values are written, then read
 * back to verify. Every step survives failure: a refused write simply leaves
 * the existing shortcut-based candidates in charge.
 * @param deps - the identity to register and the collaborators to use.
 */
export declare function ensureToastIdentity(deps: IdentityDeps): Promise<void>;
