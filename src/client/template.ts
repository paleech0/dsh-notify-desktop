/**
 * The user-facing toast text templates and the width-budgeted default title.
 *
 * The default title now carries four pieces when the session is a subagent:
 *   [子代理 · ]会话名 · 工作区 · 状态
 * Windows renders an over-long ToastGeneric title as a second line, which
 * squeezes the body. The measured one-line budget on the current desktop shell
 * is about 50 half-width units, so each field is bounded and the total is
 * capped; overflow is replaced at the end of that field with four dots.
 *
 * Custom templates keep the existing placeholder model; their rendered title is
 * still clamped to the same total so a long custom title cannot wrap either.
 */
import { DEFAULT_BODY_TEMPLATE, DEFAULT_TITLE_TEMPLATE } from '../types.ts'

/** The live values one template is rendered with. */
export interface TemplateParts {
  /** The session's title (DSH displayTitle/title), when it has one. */
  readonly session?: string
  /** The workspace label: the session's directory name. */
  readonly workspace: string
  /** The localized short status, e.g. 任务完成. */
  readonly status: string
  /** The bounded summary (the projected reply, the ask's summary, …). */
  readonly body: string
  /** The reminder's waited-minutes; absent outside reminders. */
  readonly minutes?: string
  /**
   * The localized subagent prefix including its trailing separator
   * ("子代理 · " / "Subagent · "), or empty for an ordinary session.
   */
  readonly kind?: string
}

/** Total display width (half-width = 1, CJK/full-width = 2) one toast title may use. */
export const TITLE_WIDTH_BUDGET = 50

/** The one replacement for every over-budget field: four ASCII dots. */
export const TITLE_OVERFLOW_SUFFIX = '....'

/** How much of the title is the space-dot-space separator between fields. */
const TITLE_SEPARATOR = ' · '
const TITLE_SEPARATOR_WIDTH = 3

/** The pre-session-name built-in title, preserved for old saved templates. */
const LEGACY_DEFAULT_TITLE_TEMPLATE = '{工作区} · {状态}'

/** Per-field worst-case caps from the accepted title budget. */
const STATUS_WIDTH_CAP = 12
const NORMAL_SESSION_WIDTH_CAP = 18
const SUBAGENT_SESSION_WIDTH_CAP = 13

/** How many characters of one rendered toast body are kept (the host caps at 300). */
const BODY_LIMIT = 300

/**
 * Whether one Unicode code point occupies two display cells in Windows'
 * CJK/Latin UI fonts. Covers CJK, Hangul, full-width forms and emoji.
 * @param codePoint - the code point to classify.
 * @returns true for wide/full-width glyphs.
 */
function isWide(codePoint: number): boolean {
  return (
    codePoint >= 0x1100 && (
      codePoint <= 0x115f
      || codePoint === 0x2329
      || codePoint === 0x232a
      || (codePoint >= 0x2e80 && codePoint <= 0xa4cf && codePoint !== 0x303f)
      || (codePoint >= 0xac00 && codePoint <= 0xd7a3)
      || (codePoint >= 0xf900 && codePoint <= 0xfaff)
      || (codePoint >= 0xfe10 && codePoint <= 0xfe19)
      || (codePoint >= 0xfe30 && codePoint <= 0xfe6f)
      || (codePoint >= 0xff00 && codePoint <= 0xff60)
      || (codePoint >= 0xffe0 && codePoint <= 0xffe6)
      || (codePoint >= 0x1f300 && codePoint <= 0x1faff)
      || (codePoint >= 0x20000 && codePoint <= 0x3fffd)
    )
  )
}

/**
 * Estimate the single-line display width of a string.
 * @param text - the text to measure.
 * @returns width in half-width cells (ASCII/Latin = 1, CJK/full-width/emoji = 2).
 */
export function displayWidth(text: string): number {
  let total = 0
  for (const ch of text) {
    const codePoint = ch.codePointAt(0) ?? 0
    if (codePoint === 0 || codePoint < 32 || (codePoint >= 0x7f && codePoint < 0xa0)) continue
    if (codePoint === 0x200b || codePoint === 0x200c || codePoint === 0x200d || codePoint === 0xfeff) continue
    if (/\p{Mark}/u.test(ch)) continue
    total += isWide(codePoint) ? 2 : 1
  }
  return total
}

/** Collapse whitespace runs and optionally bound the length (code units). */
function collapse(text: string, limit = Infinity): string {
  const flat = text.trim().replace(/\s+/g, ' ')
  if (flat.length <= limit) return flat
  return flat.slice(0, limit - 1) + '…'
}

/**
 * Fit one title field into a maximum display width.
 *
 * A field that is already within budget is returned unchanged (whitespace
 * normalized). An over-budget field keeps as much of its front as fits and
 * replaces the rest with TITLE_OVERFLOW_SUFFIX, so the result never exceeds
 * maxWidth units. Code points are never split mid-character.
 * @param text - the field's raw text.
 * @param maxWidth - the allowed display width in half-width units.
 * @returns the fitted field, possibly ending in "....".
 */
