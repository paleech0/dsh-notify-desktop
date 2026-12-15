/** The live values one template is rendered with. */
export interface TemplateParts {
    /** The session's title (DSH displayTitle/title), when it has one. */
    readonly session?: string;
    /** The workspace label: the session's directory name. */
    readonly workspace: string;
    /** The localized short status, e.g. 任务完成. */
    readonly status: string;
    /** The bounded summary (the projected reply, the ask's summary, …). */
    readonly body: string;
    /** The reminder's waited-minutes; absent outside reminders. */
    readonly minutes?: string;
    /**
     * The localized subagent prefix including its trailing separator
     * ("子代理 · " / "Subagent · "), or empty for an ordinary session.
     */
    readonly kind?: string;
}
/** Total display width (half-width = 1, CJK/full-width = 2) one toast title may use. */
export declare const TITLE_WIDTH_BUDGET = 50;
/** The one replacement for every over-budget field: four ASCII dots. */
export declare const TITLE_OVERFLOW_SUFFIX = "....";
/**
 * Estimate the single-line display width of a string.
 * @param text - the text to measure.
 * @returns width in half-width cells (ASCII/Latin = 1, CJK/full-width/emoji = 2).
 */
export declare function displayWidth(text: string): number;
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
export declare function fitField(text: string, maxWidth: number): string;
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
export declare function composeDefaultTitle(parts: TemplateParts): string;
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
export declare function renderTitle(template: string, parts: TemplateParts): string;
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
export declare function renderBody(template: string, parts: TemplateParts, fallback: string): string;
