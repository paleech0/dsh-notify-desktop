/**
 * Which identity the host uses when it raises a Windows toast.
 *
 * Windows attributes a toast to an AppUserModelID (AUMID), and shows the
 * application's display name and icon only when it can resolve that id: from a
 * Start-menu shortcut, or from a registry entry under
 * `HKCU\SOFTWARE\Classes\AppUserModelId\<id>` (see identity.ts). DSH releases
 * have used two shortcut identities: the historical Electron id
 * (`electron.app.DeepSeek Harness`) and the manifest id (`com.deepseek.dsh`),
 * and `CreateToastNotifier(...).Setting` is a coarse filter that reports both
 * as Enabled even when only one resolves.
 *
 * The host therefore registers its own stable AUMID at startup and the probe
 * prefers a fully registered entry. It never writes DSH's own ids. Until the
 * plugin-owned entry is registered, its Setting value is null and the Setting
 * tier skips it; the historical legacy id stays first among the fallback
 * candidates because current DSH 0.3.0-rc.2 installs still carry that shortcut.
 */

/** The plugin-owned identity the host registers (identity.ts) and the probe prefers. */
export const REGISTERED_IDENTITY_ID = 'paleech0.dsh-notify-desktop'

/** Candidate identities: our registered id first, then the DSH shortcut ids. */
export const AUMID_CANDIDATES: readonly string[] = Object.freeze([
  REGISTERED_IDENTITY_ID,
  'electron.app.DeepSeek Harness',
  'com.deepseek.dsh',
])

/**
 * Environment variable that overrides the candidate list.
 *
 * Semicolon-separated ids, tried in the written order. Empty or missing means
 * {@link AUMID_CANDIDATES}; it exists so a future identity can be adopted (or a
 * machine diagnosis forced) without rebuilding the plugin. An override that
 * omits {@link REGISTERED_IDENTITY_ID} also opts out of the startup registry
 * registration, giving an escape hatch from the HKCU side effect.
 */
export const AUMID_OVERRIDE_ENV = 'DSH_NOTIFY_AUMID'

/**
 * Resolve the candidate identities to try, in candidate order.
 * @param override - the raw override environment value, when set.
 * @returns a non-empty list: the override ids in order, else the built-in ones.
 */
export function aumidCandidates(override: string | undefined): readonly string[] {
  const ids = (override ?? '')
    .split(';')
    .map(id => id.trim())
    .filter(id => id !== '')
  return ids.length > 0 ? ids : AUMID_CANDIDATES
}

/**
 * Whether startup should register the plugin-owned toast identity.
 *
 * The registration is self-owned and never touches DSH's ids, but an explicit
 * `DSH_NOTIFY_AUMID` list that does not include our id means the user does not
 * want to use it; then there is no reason to write the registry at all.
 * @param override - the raw override environment value, when set.
 * @returns true when the plugin-owned id is one of the active candidates.
 */
export function shouldRegisterIdentity(override: string | undefined): boolean {
  return aumidCandidates(override).includes(REGISTERED_IDENTITY_ID)
}

/**
 * Read the identity the toast child printed.
 *
 * The child writes one `DSH_NOTIFY_AUMID=<id>` line before showing the toast;
 * the host mirrors it into the diagnostics ring, which is the only way to see
 * which identity an installed app actually used.
 * @param stdout - everything the toast child wrote to stdout.
 * @returns the chosen id, or undefined when the line is absent or empty.
 */
export function parseAumidLine(stdout: string): string | undefined {
  const match = /^DSH_NOTIFY_AUMID=(.+)$/m.exec(stdout)
  const value = match?.[1]?.trim()
  return value === undefined || value === '' ? undefined : value
}