/**
 * The settings-section stylesheet. The web server serves exactly one file per
 * client plugin, so the CSS ships inside the bundle and is injected once.
 */

/** Stable `<style>` id (idempotent across hot reloads). */
export const STYLE_ID = 'dsh-notify-desktop-style'

/** The section's stylesheet text. */
export const cssText = `
.dsh_notify_section {
  display: flex;
  flex-direction: column;
  gap: 16px;
  /* Option A: follow the DSH theme font (the user's own text-font setting). */
  font-family: var(--dsw-font-family, inherit);
}
.dsh_notify_card {
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.24));
  border-radius: 10px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh_notify_cardTitle { font-weight: 600; font-size: 13px; }
.dsh_notify_cardDesc { font-size: 12px; opacity: 0.78; line-height: 1.55; }
/*
 * Card header: title and description on the left, the plugin's own language
 * switch on the right. It wraps instead of squeezing the title on a narrow
 * settings panel.
 */
.dsh_notify_cardHead {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.dsh_notify_cardHeadText { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 220px; }
.dsh_notify_langSwitch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.06));
  flex: 0 0 auto;
}
.dsh_notify_langOption {
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  line-height: 1.4;
  padding: 3px 9px;
  border-radius: 999px;
  cursor: pointer;
  opacity: 0.7;
  white-space: nowrap;
}
.dsh_notify_langOption:hover { opacity: 1; background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.14)); }
.dsh_notify_langOption[aria-pressed='true'] {
  opacity: 1;
  font-weight: 600;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.18));
  box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.32));
}
.dsh_notify_row { display: flex; align-items: flex-start; gap: 10px; font-size: 13px; }
.dsh_notify_row input[type='checkbox'] { margin-top: 2px; }
.dsh_notify_rowText { display: flex; flex-direction: column; gap: 2px; }
/* Only the checkbox and this label toggle a row; the rest of the row does not. */
.dsh_notify_rowLabel { cursor: pointer; }
.dsh_notify_error { color: #e5484d; font-size: 12px; line-height: 1.5; }
.dsh_notify_note { color: #3dd68c; font-size: 12px; line-height: 1.5; }
/* A missing optional dependency: readable, but unmistakably not a success note. */
.dsh_notify_warn {
  color: #f5a524;
  font-size: 12px;
  line-height: 1.55;
  margin-top: 6px;
  padding-left: 8px;
  border-left: 2px solid rgba(245, 165, 36, 0.45);
}
.dsh_notify_warnHint { opacity: 0.85; margin-top: 2px; }
/*
 * The reminder block: a label column, then the controls. Both rows share the
 * column so the delay box and the style box line up, and both controls are one
 * style — the user read the old 11px dim select as a different kind of control.
 */
.dsh_notify_remindBlock { display: flex; flex-direction: column; gap: 9px; padding: 4px 0 2px; }
.dsh_notify_remindRow {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.dsh_notify_remindLabel { opacity: 0.9; }
.dsh_notify_remindControl {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}
.dsh_notify_remindHint { font-size: 12.5px; opacity: 0.82; line-height: 1.5; }
.dsh_notify_remindDesc {
  font-size: 12px;
  opacity: 0.74;
  line-height: 1.55;
  padding-left: 74px;
}
/* The numeric field's box style. */
.dsh_notify_number {
  font: inherit;
  font-size: 13px;
  color: inherit;
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
  border-radius: 8px;
  padding: 4px 8px;
  height: 30px;
  box-sizing: border-box;
  width: 72px;
  font-variant-numeric: tabular-nums;
}
.dsh_notify_number:focus {
  outline: none;
  border-color: var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.55));
}
.dsh_notify_number:disabled { opacity: 0.5; cursor: default; }
/*
 * The reminder style popover: the shared picker, opened to the left because the
 * control sits in a narrow column. A native <select> is not used — the 0.3.0
 * shell paints its popup with invisible options (also on DSH's own read-aloud
 * picker). The active option keeps the shared .is-selected colour and carries a
 * check mark, so the selection is visible without opening the panel.
 */
.dsh_notify_remindPicker { display: flex; }
.dsh_notify_remindPanel { right: auto; left: 0; width: 190px; }
.dsh_notify_remindOption { display: flex; align-items: center; gap: 8px; }
.dsh_notify_remindCheck { flex: 0 0 12px; font-size: 12px; color: var(--dsw-alias-brand-primary, #6b8afd); }
.dsh_notify_remindOptionLabel { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Inline rename field: sits where the row's name sits, so the list does not jump. */
.dsh_notify_renameInput {
  flex: 1 1 auto;
  min-width: 0;
  font: inherit;
  font-size: 12.5px;
  color: inherit;
  background: transparent;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
  border-radius: 8px;
  padding: 4px 8px;
}
.dsh_notify_renameInput:focus {
  outline: none;
  border-color: var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.55));
  background: var(--dsw-alias-bg-layer-1, rgba(127, 127, 127, 0.06));
}
.dsh_notify_cacheText { flex: 1 1 auto; font-size: 12px; opacity: 0.8; font-variant-numeric: tabular-nums; }
.dsh_notify_rowDesc { font-size: 12px; opacity: 0.74; line-height: 1.55; }
.dsh_notify_rowPrefix { font-size: 11px; opacity: 0.62; }
.dsh_notify_button {
  align-self: flex-start;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
}
.dsh_notify_button:hover { background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12)); }

/*
 * Card 1: the test button sits directly under the master switch, then the
 * delivery modes as one radio row each.
 */
.dsh_notify_testBlock { display: flex; flex-direction: column; gap: 4px; padding-left: 0; }
.dsh_notify_modeBlock { display: flex; flex-direction: column; gap: 6px; }
.dsh_notify_modeLabel { font-weight: 600; font-size: 13px; }
.dsh_notify_modeRow { display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
.dsh_notify_modeHit { display: inline-flex; align-items: flex-start; gap: 10px; width: fit-content; max-width: 100%; cursor: pointer; }
.dsh_notify_modeHit input[type='radio'] { margin-top: 3px; }
.dsh_notify_modeDesc { margin-left: 23px; }


/*
 * Card 2: one row per situation — name, sound picker, text picker, preview.
 * The pickers shrink to 118px here so the three controls and the preview fit
 * the settings panel on one line.
 */
.dsh_notify_scenarios { display: flex; flex-direction: column; }
.dsh_notify_card .dsh_notify_scenarioRow {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 118px auto 118px 64px;
  align-items: center;
  gap: 8px;
  padding: 7px 0;
  min-height: 38px;
}
.dsh_notify_card .dsh_notify_scenarioRow + .dsh_notify_scenarioRow {
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.16));
}
.dsh_notify_scenarioName { font-size: 13px; line-height: 1.4; }
.dsh_notify_card .dsh_notify_scenarioRow .dsh_notify_pickerTrigger {
  width: 118px;
  min-width: 118px;
  max-width: 118px;
}
.dsh_notify_card .dsh_notify_scenarioPreview {
  width: 64px;
  height: 30px;
  padding: 0;
  font-size: 12px;
  line-height: 28px;
  text-align: center;
  align-self: center;
}

/* Custom libraries and cache management. */
.dsh_notify_card .dsh_notify_collapse {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 10px;
  margin-top: 2px;
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.16));
}
.dsh_notify_collapseHeader {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  align-self: flex-start;
}
.dsh_notify_collapseLabel { font-weight: 600; font-size: 13px; }
.dsh_notify_collapseCount { font-size: 12px; opacity: 0.6; }
.dsh_notify_collapseDesc { font-size: 12px; opacity: 0.72; line-height: 1.55; padding-left: 16px; }
.dsh_notify_collapseBody { display: flex; flex-direction: column; gap: 8px; padding-left: 16px; }
.dsh_notify_cacheBlock {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dsh_notify_card .dsh_notify_soundLabel { font-size: 13px; line-height: 1.4; }
.dsh_notify_card .dsh_notify_customControls { display: flex; align-items: center; gap: 8px; }
.dsh_notify_card .dsh_notify_customControls .dsh_notify_button {
  height: 28px;
  padding: 0 10px;
  font-size: 12px;
  white-space: nowrap;
  flex: 0 0 auto;
}
.dsh_notify_cacheBlock + .dsh_notify_cacheBlock {
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.16));
  padding-top: 8px;
}
.dsh_notify_cacheBlock .dsh_notify_soundLabel { font-weight: 600; }
.dsh_notify_cacheBlock .dsh_notify_customControls { flex-wrap: wrap; }
.dsh_notify_cacheBlock .dsh_notify_button[aria-disabled='true'] {
  opacity: 0.45;
  cursor: not-allowed;
}
/* The imported-sound and saved-text lists: one quiet row per entry. */
.dsh_notify_soundList {
  list-style: none;
  margin: 2px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 210px;
  overflow-y: auto;
}
/*
 * One imported sound: the name and the size on the first line, its two actions
 * on a second line. A single line cannot hold a long file name next to both
 * buttons without the buttons collapsing into a full-width block.
 */
.dsh_notify_card .dsh_notify_soundItem {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 7px;
  font-size: 12px;
  border: 1px solid transparent;
}
.dsh_notify_card .dsh_notify_soundItem:hover {
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border-color: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
}
.dsh_notify_soundItemMain {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}
.dsh_notify_soundItemName {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  line-height: 1.45;
}
.dsh_notify_soundItemSize {
  flex: 0 0 auto;
  font-size: 11px;
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
}
.dsh_notify_soundItemActions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.dsh_notify_soundItemActions .dsh_notify_iconButton { flex: 0 0 auto; }
.dsh_notify_card .dsh_notify_iconButton {
  height: 24px;
  padding: 0 8px;
  font-size: 11px;
  line-height: 22px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.75;
}
.dsh_notify_card .dsh_notify_iconButton:hover { opacity: 1; background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12)); }

/* Delete is the one destructive action on the page: red, and confirmed inline. */
.dsh_notify_card .dsh_notify_iconButton.dsh_notify_danger { color: #e5484d; border-color: rgba(229, 72, 77, 0.4); opacity: 0.9; }
.dsh_notify_card .dsh_notify_iconButton.dsh_notify_danger:hover { background: rgba(229, 72, 77, 0.12); opacity: 1; }
.dsh_notify_button.dsh_notify_dangerButton { color: #e5484d; border-color: rgba(229, 72, 77, 0.55); }
.dsh_notify_button.dsh_notify_dangerButton:hover { background: rgba(229, 72, 77, 0.12); }
.dsh_notify_confirm {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid rgba(229, 72, 77, 0.35);
  background: rgba(229, 72, 77, 0.08);
  font-size: 12px;
  line-height: 1.5;
}
.dsh_notify_confirm .dsh_notify_button { height: 26px; padding: 0 10px; font-size: 12px; }

/*
 * The two-level pickers: the trigger keeps the old select's footprint, the
 * panel floats above the card with the section headers as level one.
 */
.dsh_notify_picker { position: relative; display: flex; }
.dsh_notify_card .dsh_notify_pickerTrigger {
  position: relative;
  width: 148px;
  height: 30px;
  margin: 0;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  background-color: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.08));
  color: inherit;
  cursor: pointer;
  text-align: left;
  transition: border-color 120ms ease, background-color 120ms ease;
}
/* Light theme maps bg-layer-1/2/3 to the same white; use the interactive fills
   so hover and selection stay visible in both themes. */
.dsh_notify_card .dsh_notify_pickerTrigger:hover {
  border-color: var(--dsw-alias-border-l3, rgba(127, 127, 127, 0.45));
  background-color: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14));
}
.dsh_notify_card .dsh_notify_pickerTrigger:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, rgba(77, 107, 254, 0.6));
  outline-offset: 1px;
}
.dsh_notify_pickerValue { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh_notify_pickerCaret {
  flex: 0 0 auto;
  width: 7px;
  height: 7px;
  margin-top: -3px;
  border-right: 1.6px solid currentColor;
  border-bottom: 1.6px solid currentColor;
  transform: rotate(45deg);
  opacity: 0.6;
}
.dsh_notify_pickerPanel {
  position: absolute;
  z-index: 40;
  top: calc(100% + 6px);
  right: 0;
  width: 240px;
  max-height: 330px;
  overflow-y: auto;
  padding: 6px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  background: var(--dsw-alias-bg-layer-1, #1b1d22);
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.45);
}
/* The right-click volume popover shares the picker panel shell, but stays
   compact and does not scroll. */
.dsh_notify_volumePanel {
  width: 212px;
  max-height: none;
  overflow: visible;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
}
.dsh_notify_volumeHead {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.dsh_notify_volumeTitle { opacity: 0.78; }
.dsh_notify_volumeValue {
  min-width: 38px;
  text-align: right;
  opacity: 0.85;
  font-variant-numeric: tabular-nums;
}
.dsh_notify_volumeSlider {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 20px;
  margin: 0;
  background: transparent;
  cursor: pointer;
}
.dsh_notify_volumeSlider::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 999px;
  background: linear-gradient(to right, var(--dsw-alias-brand-primary, #6b8afd) 0%, var(--dsw-alias-brand-primary, #6b8afd) var(--dsh-notify-fill, 50%), var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28)) var(--dsh-notify-fill, 50%), var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28)) 100%);
}
.dsh_notify_volumeSlider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -5px;
  border-radius: 999px;
  background: var(--dsw-alias-brand-primary, #6b8afd);
  border: 1px solid var(--dsw-alias-brand-primary, #6b8afd);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
.dsh_notify_volumeSlider:hover::-webkit-slider-thumb { box-shadow: 0 0 0 3px var(--dsw-alias-interactive-bg-active, rgba(107, 138, 253, 0.28)); }
.dsh_notify_volumeSlider:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, rgba(77, 107, 254, 0.6));
  outline-offset: 3px;
}
.dsh_notify_volumeSlider[disabled] { cursor: not-allowed; opacity: 0.45; }
.dsh_notify_volumeFoot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 26px;
}
.dsh_notify_volumeBaseline { font-size: 11px; opacity: 0.68; line-height: 1.4; }
.dsh_notify_volumeReset {
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  line-height: 26px;
  height: 26px;
  padding: 0 8px;
  cursor: pointer;
}
.dsh_notify_volumeReset:hover:not([disabled]) { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12)); }
.dsh_notify_volumeReset[disabled] { opacity: 0.4; cursor: default; }
.dsh_notify_volumeDot {
  position: absolute;
  top: -3px;
  right: -3px;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--dsw-alias-brand-primary, #6b8afd);
  box-shadow: 0 0 0 1px var(--dsw-alias-bg-layer-1, #1b1d22);
}
.dsh_notify_card .dsh_notify_pickerHeader {
  width: 100%;
  height: 28px;
  padding: 0 8px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.dsh_notify_card .dsh_notify_pickerHeader:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12)); }
/* The text picker's two headers are plain labels, not expanders. */
.dsh_notify_card .dsh_notify_pickerHeaderStatic { cursor: default; }
.dsh_notify_card .dsh_notify_pickerHeaderStatic:hover { background: transparent; }
.dsh_notify_pickerHeaderLabel { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh_notify_pickerCount { opacity: 0.62; font-variant-numeric: tabular-nums; }
.dsh_notify_pickerCaretSmall {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(-45deg);
  opacity: 0.65;
  transition: transform 120ms ease;
}
.dsh_notify_pickerCaretSmall[data-open='true'] { transform: rotate(45deg); }
.dsh_notify_pickerList {
  list-style: none;
  margin: 2px 0 4px;
  padding: 0 0 0 12px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.dsh_notify_card .dsh_notify_pickerOption {
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh_notify_card .dsh_notify_pickerOption:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.14)); }
.dsh_notify_card .dsh_notify_pickerOption.is-selected {
  color: var(--dsw-alias-brand-primary, #6b8afd);
  font-weight: 600;
  background: var(--dsw-alias-interactive-bg-active, rgba(127, 127, 127, 0.18));
}
.dsh_notify_pickerEmpty { padding: 2px 8px 8px 20px; font-size: 12px; opacity: 0.68; }
.dsh_notify_textPanel { width: 230px; }

/* The saved-text manager and its inline editor. */
.dsh_notify_textManager { display: flex; flex-direction: column; gap: 2px; }
/* One situation: a single compact header row (name + count + New text), then
   its saved rows and, while open, the inline editor. */
.dsh_notify_textGroup {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 0;
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.12));
}
.dsh_notify_textGroup:first-child { border-top: 0; padding-top: 0; }
.dsh_notify_textGroupHeader { display: flex; align-items: center; gap: 8px; min-height: 24px; }
.dsh_notify_textGroupName { font-size: 13px; font-weight: 600; line-height: 20px; }
.dsh_notify_textGroupCount { font-size: 11px; opacity: 0.62; font-variant-numeric: tabular-nums; }
.dsh_notify_card .dsh_notify_textGroupAdd {
  margin-left: auto;
  height: 24px;
  padding: 0 10px;
  font-size: 11px;
  line-height: 22px;
  align-self: center;
}
.dsh_notify_textList { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.dsh_notify_card .dsh_notify_textItem {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 8px;
  padding: 2px 8px;
  border-radius: 7px;
  font-size: 12px;
  line-height: 20px;
  border: 1px solid transparent;
}
.dsh_notify_card .dsh_notify_textItem:hover {
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1));
  border-color: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
}
.dsh_notify_textItemName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.dsh_notify_textItemBody { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.78; }
.dsh_notify_editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.06));
}
.dsh_notify_editorRow { display: grid; grid-template-columns: 36px minmax(0, 1fr) auto; align-items: center; gap: 8px; }
.dsh_notify_editorLabel { font-size: 12px; opacity: 0.82; }
.dsh_notify_editorCount {
  font-family: var(--ds-font-family-code, "Cascadia Mono", Consolas, "Noto Sans SC", monospace);
  font-size: 11px;
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
}
.dsh_notify_textInput {
  flex: 1 1 auto;
  min-width: 0;
  height: 28px;
  margin: 0;
  padding: 0 8px;
  font-size: 12px;
  border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
  background: transparent;
  color: inherit;
}
/* The template fields are half-mono: placeholders line up and braces read clearly. */
.dsh_notify_card .dsh_notify_mono,
.dsh_notify_textInput.dsh_notify_mono {
  font-family: var(--ds-font-family-code, "Cascadia Mono", Consolas, "Noto Sans SC", monospace);
  font-variant-numeric: tabular-nums;
}
.dsh_notify_textArea {
  min-width: 0;
  padding: 6px 8px;
  font-size: 12px;
  font-family: inherit;
  border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
  background: transparent;
  color: inherit;
  resize: vertical;
}
/* The placeholder list: a chip per token and its explanation, aligned in two columns. */
.dsh_notify_editorPlaceholders { display: flex; flex-direction: column; gap: 6px; }
.dsh_notify_placeholderHead { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 10px; }
.dsh_notify_placeholderTarget {
  font-size: 11px;
  line-height: 1.5;
  white-space: nowrap;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.24));
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.08));
  opacity: 0.82;
}
.dsh_notify_placeholderHints {
  display: grid;
  grid-template-columns: 74px minmax(0, 1fr);
  align-items: center;
  gap: 4px 10px;
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.05));
}
.dsh_notify_placeholderHint { display: contents; }
.dsh_notify_placeholderHint .dsh_notify_chip { justify-self: start; }
.dsh_notify_placeholderHintText { font-size: 11px; line-height: 1.55; opacity: 0.7; }
.dsh_notify_chip {
  padding: 2px 8px;
  font-family: var(--ds-font-family-code, "Cascadia Mono", Consolas, "Noto Sans SC", monospace);
  font-size: 11px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.dsh_notify_chip:hover { background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.12)); }
/* An unsuitable placeholder asks first: a quiet amber note, not the red delete confirmation. */
.dsh_notify_placeholderConfirm {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px solid rgba(245, 165, 36, 0.4);
  background: rgba(245, 165, 36, 0.08);
  font-size: 12px;
  line-height: 1.55;
}
.dsh_notify_placeholderConfirmText { flex: 1 1 260px; min-width: 0; }
.dsh_notify_placeholderConfirm .dsh_notify_button { height: 26px; padding: 0 10px; font-size: 12px; }
.dsh_notify_editorPreview {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px dashed var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
}
.dsh_notify_previewTitle { font-size: 13px; font-weight: 600; }
.dsh_notify_previewBody { font-size: 12px; opacity: 0.8; line-height: 1.5; }
.dsh_notify_editorActions { display: flex; gap: 8px; }

/* Card 3: the two situation groups, each row carrying its example sentence. */
.dsh_notify_subcard {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
}
.dsh_notify_subcardTitle { font-weight: 600; font-size: 13px; }

/*
 * Greys: the master switch off disables every delivery control — disabled, not
 * hidden, so the chosen values stay visible.
 */
.dsh_notify_button[disabled],
.dsh_notify_card .dsh_notify_scenarioRow .dsh_notify_scenarioPreview[disabled],
.dsh_notify_card .dsh_notify_pickerTrigger[disabled] {
  opacity: 0.45;
  cursor: not-allowed;
}
.dsh_notify_button[disabled]:hover,
.dsh_notify_card .dsh_notify_scenarioRow .dsh_notify_scenarioPreview[disabled]:hover,
.dsh_notify_card .dsh_notify_pickerTrigger[disabled]:hover {
  background: transparent;
  border-color: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
}
.dsh_notify_modeRow input[type='radio']:disabled,
.dsh_notify_row input[type='checkbox']:disabled {
  opacity: 0.45;
}
/* Text beside a control the master switch disabled: dimmed through the label
   and the description only, so the checkbox keeps its own single dimming. */
.dsh_notify_rowDisabled .dsh_notify_rowLabel,
.dsh_notify_rowDisabled .dsh_notify_rowDesc,
.dsh_notify_modeRowDisabled .dsh_notify_rowLabel,
.dsh_notify_modeRowDisabled .dsh_notify_rowDesc {
  opacity: 0.5;
}
.dsh_notify_modeRowDisabled .dsh_notify_modeHit { cursor: default; }

/* Card 1: session scope (viewed-session mode, subagent gear, temporary exemptions). */
.dsh_notify_scopeBlock {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.2));
}
.dsh_notify_scopeTitle { font-weight: 600; font-size: 14px; letter-spacing: 0.01em; }
.dsh_notify_scopeGroup { display: flex; flex-direction: column; gap: 6px; }
.dsh_notify_scopeSubtitle { font-weight: 600; font-size: 12.5px; opacity: 0.95; }
.dsh_notify_exemptEmpty { font-size: 12px; opacity: 0.68; padding: 2px 0; }
.dsh_notify_exemptList { display: flex; flex-direction: column; gap: 10px; }
.dsh_notify_exemptRow {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.24));
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.06));
  font-size: 12px;
}
.dsh_notify_exemptRowMain { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.dsh_notify_exemptTitle { font-weight: 600; overflow-wrap: anywhere; }
.dsh_notify_exemptTag { font-size: 11px; opacity: 0.65; }
.dsh_notify_exemptRow .dsh_notify_iconButton { margin-left: auto; }
.dsh_notify_exemptAddWrap { position: relative; align-self: flex-start; margin-top: 2px; }
.dsh_notify_exemptPicker {
  left: 0;
  right: auto;
  box-sizing: border-box;
  width: min(390px, calc(100vw - 32px));
  max-height: 430px;
  padding: 10px;
  overflow-x: hidden;
  border-radius: 12px;
}
.dsh_notify_exemptPanelHead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
  padding: 0 2px;
}
.dsh_notify_exemptPanelTitle { font-weight: 600; font-size: 13px; }
.dsh_notify_exemptPickerHint { margin: -3px 2px 8px; font-size: 11px; line-height: 1.45; opacity: 0.62; }
.dsh_notify_exemptClose {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
  opacity: 0.65;
}
.dsh_notify_exemptClose:hover { background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.14)); opacity: 1; }
.dsh_notify_exemptSearch {
  width: 100%;
  box-sizing: border-box;
  height: 32px;
  padding: 0 10px;
  margin-bottom: 8px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  background: transparent;
  color: inherit;
  font-size: 12px;
}
.dsh_notify_exemptSearch:focus { outline: none; border-color: var(--dsw-alias-brand-primary, #6b8afd); }
.dsh_notify_exemptRoundsRow {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  margin-bottom: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.08));
  font-size: 12px;
}
.dsh_notify_exemptRoundsLabel { font-weight: 600; }
.dsh_notify_exemptRoundsRow .dsh_notify_number { width: 52px; height: 24px; box-sizing: border-box; }
.dsh_notify_exemptRoundsRow .dsh_notify_exemptTag { flex: 1 1 120px; line-height: 1.35; }
.dsh_notify_card .dsh_notify_pickerOption.dsh_notify_exemptOption {
  display: flex;
  align-items: center;
  gap: 8px;
  height: auto;
  min-height: 30px;
  padding: 5px 8px;
  border-radius: 7px;
  white-space: normal;
  line-height: 1.35;
}
.dsh_notify_exemptOptionBody {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  flex: 1 1 auto;
  min-width: 0;
}
.dsh_notify_exemptOptionTitleRow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 6px;
  min-width: 0;
}
.dsh_notify_exemptOptionTitle { overflow-wrap: anywhere; }
.dsh_notify_exemptOptionMain .dsh_notify_exemptOptionTitle { font-weight: 600; font-size: 14px; letter-spacing: 0.005em; }
.dsh_notify_exemptOptionAgent .dsh_notify_exemptOptionTitle { font-weight: 400; font-size: 12.5px; opacity: 0.8; }
.dsh_notify_exemptOptionSub { position: relative; padding-left: 22px !important; }
.dsh_notify_exemptOptionSub::before {
  content: '';
  position: absolute;
  left: 12px;
  top: 0;
  bottom: 50%;
  border-left: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
}
.dsh_notify_exemptOptionSub::after {
  content: '';
  position: absolute;
  left: 12px;
  top: 50%;
  width: 5px;
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
}
.dsh_notify_exemptOptionSubDeep { padding-left: 36px !important; }
.dsh_notify_exemptOptionSubDeep::before { left: 26px; }
.dsh_notify_exemptOptionSubDeep::after { left: 26px; }
.dsh_notify_exemptBranch { opacity: 0.55; font-size: 11px; line-height: 1; }
.dsh_notify_exemptBadge {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.3));
  background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.08));
  font-size: 10px;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
  opacity: 0.82;
}
.dsh_notify_exemptBadgeActive {
  border-color: var(--dsw-alias-brand-primary, #6b8afd);
  color: var(--dsw-alias-brand-primary, #6b8afd);
  opacity: 1;
}
.dsh_notify_exemptBadgeParent {
  border-color: transparent;
  background: rgba(127, 127, 127, 0.2);
  color: inherit;
  font-weight: 600;
  opacity: 0.95;
}
.dsh_notify_exemptBadgeSubagent {
  border-style: solid;
  background: transparent;
  font-weight: 400;
  opacity: 0.68;
}
.dsh_notify_exemptParent { font-size: 11px; opacity: 0.58; overflow-wrap: anywhere; }
.dsh_notify_exemptOption .dsh_notify_exemptTag {
  margin-left: auto;
  flex: 0 1 auto;
  min-width: 0;
  text-align: right;
  overflow-wrap: anywhere;
  white-space: nowrap;
}
.dsh_notify_exemptWorkspaceRow { justify-content: flex-start; }
.dsh_notify_exemptWorkspaceRow .dsh_notify_exemptOptionTitle { flex: 1 1 auto; min-width: 0; text-align: left; }
.dsh_notify_exemptWorkspaceRow .dsh_notify_exemptTag { margin-left: 0; flex: 0 0 auto; }
.dsh_notify_exemptChevron { flex: 0 0 auto; opacity: 0.45; font-size: 14px; line-height: 1; margin-left: 1px; }
.dsh_notify_exemptNavRow { box-sizing: border-box; width: 100%; }
.dsh_notify_pickerHeader { box-sizing: border-box; }
.dsh_notify_exemptPicker .dsh_notify_pickerCount {
  flex: 0 0 auto;
  margin-left: auto;
  white-space: nowrap;
  text-align: right;
  font-variant-numeric: tabular-nums;
  opacity: 0.58;
  font-size: 11.5px;
}
.dsh_notify_exemptPicker .dsh_notify_pickerList { padding-left: 0; margin: 2px 0 2px; gap: 2px; }
.dsh_notify_exemptPicker .dsh_notify_pickerSection + .dsh_notify_pickerSection {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.14));
}
.dsh_notify_exemptResultCount { font-size: 11.5px; opacity: 0.6; padding: 1px 8px 4px; }
.dsh_notify_card .dsh_notify_pickerOption[disabled],
.dsh_notify_card .dsh_notify_pickerHeader[disabled] { opacity: 0.45; cursor: not-allowed; }
.dsh_notify_exemptMore { margin: 4px 0 2px 8px; font-size: 11.5px; }
/* Keyboard focus must stay visible on the plugin's self-drawn controls. */
.dsh_notify_section :focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #6b8afd);
  outline-offset: 2px;
}

/* Small header actions share a neutral border in both desktop themes. */
.dsh_notify_tools, .dsh_notify_testBlock .dsh_notify_button, .dsh_notify_outline {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.dsh_notify_tools { flex-wrap: wrap; min-width: 0; }
.dsh_notify_links { gap: 8px; margin-bottom: 4px; }
.dsh_notify_links .dsh_notify_cardTitle { margin-right: 3px; }
.dsh_notify_cardHead:has(> .dsh_notify_cardTitle) { align-items: center; }
.dsh_notify_section .dsh_notify_outline {
  padding: 4px 9px;
  border: 1px solid rgba(128,128,128,.53);
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  line-height: 1.35;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  color: inherit;
  background: transparent;
}
.dsh_notify_section .dsh_notify_outline:hover { background: rgba(128,128,128,.12); border-color: rgba(128,128,128,.8); }
.dsh_notify_outline .dsh_notify_pickerCaretSmall { margin: 0 2px; }
.dsh_notify_count { font-size: 12px; font-variant-numeric: tabular-nums; opacity: .78; margin-right: 3px; }
.dsh_notify_master { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 3px 12px; font-size: 13px; }
.dsh_notify_master label { justify-self: start; font-weight: 600; }
.dsh_notify_master .dsh_notify_rowDesc { grid-column: 1/-1; }
.dsh_notify_section input.dsh_notify_switch {
  appearance: none;
  box-sizing: border-box;
  cursor: pointer;
  width: 32px;
  height: 18px;
  margin: 0;
  padding: 3px;
  border-radius: 12px;
  border: 0;
  background: #80848b;
  flex: 0 0 auto;
}
.dsh_notify_switch::before {
  content: '';
  display: block;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: white;
  box-shadow: 0 1px 2px rgba(0,0,0,.16);
}
.dsh_notify_section input.dsh_notify_switch:checked { background: var(--dsw-alias-interactive-bg-primary, #3975dc); }
.dsh_notify_switch:checked::before { transform: translateX(14px); }
.dsh_notify_switch:disabled { cursor: default; opacity: .5; }
.dsh_notify_switch:focus-visible, .dsh_notify_outline:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
.dsh_notify_legacy { font-size: 12px; border-left: 2px solid currentColor; padding-left: 8px; }
.dsh_notify_cardBody:not([hidden]) { display: flex; flex-direction: column; gap: 8px; }
.dsh_notify_cardBody[hidden] { display: none; }
.dsh_notify_eventGroups { display: grid; grid-template-columns: minmax(0,1fr); gap: 8px; }
.dsh_notify_eventGroups[data-parallel='true'] { grid-template-columns: repeat(auto-fit, minmax(min(100%, 236px), 1fr)); }
.dsh_notify_eventGroups .dsh_notify_subcard { min-width: 0; overflow-wrap: anywhere; }
.dsh_notify_children {
  flex-basis: 100%;
  min-width: 0;
  margin: 2px 0 0 2px;
  padding: 6px 8px 4px;
  padding-left: 14px;
  border-left: 2px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.28));
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh_notify_exemptChildrenTitle { font-size: 11px; font-weight: 600; opacity: 0.72; margin-bottom: 2px; }
.dsh_notify_childDetails { padding-left: 22px; }
.dsh_notify_childOption { display: flex; width: fit-content; gap: 8px; align-items: center; margin: 4px 0; cursor: pointer; }
.dsh_notify_childOption input:not(.dsh_notify_switch) { margin: 0; }
.dsh_notify_exemptModeField { display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; }
.dsh_notify_exemptModeLabel { font-size: 11px; opacity: 0.72; white-space: nowrap; }
.dsh_notify_exemptMode { max-width: 100%; }
.dsh_notify_exemptMode .dsh_notify_pickerTrigger { justify-content: space-between; width: auto; min-width: 126px; max-width: 100%; gap: 12px; }
.dsh_notify_exemptMode .dsh_notify_pickerPanel { left: 0; right: auto; width: max-content; min-width: 100%; box-sizing: border-box; }
.dsh_notify_exemptMode .dsh_notify_pickerOption { display: flex; align-items: center; width: 100%; white-space: nowrap; }
.dsh_notify_exemptRoundsRow .dsh_notify_exemptTag { flex: 1 1 auto; }
.dsh_notify_exemptRoundsRow .dsh_notify_exemptMode .dsh_notify_pickerPanel { right: 0; left: auto; }
`

/**
 * Keep one stylesheet and refresh its contents on a live plugin upgrade.
 * @param doc - the document to inject into (defaults to the ambient one).
 */
export function adoptStyles(doc: Document | undefined = typeof document === 'undefined' ? undefined : document): void {
  if (doc === undefined) return
  const current = doc.getElementById(STYLE_ID)
  if (current !== null) {
    if (current.tagName === 'STYLE' && current.textContent !== cssText) current.textContent = cssText
    return
  }
  const style = doc.createElement('style')
  style.id = STYLE_ID
  style.textContent = cssText
  doc.head.appendChild(style)
}
