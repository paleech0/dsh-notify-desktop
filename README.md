# dsh-notify-desktop

[![npm](https://img.shields.io/npm/v/dsh-notify-desktop.svg)](https://www.npmjs.com/package/dsh-notify-desktop) · [中文文档](README.zh.md) · English

Windows toast notifications for the DSH desktop app. A session finishes, fails, or stops to ask you
something — you get a native notification with a sound and a piece of text chosen for that situation, and
clicking it brings the DSH window back to the front.

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-en.png" width="620" alt="Card 1, Desktop notifications: the language switch in the top-right corner, the master switch, the test notification and the delivery mode">

## What's new in 0.2.5

- **Three reminder styles.** After "waiting longer than N minutes" you can now choose **Once**, **Repeat** (nudge every
  M minutes until the wait is answered), or **Stay on screen** — a single toast that remains visible until you dismiss
  it, with the sound played once. Once remains the default, so existing settings are unchanged.
- **Custom sounds can be renamed**, Chinese names included.
- **Non-wav custom sounds play again** (fixed in 0.2.4).
- **The shipped author sounds follow the interface language**: English shows Task completed, not the Chinese file name.
- **The reminder style select matches the delay field** and sits in the same column; an imported sound is laid out on
  two lines so a long file name no longer squeezes its buttons into one block.

## What's new in 0.2.4

- **Non-wav custom sounds play again.** 0.2.3 started transcoding into a `.part` file and forgot to name the output
  format; ffmpeg cannot infer a container from that suffix, so mp3 / flac and friends went silent and no cache was
  written. Fixed, and the host now records a child that exits abnormally in the diagnostics ring
  (`GET /dsh-notify/debug`) instead of failing silently.
- **Custom sounds can be renamed** from the "Custom sounds" card, Chinese names included; every situation using the
  file follows the new name.
- **Compatibility.** Re-verified on DSH desktop **0.3.0-rc.1** with plugin 0.3.0 on 2026-12-13: the smoke gate
  is green (typecheck, 23 files / 157 tests, build, smoke), the host and client halves load, the `notify`
  projection is delivered, every host route answers, and the host toast channel raises a toast
  ([evidence](docs/acceptance/2026-12-13-dsh-0.3.0-rc.1-compat.md)). The client half runs on the shell's React 19
  module table. The real unfocused turn-end end-to-end was last verified on 0.2.2-rc.3
  ([evidence](docs/acceptance/2026-11-14-dsh-0.2.2-rc.3-compat.md)); the per-situation sound/text picks, the
  reminder styles, custom-sound import and the language switch were last exercised on 0.2.2-rc.1
  ([evidence](docs/acceptance/2026-11-06-bilingual-ui.md)). The declared range is now `^0.3.0-rc.1` in the
  top-level `engines.dsh`.

## What you get

- **Told when it matters** — turn ends (completed, error, aborted, blocked, max-tokens), approval
  requests, questions, plan reviews, and one nudge for a wait that drags on.
- **Quiet when you are there** — nothing pops while the DSH window has focus, and each event notifies
  once (three-second de-duplication).
- **Three subagent gears** — how a background subagent session notifies: never notify / silent on finish but
  notify while waiting (default) / notify like the main session. The default keeps one delegation from
  storming, while a child that really stops for an approval or a question still reaches you. The gear mutes
  each subagent's **own** signals — it is not a task-tree aggregation, so a root that finishes while its
  children are still running is not held back for them.
- **A sound and a text per situation** — nine situations (five turn ends, three waits, one reminder),
  each with its own sound and its own popup text; each situation can store up to three custom texts, and
  every row has a Preview button that shows and plays exactly what it will do.
- **Bilingual** — the plugin's own interface and popup text switch between Chinese and English, either
  pinned or following the DSH language.
- **Three delivery modes** — toast + sound, toast only (silent), sound only (no toast).
- **Your own sounds and words** — sounds come from the Windows library, the author sounds shipped in
  [`sounds/`](sounds/), or files you import; texts have a name, a title, a body and placeholders, live in a
  local JSON file, and can be edited or deleted (with an inline confirmation).
- **Never a long ring** — a file sound stops after eight seconds, and stops at once when you mute
  notifications or come back to the window.
- **Click to come back** — the toast raises the DSH window; it deliberately does not jump to the session.

Requirements: Windows and the DSH desktop app (profile `desktop`), runtime 0.3.x. `ffmpeg` on `PATH` is
optional and only used to transcode custom sounds that are not `.wav`.

## Install

### From npm

```powershell
& "<DSH desktop install>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add dsh-notify-desktop
```

Then restart the DSH desktop app and open **Settings → Notifications** (`Ctrl+,` while focused).

### From a local checkout

1. Clone this repository somewhere permanent — the profile links to that folder.
2. Register it with the desktop app's own CLI:

   ```powershell
   & "<DSH desktop install>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "link:<path-to-this-repo>"
   ```

3. Restart the DSH desktop app, then open **Settings → Notifications** (`Ctrl+,` while focused).

## Settings

The section has three cards. Preferences live in the renderer's `localStorage`; sounds and texts live on
this machine; every change applies immediately.

**Card 1 — Desktop notifications: whether and how:**

| Control | What it does |
|---|---|
| Enable notifications | Master switch; nothing toasts or sounds while it is off. Every delivery control greys out (the chosen values stay): the mode, each situation's sound and text, the previews, the reminder minutes and the situation switches below. Only "Custom sounds" and "Custom texts" stay editable |
| Send a test notification | Right below the master switch; always the default Windows sound plus a fixed toast, unaffected by the mode and every setting below — use it to check that the configuration works |
| Delivery mode | Toast + sound (default) / Toast only (silent) / Sound only (no toast) |
| Language | Top-right of the card: **Auto** (follow the DSH language) / **中文** / **English**. Only the plugin's own copy and popup texts change; the rest of DSH keeps its language |

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-en.png" width="620" alt="Card 1, Desktop notifications: the language switch in the top-right corner, the master switch, the test notification and the delivery mode">

What "Send a test notification" raises:

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/toast-en.png" width="460" alt="The test toast: DeepSeek Harness · DSH notification test · If you can see this, the toast and the default notification sound both work">

**Card 2 — Notify me in which of these situations:**

| Group | Switches |
|---|---|
| A session ends | Completed / Error / Aborted / Blocked / Token limit reached (each row carries an example) |
| Silence completed Mnemon idle reviews | On by default. Skips the popup, sound **and external push** when an automatic Mnemon `spawn` review succeeds — the desktop toast and the push channels decide from the same signal, so neither can fire while the other is silent. The review and writeback still run, and your existing settings apply to failures, requests for input, and conversations you run yourself. |
| Subagent sessions | Three gears: never notify / silent on finish but notify while waiting (default) / notify like the main session |
| Waiting on you | Waiting for approval / an answer / a plan review (each row carries an example) |

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-situations-en.png" width="620" alt="Card 2, Notify me in which of these situations: the session-ends group and the waiting-on-you group">

**Card 3 — Notification setup: the sound and text of each situation:**

| Control | What it does |
|---|---|
| Situation row | Only the situations ticked in card 2 appear (rows follow the ticks live). Each row is: situation name + sound picker + text picker + Preview |
| Preview | Shows and plays that situation's current text (the default text is rendered with sample values) and sound, following the delivery mode |
| Sound picker | Two levels: the source first (Windows / author / custom), that source's sounds second |
| Text picker | Two levels: **Default** (built-in wording) or **Custom** (that situation's saved texts, listed by name) |
| Custom sounds (collapsible) | Add / list / rename / remove your sound files; the transcode cache and its clear button live here too |
| Custom texts (collapsible) | Manage the saved texts per situation: at most three each, with a name, a title and a body, an Edit button and a red Delete button (deletion is confirmed inline) |

Ticking a situation makes its row appear in the "Notification setup" card below; unticking it only hides the
row and keeps its sound and text, so ticking it again brings them back.

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-customize-en.png" width="620" alt="Card 3, Notification setup: the sound and text of each scenario, with its preview">

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-libraries-en.png" width="620" alt="The Custom sounds and Custom texts collapsible libraries">

## Sounds

**Three sections.** Every sound picker opens a two-level list: the source first, that source's sounds second.

- *Windows sounds* — twenty built-in choices: the five toast events plus the media library
  (`chimes`, `ding`, `tada`, `Windows Error`, `Critical Stop`, `Alarm0x`, `Ring0x`, …).
- *Author sounds* — the four `.wav` files in [`sounds/`](sounds/). Drop another file in that folder and
  it appears; no code change is involved.
- *Custom sounds* — your own imports.

**Your own files.** *Add sound…* copies the file into `%LOCALAPPDATA%\dsh-notify\custom`, so the
original can move or be deleted afterwards. Accepted formats are `.wav`, `.mp3`, `.m4a`, `.aac`,
`.wma`, `.flac`, `.ogg` and `.opus`. Deleting a custom sound asks for confirmation first.

**Other formats need ffmpeg first.** The plugin plays audio through Windows' `SoundPlayer`, which only opens wav;
an mp3, m4a or flac has to be turned into a wav with `ffmpeg` first. Nothing breaks without it: wav files and the shipped
sounds still play, other formats stay silent, and the "Custom sounds" card shows a yellow line saying what is missing.

Pick whichever is easiest (winget ships with Windows 10/11):

```powershell
winget install Gyan.FFmpeg     # recommended
choco install ffmpeg           # if Chocolatey is installed
scoop install ffmpeg           # if Scoop is installed
```

You can also download a build from [ffmpeg.org](https://ffmpeg.org/download.html) or
[gyan.dev](https://www.gyan.dev/ffmpeg/builds/) and put `ffmpeg.exe` anywhere on your `PATH`. It works as soon as you
come back to the settings page — **no DSH restart**.

The transcode happens on that format's **first play** only: measured 0.1–0.3 s for anything from five seconds to five
minutes, and every later play reads the cache. The cache is uncompressed wav — about **10 MB per minute** — so short
sounds are the sane choice; "`Custom sounds → Transcode cache`" shows how much it takes and clears it without touching
the sounds themselves.

**When a sound stops.** A `.wav` plays directly. Anything else is transcoded once with the `ffmpeg` on
your `PATH` and lands in the transcode cache inside "Custom sounds", which reports its size and can clear
it. File sounds are capped at eight seconds, and a sound already playing stops immediately when you switch
notifications off, switch to "Toast only", or when the DSH window regains focus. Without ffmpeg, wav files
and the two shipped libraries still work; the diagnostics route reports `media.ffmpeg: null`.

**Why custom sounds exist.** A toast can only reference five `ms-winsoundevent` values, and on Windows 11
those resolve to four very similar chimes — `Notification.IM` and `Notification.SMS` are literally the
same file. Playing the audio from the host is the only way to get sounds that are actually distinguishable.

## Popup texts

**One text per situation.** A real notification's title and body come from the text that situation has
selected: the **default text** (built-in `{工作区} · {状态}` / `{内容}`, nothing to configure), or a **custom
text** saved for that situation. Each situation keeps at most **three** custom texts.

**The editor.** Name (24 characters), title (120), body (300); the placeholders `{工作区}` `{状态}` `{内容}`
`{分钟}` are insertable with one click, and a live preview line renders the template while you type.

**Test vs preview.** The test button in card 1 always uses fixed copy and the default Windows sound; the
Preview button in card 3 uses the situation's real text and sound (following the delivery mode). An empty
`{内容}` falls back to that situation's built-in line.

**Where they live.** The wording is stored in
`%LOCALAPPDATA%\dsh-notify\templates\templates.json` (under the same `dsh-notify` folder as the custom
sounds), grouped by situation, at most three per situation; writes go through a temp file plus a rename,
and a corrupt file reads as an empty library instead of crashing. The settings store only the chosen id;
when a template is deleted the situation falls back to the default text. **Restart the app after editing
this file by hand** — the client loads it once at start-up.

## External push (21 channels)

Besides the Windows toast, the same notification can go out to your phone / chat / mailbox (the
multi-channel push that 青龙 / MAA / 三月七小助手 have). In **Settings → Notifications → "External push"**,
use **Add channel**, pick a type, fill the fields and save; **Test** checks one channel, **Test all** checks
every enabled one. Channels are delivered independently, so one failure never blocks the rest.

**When it fires.** Push rides the same decision as the toast: only when the situation "should notify" **and
DSH is not in the foreground** — nothing bombards you while you are at the computer. The master switch,
per-situation switches, subagent gears and the viewed-session switch all apply.

**Where it lives.** Channels and secrets are stored in `%LOCALAPPDATA%\dsh-notify\channels.json` (never in
the browser's localStorage), written via a temp file plus a rename. Restart the app after editing it by hand.

**What never reaches the renderer.** Every credential-bearing field is held only on the host: the field
metadata marks it `secret`, the host answers the renderer with a `secretConfigured` boolean instead of the
value, and the host re-applies the stored value when an edit leaves the field blank. This covers a token
(Bark / Telegram / ntfy / Gotify / WxPusher / PushDeer / Qmsg / KOOK / Matrix / Pushover / WeCom / SMTP
password), a signing secret (DingTalk / Feishu), and every user-controlled endpoint URL — DingTalk
(`access_token` in the query), Feishu (hook credential in the path), Slack, Discord, the generic webhook's
`url` and `headers` (which may hold `Authorization` / an API key), and each channel's `server` / API-base /
endpoint field (Bark, Telegram, ntfy, Gotify, PushDeer, MeoW, OneBot, Matrix), which may carry a credential in
its userinfo (`https://user:pass@host`), a query parameter, or a path segment. A credential never appears in
page memory, a log line, a receipt, or a diagnostic message.

**What to fill per channel.** `*` = required; the rest may stay empty.

| Channel | Required | Optional | Notes / example |
|---|---|---|---|
| Auto detect | paste anything* | — | Guesses from the host/prefix: group-bot URL, Server酱 key, Bark key, ntfy topic, any https → generic webhook; if it cannot tell, it tells you to pick a type |
| Generic Webhook | URL* | headers (JSON) | POST `{title,message,level,scenario,source,timestamp}`; 2xx = success |
| Bark | device key* | server/sound/group | server defaults to `https://api.day.app` |
| ServerChan | SendKey* | — | `SCT…` (Turbo → `sctapi.ftqq.com`) or `sctp…` (Server酱³ → `{uid}.push.ft07.com`); copy the key from https://sct.ftqq.com |
| PushPlus | token* | topic | `www.pushplus.plus` |
| WeCom | webhook key* | — | group-bot key |
| DingTalk | URL* | signing secret | bot webhook; signing added when a secret is set |
| Feishu | URL* | signing secret | custom-bot webhook; signing added when a secret is set |
| Telegram | bot token* / chat id* | API base | defaults to `https://api.telegram.org` |
| ntfy | topic* | server/token | defaults to `https://ntfy.sh` |
| Gotify | server* / token* | priority | e.g. `https://gotify.example.com` |
| Slack | URL* | — | incoming webhook |
| Discord | URL* | — | webhook |
| WxPusher | appToken* | UID / topic IDs | UID for one user; comma-separated topic IDs to broadcast |
| PushDeer | pushKey* | server | defaults to `https://api2.pushdeer.com` |
| Qmsg | Qmsg key* | target QQ | `qmsg.zendee.cn` |
| MeoW | nickname* | server | defaults to `https://api.chuckfang.com` |
| KOOK | token* / target id* | — | bot token + channel/user id |
| OneBot (QQ) | server* / target* | message type | go-cqhttp etc.; `http://127.0.0.1:5700`; private/group + QQ/group id |
| Matrix | server* / room id* / token* | — | room like `!abc:example.com` + access token |
| Pushover | token* / user key* | — | application token + user key |
| Email (SMTP) | host* / port* / from* / to* | encryption/user/pass | 465=ssl, 587=starttls, 25=none; `to` comma separated |

**Each channel can also be customized on its own:**

- **Situations** — tick which situations this channel receives (completed / error / waiting for approval…); none = all. E.g. send only errors to an on-call group.
- **Title/body template (optional)** — a per-channel wording override; leave empty to inherit the "Notification setup" default text; same placeholders `{工作区} {状态} {内容} {分钟}`.
- **Markdown** — WeCom / DingTalk / Feishu send markdown when ticked (WeCom `msgtype=markdown`, DingTalk markdown message, Feishu card markdown).
- **Webhook custom JSON body (generic Webhook only)** — your own JSON shape, with `{title} {body} {level} {scenario} {source} {timestamp}` plus `{工作区} {状态} {内容} {分钟}`; values are JSON-escaped, and a template that does not render to valid JSON is reported as an error. Empty = the default envelope.

**SMTP encryption.** `ssl` = implicit TLS on 465; `starttls` = plain on 587 then upgrade to TLS; `none` =
plain. Authentication uses AUTH LOGIN (username + password).

**The config file looks like this** (you normally never edit it by hand — the UI is enough):

```json
{
  "version": 1,
  "channels": [
    { "id": "ch_a1b2c3d4e5f6", "type": "bark", "enabled": true, "label": "My iPhone",
      "fields": { "deviceKey": "your-key", "server": "", "sound": "", "group": "dsh" } },
    { "id": "ch_f6e5d4c3b2a1", "type": "dingtalk", "enabled": true, "label": "DingTalk group",
      "fields": { "url": "https://oapi.dingtalk.com/robot/send?access_token=…", "secret": "SEC…" } }
  ]
}
```

## Compatibility

| | |
|---|---|
| Verified on | DSH desktop **0.3.0-rc.1** (plugin 0.3.0, 2026-12-13): smoke gate green (typecheck, 23 files / 157 tests, build, smoke), host and client loading, projection delivery, every host route, and the host toast channel ([evidence](docs/acceptance/2026-12-13-dsh-0.3.0-rc.1-compat.md)); the client bundle runs on the shell's React 19.3 module table; the real unfocused turn-end end-to-end was last verified on 0.2.2-rc.3 ([evidence](docs/acceptance/2026-11-14-dsh-0.2.2-rc.3-compat.md)); the per-situation sound/text picks, the reminder styles, custom-sound import and the language switch were last exercised on 0.2.2-rc.1 ([evidence](docs/acceptance/2026-11-06-bilingual-ui.md)); earlier runs are kept in `docs/acceptance/` |
| Declared range | `^0.3.0-rc.1` in the top-level `engines.dsh`, the field the loader reads first — this **accepts** every 0.3.x release from rc.1 on, prereleases included; **only the version verified above is tested — anything else inside the range is allowed but not guaranteed**. 0.2.x is outside it |
| Platform | Windows desktop profile only; the web profile has no toast channel and is untested |
| Seam check | The 0.3.0 runtime image ships no `.d.ts` either; every seam used here was re-checked against the `dsh-v0.3.0-rc.1` source tree and the published 0.3.0-rc.1 type packages, and the built bundle loads on 0.3.0-rc.1 |

The compatibility claim lives in the top-level `engines.dsh` (`^0.3.0-rc.1`) and is mirrored in
`peerDependencies.@deepseek-ai/dsh`. A `dsh.engines` object is **not** read by the loader — the 0.2.x manifest
declared the range there, which is why 0.3.0 skipped the bundle. The loader checks the range with
`semver.satisfies(runtime, range, { includePrerelease: true })`; a mismatch makes it skip the plugin rather than
load it. On another runtime, grant an exemption:

```powershell
dsh.cmd plugin --profile desktop allow-version dsh-notify-desktop@0.3.0 --dsh-version <your-version> --accept-risk
```

## How it works

Two halves, and no harness code is modified.

- The **host half** registers one session projection (`notify`) and a few same-origin routes; it also
  owns the text-template file (atomic write, per-situation cap and length validation).
- The **client half** reads that projection from the session list, decides whether a notification is
  warranted, composes the situation's sound and text, and sends it: a host PowerShell toast while the
  window is unfocused, the renderer's own notification as the fallback.

Questions arrive from two places on purpose, and neither can be dropped. Questions asked as tool calls
reach the projection; service-level asks such as the plan review never enter the session log, so the host
observes the `user-questions/request` waterfall with `{ global: true }` and hands them to the client over
a bounded queue. A cross-source key keeps the two copies from double-toasting.

| Route | Purpose |
|---|---|
| `GET /dsh-notify/debug` | Projection state, recent client reports, ffmpeg and player status |
| `POST /dsh-notify/toast` | Raise one toast (title, body, sound id) |
| `POST /dsh-notify/focus` | Raise the window through `dsh://open` |
| `POST /dsh-notify/silence` | Stop the sound that is playing |
| `GET/POST /dsh-notify/sound-library` | List the two library folders |
| `POST /dsh-notify/import-sound`, `/delete-sound` | Add or remove a custom sound |
| `GET/POST /dsh-notify/sound-cache` | Report or clear the transcode cache |
| `GET/POST /dsh-notify/text-templates` | Read every saved text; save or delete one |
| `POST /dsh-notify/pick-file`, `GET /dsh-notify/foreground` | Windows file picker; OS-level focus answer |
| `GET /dsh-notify/questions` | Poll the host-side question queue |

**Toast identity fallback.** The desktop app may be registered for notifications under either of two
AppUserModelIDs: newer builds use `com.deepseek.dsh`, older ones Electron's default
`electron.app.DeepSeek Harness`. Nothing is hard-coded: before raising a toast the host child probes the
candidates (`CreateToastNotifier(...).Setting` non-null means the identity is registered), prefers the
legacy id because Windows resolves its display name and icon, and falls back to the manifest id; the
chosen identity is logged in the diagnostics route. To
force a list, set `DSH_NOTIFY_AUMID=id1;id2` before starting the desktop app (semicolon-separated,
tried in order).

## Troubleshooting

Windows toasts never reach the Action Center, so the diagnostics route is the only evidence channel.
The port can change per launch — use the one in the desktop app's current web address:

```powershell
Invoke-WebRequest http://127.0.0.1:<desktop-port>/dsh-notify/debug
```

It returns the projection registration state, the last 40 client reports (every decision, channel choice
and platform result), and the sound plumbing (`media.ffmpeg`, `media.soundPlayers`). Every host toast also
logs one `host-toast aumid=… candidates=…` line, which shows the identity it actually used.

## Development

```powershell
pnpm install
pnpm run check      # typecheck + vitest + build
```

`lib/` is committed on purpose: the profile links to this folder, so the built bundles ship with the
source. [AGENTS.md](AGENTS.md) holds the repository rules and the measured constraints that must not be
"optimised" away — the host bundle stays self-contained, the toast spawn keeps piped stdio, and audio goes
through `System.Media.SoundPlayer` only.

## Known limits

- No tray badge, taskbar badge or window flashing; those need main-process APIs a plugin cannot reach.
- Clicking a toast raises the window, it does not navigate to the session.
- The `error` and `max-tokens` turn ends are covered by unit tests only; they were never reproduced live.
- A toast cannot be observed being dismissed, so file sounds are capped rather than tied to the toast.
- A custom text belongs to exactly one situation; using the same wording in two situations means saving it
  twice. Hand-edited template files are only re-read after an app restart.
- Windows desktop profile only.

## License

[MIT](LICENSE) · third-party notices in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

Unofficial plugin: not affiliated with, endorsed by, or sponsored by DeepSeek. "DeepSeek", "DSH" and
"DeepSeek Harness" are used descriptively, to say what this plugin plugs into.
