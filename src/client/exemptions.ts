/**
 * Temporary per-session exemptions: pure data helpers shared by the settings
 * section and the notification runner. An exemption bypasses only the two
 * session-level rules (viewed-session mode and the subagent gear); the master
 * switch and the situation switches are checked before these helpers apply.
 */
import type { SessionExemption } from '../types.ts'

/** Rounds a freshly added exemption starts with. */
export const DEFAULT_EXEMPTION_ROUNDS = 3

/** The smallest and largest round limits a user may set. */
export const MIN_EXEMPTION_ROUNDS = 1
export const MAX_EXEMPTION_ROUNDS = 99


/** Clamp a rounds value into 1..99; non-numeric input falls back to the default. */
export function clampRounds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_EXEMPTION_ROUNDS
  return Math.min(MAX_EXEMPTION_ROUNDS, Math.max(MIN_EXEMPTION_ROUNDS, Math.round(value)))
}

/**
 * Validate and bound the persisted exemptions array. Unknown shapes are
 * skipped, ids are non-empty strings, and a duplicate session id collapses to
 * its first entry so the list cannot grow unboundedly or carry two counters.
 * @param value - whatever was stored or posted.
 * @returns the clean list.
 */
export function clampExemptions(value: unknown): SessionExemption[] {
  if (!Array.isArray(value)) return []
  const out: SessionExemption[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (raw === null || typeof raw !== 'object') continue
    const rec = raw as Record<string, unknown>
    const sessionId = typeof rec['sessionId'] === 'string' ? rec['sessionId'].trim() : ''
    if (sessionId === '' || seen.has(sessionId)) continue
    const rawRounds = rec['roundsLeft']
    if (typeof rawRounds !== 'number' || !Number.isFinite(rawRounds) || rawRounds <= 0) continue
    seen.add(sessionId)
    out.push({ sessionId, roundsLeft: Math.min(MAX_EXEMPTION_ROUNDS, Math.max(1, Math.round(rawRounds))) })
  }
  return out
}

/** Whether a session currently has an active exemption. */
export function isExempt(exemptions: readonly SessionExemption[], sessionId: string): boolean {
  if (sessionId === '') return false
  return exemptions.some(entry => entry.sessionId === sessionId && entry.roundsLeft > 0)
}

/**
 * Add or replace one exemption. Re-adding an already exempt session resets its
 * remaining rounds to the newly chosen value.
 */
export function addExemption(
  exemptions: readonly SessionExemption[],
  sessionId: string,
  rounds: number,
): SessionExemption[] {
  const id = sessionId.trim()
  if (id === '') return [...exemptions]
  const rest = exemptions.filter(entry => entry.sessionId !== id)
  return [...rest, { sessionId: id, roundsLeft: clampRounds(rounds) }]
}

/** Remove one session's exemption. */
export function removeExemption(exemptions: readonly SessionExemption[], sessionId: string): SessionExemption[] {
  return exemptions.filter(entry => entry.sessionId !== sessionId)
}

/**
 * Consume finished turns from one session's exemption. The helper returns the
 * original array when that session is not exempt, and drops the entry once no
 * rounds remain so the normal rules apply from the next turn on.
 * @param exemptions - current list.
 * @param sessionId - session whose turn ended.
 * @param turns - how many finished turns to consume (default 1).
 * @returns the next list (same reference when nothing changed).
 */
export function consumeExemptionRound(
  exemptions: readonly SessionExemption[],
  sessionId: string,
  turns = 1,
): SessionExemption[] {
  if (sessionId === '' || !isExempt(exemptions, sessionId)) return exemptions as SessionExemption[]
  const decrement = Math.max(1, Math.trunc(turns))
  const out: SessionExemption[] = []
  for (const entry of exemptions) {
    if (entry.sessionId !== sessionId) {
      out.push(entry)
      continue
    }
    const left = entry.roundsLeft - decrement
    if (left > 0) out.push({ ...entry, roundsLeft: left })
  }
  return out
}
