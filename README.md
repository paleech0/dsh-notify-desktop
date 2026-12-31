# dsh-notify-desktop

[![npm](https://img.shields.io/npm/v/dsh-notify-desktop.svg)](https://www.npmjs.com/package/dsh-notify-desktop) · [中文文档](README.zh.md) · English

Native Windows notifications for the DSH desktop app. When a session finishes, fails or stops to ask you something, you can get a toast, a sound or both. Pick the sound and wording for each situation.

## What's new in 0.4.6

A DSH desktop 0.4.0-rc.2 compatibility and per-situation sound-volume update.

- **Per-situation volume.** Right-click a situation's sound picker to open a small volume popover. Each situation remembers its own volume from 0% to 100% in 5% steps, defaulting to 50%. At 50% playback is unchanged; 100% doubles the previous level, with soft limiting to avoid clipping. The test notification keeps its fixed default sound and level.
- **Cache management.** Expand **Cache management** below **Custom texts** to check and clear the volume and transcode caches separately.
- **DSH desktop 0.4.0-rc.2 support.** The declared range now covers 0.4.0-alpha.2 through 0.4.0 (`>=0.4.0-alpha.2 <0.4.1-0`) alongside `^0.3.0-rc.1`. No compatibility code changes were needed for RC.2; see the [verification record](docs/acceptance/2026-12-31-dsh-0.4.0-rc.2-compat.md).

## What's new in 0.4.5

- **Keep an eye on just the open session.** Choose *Only the open session* and it can still notify you when you switch away. To hear from just a few sessions, choose *No sessions* and give those sessions a temporary exemption.
- **Pick how each exempt session notifies you.** If you normally use *Toast only* but want a sound for one job, give it *Toast + sound*. You can include its subagents too, either the ones it delegates to directly or all the way down.
- **Fold the two lower cards independently.** See how many situations are ticked and put the two groups side by side. The GitHub and Report an issue buttons sit beside the plugin title.
- **Clearer settings.** The setup copy is shorter, selecting a radio option only responds on the circle and its title, and each exemption has its own card with the subagent controls indented underneath.
- **DSH desktop 0.4.0-rc.1.** The 0.4.5 build loaded on RC.1, and the settings, previews and Windows test notification were checked live. See the [live record](docs/acceptance/2026-12-27-dsh-0.4.0-rc.1-compat.md).

## What's new in 0.4.2

A DSH desktop 0.4.0-alpha.2 compatibility and notification reliability release.

- **Faster notification handling.** Notification delivery and per-situation configuration were consolidated, preview toasts try the host channel only once before the renderer fallback, and sound-only notifications skip title/body preparation. Clicking a notification now reliably restores a minimized or obscured DSH window (#8).
- **DSH desktop 0.4.0-alpha.2 is declared and live-verified.** The top-level `engines.dsh` retains `^0.3.0-rc.1` and adds `0.4.0-alpha.2`; live testing also covered real completed turns, custom-text placeholders, notify-only, sound-only, focus gating and restored minimized-window clicks. See the [acceptance record](docs/acceptance/2026-12-26-dsh-0.4.0-alpha.2-compat.md).

## What's new in 0.4.0

A custom-text update for DSH desktop 0.3.0-rc.3.

- **Placeholders follow the caret.** Clicking a placeholder in the custom-text editor no longer always appends to the end of the body: it inserts at the most recent caret in the title or body (replacing a selection when there is one), then leaves the caret just after the placeholder so you can keep clicking. If neither field has been used yet, it still appends to the end of the body. A small label above the chips says whether the next click goes into Title or Body.
- **Unsuitable placements ask first — and are still allowed.** `{分钟}` only has a value in the Overdue reminder toast, so inserting it under any other situation (in the title or body) asks for confirmation; `{内容}` is usually a full summary and would be cut by the title's 50-unit budget, so putting it in the title asks too. The confirmation is inline in the editor: Insert anyway writes the token, Cancel leaves the text untouched.
- **A short note beside Custom texts.** It says up to 3 sets are saved per situation, placeholders insert at the caret in the title or body, and unsuitable choices ask first. The existing per-placeholder explanations are unchanged.
- **DSH desktop 0.3.0-rc.3 check passed.** The upgrade guides and the type declarations of every interface the plugin uses showed no compatibility code to change; `engines.dsh` remains `^0.3.0-rc.1`, which already accepts rc.3. See Compatibility below for the live smoke record.

## What's new in 0.3.2

A bug-fix release for automatic notifications while DSH is in the foreground.

- **Background sessions can notify again while DSH is focused.** Allowed notifications for a session other than the viewed one (or for a waiting subagent) were sent through the renderer's `new Notification()`, which on DSH desktop 0.3.0-rc.2 reported creation but raised nothing. They now go through the host Windows toast channel first; the renderer is only the fallback when the host cannot be reached.
- **Rejected subagent questions no longer produce a phantom "waiting for an answer" toast.** DSH does not let a delegated subagent ask you a direct question and immediately rejects the call, but its brief pending state could still trigger a notification. Question-kind pending entries from subagent sessions are now suppressed; subagent approvals are unaffected.
- **Full-screen note.** When DSH covers the complete display, Windows treats it as a full-screen app and files toast banners in the notification centre only; the sound still plays. Keep DSH in a window if you want banners while it is focused. This is a Windows limitation, not a plugin setting.

## What's new in 0.3.1

- **Choose which sessions can notify you.** Card 1 now has three rules: **The session you are viewing** — *Don't notify while viewing; notify in the background* (default), *Never notify*, or *Always notify*; **Subagent sessions** — *Never notify*, *Silent on finish, notify while waiting* (default), or *Notify like the main session*; and **Temporary exemptions**. (First viewed-session policy from @takomitkm's PR #2; this tracking and the three-way choice are new here.)
- **A delegation no longer turns into a chorus of subagent toasts.** Subagent finishes are silent by default; approvals and the reminder still notify (DSH does not permit direct subagent questions; 0.3.2 removes the transient false toast they could cause). Only sessions DSH marks as subagents are affected — ordinary conversations and forks you make yourself notify as before. (Gears from @takomitkm's PR #2.)
- **Temporary exemptions for any session.** Pick a session and 1–99 finished turns (default 3). For those turns it notifies even if you are viewing it or its subagent setting keeps finished turns quiet. Each finished turn uses one, even when no toast was shown; approvals, questions and reminders do not use them. When they run out, the normal rules return. The master switch and the situation switches always apply. The picker searches sessions across workspaces, groups them as **Ungrouped** or by workspace, and shows the parent/subagent hierarchy with badges, a parent line and indentation.
- **Waits hold up better on DSH 0.3.** Timed questions that stay answerable after the tool returns keep their pending state and reminder; waits keep their original clock, notified state and repeat interval across a reconnect or restart, and late poll responses are ignored. Questions with the same wording still notify separately, reused question ids no longer collide, and approvals and plan reviews keep their own situation. (Adapted from @ATRI-KWAII's PR #7; approval-kind handling from @takomitkm's PR #2.)
- **Toasts keep the app's name and icon.** At startup the plugin registers its own notification identity with the name **DeepSeek Harness** and the icon already installed with DSH. It never writes DSH's own ids or replaces an existing usable value, and if registration is refused the previous identity fallback still works. The diagnostics endpoint reports what registration did. (Identity-registration and diagnostics idea from @Jimzjy's PR #3; adapted to a plugin-owned id, the installed icon and bounded, verified writes.)
- **Titles identify the session, workspace and kind.** The default title is one line: `[Subagent · ]Session · Workspace · Status`. A 50-unit display-width budget keeps it from wrapping into the reply summary; a field that does not fit ends in `....`. Custom titles can use the new `{session}` and `{type}` placeholders (`{会话}` / `{类型}`).
- **Smaller fixes and cleanup.** The Notifications entry in Settings gets a bell icon; the exemption picker flips above its trigger and limits its height when space is tight; keyboard focus rings are visible. Each test notification now gets a fresh Windows tag, so an older entry no longer swallows the new banner. Chunked UTF-8 request bodies decode correctly, malformed JSON is rejected cleanly, and the test button ignores rapid clicks. The Mnemon-only idle-review silence switch is gone; the general subagent rules cover automatic reviews. (Bell and picker ideas from @ATRI-KWAII's PR #7; request-body and test-button fixes from @takomitkm's PR #2.)

## What it does

A session can notify you when a turn finishes, fails, is aborted, gets blocked or hits the token limit. It can also let you know when DSH needs an approval, an answer or a plan review, and nudge you again if the wait runs long.

By default, the session you’re viewing stays quiet until you switch away or minimize DSH. Subagents stay quiet when they finish a turn but can still notify you about approvals and send reminders. Duplicate events are suppressed for three seconds. When DSH fills the screen, Windows may send banners straight to the notification centre.

Every situation has its own sound and text. Sounds come from Windows, the `sounds/` files shipped with the plugin, or files you import. Use the built-in wording or write your own. Choose **Toast + sound**, **Toast only** or **Sound only**. The interface and popup text can follow DSH’s language or stay in English or Chinese.

**Requirements**: Windows and the DSH desktop app (profile `desktop`). `ffmpeg` is optional, only non-`.wav` custom sounds need it.

## Install

### From npm

```powershell
& "<DSH desktop install>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add dsh-notify-desktop
```

Then restart the DSH desktop app and open **Settings → Notifications** (`Ctrl+,` while focused).

### From a local checkout

1. Clone this repository somewhere permanent; the profile links to that folder.
2. Register it with the desktop app's own CLI:

   ```powershell
   & "<DSH desktop install>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "link:<path-to-this-repo>"
   ```

3. Restart the desktop app and open **Settings → Notifications** (`Ctrl+,` while focused).

If Notifications is missing from Settings, open **Plugins → My plugins → dsh-notify-desktop**. If the plugin is off, enable it and wait for it to start.

## Settings

Three cards, and every change applies immediately. Preferences live in the renderer's `localStorage`; sounds and texts live on this machine.

**Card 1 — Desktop notifications** controls delivery and the session rules. The language switch (Auto / 中文 / English) only changes the plugin's own copy and popup texts. The test notification always uses the default Windows sound and fixed copy, unaffected by other settings; the button ignores rapid repeat clicks and shows a sending state. With the master switch off nothing toasts or sounds: the delivery controls, session rules, situation switches and previews grey out (the chosen values stay), but you can still manage custom sounds and texts and clear either cache.

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-en.png" width="620" alt="Card 1, Desktop notifications (top half): title links, language switch, master switch, test notification, delivery mode, the four session-scope rules and the start of the subagent-session rules">
<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-en-2.png" width="620" alt="Card 1, Desktop notifications (continued): the subagent-session choices, temporary exemptions and the Add session button">

**Which sessions can notify you** comes first; subagent rules and temporary exemptions follow below.

**Choose which sessions can notify you**

- **Mute the session you’re viewing** (default) — stays quiet while you’re viewing it; switch apps or minimize DSH and it notifies you.
- **All sessions** — also notifies for the session you’re viewing. Subagents still follow the settings below.
- **No sessions** — no session notifies you except temporarily exempt ones. To silence everything, turn off notifications above.
- **Only the open session** — only the session you have open notifies you, even when DSH is in the background. Temporarily exempt sessions are not affected.

If the previous version’s setting is still in effect, the four rules show no selection. Pick one of the four new rules above to apply the new setting.

**Subagents and temporary exemptions**

- **Subagent sessions** — *Silent on finish, notify while waiting* (default), *Never notify*, or *Notify like the main session*. Subagents are subject to both the session scope above and the situations selected below. This applies only to sessions DSH marks as subagents; ordinary conversations and forks you create yourself are unaffected.

- **Temporary exemptions** — choose a session and **1–99** turns (default **3**). Once exempt, it bypasses the session scope and subagent settings above until those turns run out. The master and situation switches still apply to it. Each finished turn uses 1 round, whether or not a notification went out; waits and reminders use none. The picker searches sessions, workspaces and subagents, groups them as **Ungrouped** or by workspace, and shows **Parent session** / **Subagent** badges with a parent line and indentation. Active exemptions show the session, its workspace (or parent session for a subagent) and the turns left, with **Remove exemption**.
  - **Delivery mode** starts at *Use global setting*. Pick *Toast + sound*, *Toast only* or *Sound only* for this session. Changing it later leaves the counter alone.
  - Tick **Also exempt the subagents delegated by this session** for direct subagents. Turn on **Also exempt multi-level subagents** to cover later levels too. The above subagents use the notification mode set here unless they have their own exemption; a round is deducted only when the parent session completes a turn.

What "Send a test notification" raises:

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/toast-en.png" width="460" alt="The test toast: DeepSeek Harness · DSH notification test · If you can see this, the toast and the default notification sound both work">

**Card 2 — Notify me in which of these situations** decides which rows appear in card 3. All except **Aborted** are on by default (**7 / 8 selected**). The reminder follows the waiting situations and has no switch of its own; choose *Side by side* when there is room.

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-situations-en.png" width="620" alt="Card 2, Notify me in which of these situations: 7 / 8 selected, with the session-ends and waiting-on-you groups">

**Card 3 — Notification setup** has one row per ticked situation: a sound picker, a text picker and Preview.

- The sound picker has two levels: the source first (Windows / author / custom), then that source's sounds. Right-click it to open the situation's volume popover.
- The text picker has two levels: **Default** (built-in wording) or **Custom** (that situation's saved texts, by name).
- Preview uses the sound and text you picked for that situation and the global delivery mode. The default text uses sample values.
- Unticking a situation only hides its row; its sound, text and volume stay and return when you tick it again.

When at least one waiting situation is on, the reminder block below the rows sets how many minutes count as a long wait (default 10) and the reminder style: **Once** (default), **Repeat** every M minutes, or **Stay on screen** until dismissed (the sound plays once). The reminder has its own sound and text row like any other situation.

**Cache management** comes last, below **Custom texts**, and starts collapsed. Expand it to see **Volume cache** and **Transcode cache**, each with its own usage and **Clear cache** button.

Play a sound at a different volume and the plugin saves a copy in **Volume cache** for the next time you use that level. Muting it (0%) or leaving it at the default (50%) skips this cache.

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-customize-en.png" width="620" alt="Card 3, Notification setup: each situation's sound, text and Preview row, the reminder controls, and the collapsed Custom sounds, Custom texts and Cache management sections">

## Sounds

Three sources: the 20 Windows sounds, the four `.wav` files shipped in `sounds/` (drop another file there and it appears; no code change), and the custom sounds you import.

"Add sound…" copies the file into `%LOCALAPPDATA%\dsh-notify\custom`, so the original can move or be deleted afterwards. Accepted formats are `.wav`, `.mp3`, `.m4a`, `.aac`, `.wma`, `.flac`, `.ogg` and `.opus`; deleting a custom sound asks for confirmation inline.

Deleting or renaming a custom sound in the plugin clears its volume and transcode caches. Import a new file with the same name and you’ll hear the new sound. If the file is busy, try again after playback ends. You can clear any leftovers from older versions in **Cache management**.

The plugin plays audio through Windows' `SoundPlayer`, which only opens wav; mp3, flac and the rest are transcoded by `ffmpeg` on first play. Open **Cache management** to check or clear the **Transcode cache** (roughly 10 MB per minute). Clearing either cache leaves the other one and your sounds intact. Copies are rebuilt as needed. Without ffmpeg nothing breaks: wav files and the shipped sounds still play, other formats stay silent, and the settings page shows a yellow line saying what is missing. Pick whichever is easiest:

```powershell
winget install Gyan.FFmpeg     # recommended
choco install ffmpeg           # if Chocolatey is installed
scoop install ffmpeg           # if Scoop is installed
```

You can also download a build from [ffmpeg.org](https://ffmpeg.org/download.html) or [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) and put `ffmpeg.exe` anywhere on your `PATH`. It works as soon as you come back to the settings page — no DSH restart.

**Volume**: each situation stores its own volume (0–100%, 5% steps, default 50%). 50% plays at the original level and 100% at twice that level; peaks above full scale are softly limited. Volume applies to previews, real toasts and sound-only delivery; the test notification keeps the fixed default sound at 50%.

**When a sound stops**: a `.wav` plays directly and other formats are transcoded first; file sounds are capped at eight seconds, and a sound already playing stops immediately when you switch notifications off, switch to "Toast only", or come back to the DSH window.

**Why custom sounds exist**: a toast can only reference five `ms-winsoundevent` values, and on Windows 11 they resolve to four very similar chimes — `Notification.IM` and `Notification.SMS` are literally the same file. Playing the audio from the host is the only way to make situations sound different.

## Popup texts

One text per situation: the default text or a custom text (your own title and body), at most three per situation. The default title is `[Subagent · ]Session · Workspace · Status` — the `Subagent · ` prefix appears only on subagent notifications — and the default body is `{内容}`. Empty fields are omitted, never left as dangling separators.

Titles have a **50-unit display-width budget** (ASCII/Latin characters count 1, CJK and full-width characters count 2). Status is capped at 12 units and the session name at 18 (13 for a subagent); the workspace gets what remains, so a short session name lets more of the workspace show. A field that does not fit is cut by display width and ends in four ASCII dots (`....`), and the whole title never exceeds 50 units. Custom titles are clamped to the same budget, so a title never wraps into the reply summary.

In the editor the name is capped at 24 characters, the title at 120 and the body at 300. The six placeholders `{类型}` `{会话}` `{工作区}` `{状态}` `{内容}` `{分钟}` insert with one click into the **title or body** that last held the caret — replacing a selection when there is one, or appending to the end of the body if neither field has been used yet — and the editor shows the current target. Their English spellings (`{type}`, `{session}`, `{workspace}`, `{status}`, `{body}`, `{minutes}`) work too. Using `{分钟}` outside the Overdue reminder, or `{内容}` in the title, asks for confirmation first (it would be empty, or cut by the title's 50-unit budget), with Insert anyway still available. A live preview renders while you type, and an empty `{内容}` falls back to that situation's built-in line.

The test notification and Preview are different things: the test button in card 1 always uses fixed copy and the default Windows sound; Preview in card 3 uses the text and sound the situation actually has.

The wording is stored in `%LOCALAPPDATA%\dsh-notify\templates\templates.json` (under the same `dsh-notify` folder as the custom sounds), grouped by situation; writes go through a temp file plus a rename, and a corrupt file reads as an empty library. The settings store only the chosen id, and a deleted template falls back to the default text. Restart the app after editing this file by hand — the client loads it once at start-up.

## Clicking a notification

On Windows, the bundled .NET Framework helper `lib/dsh-notify-activate.exe` checks process identity and protocol ownership. The plugin host calls the system `reg.exe` to register `HKCU\Software\Classes\dsh-notify-desktop` for the current user. The registration stores local executable paths and the desktop process identity. No resident helper is needed. New native toasts use `dsh-notify-desktop://activate` only after verification. The sticky reminder's Dismiss action stays with Windows.

The debug field `activation` reads `ready` when registration succeeds. If the route returns 401, check the host console for `[dsh-notify] activation`. The read-only `--probe "<desktop executable>" <main PID>` command on the helper checks process identity only. Use `--verify` with the same arguments to check the active association. Other states use `dsh://open`. Tray, ambiguous-window and failed activation cases also fall back to that protocol. Windows can deny focus. New user input during restoration cancels retries.

Set `DSH_NOTIFY_ACTIVATION=off` before starting DSH to opt out. An explicit `DSH_NOTIFY_AUMID` list excluding the plugin identity also skips registration. Opting out leaves the existing association intact. **Before uninstalling**, exit DSH and run `Start-Process -FilePath .\lib\dsh-notify-activate.exe -ArgumentList '--unregister' -WindowStyle Hidden -Wait -PassThru` in the plugin directory. Exit code 0 means removed or already absent. The helper preserves modified registrations and registrations from other locations. Previously sent notifications may stop opening DSH after removal.

## Compatibility

| | |
|---|---|
| Verified on | DSH desktop **0.4.0-rc.2** (plugin **0.4.6**, 2026-12-31). Typecheck, 407 tests across 35 files, build and smoke checks passed. The new **Cache management** layout passed automated UI tests. The user-supplied desktop screenshots show the final layout; they are UI captures, not a new live check. Cache creation, reuse and independent clearing were verified in isolation. See the [RC.2 record](docs/acceptance/2026-12-31-dsh-0.4.0-rc.2-compat.md). |
| Declared range | Retains `^0.3.0-rc.1` and covers the whole 0.4.0 series with `>=0.4.0-alpha.2 <0.4.1-0`. |
| Platform | Windows desktop profile only; the web profile has no toast channel and is untested |

The compatibility claim lives in the top-level `engines.dsh` (the field the loader reads first) and is mirrored in `peerDependencies`. The loader ignores a nested `dsh.engines`, which is where 0.2.x declared the range, so 0.3.0 skipped the bundle. On another runtime, grant an exemption:

```powershell
dsh.cmd plugin --profile desktop allow-version dsh-notify-desktop@0.4.6 --dsh-version <your-version> --accept-risk
```

## How it works

Two halves, and no DSH code is modified. The host half registers one session projection (`notify`) and a few same-origin routes, owns the text-template file and raises a toast through PowerShell when it has to. The client half reads the projection from the session list, decides whether a notification is warranted, composes the situation's sound and text, and sends it: a host toast when the session rules allow it, or the renderer's own notification when the host route cannot be reached. Whether you are viewing a session comes from DSH's `mainView` retention on each session-list row (the plugin no longer wraps `openSession`); the decision also checks the row's subagent origin, any temporary exemption, the master switch and the situation switches.

The `notify` projection is at state version 2. A timed question that is still answerable after its tool returns stays pending, and a confirmed wait keeps its original clock, reminder state and repeat state across a reconnect or restart. Questions arrive from two places on purpose, and neither can be dropped: questions asked as tool calls reach the projection; service-level asks such as the plan review never enter the session log, so the host observes the `user-questions/request` waterfall with `{ global: true }` and hands them to the client over a bounded queue. Requests that carry a session or call id are de-duplicated for the whole wait; only legacy anonymous asks fall back to a five-second wording match.

| Route | Purpose |
|---|---|
| `GET /dsh-notify/debug` | Projection state, the last 40 diagnostic events, ffmpeg and player status |
| `POST /dsh-notify/toast`, `/silence` | Raise one toast; stop the sound that is playing |
| `POST /dsh-notify/focus` | Raise the window through `dsh://open` |
| `GET/POST /dsh-notify/sound-library`, `/import-sound`, `/delete-sound` | List the sound folders; import or remove a custom sound |
| `GET/POST /dsh-notify/sound-cache` | Report or clear the transcode cache |
| `GET/POST /dsh-notify/volume-cache` | Report or clear the volume cache |
| `GET/POST /dsh-notify/text-templates` | Read every saved text; save or delete one |
| `GET /dsh-notify/questions`, `/foreground`, `POST /dsh-notify/pick-file` | Question queue, OS-level focus answer, Windows file picker |

**Toast identity**: Windows shows the app's name and icon only when it can resolve the toast's AppUserModelID. At startup the host registers its own id, `paleech0.dsh-notify-desktop`, under `HKCU\SOFTWARE\Classes\AppUserModelId` with `DisplayName` = `DeepSeek Harness` and `IconUri` pointing at `resources/icon.png` in the installed DSH app. It never writes DSH's own ids or replaces an existing usable display name or icon; a refused write simply falls back to the existing identities. Before raising a toast the host first checks HKCU/HKLM registry entries for a non-empty `DisplayName` and an `IconUri` whose file exists. Only when none is usable does it fall back to `CreateToastNotifier(...).Setting`, where the historical `electron.app.DeepSeek Harness` stays ahead of `com.deepseek.dsh`; the last candidate is used only if neither matches. Diagnostics show built-in IDs by name and label custom IDs as `other`. Set `DSH_NOTIFY_AUMID=id1;id2` before launch to override the candidate list; a list without `paleech0.dsh-notify-desktop` also skips the startup registry entry.

## Troubleshooting

The diagnostics route shows recent delivery decisions, channels and platform results. The port can change per launch; use the one in the desktop app's current web address:

```powershell
Invoke-WebRequest http://127.0.0.1:<desktop-port>/dsh-notify/debug
```

It returns projection status, the last 40 diagnostic events, the number of active players and whether ffmpeg is available. After startup, `identity` also shows the plugin ID, icon availability, registry values written and the read-back result.

The client reports only predefined events. Diagnostics omit session and request IDs, notification titles and bodies, sound filenames, local paths and raw error messages.

The registry entry belongs to the current user and stays after the plugin is disabled. To remove it by hand, delete `HKCU\SOFTWARE\Classes\AppUserModelId\paleech0.dsh-notify-desktop`.

## Development and contributing

```powershell
pnpm install
pnpm run check   # typecheck + vitest + build + smoke
```

Please keep these rules when changing code:

- Use only DSH's public extension points — session projections, the session list, settings slots, locale and same-origin routes — and do not modify anything inside the DSH installation.
- `lib/` is build output but is committed on purpose: the profile links to the repository with `link:`, not through npm.
- The host bundle must be self-contained: `lib/index.js` may not import anything except node built-ins, or the plugin fails to load and the app may not start.
- The client bundle is one file: CSS and copy all live inside `lib/client.js`.
- The declared range lives in the top-level `engines.dsh` only; check the runtime version before touching a new DSH release and stop and say so if it does not match.
- `pnpm run check` must be green before a commit.
- A few measured constraints are not to be "optimised" away: the toast child keeps piped stdio, audio goes through `System.Media.SoundPlayer` only, and the session-list scan must run inline in the subscription callback (an animation frame or a timer makes a minimized window miss notifications).
- For larger changes or anything that touches an interface, open an issue first to agree on the approach.

## Known limits

- No tray badge, taskbar badge or window flashing; those need main-process APIs a plugin cannot reach.
- Clicking a toast raises the window, it does not navigate to the session.
- The `error` and `max-tokens` turn ends are covered by unit tests only; they were never reproduced live.
- A toast cannot be observed being dismissed, so file sounds are capped rather than tied to the toast.
- A custom text belongs to exactly one situation; using the same wording in two situations means saving it twice.
- Temporary exemptions are stored in this app's local settings only; they do not follow you to another machine.
- Windows desktop profile only.

## Feedback

If this is useful, a star helps. Issues and PRs are welcome — just explain the background and the steps to reproduce. Release notes live in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) · third-party notices in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

Unofficial plugin: not affiliated with, endorsed by, or sponsored by DeepSeek. "DeepSeek", "DSH" and "DeepSeek Harness" are used descriptively, to say what this plugin plugs into.
