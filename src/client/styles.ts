/**
 * The settings-section stylesheet. The web server serves exactly one file per
 * client plugin, so the CSS ships inside the bundle and is injected once.
 */

/** Stable `<style>` id (idempotent across hot reloads). */
export const STYLE_ID = 'dsh-notify-desktop-style'

/** The section's stylesheet text. */
export const cssText = `
.dsh_notify_section {
  --notify-line: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.24));
  --notify-edge: var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l4, var(--notify-line)));
  --notify-hover: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.1));
  --notify-fg: var(--dsw-alias-label-primary, CanvasText);
  --notify-muted: var(--dsw-alias-label-secondary, color-mix(in srgb, currentColor 76%, transparent));
  --notify-fill: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2, Canvas));
  --notify-strong: var(--dsw-alias-brand-primary, var(--notify-fg));
  --notify-invert: var(--dsw-alias-label-primary-foreground, Canvas);
  --notify-focus: var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, Highlight));
  --notify-danger: color-mix(in srgb, var(--dsw-alias-state-error-primary, #d33) 76%, var(--notify-fg));
  --notify-code: var(--ds-font-family-code, "Cascadia Mono", Consolas, "Noto Sans SC", monospace);
  --notify-radius: var(--dsw-radius-sm, 8px);
  container-type: inline-size;
  container-name: notify;
  width: 100%;
  min-width: 0;
  padding: 8px 0;
  color: var(--notify-fg);
  font-family: var(--dsw-font-family, inherit);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}
.dsh_notify_section *, .dsh_notify_section *::before, .dsh_notify_section *::after {
  box-sizing: border-box;
}
.dsh_notify_section :where(button, input, textarea) {
  margin: 0;
  padding: 0;
  font: inherit;
  font-variant-numeric: tabular-nums;
  color: inherit;
  background: transparent;
  border: 0;
  caret-color: var(--notify-focus);
}
.dsh_notify_section button { cursor: pointer; }
.dsh_notify_section :disabled { cursor: default; opacity: 0.48; }
.dsh_notify_section :focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--notify-focus);
  outline-offset: 2px;
}
.dsh_notify_section h2, .dsh_notify_section h3 {
  margin: 0;
  color: inherit;
  font-weight: 500;
}
.dsh_notify_section h2 { font-size: 18px; line-height: 28px; }
.dsh_notify_section h3 { font-size: 13px; line-height: 22px; }
.dsh_notify_header, .dsh_notify_groupHead, .dsh_notify_generalRow, .dsh_notify_rule {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}
.dsh_notify_header, .dsh_notify_groupHead { flex-wrap: wrap; gap: 6px 12px; }
.dsh_notify_header { margin-bottom: 16px; }
.dsh_notify_groupHead, .dsh_notify_section > h3 { margin: 22px 0 8px; }
.dsh_notify_group {
  min-width: 0;
  padding: 0 16px;
  border: 1px solid var(--notify-edge);
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--notify-fill);
}
.dsh_notify_group > * + * { border-top: 1px solid var(--notify-line); }
.dsh_notify_general { padding: 12px 0; }
.dsh_notify_generalRow > label { cursor: pointer; }
.dsh_notify_general .dsh_notify_rowDesc { margin-top: 3px; }
.dsh_notify_rowDesc, .dsh_notify_cacheText, .dsh_notify_warnHint {
  font-size: 12px;
  line-height: 1.55;
  opacity: 0.76;
  overflow-wrap: anywhere;
}
.dsh_notify_delivery { padding: 10px 0; }
.dsh_notify_button, .dsh_notify_iconButton, .dsh_notify_chip {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: var(--notify-radius);
  min-height: 30px;
  padding: 4px 11px;
  font-size: 13px;
  line-height: 20px;
}
.dsh_notify_button { border: 1px solid var(--notify-edge); }
.dsh_notify_test { margin-inline-start: auto; }
.dsh_notify_button:enabled:hover, .dsh_notify_iconButton:enabled:hover,
.dsh_notify_chip:enabled:hover { background: var(--notify-hover); }
.dsh_notify_button:enabled:active { background: var(--dsw-alias-interactive-bg-active, var(--notify-hover)); }

/* DSH's 36 by 20 switch, with native checkbox activation and focus. */
.dsh_notify_switch {
  appearance: none;
  flex: 0 0 36px;
  width: 36px;
  height: 20px;
  padding: 2px;
  border-radius: 999px;
  background: var(--dsw-alias-border-l3, rgba(127, 127, 127, 0.32));
  cursor: pointer;
}
.dsh_notify_switch, .dsh_notify_switch::before { corner-shape: round; }
.dsh_notify_switch::before {
  content: '';
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--dsw-alias-switch-thumb, white);
  transition: transform 120ms ease;
}
.dsh_notify_switch:checked { background: var(--notify-strong); }
.dsh_notify_switch:checked::before {
  transform: translateX(16px);
  background: var(--notify-invert);
}
.dsh_notify_segments {
  display: inline-flex;
  align-items: stretch;
  gap: 2px;
  padding: 3px;
  border-radius: calc(var(--notify-radius) + 2px);
  background: var(--notify-hover);
  font-size: 13px;
}
.dsh_notify_langSwitch { font-size: 12px; }
.dsh_notify_langOption, .dsh_notify_mode span {
  display: block;
  min-width: 0;
  text-align: center;
  padding: 4px 12px;
  line-height: 20px;
  border-radius: var(--notify-radius);
  color: var(--notify-muted);
}
.dsh_notify_langOption { padding: 3px 10px; }
.dsh_notify_mode { position: relative; flex: auto; }
.dsh_notify_mode input {
  position: absolute;
  width: 100%;
  height: 100%;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}
.dsh_notify_mode input:disabled { opacity: 0; }
.dsh_notify_mode input:disabled + span { opacity: 0.48; }
.dsh_notify_mode input:focus-visible + span { outline: 2px solid var(--notify-focus); outline-offset: 1px; }
.dsh_notify_langOption:hover, .dsh_notify_mode input:enabled:hover + span { color: var(--notify-fg); }
.dsh_notify_langOption[aria-pressed='true'], .dsh_notify_mode input:checked + span {
  color: var(--notify-fg);
  background: var(--dsw-alias-button-elevated-fill, var(--notify-fill));
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
  font-weight: 500;
}

/* The disclosure and the switch are separate targets. */
.dsh_notify_scenarioRow, .dsh_notify_collapse { min-width: 0; }
.dsh_notify_ruleHeader, .dsh_notify_collapseHeader, .dsh_notify_pickerHeader {
  display: flex;
  align-items: center;
  text-align: left;
  gap: 10px;
  min-width: 0;
  min-height: 44px;
  padding-block: 8px;
  border-radius: 5px;
}
.dsh_notify_ruleHeader { flex: 1; }
.dsh_notify_collapseHeader { width: 100%; }
.dsh_notify_pickerCaretSmall, .dsh_notify_pickerCaret {
  display: inline-block;
  flex: 0 0 7px;
  width: 7px;
  height: 7px;
  margin-inline: 2px 4px;
  border: solid var(--notify-muted);
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(-45deg);
  transition: transform 140ms ease;
}
.dsh_notify_pickerCaret, .dsh_notify_pickerCaretSmall[data-open='true'] {
  transform: translateY(-2px) rotate(45deg);
}
.dsh_notify_ruleHeader:hover .dsh_notify_pickerCaretSmall,
.dsh_notify_collapseHeader:hover .dsh_notify_pickerCaretSmall { border-color: var(--notify-fg); }
.dsh_notify_ruleHeader:hover .dsh_notify_scenarioName, .dsh_notify_collapseHeader:hover .dsh_notify_collapseLabel {
  text-decoration: underline;
  text-decoration-color: var(--notify-edge);
  text-underline-offset: 4px;
}
.dsh_notify_scenarioName, .dsh_notify_collapseLabel { overflow-wrap: anywhere; }
.dsh_notify_summary, .dsh_notify_collapseCount, .dsh_notify_pickerCount {
  margin-inline-start: auto;
  color: var(--notify-muted);
  font-size: 12px;
}
.dsh_notify_summary, .dsh_notify_pickerValue, .dsh_notify_soundItemName, .dsh_notify_textItemBody {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.dsh_notify_summary { max-width: 48%; }
.dsh_notify_details {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  padding: 0 0 16px 23px;
}
.dsh_notify_choices {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  gap: 12px;
  align-items: end;
}
.dsh_notify_field {
  display: grid;
  gap: 5px;
  min-width: 0;
  color: var(--notify-muted);
  font-size: 12px;
}
.dsh_notify_scenarioPreview { min-height: 32px; }
.dsh_notify_completionOptions {
  display: grid;
  gap: 12px;
  padding-top: 4px;
  font-size: 13px;
  color: var(--notify-muted);
}
.dsh_notify_completionOptions .dsh_notify_rowDesc { margin-top: 3px; }
.dsh_notify_completionOptions:has(:disabled) label { cursor: default; opacity: 0.6; }
.dsh_notify_remindBlock { display: grid; gap: 10px; }
.dsh_notify_remindRow {
  display: grid;
  grid-template-columns: minmax(100px, 29%) minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.dsh_notify_duration { display: flex; align-items: center; gap: 8px; }
.dsh_notify_number, .dsh_notify_renameInput, .dsh_notify_textInput, .dsh_notify_textArea {
  display: block;
  width: 100%;
  min-width: 0;
  min-height: 32px;
  padding: 5px 9px;
  border-radius: var(--notify-radius);
  border: 1px solid var(--notify-edge);
  font-size: 13px;
  background: var(--notify-fill);
}
.dsh_notify_number { width: 76px; }
.dsh_notify_remindPicker { max-width: 190px; }
.dsh_notify_remindPanel .dsh_notify_remindOption { min-height: 32px; }

/* Device-independent in-page pickers. */
.dsh_notify_picker { position: relative; min-width: 0; color: var(--notify-fg); font-size: 13px; }
.dsh_notify_pickerTrigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 32px;
  gap: 8px;
  padding: 0 9px;
  border-radius: var(--notify-radius);
  border: 1px solid var(--notify-edge);
}
.dsh_notify_pickerTrigger:enabled:hover, .dsh_notify_pickerTrigger[aria-expanded='true'] {
  background: var(--notify-hover);
}
.dsh_notify_pickerPanel {
  position: absolute;
  z-index: 5;
  top: calc(100% + 4px);
  width: max(100%, min(212px, 84cqi));
  max-height: 240px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--dsw-alias-scrollbar-bg-l2, var(--notify-edge)) transparent;
  padding: 5px;
  border-radius: var(--dsw-radius-md, 12px);
  background: var(--dsw-alias-bg-layer-3, var(--notify-fill));
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.2);
}
.dsh_notify_pickerPanel[data-side='above'] { top: auto; bottom: calc(100% + 4px); }
.dsh_notify_pickerHeader, .dsh_notify_pickerHeaderStatic, .dsh_notify_pickerOption {
  width: 100%;
  min-height: 30px;
  align-items: center;
  display: flex;
  padding: 5px 8px;
  gap: 8px;
  border-radius: 6px;
  overflow-wrap: anywhere;
}
.dsh_notify_pickerHeaderStatic {
  font-size: 12px;
  color: var(--notify-muted);
  margin-top: 4px;
}
.dsh_notify_pickerHeaderLabel { min-width: 0; }
.dsh_notify_pickerOption { text-align: start; justify-content: space-between; }
.dsh_notify_optionText {
  min-width: 0;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
.dsh_notify_pickerOption:hover, .dsh_notify_pickerHeader:hover { background: var(--notify-hover); }
.dsh_notify_pickerOption[aria-selected='true'] {
  background: var(--dsw-alias-interactive-bg-active, var(--notify-hover));
  font-weight: 500;
}
.dsh_notify_pickerOption[aria-selected='true']::after {
  content: '';
  display: block;
  flex: 0 0 6px;
  height: 11px;
  margin-inline: 4px;
  transform: translateY(-1px) rotate(45deg);
  border: solid currentColor;
  border-width: 0 1.5px 1.5px 0;
}
.dsh_notify_pickerEmpty {
  padding: 4px 8px 8px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--notify-muted);
}
.dsh_notify_pickerList, .dsh_notify_soundList, .dsh_notify_textList {
  margin: 0;
  padding: 0;
  list-style: none;
}
.dsh_notify_pickerList { padding-left: 12px; }

/* Local sound and template libraries. */
.dsh_notify_collapseBody, .dsh_notify_cacheBlock, .dsh_notify_editor,
.dsh_notify_textManager, .dsh_notify_editorPlaceholders {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.dsh_notify_collapseBody { padding: 4px 0 16px; }
.dsh_notify_cacheBlock { border-top: 1px solid var(--notify-line); padding-top: 12px; }
.dsh_notify_customControls, .dsh_notify_textGroupHeader, .dsh_notify_editorActions,
.dsh_notify_soundItemMain, .dsh_notify_soundItemActions, .dsh_notify_confirm {
  display: flex;
  align-items: center;
  gap: 6px 10px;
  flex-wrap: wrap;
  min-width: 0;
}
.dsh_notify_customControls .dsh_notify_button, .dsh_notify_textGroupAdd { margin-left: auto; }
.dsh_notify_soundLabel, .dsh_notify_textGroupName, .dsh_notify_textItemName { font-weight: 500; }
.dsh_notify_soundItem {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  padding-block: 8px;
}
.dsh_notify_soundItem + .dsh_notify_soundItem,
.dsh_notify_textGroup + .dsh_notify_textGroup { border-top: 1px solid var(--notify-line); }
.dsh_notify_soundItemMain { flex-wrap: nowrap; }
.dsh_notify_soundItemActions { margin-inline-start: -7px; gap: 2px; }
.dsh_notify_soundItemSize, .dsh_notify_textGroupCount, .dsh_notify_editorCount {
  flex: none;
  color: var(--notify-muted);
  font-size: 12px;
}
.dsh_notify_iconButton { padding: 3px 7px; min-height: 28px; font-size: 12px; }
.dsh_notify_danger, .dsh_notify_error { color: var(--notify-danger); }
.dsh_notify_confirm {
  padding: 10px;
  background: var(--dsw-alias-interactive-bg-hover-danger, var(--notify-hover));
  border-radius: var(--notify-radius);
}
.dsh_notify_confirm > span { flex: 1 1 180px; }
.dsh_notify_dangerButton { border-color: currentColor; color: var(--notify-danger); }
.dsh_notify_warn, .dsh_notify_error, .dsh_notify_note {
  font-size: 12px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.dsh_notify_warn { font-weight: 500; }
.dsh_notify_warnHint { font-weight: 400; margin-top: 2px; }
.dsh_notify_note { color: var(--notify-muted); }
.dsh_notify_textGroup + .dsh_notify_textGroup { padding-top: 10px; }
.dsh_notify_textGroupName { flex: 0 1 auto; }
.dsh_notify_textGroupAdd { font-size: 12px; }
.dsh_notify_textItem {
  display: grid;
  grid-template-columns: minmax(50px, auto) minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 4px 8px;
  margin-top: 8px;
}
.dsh_notify_textItemName { max-width: 140px; }
.dsh_notify_textItemBody { color: var(--notify-muted); font-size: 12px; }
.dsh_notify_editor { margin-top: 12px; }
.dsh_notify_editorRow {
  display: grid;
  align-items: center;
  grid-template-columns: 58px minmax(0, 1fr) auto;
  gap: 6px;
}
.dsh_notify_editorLabel, .dsh_notify_editorCount, .dsh_notify_placeholderHintText { font-size: 12px; }
.dsh_notify_section .dsh_notify_mono, .dsh_notify_chip, .dsh_notify_editorCount {
  font-family: var(--notify-code);
}
.dsh_notify_textArea { min-height: 78px; resize: vertical; }
.dsh_notify_placeholderHints { display: grid; gap: 6px; }
.dsh_notify_placeholderHint {
  display: grid;
  align-items: center;
  grid-template-columns: 78px minmax(0, 1fr);
  gap: 8px;
}
.dsh_notify_placeholderHintText { line-height: 1.55; color: var(--notify-muted); }
.dsh_notify_chip { background: var(--notify-hover); font-size: 12px; padding: 3px 6px; min-height: 26px; }
.dsh_notify_editorPreview { background: var(--notify-hover); padding: 10px 12px; border-radius: var(--notify-radius); }
.dsh_notify_previewTitle { font-weight: 600; margin-top: 2px; }
.dsh_notify_previewBody { font-size: 12px; line-height: 1.55; white-space: pre-wrap; }
.dsh_notify_editorActions { justify-content: flex-end; }

/* The settings pane can be narrow even when the app window is wide. */
@container notify (max-width: 465px) {
  .dsh_notify_group { padding-inline: 12px; }
  .dsh_notify_generalRow, .dsh_notify_rule { gap: 10px; }
  .dsh_notify_delivery { flex-wrap: wrap; }
  .dsh_notify_delivery .dsh_notify_segments { flex: 1 1 auto; }
  .dsh_notify_mode span { padding-inline: 6px; }
  .dsh_notify_details { padding-left: 0; }
  .dsh_notify_choices { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
  .dsh_notify_scenarioPreview { grid-column: 1 / -1; }
  .dsh_notify_textItem { grid-template-columns: minmax(0, 1fr) auto auto; }
  .dsh_notify_textItemName { max-width: none; }
  .dsh_notify_textItemBody { grid-row: 2; grid-column: 1 / -1; }
  .dsh_notify_editorRow { grid-template-columns: minmax(0, 1fr) auto; }
  .dsh_notify_editorCount { grid-row: 1; grid-column: 2; }
  .dsh_notify_editorRow :is(input, textarea) { grid-row: 2; grid-column: 1 / -1; }
}
@container notify (max-width: 345px) {
  .dsh_notify_header, .dsh_notify_groupHead { align-items: flex-start; flex-direction: column; }
  .dsh_notify_choices, .dsh_notify_remindRow { grid-template-columns: minmax(0, 1fr); }
  .dsh_notify_remindRow { gap: 5px; }
  .dsh_notify_remindPicker { max-width: none; }
  .dsh_notify_segments { font-size: 12px; }
  .dsh_notify_mode { display: flex; }
  .dsh_notify_mode span { display: grid; place-items: center; }
  .dsh_notify_ruleHeader { display: grid; grid-template-columns: 12px minmax(0, 1fr); gap: 2px 10px; }
  .dsh_notify_summary { margin: 0; grid-column: 2; max-width: 100%; }
  .dsh_notify_button { font-size: 12px; padding-inline: 8px; }
}
@media (prefers-reduced-motion: reduce) {
  .dsh_notify_switch::before, .dsh_notify_pickerCaretSmall { transition: none; }
}
@media (forced-colors: active) {
  .dsh_notify_switch { appearance: auto; }
  .dsh_notify_switch::before { display: none; }
  .dsh_notify_langOption[aria-pressed='true'], .dsh_notify_mode input:checked + span,
  .dsh_notify_pickerPanel { outline: 1px solid ButtonText; }
}
`

/**
 * Inject the stylesheet once.
 * @param doc - the document to inject into (defaults to the ambient one).
 */
export function adoptStyles(doc: Document | undefined = typeof document === 'undefined' ? undefined : document): void {
  if (doc === undefined) return
  if (doc.getElementById(STYLE_ID) !== null) return
  const style = doc.createElement('style')
  style.id = STYLE_ID
  style.textContent = cssText
  doc.head.appendChild(style)
}
