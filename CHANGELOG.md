# Changelog

All notable changes to this plugin are recorded here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.6] - 2026-12-31

### Added

- Add a per-situation sound-volume popover, opened by right-clicking a situation's sound picker. Each situation stores its own level from 0% to 100% in 5% steps and defaults to 50% (the previous playback level); 100% doubles that level, with soft limiting above full scale. The Notification setup description names the shortcut.
- Apply the stored volume to previews, real notifications and sound-only delivery. The test notification keeps its fixed default sound at 50%. The host reuses one adjusted WAV per sound and volume. Muted and default playback skip the volume cache.

### Changed

- Cover DSH desktop 0.4.0-alpha.2 through 0.4.0 (`>=0.4.0-alpha.2 <0.4.1-0`) in the compatibility declaration alongside `^0.3.0-rc.1`; DSH desktop 0.4.0-rc.2 needed no compatibility code changes. See the [RC.2 verification record](docs/acceptance/2026-12-31-dsh-0.4.0-rc.2-compat.md).
- Group Volume cache and Transcode cache under a collapsible Cache management section after Custom texts. Each reports and clears only its own files, including unfinished copies.
- Simplify README descriptions that repeated what the screenshots already show, without changing the tone or the behavior notes.
- Refresh the README card screenshots for the final settings layout, including the collapsed Cache management section below Custom texts.

### Fixed

- Clear a custom sound’s volume and transcode caches when it is deleted or renamed. Discard stale copies before reusing a filename and refresh both usage counts while Cache management is open.
- Limit client reports to predefined events. Keep notification text, session and request IDs, filenames, local paths, custom identity overrides and raw errors out of diagnostics. The debug field `media.ffmpeg` now reports availability as a boolean.
- Redact local installation paths in five earlier verification records.

### Compatibility

- Earlier builds of plugin 0.4.6 were tested live on DSH desktop 0.4.0-rc.2. The latest cache and diagnostic changes were checked in isolation. The complete record, including the live checks and limits, is in [docs/acceptance/2026-12-31-dsh-0.4.0-rc.2-compat.md](docs/acceptance/2026-12-31-dsh-0.4.0-rc.2-compat.md).

## [0.4.5] - 2026-12-27

### Added

- Choose which sessions can notify you, including just the open session in the background or only the sessions you exempt.
- Set a delivery mode for each temporary exemption. Include direct or nested subagents without spending the parent's turns on them.
- Open GitHub or report an issue from Settings. Check the situation count, view both groups side by side and collapse the two lower cards independently.

### Changed

- Allow DSH desktop `0.4.0-rc.1` alongside the existing 0.3 range and `0.4.0-alpha.2`. See the [RC.1 verification record](docs/acceptance/2026-12-27-dsh-0.4.0-rc.1-compat.md).
- Preserve the previous rule for users who muted only the open session in both foreground and background.
- Clarify the settings copy, narrow radio hit areas to the circle and title, give each temporary exemption its own card with indented subagent controls, add visible Delivery mode labels and drop the row-format hint.

### Fixed

- Suppress reminders for unanswerable subagent questions already pending when the plugin loads.

## [0.4.2] - 2026-12-26

### Added

