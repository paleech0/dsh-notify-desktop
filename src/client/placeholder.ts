/**
 * Pure rules for putting a placeholder into the template editor's active field.
 *
 * Suitability is advisory: an unsuitable click asks for confirmation, it never
 * blocks the user. The two cases worth asking about are a value that is always
 * empty outside the overdue reminder, and a full reply summary placed in the
 * width-budgeted title.
 */
import type { NotifyScenario } from '../scenarios.ts'

/** The two text fields a placeholder can be inserted into. */
export type TemplateField = 'title' | 'body'

/** Why the editor should confirm before inserting one placeholder. */
export type PlaceholderConcern = 'minutes-outside-reminder' | 'content-in-title'

/** The result of one insertion: the new value and where the caret goes next. */
export interface PlaceholderInsertion {
  readonly value: string
  readonly caret: number
}

/** Clamp a possibly stale selection offset to the value that is there now. */
function clampOffset(offset: number, length: number): number {
  if (!Number.isFinite(offset)) return length
  return Math.max(0, Math.min(Math.trunc(offset), length))
}

/**
 * Say whether a placeholder deserves a confirmation in this situation and field.
 * @param scenario - the situation whose template is being edited.
 * @param field - the field that currently owns the caret.
 * @param token - the canonical placeholder token that was clicked.
 * @returns the concern to explain, or null when the placement is suitable.
 */
export function placeholderConcern(
  scenario: NotifyScenario,
  field: TemplateField,
  token: string,
): PlaceholderConcern | null {
  if (token === '{分钟}' && scenario !== 'reminder') return 'minutes-outside-reminder'
  if (token === '{内容}' && field === 'title') return 'content-in-title'
  return null
}

/**
 * Insert a token at a caret or over the selected range.
 * @param value - the field's current text.
 * @param start - selection start (clamped when the text has changed underneath).
 * @param end - selection end; values before start are read as a collapsed caret.
 * @param token - the text to insert.
 * @param limit - that field's maximum length.
 * @returns the new value and the caret position after the token, or null when the
 *   insertion would exceed the field limit.
 */
export function insertPlaceholder(
  value: string,
  start: number,
  end: number,
  token: string,
  limit: number,
): PlaceholderInsertion | null {
  const from = clampOffset(start, value.length)
  const to = Math.max(from, clampOffset(end, value.length))
  const next = value.slice(0, from) + token + value.slice(to)
  if (next.length > limit) return null
  return { value: next, caret: from + token.length }
}