export function fitField(text: string, maxWidth: number): string {
  const flat = collapse(text)
  if (flat === '' || maxWidth <= 0) return ''
  if (displayWidth(flat) <= maxWidth) return flat
  const suffixWidth = displayWidth(TITLE_OVERFLOW_SUFFIX)
  if (maxWidth <= suffixWidth) {
    return [...TITLE_OVERFLOW_SUFFIX].slice(0, maxWidth).join('')
  }
  const budget = maxWidth - suffixWidth
  let out = ''
  let used = 0
  for (const ch of flat) {
    const width = displayWidth(ch)
    if (used + width > budget) break
    out += ch
    used += width
  }
  return out.trimEnd() + TITLE_OVERFLOW_SUFFIX
}

/**
 * Compose the budgeted default title.
 *
 * Prefix (subagent marker with its trailing separator) and total field
 * separators are reserved first; status is capped at 12 units; the remaining
 * pool is given to the session name up to its cap and everything still unused
 * then goes to the workspace. Short session names or short statuses therefore
 * lend their unused width to the workspace, while the sum can never exceed
 * TITLE_WIDTH_BUDGET. Empty fields (e.g. a sessionless service ask) are omitted
 * instead of leaving dangling separators.
 * @param parts - live title fields.
 * @returns the final one-line title.
 */
export function composeDefaultTitle(parts: TemplateParts): string {
  // Preserve the trailing separator in the localized prefix ("子代理 · ").
  const kind = (parts.kind ?? '').trimStart().replace(/\s+/g, ' ')
  const session = collapse(parts.session ?? '')
  const workspace = collapse(parts.workspace)
  const status = collapse(parts.status)
  const statusShown = status === '' ? '' : fitField(status, STATUS_WIDTH_CAP)
  const present = [session, workspace, status].filter(part => part !== '').length
  const fieldSeparators = Math.max(0, present - 1) * TITLE_SEPARATOR_WIDTH
  const available = Math.max(
    0,
    TITLE_WIDTH_BUDGET - displayWidth(kind) - fieldSeparators - displayWidth(statusShown),
  )
  const sessionCap = kind === '' ? NORMAL_SESSION_WIDTH_CAP : SUBAGENT_SESSION_WIDTH_CAP
  const sessionShown = session === '' ? '' : fitField(session, Math.min(sessionCap, available))
  const remaining = Math.max(0, available - displayWidth(sessionShown))
  const workspaceShown = workspace === '' ? '' : fitField(workspace, remaining)
  const rest = [sessionShown, workspaceShown, statusShown].filter(part => part !== '').join(TITLE_SEPARATOR)
  if (kind === '') return rest
  return rest === '' ? kind.trimEnd() : kind + rest
}

/**
 * Fill the known placeholders in a user template. Both token spellings are
 * accepted; unknown tokens pass through untouched.
 * @param template - the stored template.
 * @param parts - the live values.
 * @returns the filled text before title clamping.
 */
function fill(template: string, parts: TemplateParts): string {
  const session = collapse(parts.session ?? '')
  const kind = (parts.kind ?? '').trimStart().replace(/\s+/g, ' ')
  const workspace = collapse(parts.workspace)
  const status = collapse(parts.status)
  const body = collapse(parts.body, BODY_LIMIT)
  return template
    .replaceAll('{类型}', kind)
    .replaceAll('{type}', kind)
    .replaceAll('{会话}', session)
    .replaceAll('{session}', session)
    .replaceAll('{工作区}', workspace)
    .replaceAll('{workspace}', workspace)
    .replaceAll('{状态}', status)
    .replaceAll('{status}', status)
    .replaceAll('{内容}', body)
    .replaceAll('{body}', body)
    .replaceAll('{分钟}', parts.minutes ?? '')
    .replaceAll('{minutes}', parts.minutes ?? '')
}

/**
 * Render the toast title.
 *
 * The default template is composed by the budgeted composer. A custom template
 * is filled normally and then clamped to TITLE_WIDTH_BUDGET with the same four
 * dots, so it stays on one line too.
 * @param template - the stored title template (empty string means default).
 * @param parts - the live values.
 * @returns the final one-line title.
 */
export function renderTitle(template: string, parts: TemplateParts): string {
  const chosen = template === '' ? DEFAULT_TITLE_TEMPLATE : template
  if (chosen === DEFAULT_TITLE_TEMPLATE) return composeDefaultTitle(parts)
  if (chosen === LEGACY_DEFAULT_TITLE_TEMPLATE && collapse(parts.workspace) === '') return collapse(parts.status)
  const filled = fill(chosen, parts).trim()
  const title = filled === '' ? collapse(parts.status) : filled
  return fitField(title, TITLE_WIDTH_BUDGET)
}

/**
 * Render the toast body from the body template.
 *
 * An empty summary falls back to the whole fallback line: a template like
 * '{工作区} 需要你：{内容}' must not render its own punctuation with nothing
 * after it.
 * @param template - the stored body template.
 * @param parts - the live values.
 * @param fallback - the line to use when there is no content at all.
 * @returns the final body text.
 */
export function renderBody(template: string, parts: TemplateParts, fallback: string): string {
  if (parts.body.trim() === '') return fallback
  const filled = fill(template === '' ? DEFAULT_BODY_TEMPLATE : template, parts).trim()
  return filled === '' ? fallback : filled
}
