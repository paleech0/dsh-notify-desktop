/**
 * Temporary per-session exemptions: pure data helpers shared by the settings
 * section and the notification runner. An exemption bypasses only the two
 * session-level rules (viewed-session mode and the subagent gear); the master
 * switch and the situation switches are checked before these helpers apply.
 */
import type { NotifyMode, SessionExemption } from '../types.ts';
import type { SessionRowLike } from './session-choices.ts';
/** Rounds a freshly added exemption starts with. */
export declare const DEFAULT_EXEMPTION_ROUNDS = 3;
/** The smallest and largest round limits a user may set. */
export declare const MIN_EXEMPTION_ROUNDS = 1;
export declare const MAX_EXEMPTION_ROUNDS = 99;
/** Clamp a rounds value into 1..99; non-numeric input falls back to the default. */
export declare function clampRounds(value: unknown): number;
/**
 * Validate and bound the persisted exemptions array. Unknown shapes are
 * skipped, ids are non-empty strings, and a duplicate session id collapses to
 * its first entry so the list cannot grow unboundedly or carry two counters.
 * @param value - whatever was stored or posted.
 * @returns the clean list.
 */
export declare function clampExemptions(value: unknown): SessionExemption[];
/** Whether a session currently has an active exemption. */
export declare function isExempt(exemptions: readonly SessionExemption[], sessionId: string): boolean;
/**
 * Add or replace one exemption. Re-adding an already exempt session resets its
 * remaining rounds to the newly chosen value.
 */
export declare function addExemption(exemptions: readonly SessionExemption[], sessionId: string, rounds: number, mode?: NotifyMode): SessionExemption[];
/** Remove one session's exemption. */
export declare function removeExemption(exemptions: readonly SessionExemption[], sessionId: string): SessionExemption[];
/**
 * Consume finished turns from one session's exemption. The helper returns the
 * original array when that session is not exempt, and drops the entry once no
 * rounds remain so the normal rules apply from the next turn on.
 * @param exemptions - current list.
 * @param sessionId - session whose turn ended.
 * @param turns - how many finished turns to consume (default 1).
 * @returns the next list (same reference when nothing changed).
 */
export declare function consumeExemptionRound(exemptions: readonly SessionExemption[], sessionId: string, turns?: number): SessionExemption[];
/** Own settings win. Validate the entire delegated chain before trusting an ancestor. */
export declare function resolveExemption(sessionId: string, byId: Readonly<Record<string, SessionRowLike | undefined>>, exemptions: readonly SessionExemption[]): SessionExemption | undefined;
