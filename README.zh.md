# dsh-notify-desktop

[![npm](https://img.shields.io/npm/v/dsh-notify-desktop.svg)](https://www.npmjs.com/package/dsh-notify-desktop) · [English](README.md) · 中文

给 DSH 桌面端加 Windows 原生通知。会话跑完、出错，或者停下来等你确认时，弹一条系统通知，带上你为这种情况选好的音效和文字；点一下把 DSH 窗口拉回前台。

## 0.3.2 更新

这是一个修复 DSH 在前台时自动通知问题的版本。

- **DSH 在前台时，后台会话的通知现在能真正送到 Windows。** 之前，非正在查看的会话（或等待中的子代理）被允许的通知会走渲染层的 `new Notification()`；在 DSH 桌面端 0.3.0-rc.2 上它只会报告“已创建”，并不会真的弹出。现在优先走宿主 Windows Toast 通道，渲染层只在无法向宿主发起请求时兜底。
- **被 DSH 拒绝的子代理提问，不再产生无法回答的“等待回答”假通知。** DSH 不允许委派的子代理直接向用户提问，会立即拒绝该调用；但它短暂的 pending 状态此前仍可能触发通知。现在会过滤子代理来的 `question` 类型等待项，子代理审批不受影响。
- **全屏说明。** DSH 最大化占满整个屏幕时，Windows 会按全屏应用处理，把普通 Toast 收进通知中心而不显示横幅，提示音仍会播放。若希望 DSH 有焦点时也能看到横幅，请让 DSH 保持窗口化。这是 Windows 的限制，不是插件设置。

## 0.3.1 更新

- **哪些会话可以通知你，现在自己定。** 卡一新增三组规则：**正在查看的会话**（正在看时不提醒、切到后台照常提醒〔默认〕；始终不提醒；始终照常提醒）、**子代理会话**（完全不提醒；结束时静音、等你时提醒〔默认〕；和主会话一样提醒）和**临时豁免**。（正在查看会话的最初思路来自 @takomitkm 的 PR #2；这套跟踪与三档选项是本次新做的。）
- **一次派活不再被一群子代理刷屏。** 子代理结束回合默认不弹通知；审批和超时催办照常提醒（DSH 不允许子代理直接提问；0.3.2 去掉了这类被拒绝提问造成的短暂假通知）。只影响 DSH 标为子代理的会话——普通会话和你自己创建的分叉照旧提醒。（三档思路来自 @takomitkm 的 PR #2。）
- **临时豁免。** 选一条会话，填好要它照常提醒的完成轮数（1–99，默认 3）。接下来这些轮里，就算你正在看它，或它的子代理档位原本会让结束回合保持安静，也照常通知。每完成一轮扣 1，没弹出通知的轮同样扣；审批、提问和催办不扣轮。用完自动恢复，总开关和情况开关始终优先。选择器支持搜索，分「未分组」和「按工作区选择」，用徽标、缩进和父会话标注把父子关系分清。
- **在 DSH 0.3 上，等待和催办更稳了。** 带倒计时的提问只要还能回答，工具返回后也会保持等待状态和催办；重连或重启后保留原来的等待起算时间、已提醒状态和重复间隔，迟到的旧轮询响应会被忽略。文字相同的不同问题会各自提醒，宿主复用的问题编号不再互相干扰，审批和计划评审也始终按自己的情况通知。（适配自 @ATRI-KWAII 的 PR #7；审批类型等修复来自 @takomitkm 的 PR #2。）
- **通知的应用名和图标更稳了。** 插件启动时登记自己的通知身份，显示名仍是 **DeepSeek Harness**，图标直接用 DSH 安装目录自带的那张；它不写 DSH 自己的身份，也不覆盖已有的可用值，登记失败就沿用原来的回退方式。诊断接口会报告登记做了什么。（身份登记与诊断思路来自 @Jimzjy 的 PR #3；按当前版本改为插件自有身份，直接复用安装包图标，并加入超时、只补缺和写后回读。）
- **标题能看出是哪条会话、哪个工作区、是不是子代理。** 默认标题一行显示 `[子代理 · ]会话名 · 工作区 · 状态`。总显示宽度预算 50 个半角单位，放不下的字段按显示宽度截断，以四个半角点 `....` 结尾，不会换行挤压回复摘要。自定义标题同样受限，并新增 `{类型}` / `{会话}` 占位符（英文 `{type}` / `{session}`）。
- **小修与清理。** 设置里的「通知」入口换成铃铛图标；临时豁免面板在空间不够时会向上翻并限制高度；键盘焦点有清楚的轮廓。每次发送测试通知都会得到新的 Windows tag，不再被通知中心里的旧条目吞掉横幅。分块传输的 UTF-8 请求体能正确解码，畸形 JSON 会被干净拒绝，发送测试通知的按钮也防连点。只针对 Mnemon 自动复查的静默开关已删除，由通用的子代理档位接管。（铃铛与弹层定位思路来自 @ATRI-KWAII 的 PR #7；请求体和防连点修复来自 @takomitkm 的 PR #2。）

## 它能做什么

插件盯着 DSH 窗口里的会话，碰到九种情况之一就弹通知：回合正常结束、出错、被中止、被阻塞、达到 Token 上限；等你审批、等你回答、等你评审计划；或者一个等待拖过了催办时间。

你正在查看的会话可以在你看它时保持安静、切走后照常提醒；子代理结束回合默认安静（审批和催办仍会提醒）；临时豁免则能让选中的会话在接下来几轮越过这两条规则。DSH 有焦点且没有全屏铺满时，其它会话仍会照常提醒；若 DSH 全屏，Windows 只会把横幅收进通知中心。同一件事只弹一次（3 秒去重）。

每个情况单独配声音和文字。音效可以来自 Windows、随插件发布的 `sounds/`，或你自己导入的文件；文字可以自己写，也可以直接用内置的。通知形式三选一：通知 + 提示音、仅通知（静音弹窗）、仅提示音（只出声不弹窗）。插件界面和弹窗文字支持中英文，可以跟随 DSH 也可以单独固定。点通知只把窗口拉回前台，不跳会话。

**环境要求**：Windows + DSH 桌面端（profile `desktop`）。`ffmpeg` 可选，只有非 `.wav` 的自定义音效需要它。

## 安装

### 从 npm

```powershell
& "<DSH 桌面端安装目录>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add dsh-notify-desktop
```

重启 DSH 桌面端，打开 **设置 → 通知**（窗口有焦点时按 `Ctrl+,`）。

### 从本地仓库

1. 把仓库 clone 到一个固定目录（profile 会链接到它，之后别挪动）。
2. 用桌面端自带 CLI 注册：

   ```powershell
   & "<DSH 桌面端安装目录>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "link:<本仓库路径>"
   ```

3. 重启桌面端，打开 **设置 → 通知**。

## 设置

三张卡，改完立刻生效。偏好存在渲染层的 `localStorage`，音效和文字存在本机磁盘。

**卡一「桌面通知」**：总开关、发送测试通知、通知形式、语言，以及下面的会话规则。语言可选跟随 DSH、中文或 English，只影响插件自己的文案和弹窗。测试通知固定用系统默认音效和固定文案，不受通知形式和其它设置影响；按钮连点只算一次，发送时显示进行中。总开关关掉后不弹也不响：通知形式、会话规则、各情况开关、预览和催办控件都会变灰（已选的值保留），自定义音效和自定义文本两个库仍可编辑。

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-zh.png" width="620" alt="卡一「桌面通知」上半段：语言切换、总开关、发送测试通知、通知形式，以及「正在查看的会话」规则">
<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-zh-2.png" width="620" alt="卡一「桌面通知」下半段：子代理会话三档、临时豁免与「添加会话…」按钮">

**哪些会话可以通知你** 是卡一的下半部分：

- **正在查看的会话** — 「正在看时不提醒，切到后台照常提醒」（默认）、「始终不提醒」或「始终照常提醒」。这里只管你在 DSH 主视图里打开的那条会话；其它会话在 DSH 有焦点时仍会照常通知。
- **子代理会话** — 「结束时静音，等你时提醒」（默认）、「完全不提醒」或「和主会话一样提醒」。只对 DSH 标为子代理的会话生效，普通会话和你自己创建的分叉不受影响。
- **临时豁免** — 选一条会话并填好轮数（**1–99**，默认 **3**）。接下来这些完成轮里，即使你正在查看它，或它处在会让结束回合保持安静的子代理档位，也照常通知。每完成一轮扣 1，没有弹出通知的轮也照扣；审批、提问和催办不扣。用完自动恢复原规则。总开关和情况开关始终优先。选择器可搜索会话、工作区和子代理，分「未分组」和「按工作区选择」；**父会话** / **子代理** 有不同徽标，子代理有缩进和父会话标注。列表里的豁免会显示会话、所属工作区和剩余轮数，可以「取消豁免」。

点「发送测试通知」弹出的系统通知长这样：

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/toast-zh.png" width="460" alt="测试通知：DeepSeek Harness · 测试通知 · 看到这条通知，说明弹窗与默认提示音均正常">

**卡二「选择接收以下哪种情况的通知」**：两组开关——「会话结束」5 个、「等待你确认」3 个，每行带一句例子。默认除「被中止」外全部开启。勾选决定了卡三出现哪些行。

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-situations-zh.png" width="620" alt="卡二「选择接收以下哪种情况的通知」：会话结束与等待你确认两组开关">

**卡三「通知自定义」**：每个勾选的情况一行，音效选择器 + 文本选择器 +「预览效果」。

- 音效选择器两级：先选来源（Windows / 作者 / 自定义），再选具体音效。
- 文本选择器两级：**默认**（内置文案）或**自定义**（该情况保存的文本，按名称列出）。
- 「预览效果」用该情况真正选中的音效和文字，按当前通知形式响或弹（默认文本按示例值渲染）。
- 取消勾选只是隐藏该行，已配的内容保留，重新勾选回来还在。

只要有一个等待类情况开着，设置行下方就会显示催办区：等待超过多少分钟算拖太久（默认 10 分钟），以及催办方式——**只提醒一次**（默认）、**反复提醒**（每隔 M 分钟再提醒一次）或**常驻提醒**（通知一直留到关闭，音效只响一次）。超时催办也有自己的音效和文字行。卡三截图里是一个示例设置：8 分钟、**常驻提醒**。

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-customize-zh.png" width="620" alt="卡三「通知自定义」：每个情况的音效、文本选择与预览，下方是催办区，以及折叠的自定义音效和自定义文本库">

## 音效

音效有三个来源：Windows 自带的 20 个、仓库 `sounds/` 里随插件发布的 4 个 `.wav`（往文件夹里再丢文件就等于加音效，不用改代码），以及你导入的自定义音效。

「添加音效…」会把文件复制到 `%LOCALAPPDATA%\dsh-notify\custom`，原文件之后可以随便挪动或删除。支持 `.wav` `.mp3` `.m4a` `.aac` `.wma` `.flac` `.ogg` `.opus`，删除前有行内确认。

插件用 Windows 的 `SoundPlayer` 播放，它只认 wav；mp3、flac 这些格式第一次播放时先用 `ffmpeg` 转成 wav（缓存在「自定义音效 → 转换缓存」里，约 10 MB/分钟，可以查看和清理）。没装 ffmpeg 也不会坏：wav 和随插件发布的音效照常可用，其它格式静音，设置页会出现一行黄色提示。装法任选：

```powershell
winget install Gyan.FFmpeg     # 推荐
choco install ffmpeg           # 已装 Chocolatey
scoop install ffmpeg           # 已装 Scoop
```

也可以从 [ffmpeg.org](https://ffmpeg.org/download.html) 或 [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) 下载，把 `ffmpeg.exe` 放进任意 `PATH` 目录。装好回到设置页就能用，不用重启 DSH。

**什么时候停**：`.wav` 直接播放，其它格式先转码；文件类音效最长 8 秒，关总开关、切到「仅通知」或回到 DSH 窗口，正在响的会立刻停。

**为什么需要自定义音效**：Toast 只能引用 5 个 `ms-winsoundevent` 值，Windows 11 上它们只对应 4 个彼此很像的「叮」，`Notification.IM` 和 `Notification.SMS` 甚至是同一个文件。想让不同情况听得出差别，只能由宿主自己播放。

## 弹窗文本

每个情况一套文字：**默认文本**或**自定义文本**（自己写标题和正文），每个情况最多存 3 套。默认标题是单行 `[子代理 · ]会话名 · 工作区 · 状态`——「子代理 · 」前缀只出现在子代理通知上——正文是 `{内容}`。空字段直接省略，不会留下落单的 `·`。

标题有 **50 个半角显示单位**的预算（ASCII/拉丁字母算 1，汉字/全角字符算 2）。状态最多 12 个单位，会话名普通最多 18、子代理最多 13；剩下的额度给工作区，所以会话名短时工作区能多显示一些。放不下的字段按显示宽度截断，末尾换成四个半角点 `....`，整个标题不超过 50 个单位。自定义标题同样按这个预算截断，不会换行挤压回复摘要。

编辑器里名称最多 24 字、标题最多 120 字、正文最多 300 字。六个占位符 `{类型}` `{会话}` `{工作区}` `{状态}` `{内容}` `{分钟}` 点一下就插入；英文拼写（`{type}`、`{session}`、`{workspace}`、`{status}`、`{body}`、`{minutes}`）也认。编辑时有实时预览，`{内容}` 为空时，正文回退到该情况的内置提示句。

测试通知和预览效果不一样：卡一的测试通知固定文案 + 系统默认音效，卡三的预览用的才是该情况真正选中的文字和音效。

文本存在 `%LOCALAPPDATA%\dsh-notify\templates\templates.json`（和自定义音效同一个 `dsh-notify` 目录），按情况分组，写入走临时文件 + rename，文件损坏时按空库处理。设置里只存当前用哪套的 id，模板被删就回退到默认文本。手动改这个文件后要重启桌面端才会重新读取。

## 兼容性

| | |
|---|---|
| 实测版本 | DSH 桌面端 **0.3.0-rc.2**（插件 0.3.2，2026-12-15）：typecheck、32 个测试文件 / 308 个测试、build、smoke 全绿；最终构建能正常加载，插件自有 Toast 身份、测试通知 tag 和预览标题都在这个运行时实际核对过（[身份与 tag 证据](docs/acceptance/2026-12-15-dsh-0.3.0-rc.2-toast-identity.md)）。无焦点真实回合结束的端到端上次在 0.2.2-rc.3 验证（[证据](docs/acceptance/2026-11-14-dsh-0.2.2-rc.3-compat.md)） |
| 声明范围 | 顶层 `engines.dsh` 的 `^0.3.0-rc.1`。加载器会放行整条 0.3 线（含预发布），但只有上表版本经过验证；0.2.x 不在范围内 |
| 平台 | 仅 Windows 桌面端 profile；web profile 没有 Toast 通道，未验证 |

兼容声明只写在顶层 `engines.dsh`（加载器优先读这个字段），`peerDependencies` 里镜像同一区间。嵌套的 `dsh.engines` 宿主不读，0.2.x 就写在那里，所以 0.3.0 直接跳过了插件。运行时不在范围内时可以显式豁免：

```powershell
dsh.cmd plugin --profile desktop allow-version dsh-notify-desktop@0.3.2 --dsh-version <你的版本> --accept-risk
```

## 工作原理

插件分两半，不改 DSH 的任何代码。宿主侧注册一个会话投影 `notify` 和若干同源路由，负责文本模板的读写，需要时用 PowerShell 弹 Toast；客户端侧从会话列表读投影，判断该不该通知，取该情况的音效和文字发出去：会话规则放行时走宿主 Toast，宿主路由不可达时退回渲染层通知。是否「正在查看」直接读会话列表每一行的 DSH `mainView` 占用状态（不再包装 `openSession`）；判断时还会看这一行的子代理来源、临时豁免、总开关和各情况开关。

`notify` 投影现在是 stateVersion 2。带倒计时的提问在工具返回后只要还能回答，就保持等待；确认过的等待在重连或重启后保留原来的起算时间、已提醒状态和重复间隔。提问有两个来源，都不能删：工具调用式提问会进投影；服务级提问（比如计划评审）根本不进会话日志，所以宿主用 `{ global: true }` 监听 `user-questions/request`，经有界队列交给客户端。有 session 或 callId 的请求在整个等待期间按身份去重；只有拿不到身份的旧式问题才退回「摘要前 40 字 + 5 秒」的匹配。

| 路由 | 用途 |
|---|---|
| `GET /dsh-notify/debug` | 投影状态、客户端最近 40 条上报、ffmpeg 和播放器状态 |
| `POST /dsh-notify/toast`、`/silence` | 弹一条通知；停掉正在播放的声音 |
| `POST /dsh-notify/focus` | 通过 `dsh://open` 把窗口拉回前台 |
| `GET/POST /dsh-notify/sound-library`、`/import-sound`、`/delete-sound` | 列音效目录、导入和删除自定义音效 |
| `GET/POST /dsh-notify/sound-cache` | 查询或清理转码缓存 |
| `GET/POST /dsh-notify/text-templates` | 读取全部文本模板；保存或删除一套 |
| `GET /dsh-notify/questions`、`/foreground`、`POST /dsh-notify/pick-file` | 提问队列、OS 级焦点判定、Windows 选文件框 |

**Toast 身份**：Windows 只有能解析 Toast 的 AppUserModelID 时才会显示应用名和图标。宿主启动时在 `HKCU\SOFTWARE\Classes\AppUserModelId` 下登记自己的身份 `paleech0.dsh-notify-desktop`，写入 `DisplayName` = `DeepSeek Harness`，并把 `IconUri` 指向 DSH 安装目录自带的 `resources/icon.png`。它不会写 DSH 自己的身份，也不会覆盖已有的可用显示名或图标；写入失败时沿用原有身份。弹通知前先检查 HKCU/HKLM 的注册表条目：只有 `DisplayName` 非空且 `IconUri` 指向存在的文件才算可用；没有可用条目时才退回 `CreateToastNotifier(...).Setting` 粗探测，旧号 `electron.app.DeepSeek Harness` 排在 `com.deepseek.dsh` 前面，最后才用末位候选。选中的身份会记入诊断接口。启动前设 `DSH_NOTIFY_AUMID=id1;id2` 可覆盖候选列表；列表不含 `paleech0.dsh-notify-desktop` 时也不会登记。

## 排查

诊断接口会记下每次通知决定、通道选择和平台结果。端口每次启动可能不同，取当前桌面端 Web 地址里的那个：

```powershell
Invoke-WebRequest http://127.0.0.1:<桌面端端口>/dsh-notify/debug
```

返回投影注册状态、客户端最近 40 条上报和音效链路状态。启动登记完成后，报告里还会多一个 `identity` 字段：插件自有身份 id、图标是否可用、本次写了哪些值、回读校验是否通过；不含本机文件路径。每次宿主弹 Toast 还会记一行 `host-toast aumid=… candidates=…`。

这个注册表键属于当前用户，禁用插件后仍会保留。要手动清理，删除 `HKCU\SOFTWARE\Classes\AppUserModelId\paleech0.dsh-notify-desktop`。

## 开发与协作

```powershell
pnpm install
pnpm run check   # typecheck + vitest + build + smoke
```

改代码时请守住这几条：

- 只使用 DSH 的公开扩展点：会话投影、会话列表、设置槽位、locale、同源路由；不修改 DSH 安装目录里的任何文件。
- `lib/` 是构建产物，但故意提交。profile 用 `link:` 直接指向仓库，不经过 npm 包。
- 宿主 bundle 必须自包含：`lib/index.js` 除 node 内置模块外不 import 任何东西，否则插件加载失败，桌面端可能起不来。
- 客户端 bundle 单文件：样式和文案都打进 `lib/client.js`。
- 兼容声明只写在顶层 `engines.dsh`；升级 DSH 前先核对运行时版本，对不上就停下来说清楚。
- 提交前 `pnpm run check` 必须全绿。
- 几处实测约束别「优化」：Toast 子进程保留管道 stdio、音频只走 `System.Media.SoundPlayer`、会话列表扫描必须同步放在订阅回调里（改成 rAF 或定时器会让窗口最小化时收不到通知）。
- 改动较大或涉及接口变化时，先开 issue 对齐思路再动手。

## 已知限制

- 没有托盘角标、任务栏角标或窗口闪烁；那些需要主进程 API，插件够不到。
- 点通知只把窗口拉回前台，不跳转会话。
- `error` 和 `max-tokens` 两个结束态只有单测覆盖，没有真机构造过。
- 插件感知不到通知被关闭，所以文件类音效用「封顶 8 秒」代替跟随通知生命周期。
- 一套自定义文本只属于一个情况；同一套文案给多个情况用要各存一份。
- 临时豁免只存在当前应用的本机设置里，不跨机器同步。
- 仅支持 Windows 桌面端 profile。

## 反馈

觉得好用的话，点个 Star 吧。欢迎 issue 和 PR，说明背景和复现步骤就行。版本变更记录见 [CHANGELOG](CHANGELOG.md)。

## 许可证

[MIT](LICENSE) · 第三方许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

非官方插件：与 DeepSeek 官方无关，未获其背书或赞助。「DeepSeek」「DSH」「DeepSeek Harness」仅用于说明本插件接入的对象。