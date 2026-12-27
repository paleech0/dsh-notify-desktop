/**
 * Temporary per-session exemptions: pure data helpers shared by the settings
 * section and the notification runner. An exemption bypasses only the two
 * session-level rules (viewed-session mode and the subagent gear); the master
 * switch and the situation switches are checked before these helpers apply.
 */
import type { NotifyMode, SessionExemption } from '../types.ts'
import type { SessionRowLike } from './session-choices.ts'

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
    const { mode, children } = rec
    out.push({
      sessionId, roundsLeft: clampRounds(rawRounds),
      ...(mode === 'both' || mode === 'notify' || mode === 'sound' ? { mode } : {}),
      ...(children === 'direct' || children === 'all' ? { children } : {}),
    })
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
  mode?: NotifyMode,
): SessionExemption[] {
  const id = sessionId.trim()
  if (id === '') return [...exemptions]
  const rest = exemptions.filter(entry => entry.sessionId !== id)
  const children = exemptions.find(entry => entry.sessionId === id)?.children
  return [...rest, {
    sessionId: id, roundsLeft: clampRounds(rounds),
    ...(mode ? { mode } : {}),
    ...(children ? { children } : {}),
  }]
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

/** Own settings win. Validate the entire delegated chain before trusting an ancestor. */
export function resolveExemption(
  sessionId: string,
  byId: Readonly<Record<string, SessionRowLike | undefined>>,
  exemptions: readonly SessionExemption[],
): SessionExemption | undefined {
  if (!sessionId || exemptions.length === 0) return undefined
  const active = (id: string) => exemptions.find(entry => entry.sessionId === id && entry.roundsLeft > 0)
  const own = active(sessionId)
  if (own || !Object.hasOwn(byId, sessionId)) return own
  let row = byId[sessionId]
  if (row?.origin !== 'subagent') return undefined
  const seen = new Set([sessionId])
  let inherited: SessionExemption | undefined
  while (row.origin === 'subagent') {
    const parent: unknown = row.parentId
    if (typeof parent !== 'string' || !parent.trim() || seen.has(parent) || !Object.hasOwn(byId, parent)) return undefined
    row = byId[parent]
    if (!row) return undefined
    if (!inherited) {
      const entry = active(parent)
      if (entry?.children === 'all' || (entry?.children === 'direct' && seen.size === 1)) inherited = entry
    }
    seen.add(parent)
  }
  return inherited
}