- Add a Windows click handler for minimized and obscured DSH windows (#8). Use the original protocol when the per-user association cannot be verified. See the [compatibility and live record](docs/acceptance/2026-12-26-dsh-0.4.0-alpha.2-compat.md).
- Add a read-only `--probe` and host diagnostics for protocol registration failures.

### Changed

- **Faster notification handling.** Consolidated notification dispatch and the per-situation configuration, made preview toasts try the host channel once before the renderer fallback, skipped title/body preparation for sound-only notifications, and removed unused internal helpers and constants.
- Request foreground activation before changing window order so a failed positioning call cannot skip activation. Wait briefly for the window to respond.
- Verify the desktop process using a native Windows query handle during registration and activation.
- Have the host register the per-user protocol with Windows reg.exe after ownership checks. Verify the effective association before using it in notifications.
- Allow DSH Desktop 0.4.0-alpha.2 while retaining the existing 0.3 range (`engines.dsh` and `peerDependencies`).

### Fixed

- Fix cross-source question de-duplication: a regular 3-second cleanup could evict the 5-second wording match record and allow a duplicate question toast.
- Stop the 2 s question poll from renewing the 5 s focus grace while the window is focused, so a quick turn finishing right after minimizing notifies as intended.
- Restore a minimized DSH window by posting `WM_SYSCOMMAND` / `SC_RESTORE` before falling back to `ShowWindowAsync`, and wait longer for cross-thread foreground completion. This fixes flaky notification clicks that left the window minimized while its handle was already foreground.

### Compatibility

- **Live-tested on DSH desktop 0.4.0-alpha.2** with plugin 0.4.2: loading without an exemption, protocol registration, real completed-turn notifications, custom-text placeholders, notify-only and sound-only modes, focus gating, and minimized-window click restore. The record is in [docs/acceptance/2026-12-26-dsh-0.4.0-alpha.2-compat.md](docs/acceptance/2026-12-26-dsh-0.4.0-alpha.2-compat.md).

## [0.4.1] - 2026-12-19

### Changed

- **Custom-sounds guidance now sits beside the Custom sounds library.** The note about where sounds come from and what deleting an imported sound does moved out of the Notification setup intro and onto the Custom sounds header, matching the Custom texts note; the intro now covers only the per-situation sound/text pickers and Preview.

### Fixed

- **Dropdown highlights stay visible in the light theme.** Picker triggers, group headers and option rows now use DSH's theme-aware interactive hover/active fills, and selected options carry the active fill. Previously the hover background used background-layer tokens that are white in the light theme, so the pointer position was invisible.

### Compatibility

- **Checked and smoke-tested on DSH desktop 0.3.0-rc.4.** No compatibility code change was required; `engines.dsh` stays `^0.3.0-rc.1`, which already accepts rc.4. The live record is in [docs/acceptance/2026-12-19-dsh-0.3.0-rc.4-compat.md](docs/acceptance/2026-12-19-dsh-0.3.0-rc.4-compat.md).

## [0.4.0] - 2026-12-17

### Added

- **Placeholders insert at the caret of the title or body last edited.** A chip click now inserts at the remembered title/body caret and replaces the current selection when there is one; focus and caret stay just after the token so consecutive clicks insert in order. When neither field has been used yet, chips still append to the end of the body, as before. The editor shows the current target next to the placeholder heading.
- **An inline confirmation for unsuitable placements, without blocking them.** Inserting `{分钟}` outside the `reminder` situation (title or body) warns that the placeholder has no value there; inserting `{内容}` into the title warns that the usual full summary will be cut by the 50-unit title budget. The confirmation's **Insert anyway** button inserts the token as usual and **Cancel** leaves the draft unchanged. An insertion that would exceed the title or body limit is refused with a short notice.
- **Short guidance beside the Custom texts section.** The section now carries a concise note covering its per-situation limit and caret-following placeholders, and the placeholder heading shows whether the next click will land in the title or the body. The per-placeholder explanations are unchanged.

### Compatibility

- **Checked and smoke-tested on DSH desktop 0.3.0-rc.3.** The rc.1 → rc.2 → rc.3 upgrade guides and the type declarations of every package surface this plugin uses showed no required compatibility change. `engines.dsh` stays `^0.3.0-rc.1`, which already accepts rc.3. The live record is in [docs/acceptance/2026-12-17-dsh-0.3.0-rc.3-compat.md](docs/acceptance/2026-12-17-dsh-0.3.0-rc.3-compat.md).

## [0.3.2] - 2026-12-15

### Fixed

- **Allowed automatic notifications now use the host toast channel while DSH is focused.** `showToast()` previously picked the renderer's `new Notification()` whenever the window had focus. On DSH desktop 0.3.0-rc.2 that path reports `toast created perm=granted` but emits neither `onshow` nor `onerror` and records nothing in the Windows notification database, so a background ordinary session's completion or a waiting subagent produced no toast. Allowed notifications now go through the host route first; the renderer path remains only as the fallback when the host request cannot be dispatched. (Windows still suppresses banners when DSH covers the full screen; the notification is then filed in the notification centre and the configured sound plays.)
- **Rejected subagent questions no longer produce a phantom "Waiting for an answer" notification.** DSH rejects `ask_user_question` calls made by delegated subagents. The projection briefly reported that pending call before the error arrived, which could raise a toast and start a reminder for a request the user could never answer. Question-kind pending entries from subagent sessions are now ignored for notification purposes; real subagent approvals keep their `approval` kind and remain unaffected.

## [0.3.1] - 2026-12-15

### Added

- **Three gears for background subagent notifications.** DSH lists every delegated `subagent` session as its own session, so one delegation that spawns N children used to raise N completion toasts. Card 1 now carries a three-way choice (`subagentMode`):
  - `quiet` (**default**) — a subagent's finished turn is silent, so one delegation never storms; its approvals, questions and the reminder still notify.
  - `silent` — nothing at all from a subagent session, including its approvals, questions and reminder.
  - `all` — every subagent session notifies like an ordinary conversation (the pre-0.2.2 behaviour).

  The gate lives in the pure decision function (`subagentMuted`) and only matches rows whose `origin` is `'subagent'`, so an ordinary conversation and a user's own fork are untouched.

- **Viewed-session notification policy.** The session open in DSH's main view now has a three-way mode (`viewedSessionMode`): stay quiet while you are viewing it and notify once it is in the background (default), never notify it, or always notify it. Other sessions still notify while the window is focused. The viewed session is read from DSH's `mainView` retention on the session list, so launch restoration, new sessions, subagent views and archive/clear are all covered.
- **Exemption picker polish.** The picker now has a title and consequence hint, workspace/session counts with units, and a hierarchy view: subagents are indented under their root session with a Subagent badge and parent line. The temporary-exemption description now explains that an exempted session notifies for its next N turns and then the rules return. Every top-level session carries a filled **Parent session** badge with larger bold type, while subagent rows use an outlined Subagent badge and lighter, smaller type. A short row-format hint explains how to read session name, type and workspace context.
- **Temporary session exemptions.** From card 1 you can pick any session (including subagents, grouped as Ungrouped or by workspace, with search) and exempt it from the viewed-session and subagent rules for a chosen number of finished turns; the master and situation switches still apply. Old two-switch `notifyForeground`/`notifyViewedUnfocused` settings migrate to the new mode automatically.
- **Plugin-owned toast identity registration and diagnostics, adapted from [PR #3](https://github.com/paleech0/dsh-notify-desktop/pull/3) by @Jimzjy.** At startup the host registers its own AppUserModelID (`paleech0.dsh-notify-desktop`) under `HKCU\SOFTWARE\Classes\AppUserModelId` with `DisplayName` = `DeepSeek Harness` and `IconUri` pointing at the icon shipped inside the installed DSH app (`resources/icon.png`). It never writes DSH's own ids and never replaces an existing usable display name or icon. Every `reg.exe` child is bounded by a timeout, aborted on plugin dispose, and a write is read back before it is reported as registered. `GET /dsh-notify/debug` now includes an `identity` object (id, writes, icon presence, registered, error) without exposing any local path. Set `DSH_NOTIFY_AUMID` before launch to a list without `paleech0.dsh-notify-desktop` to opt out of registration.

### Fixed

- **Repeated test notifications get fresh Windows tags.** "Send a test notification" already generated a unique tag per click, but the host-toast request dropped it, so the Windows toast had no `Tag` and could replace a stale same-tag Action Center entry (seen as the notification being stored in Action Center while no new banner appears). The host now receives the client tag, hashes it into a bounded Windows-safe `ToastNotification.Tag`, and sets it before `Show`; ordinary and reminder toasts use the same path, so their turn/request-specific tags take effect too.
- **Toast identity probing no longer trusts only the coarse `Setting` flag.** A registry entry counts only when it has a non-empty `DisplayName` and an `IconUri` whose file exists; the plugin-owned id is skipped in the `Setting` fallback until that registration passes, so the legacy DSH shortcut id still wins on current 0.3.0-rc.2 installs while registration is absent, failed or in flight. Once registration succeeds, the toast uses the plugin-owned identity regardless of which shortcut id the installer left behind. (Original identity-registration idea and diagnostics from @Jimzjy's PR #3; adapted for the current runtime as described above.)
- **Approval and plan-review asks keep their own notification kind.** The host poll consumer no longer downgrades an approval to an ordinary question.
- **UTF-8 bodies split across HTTP chunks.** Host toast, report and JSON routes now decode with `setEncoding('utf8')` so a multi-byte character split across chunks is not mangled.
- **Malformed request bodies are rejected cleanly.** Sound import/delete/rename, text templates, sound and host-toast routes accept only object-shaped bodies and answer once; JSON templates tolerate a leading UTF-8 BOM.
- **Test notification button debounces rapid clicks** and shows a sending state while it is in progress.
- **Timed `ask_user_question` waits follow DSH 0.3.** A timed tool can return `{pending:true}` (or a repaired `TOOL_OUTCOME_UNKNOWN` result after resume) while the question is still answerable. The projection now keeps that pending interaction and its reminder until a reply or a definitive failure, and moves to state version 2 so old checkpoints fold from init.
- **Waiting reminders survive reconnects and host restarts.** The client preserves a confirmed wait's original start time, reminder state and repeat clock across connection resets, ignores late poll responses, resets the host-queue sequence on reset, and stops old closed service records from cancelling a newer request.
- **Distinct questions with identical wording both notify.** Identity-bearing projection/host asks are matched by session and call id; only legacy anonymous asks fall back to wording. Reused service question ids are scoped by host sequence.
- **Sessionless service toasts no longer start with a dangling separator.** When the default title template has no workspace, it falls back to the status word.
- **Settings polish.** The notification settings entry gets a theme-aware bell icon; the temporary-exemption picker now flips above its trigger when it would be clipped by the settings scrollport, limits its height, and stays inside the section; keyboard focus rings are visible.

These reminder and UI fixes were adapted from [PR #7](https://github.com/paleech0/dsh-notify-desktop/pull/7) by @ATRI-KWAII. Thank you for the careful DSH 0.3 investigation and tests; the selected parts were adapted to this branch's viewed-session, subagent-gear and exemption design.
- **Viewed-session tracking no longer monkey-patches `openSession`**, so disabling or reloading the plugin leaves no wrapper behind, and the OS-level foreground answer is primed at startup.
- **Temporary-exemption copy no longer mentions the removed automatic-review silence switch.** The Chinese and English setting descriptions now name only the master and situation switches that still apply.

### Changed

- **Toast titles identify the session, workspace, subagent origin and status on one line.** The built-in title is now `[子代理 · ]会话名 · 工作区 · 状态` (`[Subagent · ]session · workspace · status` in English). It uses a measured **50-unit display-width budget** (ASCII/Latin = 1, CJK/full-width = 2): status is capped at 12, the session name at 18 (13 for subagents), and the workspace takes the remaining budget after the session name, so short session names or statuses lend unused room to the workspace. Any field that exceeds its available width is truncated and ends in `....` (four ASCII dots); the total never exceeds 50 units, so the title stays on one line and leaves the body room. Empty fields are omitted instead of leaving dangling separators. English title statuses are shortened to `approval`, `question`, `plan review` and `waiting` to fit the same budget. Custom text templates gain `{类型}` / `{会话}` (`{type}` / `{session}`) placeholders, and custom titles are clamped to the same budget; old saved `{工作区} · {状态}` templates keep working.

### Removed

- **Silent Mnemon idle-review switch.** The dedicated switch, its setting, and the projection's Mnemon session/prompt detection were removed. Automatic review sessions are covered by the general subagent gears: quiet by default, with approvals and questions still following the chosen gear.

## [0.3.0] - 2026-12-13

### Changed

- **DSH desktop 0.3.0-rc.1 compatibility.** The declared requirement now lives in the top-level `engines.dsh`
  (`^0.3.0-rc.1`), the field the loader reads first. The previous declaration sat in a nested `dsh.engines`
  object that the loader ignores, so 0.3.0 skipped the bundle and the plugin page reported it as incompatible.
  0.2.x is no longer accepted; `peerDependencies.@deepseek-ai/dsh` mirrors the same range.
- **The client half runs on React 19.** The shell provides React 19.3 from the module table, so the bundle now
  compiles against `@types/react` 19.3: component return types use `ReactElement` instead of the removed global
  `JSX.Element`, and the slot/locale type imports use the `/client` entry points 0.3.0 recommends.
- Build and type-check dependencies align with the 0.3.0-rc.1 release (`@deepseek-ai/*` 0.3.0-rc.1,
  `@deepseek-ai/cordis` 4.2.0, React 19 types). `zod` is pinned to `4.6.6`, the version the published DSH
  packages depend on: a second zod copy makes the projection schemas incompatible and drives `tsc` past its heap
  limit.
- `devDependencies` now declare the DSH peer type packages a fresh checkout needs (agent, attachment, llm,
  client-store, subagent, workspace, …). A clean `pnpm install` used to leave those imports unresolved, which
  `skipLibCheck` silently degraded to `any` and broke the projection types; the other checkout only passed
  because a parent `node_modules` happened to satisfy them.

### Performance

- The session-list publish path is cheaper: a session whose `notify` projection reference is unchanged is skipped
  entirely, and the dead-session sweep runs only when the id set changed. Measured on 50 sessions / 3000 publishes
  with unchanged projections: **10.6 µs per publish** (the previous pass cost 38.9 µs).
- The scan deliberately runs inline from the list subscription rather than on an animation frame or a timer:
  Chromium stops frames (and throttles timers) while the window is hidden, and a minimized DSH window is exactly
  when a finished turn must still raise its toast. A deferred scan was measured to silently disable that path
  during the 0.3.0-rc.1 smoke test, so the optimization stops at the per-publish work, not at when it runs.

### Removed

- `dsh.plugin.json`. Neither the 0.2 nor the 0.3 loader reads it (`package.json` `dsh` is the bundle manifest),
  and it duplicated fields that could drift.

## [0.2.5] - 2026-11-07

### Fixed

- The shipped author sounds are named in the plugin's own language. Their titles come from the .wav file names,
  which are Chinese, so an English UI used to list "1-任务正常结束" — the picker now reads the locale table. A file
  dropped into `sounds/` by hand still shows its own name.
- The empty custom-sound state now points at the right control ("展开下方的 自定义音效 以添加音效"): the previous
  sentence told the user to press an "Add sound…" button they could not see until the card was expanded.
- The reminder-style select and the delay field share one box style and one aligned column; the select used to be
  smaller and dimmer than the field above it.
- An imported sound is laid out on two lines (name + size, then its actions), so a long file name no longer pushes
  the buttons into a full-width red block.

### Added

- Three reminder styles for a long-unanswered wait: `once` (the previous behaviour, still the default), `repeat`
  (re-notifies every `remindEveryMinutes` until the wait is answered) and `sticky` (one reminder raised as a Windows
  reminder-scenario toast that stays on screen until dismissed, with the sound played once).
- `buildToastXml` is exported and covered: a sticky toast carries `scenario="reminder"` plus a `system` dismiss
  button. Measured on this machine: without the button Windows ignores the scenario and the toast disappears after
  the usual five seconds, so the button is load-bearing rather than decoration.

## [0.2.4] - 2026-11-07

### Fixed

- Non-wav custom sounds play again. 0.2.3 started transcoding into `.wav.part` without `-f wav`; ffmpeg infers the
  container from the file extension, refused the output, and every mp3 / m4a / flac sound went silent with no cache
  written and nothing in the UI. The host now also records a child process that exits abnormally in the diagnostics
  ring, so this class of failure is visible instead of silent.
- Renaming a custom sound keeps the extension and accepts non-ASCII names: the sanitizer only replaces the characters
  Windows refuses, where it used to flatten anything outside `[A-Za-z0-9 ._-]` to underscores.

### Added

- Custom sounds can be renamed from the settings card; every situation that used the file follows its new id.

## [0.2.3] - 2026-11-06

### Added

- The settings page explains a silent sound instead of leaving it a mystery: with no `ffmpeg` on `PATH`, the
  "Custom sounds" card carries a yellow note with the install command, and Preview refuses a non-wav sound with
  the same reason.
- The host re-scans `PATH` for ffmpeg while it is missing, so installing it takes effect when the settings page
  is reopened — no DSH restart.

### Changed

- `GET /dsh-notify/sound-library` also reports `ffmpeg: boolean`; a host that does not send it is treated as
  "ffmpeg present" so an older host never raises a false warning.
- The custom-sounds copy now spells out how the three things relate: a situation picks a sound, importing copies the
  file into the plugin's own folder (so the original may be moved or deleted), and the transcode cache is a temporary
  derivative that clearing never deletes a sound.

### Fixed

- A transcode now writes a `.part` file and is promoted only once ffmpeg finishes. A conversion cut off by the
  eight-second sound cap used to leave a truncated wav that the next play accepted as cache; the clear button also
  reclaims leftover `.part` files.
- Deleting a custom sound switches every situation that used it back to that situation's default sound. Before,
  the stored id pointed at a file that no longer existed, the picker showed the raw id, and playback quietly fell
  back to the system chime.
- The settings navigation row follows the plugin language again: the section re-registers when the resolved
  language changes, which is how the shell re-reads an entry's label. Before, switching to 中文 could leave
  "Notifications" in the sidebar while the page itself was Chinese.

## [0.2.2] - 2026-11-06

### Added

- The plugin has its own interface language. A segmented control in the top-right corner of the settings
  card switches the plugin's copy and every popup text between Chinese and English, or leaves it on
  **Auto** to follow the DSH interface language. The choice is stored with the other settings
  (`language: 'auto' | 'zh' | 'en'`, default `auto`); nothing else in DSH changes.
- `package.json` declares the top-level `types` entry next to the `exports` types, so TypeScript
  consumers using the classic `node` module resolution find the declarations.

### Changed

- The host half awaits the projection registration and reads state through the returned handle — the
  0.2.2 API; the diagnostics route takes the title unit's presence from the snapshot keys instead of the
  deprecated `stateOf(session, key)`.
- Efficiency, no behaviour change: the foreground-focus answer is cached for 2.5s (longer than one client
  poll) and the client asks for a fresh read when the window loses focus, so an unfocused window no longer
  spawns a PowerShell child every two seconds; the session tick compares a cheap shape before composing
  diagnostic strings, drops its per-session entry when a session disappears, and rebuilds the pending-id
  set only when an ask actually left; settings writes clamp only the fields a patch carries; the text
  manager composes one preview per group instead of one per saved text; the sound picker builds its panel
  only while open; the silence route logs only real stops.

### Verified

- DSH desktop 0.2.2-rc.1 on Windows 11 25H2 (build 26200): the plugin loads, the projection reports
  `notifyState=present`, host toasts are raised, the diagnostics and text-template routes answer, and the
  settings page switches between Chinese and English. See
  [acceptance](docs/acceptance/2026-11-06-bilingual-ui.md).

## [0.2.1] - 2026-10-31

### Fixed

- Toast identity is no longer the hard-coded Electron default. The host probes the candidate
  AppUserModelIDs — the named legacy id `electron.app.DeepSeek Harness` first (Windows resolves its
  display name and icon), then the manifest id `com.deepseek.dsh` — and uses the first identity Windows
  has registered; the choice is recorded in the diagnostics ring. Toasts keep working when the desktop
  app changes its AppUserModelID, and `DSH_NOTIFY_AUMID=id1;id2` overrides the candidate list for
  diagnosis.

### Verified

- DSH desktop 0.2.1-rc.5 on Windows 11 25H2 (build 26200): the plugin loads, the projection reports
  `notifyState=present`, the host toast is raised under `com.deepseek.dsh`, and the diagnostics and
  text-template routes answer. See [acceptance](docs/acceptance/2026-10-31-toast-identity.md).

## [0.2.0] - 2026-10-25

### Changed

- The settings section is now three cards: **Desktop notifications** (master switch, the test button
  directly below it, and the delivery mode), **Notify me in which of these situations** (the two groups of
  switches, each row carrying an example sentence) and **Notification setup** (one row per enabled situation
  with its sound, its popup text and a live preview, plus the two collapsible libraries).
- **Sounds are per situation** (nine: five turn ends, three waits, one reminder) instead of four groups.
  Existing group choices migrate automatically at read time - no settings are lost.
- **Popup texts are per situation.** Each situation can save up to three named texts
  (name / title / body, with the `{工作区} {状态} {内容} {分钟}` placeholders); the picker offers the built-in
  default and the saved texts. The wording lives in
  `%LOCALAPPDATA%\dsh-notify\templates\templates.json`; a customized pair from the previous global
  template iteration is migrated into each enabled situation on first start.
- The test notification moved under the master switch and its description now says it is for checking
  the configuration. The per-row **Preview** uses the situation's real text and sound; only the test
  toast keeps fixed copy.
- Custom sounds and custom texts are collapsible; the transcode cache lives inside the custom-sounds
  block. Deleting a custom sound or text asks for confirmation inline with a red destructive button.
- The four sound groups' preview buttons and fixed preview copy are gone, replaced by the per-situation
  preview.
- The custom-text manager is one compact header row per situation (name, count and the New-text
  button on one line); the empty-state line is gone and saved rows are shorter.
- Typography: the section follows the DSH theme font (`--dsw-font-family`); the template editor,
  placeholder chips and character counts use the code font (`--ds-font-family-code`) so placeholders line
  up; descriptions got a little more contrast and all numerals are tabular.
- The situations card moved directly under the master-switch card, above "Notification setup"; the
  example sentences lost their "例：" prefix.
- The template editor now explains each placeholder next to its insertable chip, in an aligned
  two-column hint block (what {工作区} / {状态} / {内容} / {分钟} map to).

### Added

- Host route `GET/POST /dsh-notify/text-templates`: reads every saved text and saves or deletes one,
  with per-situation validation (at most three, bounded name/title/body, atomic file replace).
- `GET /dsh-notify/debug` now also reports text-template save/delete lines in the client report ring.

### Verified

- On DSH desktop **0.2.1-rc.3**: the plugin loads, the projection is delivered, the host toast / sound /
  silence / text-template routes answer, and the settings page's preview, test notification and cache
  clearing were exercised for real. The text-template route passed a save → disk read → fresh GET →
  delete round-trip with Chinese content and left the store byte-identical afterwards.

## [0.1.1] - 2026-10-18

### Verified

- Compatibility with DSH desktop **0.2.1-rc.2** re-verified: version gate, plugin loading,
  session-projection delivery, host toast / sound / silence routes, `dsh://open` focus and a real
  Windows toast all pass. No runtime code changes. See
  `docs/acceptance/2026-10-18-dsh-0.2.1-rc.2-compat.md`.

### Added

- npm distribution: `dsh-notify-desktop` is installable from npm without cloning; local `link:`
  installs remain supported.

## [0.1.0] - 2026-10-10

First release, verified end to end on DSH desktop 0.2.0-rc.2 (see
`docs/acceptance/2026-10-10-desktop-e2e.md`).

### Added

- Windows toast notifications for five turn-end reasons (completed, error,
  aborted, blocked, max-tokens), for approval requests, for questions
  (including `run_code` PTC questions) and for plan reviews.
- Edge-triggered notifications with a 3-second de-duplication key, suppressed
  while the DSH window is focused.
- Click raises the DSH window through the app's own `dsh://open` protocol
  handler; it deliberately does not jump to the session.
- One reminder for a blocking interaction that stays unanswered (10 minutes by
  default, configurable).
- Per-situation sounds in four groups (finished / error / waiting-on-you /
  reminder), picked from a library with three sections: the twenty Windows
  sounds, the four author sounds shipped in `sounds/`, and the user's own
  imports (`.wav` / `.mp3` / `.m4a` / `.aac` / `.wma` / `.flac` /
  `.ogg` / `.opus`, copied into a folder and transcoded once with ffmpeg).
- File sounds are capped at eight seconds, and stop immediately when the sound
  switch is turned off or the DSH window regains focus.
- A settings section (settings → 通知 / Notifications) with every switch, the
  sound pickers with preview, the custom file entry and a transcode-cache
  readout with a clear button.
