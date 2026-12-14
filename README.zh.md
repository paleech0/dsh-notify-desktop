# dsh-notify-desktop

[![npm](https://img.shields.io/npm/v/dsh-notify-desktop.svg)](https://www.npmjs.com/package/dsh-notify-desktop) · [English](README.md) · 中文

给 **DSH 桌面端** 加 Windows 原生通知：会话跑完、出错、或停下来等你确认时弹一条系统通知，并播放**为这种情况挑好的音效**、
显示**为这种情况写好的文字**；点通知把 DSH 窗口拉回前台。

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-zh.png" width="620" alt="卡一「桌面通知」：右上角语言切换、总开关、发送测试通知与通知形式">

## 0.2.5 更新

- **超时催办可选三种方式**：设定「等待超过 N 分钟」后，可以挑**只提醒一次**、**反复提醒**（每隔 M 分钟再提醒，直到处理），
  或**常驻提醒**（补一条一直停留在屏幕上、直到你点「知道了」的通知，音效只响一次）。默认仍是只提醒一次，已有设置不变。
- **自定义音效可以重命名**（中文名可用），用到它的情况自动跟随新名字。
- **修好非 wav 自定义音效不出声**（0.2.4 起）。
- **作者音效的名字跟着界面语言走**：中文界面显示「任务正常结束」，英文界面显示 Task completed，不再是固定中文文件名。
- **催办方式与延时框统一了样式并对齐**；自定义音效每条改成两行（名称/大小 + 操作按钮），长文件名不再把按钮挤成一条。

## 0.2.4 更新

- **修好非 wav 自定义音效不出声**：0.2.3 把转码改成「先写临时文件、成功后再转正」时漏了指定输出格式，ffmpeg 认不出
  `.wav.part` 这个后缀，于是 mp3 / flac 等格式静音、也不生成缓存。现已修正；同时宿主在子进程异常退出时会把错误写进
  诊断环（`GET /dsh-notify/debug`），不再无声失败。
- **自定义音效可以重命名**：在「自定义音效」里点「重命名」，支持中文名；正在使用它的情况会自动改成新名字。
- **兼容性**：在 DSH 桌面端 **0.3.0-rc.1** 上用插件 0.3.0 复核通过（2026-12-13）：工程闸门全绿（typecheck、
  23 文件 / 157 测试、build、smoke）、宿主与客户端加载、会话投影投递、宿主路由全部应答、宿主 Toast 通道正常
  （[证据](docs/acceptance/2026-12-13-dsh-0.3.0-rc.1-compat.md)）。客户端跑在宿主模块表提供的 React 19 上。
  无焦点真实回合结束的端到端上次在 0.2.2-rc.3 验证（[证据](docs/acceptance/2026-11-14-dsh-0.2.2-rc.3-compat.md)）；
  按情况的音效/文本、催办三种样式、自定义音效导入与语言切换最近一次逐项验收在 0.2.2-rc.1
  （[证据](docs/acceptance/2026-11-06-bilingual-ui.md)）。声明范围改为顶层 `engines.dsh` 里的 `^0.3.0-rc.1`。

## 它能给你什么

- **该提醒时提醒** —— 回合结束（正常完成 / 出错 / 被中止 / 被阻塞 / Token 上限）、等待审批、等待回答、计划评审，
  以及等待过久时的一条催办。
- **你在看就不吵** —— DSH 窗口有焦点时一律不弹；同一件事只弹一次（3 秒去重）。
- **子代理三档** —— 后台子代理（subagent）会话的提醒分三档：**完全不提醒** / **结束时静音、等你时提醒（默认）** /
  **和主会话一样提醒**。默认那档派活再多也不会连环弹窗，而子代理真停下来等你审批/回答时照常提醒、超时也催办。
  三档只静默各子代理**自身**的信号——不是整棵任务树的聚合，所以根会话在子代理仍运行时结束不会为等它们而推迟。
- **每种情况一套音效和文字** —— 九个情况（五个结束原因、三种等待、一个催办）各自挑音效、各自选弹窗文本；
  每个情况可以保存最多 3 套自定义文本，每行都能先点「预览效果」看/听。
- **中英双语** —— 插件界面和弹窗文本可以单独切到中文或 English，也可以跟随 DSH 的界面语言。
- **通知形式三选一** —— 通知 + 提示音 / 仅通知（静音弹窗）/ 仅提示音（只出声，不弹窗）。
- **可以用自己的音效和文字** —— 音效来源三类：Windows 音效、随插件发布的作者音效（[sounds/](sounds/)）、你导入的文件；
  文字支持名称、标题、正文和占位符，保存在本机 JSON 里，改名/删除都走二次确认。
- **不会一直响** —— 文件类音效最长 8 秒；关掉总开关、切到「仅通知」、或切回 DSH 窗口，正在响的**立刻停**。
- **点击回前台** —— 通知只把窗口拉回前台，**刻意不跳转会话**（更可预测）。

**环境要求**：Windows + DSH 桌面端（profile `desktop`），运行时 0.3.x。`ffmpeg` 可选（仅用于把非 `.wav` 的自定义音效转码），
放在 `PATH` 里即可。

## 安装

### 从 npm 安装

```powershell
& "<DSH 桌面端安装目录>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add dsh-notify-desktop
```

然后重启 DSH 桌面端，打开 **设置 → 通知**（窗口有焦点时按 `Ctrl+,`）。

### 从本地仓库安装

1. 把本仓库 clone 到一个**固定目录**（profile 以链接方式指向它，之后别挪动）。
2. 用桌面端自带 CLI 注册：

   ```powershell
   & "<DSH 桌面端安装目录>\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "link:<本仓库路径>"
   ```

3. 重启 DSH 桌面端，然后打开 **设置 → 通知**（窗口有焦点时按 `Ctrl+,`）。

## 设置项

设置页的「通知」段现在共三张卡。偏好存在渲染层 `localStorage`，文字和音效文件存在本机磁盘，改完立即生效。

**卡一「桌面通知」—— 要不要发、怎么发：**

| 控件 | 作用 |
|---|---|
| 启用通知 | 总开关；关掉后不再弹窗也不出声。交付相关的控件全部**变灰**（已选内容保留）：通知形式、各情况的音效/文本选择、预览、催办分钟数、下面的情况开关；只有「自定义音效」「自定义文本」仍可编辑 |
| 发送测试通知 | 就在总开关下方；固定用默认音效（Windows 通知）+ 弹窗，**不受**通知形式和下面任何设置影响，用于检测配置是否正常 |
| 通知形式 | 三选一：**通知 + 提示音**（默认）/ **仅通知**（只弹窗）/ **仅提示音**（只出声，不弹窗） |
| 语言 | 卡片右上角：**自动**（跟随 DSH 的语言）/ **中文** / **English**。切换只改插件自己的界面文案与弹窗文本，DSH 其余界面不受影响 |

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-zh.png" width="620" alt="卡一「桌面通知」：右上角语言切换、总开关、发送测试通知与通知形式">

点「发送测试通知」弹出的系统通知长这样：

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/toast-zh.png" width="460" alt="测试通知：DeepSeek Harness · 测试通知 · 看到这条通知，说明弹窗与默认提示音均正常">

**卡二「选择接收以下哪种情况的通知」—— 哪些情况要提醒：**

| 分组 | 开关 |
|---|---|
| 会话结束 | 正常完成 / 出错 / 被中止 / 被阻塞 / 达到 Token 上限（每行附一句例子） |
| 静默 Mnemon 自动空闲审查的完成提醒 | 默认开启。仅跳过由 Mnemon 创建的自动 `spawn` 审查正常结束时的弹窗、提示音**和外部推送**——桌面 Toast 与推送通道由同一信号决策，不会一个静默另一个还发。审查和记忆写回照常运行，错误、等待操作和手动对话仍按各自的通知设置处理。 |
| 子代理会话 | 三档单选：完全不提醒 / 结束时静音、等你时提醒（默认）/ 和主会话一样提醒 |
| 等待你确认 | 等待审批 / 等待回答 / 等待计划评审（每行附一句例子） |

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-situations-zh.png" width="620" alt="卡二「选择接收以下哪种情况的通知」：会话结束与等待你确认两组开关">

**卡三「通知自定义」—— 每个情况的声音和文字：**

| 控件 | 作用 |
|---|---|
| 情况行 | 只列出你在卡二勾选的情况（勾选变化实时增减）。每行 = 情况名 + 音效选择器 + 文本选择器 + 「预览效果」 |
| 预览效果 | 用该情况当前选中的文本（默认文本按示例值渲染）和音效，按当前通知形式弹/响 |
| 音效选择器 | 两级：先选来源（Windows / 作者 / 自定义），再选具体音效 |
| 文本选择器 | 两级：**默认**（内置文案）或**自定义**（该情况保存的文本，按名称列出） |
| 自定义音效（可收起） | 添加 / 列出 / 重命名 / 删除你的音效文件；「转换缓存」占用与清理也在里面 |
| 自定义文本（可收起） | 按情况管理已保存文本：每个情况最多 3 套，每套有名称、标题、正文，带「编辑」和红色「删除」（删除有二次确认） |

勾选情况后，下面的「通知自定义」会实时出现对应行；取消勾选只是隐藏，已配的音效和文本都保留，重新勾选回来还在。

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-customize-zh.png" width="620" alt="卡三「通知自定义」：每个情况的音效、文本与预览">

<img src="https://raw.githubusercontent.com/paleech0/dsh-notify-desktop/main/docs/images/settings-libraries-zh.png" width="620" alt="自定义音效与自定义文本两个折叠库">

## 音效

**三个分区。** 每个音效选择器都是两级：先选**来源**，再选该来源下的具体音效。

- *Windows 音效* —— 内置 20 个：5 个通知事件 + 系统媒体库（`chimes`、`ding`、`tada`、`Windows Error`、
  `Critical Stop`、`Alarm0x`、`Ring0x` 等）。
- *作者音效* —— 本仓库 [`sounds/`](sounds/) 里的 4 个 `.wav`。**往那个文件夹再丢文件就等于加音效**，不用改代码。
- *自定义音效* —— 你自己导入的。

**用自己的文件。** 点「添加音效…」会把文件**复制**到 `%LOCALAPPDATA%\dsh-notify\custom`，所以原文件之后移动或删除都不影响。
支持 `.wav`、`.mp3`、`.m4a`、`.aac`、`.wma`、`.flac`、`.ogg`、`.opus`。删除自定义音效会先弹行内确认。

**其他格式要先装 ffmpeg。** 插件用 Windows 的 `SoundPlayer` 发音，它只认 wav；mp3、m4a、flac 这些格式得先用
`ffmpeg` 转成 wav 才能播。没装也不会坏：`.wav` 和随插件发布的音效照常可用，其他格式保持静音，设置页「自定义音效」
里会出现一行黄色提示，写清楚缺什么、怎么装。

装法任选一种（Win10/11 自带 winget，最省事）：

```powershell
winget install Gyan.FFmpeg     # 推荐
choco install ffmpeg           # 已装 Chocolatey
scoop install ffmpeg           # 已装 Scoop
```

也可以从 [ffmpeg.org](https://ffmpeg.org/download.html) 或 [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) 下载构建包，
把里面的 `ffmpeg.exe` 放进任意一个 `PATH` 目录。装好后回到设置页就能用，**不用重启 DSH**。

转码只在该格式**第一次播放**时发生，实测 5 秒到5 分钟的音频都是 0.1到0.3 秒，之后的播放直接用缓存。缓存是未压缩的 wav，
体积约 **10 MB/分钟**，所以建议用短音效；占用的空间在设置页「自定义音效 → 转换缓存」里可以看到并一键清理（只删缓存，不动音效本体）。

**声音什么时候停。** `.wav` 直接播放；其他格式首次播放时用 `PATH` 上的 `ffmpeg` 转码一次，占用计入「自定义音效」里的
**「转换缓存」**（在那里查看与清理）。文件类音效最长 8 秒；总开关关掉、切到「仅通知」，或窗口重获焦点时，正在响的**立刻停**。
没有 ffmpeg 时，wav 与随插件发布的音效照常可用，诊断接口会显示 `media.ffmpeg: null`。

**为什么需要自定义音效。** Toast 只能引用 5 个 `ms-winsoundevent` 值，而在 Windows 11 上它们只对应 4 个**彼此很像**的
「叮」—— `Notification.IM` 与 `Notification.SMS` 甚至是同一个文件。想让不同情况真的听得出差别，只能由宿主自己播放音频。

## 弹窗文本

**每个情况一套文字。** 真实通知的标题和正文来自该情况当前选中的文本：

- **默认文本** —— 内置的 `{工作区} · {状态}` / `{内容}`，不需要配置。
- **自定义文本** —— 在该情况行里选择，或在卡三的「自定义文本」里新建/编辑。每个情况最多保存 **3 套**。

**编辑器。** 名称（最多 24 字）、标题（120 字）、正文（300 字）；占位符 `{工作区}` `{状态}` `{内容}` `{分钟}`
可点击插入，编辑器里会实时渲染一行预览。长度上限与 Windows Toast 的截断一致。

**测试与预览。** 卡一的「发送测试通知」永远是固定文案 + 系统默认音效；卡三的「预览效果」才用该情况真正的文本和音效
（跟随当前通知形式）。默认文本的 `{内容}` 为空时整条正文回退到该情况的内置提示句。

**存在哪里。** 文本内容保存在 `%LOCALAPPDATA%\dsh-notify\templates\templates.json`（和自定义音效同一个 `dsh-notify` 目录），
按情况分组、每个情况最多 3 套；写入走临时文件 + rename，损坏时按空库处理不会崩。设置里只存"当前用哪一套"的 id；
模板被删掉时该情况自动回退默认文本。**手动编辑这个文件后需要重启桌面端**（客户端启动时加载一次）。

## 外部推送（21 渠道）

除了 Windows Toast，同一条通知还能推到手机 / 聊天软件 / 邮箱（青龙、MAA、三月七小助手那套多路推送）。
在 **设置 → 通知 → 「外部推送」** 卡里「添加渠道」，选类型、填字段、保存；「测试」单测一个渠道，「全部测试」测所有启用渠道。
每个渠道独立投递，一条失败不影响其它。

**触发规则。** 推送和 Toast 同源：只有"该提醒"且 **DSH 不在前台**时才推——人在电脑前不会轰炸；总开关、各情况、子代理、当前会话开关都生效。

**存在哪里。** 渠道和密钥保存在 `%LOCALAPPDATA%\dsh-notify\channels.json`（不进浏览器 localStorage），写入走临时文件 + rename。手动改文件后需重启桌面端。

**什么不会到渲染层。** 所有带凭据的字段只存宿主侧：字段元数据标 `secret`，宿主只回 `secretConfigured` 布尔而不是值，编辑留空时宿主重新套用已存值。这覆盖 token（Bark / Telegram / ntfy / Gotify / WxPusher / PushDeer / Qmsg / KOOK / Matrix / Pushover / WeCom / SMTP 密码）、签名密钥（钉钉 / 飞书）、以及每个用户可控的 endpoint URL——钉钉（query 里的 `access_token`）、飞书（路径里的 hook 凭据）、Slack、Discord、通用 webhook 的 `url` 和 `headers`（可能含 `Authorization` / API key），以及各渠道的 `server` / API 地址 / endpoint 字段（Bark、Telegram、ntfy、Gotify、PushDeer、MeoW、OneBot、Matrix），它们可能把凭据放进 userinfo（`https://user:pass@host`）、query 参数或路径段。凭据不会出现在页面内存、日志行、回执或诊断消息里。

**逐渠道填什么。** `*` 为必填；其余可留空。

| 渠道 | 必填 | 选填 | 说明 / 示例 |
|---|---|---|---|
| 自动识别 | 粘贴任意* | — | 按域名/前缀自己判断：群机器人 URL、Server酱 key、Bark key、ntfy 主题、任意 https → 通用 webhook；识别不了会提示改选具体渠道 |
| 通用 Webhook | URL* | 请求头(JSON) | POST `{title,message,level,scenario,source,timestamp}`；2xx 即成功 |
| Bark | 设备 Key* | 服务器/铃声/分组 | 服务器默认 `https://api.day.app` |
| Server酱 | SendKey* | — | `SCT…`（Turbo → `sctapi.ftqq.com`）或 `sctp…`（Server酱³ → `{uid}.push.ft07.com`）；从 https://sct.ftqq.com 取 key |
| PushPlus | Token* | 主题 | `www.pushplus.plus` |
| 企业微信 | Webhook Key* | — | 群机器人的 key |
| 钉钉 | URL* | 加签密钥 | 机器人 webhook；填密钥自动加签 |
| 飞书 | URL* | 加签密钥 | 自定义机器人 webhook；填密钥自动加签 |
| Telegram | Bot Token* / Chat ID* | API 地址 | 默认 `https://api.telegram.org` |
| ntfy | 主题* | 服务器/Token | 默认 `https://ntfy.sh` |
| Gotify | 服务器* / Token* | 优先级 | 如 `https://gotify.example.com` |
| Slack | URL* | — | incoming webhook |
| Discord | URL* | — | webhook |
| WxPusher | AppToken* | UID / 主题 ID | UID 单推；主题 ID 逗号分隔广播 |
| PushDeer | PushKey* | 服务器 | 默认 `https://api2.pushdeer.com` |
| Qmsg酱 | Qmsg Key* | 收件 QQ | `qmsg.zendee.cn` |
| MeoW | 昵称* | 服务器 | 默认 `https://api.chuckfang.com` |
| KOOK | Token* / 目标 ID* | — | 机器人 token + 频道/用户 id |
| OneBot (QQ) | 服务器* / 目标* | 消息类型 | go-cqhttp 等；`http://127.0.0.1:5700`；private/group + QQ/群号 |
| Matrix | 服务器* / 房间 ID* / Token* | — | 房间如 `!abc:example.com` + access token |
| Pushover | Token* / 用户 Key* | — | application token + user key |
| 邮件 (SMTP) | 服务器* / 端口* / 发件人* / 收件人* | 加密/用户名/密码 | 465=ssl、587=starttls、25=none；收件人逗号分隔 |

**每个渠道还能单独定制：**

- **适用情况** —— 勾选这个渠道只接收哪些情况（正常完成/出错/等待审批…）；一个都不勾 = 全部。比如只让「出错」推到值班群。
- **标题/正文模板（可选）** —— 给这个渠道单独一套文案，留空就沿用「通知自定义」里的默认文本；占位符同默认文本 `{工作区} {状态} {内容} {分钟}`。
- **Markdown 富文本** —— 企微 / 钉钉 / 飞书勾上后按 markdown 发送（企业微信 `msgtype=markdown`、钉钉 markdown 消息、飞书卡片 markdown）。
- **Webhook 自定义 JSON body（仅通用 Webhook）** —— 用自己的 JSON 结构，占位符 `{title} {body} {level} {scenario} {source} {timestamp}` 以及 `{工作区} {状态} {内容} {分钟}`；值自动做 JSON 转义，渲染后不是合法 JSON 会报错。留空则用默认结构。

**SMTP 加密。** `ssl` = 465 隐式 TLS；`starttls` = 587 先明文再升级 TLS；`none` = 明文。认证用 AUTH LOGIN（用户名 + 密码）。

**配置文件长这样**（一般不用手改，界面填即可）：

```json
{
  "version": 1,
  "channels": [
    { "id": "ch_a1b2c3d4e5f6", "type": "bark", "enabled": true, "label": "我的 iPhone",
      "fields": { "deviceKey": "你的key", "server": "", "sound": "", "group": "dsh" } },
    { "id": "ch_f6e5d4c3b2a1", "type": "dingtalk", "enabled": true, "label": "钉钉群",
      "fields": { "url": "https://oapi.dingtalk.com/robot/send?access_token=…", "secret": "SEC…" } }
  ]
}
```

## 兼容性

| | |
|---|---|
| 实测版本 | DSH 桌面端 **0.3.0-rc.1**（插件 0.3.0，2026-12-13）：工程闸门全绿（typecheck / 23 文件 157 测试 / build / smoke）、宿主与客户端加载、会话投影投递、宿主路由全部应答、宿主 Toast 通道正常（[证据](docs/acceptance/2026-12-13-dsh-0.3.0-rc.1-compat.md)）；客户端 bundle 跑在宿主 React 19.3 模块表上；无焦点真实回合结束上次在 0.2.2-rc.3 验证（[证据](docs/acceptance/2026-11-14-dsh-0.2.2-rc.3-compat.md)）；按情况音效/文本、催办三种样式、自定义音效导入与语言切换最近一次逐项验收在 0.2.2-rc.1（[证据](docs/acceptance/2026-11-06-bilingual-ui.md)）；更早记录见 `docs/acceptance/` |
| 声明范围 | 顶层 `engines.dsh` 的 `^0.3.0-rc.1`（加载器优先读这个字段）—— 表示**加载器会放行**从 0.3.0-rc.1 起的整条 0.3 线（含预发布）；**只有上表实测版本经过验证，范围内其它版本不保证**。0.2.x 不在范围内 |
| 平台 | 仅 Windows 桌面端 profile；web profile 没有 Toast 通道，未验证 |
| seam 核对 | 0.3.0 运行时镜像同样不带 `.d.ts`；本插件用到的全部 seam 已按 `dsh-v0.3.0-rc.1` 源码树与 npm 0.3.0-rc.1 类型包复核，并实测构建产物能在 0.3.0-rc.1 上加载 |

兼容声明写在**顶层 `engines.dsh`**（`^0.3.0-rc.1`），并在 `peerDependencies.@deepseek-ai/dsh` 里镜像同一区间。
`dsh.engines` 这种嵌套对象**宿主不读** —— 0.2.x 的声明就写在那里，所以 0.3.0 直接把整个 bundle 跳过了。
加载器用 `semver.satisfies(runtime, range, { includePrerelease: true })` 判定，**不匹配会直接跳过该插件**（不加载）。
运行时不在范围内时，可以显式豁免：

```powershell
dsh.cmd plugin --profile desktop allow-version dsh-notify-desktop@0.3.0 --dsh-version <你的版本> --accept-risk
```

## 工作原理

两半组成，**不改任何 harness 代码**。

- **宿主半侧**：注册一个会话投影（`notify`）和若干同源路由；文本模板的读写也由宿主完成（原子写、上限校验）。
- **客户端半侧**：从会话列表读那个投影，判断该不该通知，按情况取音效与文本，然后发出去 —— 窗口失焦时走宿主 PowerShell Toast，
  路由不可达时退回渲染层通知。

提问**故意有两个来源，都不能删**：工具调用式提问能进投影；而服务级提问（计划评审）根本不进会话日志，
所以宿主用 `{ global: true }` 监听 `user-questions/request` 瀑布，经有界队列交给客户端。跨源去重键保证不会重复弹两条。

| 路由 | 用途 |
|---|---|
| `GET /dsh-notify/debug` | 投影状态 + 客户端最近上报 + ffmpeg/播放器状态 |
| `POST /dsh-notify/toast` | 弹一条通知（标题、正文、音效 id）|
| `POST /dsh-notify/focus` | 通过 `dsh://open` 把窗口拉回前台 |
| `POST /dsh-notify/silence` | 停掉正在播放的声音 |
| `GET/POST /dsh-notify/sound-library` | 列出两个音效目录 |
| `POST /dsh-notify/import-sound`、`/delete-sound` | 添加 / 删除自定义音效 |
| `GET/POST /dsh-notify/sound-cache` | 查询 / 清理转码缓存 |
| `GET/POST /dsh-notify/text-templates` | 读取全部文本模板；保存 / 删除一套 |
| `POST /dsh-notify/pick-file`、`GET /dsh-notify/foreground` | Windows 选文件框；OS 级焦点判定 |
| `GET /dsh-notify/questions` | 轮询宿主侧提问队列 |

**Toast 身份自适应。** 桌面端可能用两个 AppUserModelID 之一登记通知：新版是 `com.deepseek.dsh`，
旧版是 `electron.app.DeepSeek Harness`。宿主不写死：弹 Toast 前先在子进程里探测候选
（`CreateToastNotifier(...).Setting` 非空即视为已登记），优先使用能显示应用名和图标的旧号，旧号不存在时用新号；
选中的身份会记进诊断接口。
需要手动指定时，启动桌面端前设 `DSH_NOTIFY_AUMID=id1;id2`（分号分隔，按顺序尝试）。

## 排查

Windows 通知**不进操作中心**，所以诊断接口是唯一的证据通道。端口每次启动可能不同，取当前桌面端 Web 地址里的那个：

```powershell
Invoke-WebRequest http://127.0.0.1:<桌面端端口>/dsh-notify/debug
```

返回投影注册状态、客户端最近 40 条上报（每条决定、通道选择、平台结果），以及音效链路状态
（`media.ffmpeg`、`media.soundPlayers`）。每次宿主弹 Toast 还会记一行
`host-toast aumid=… candidates=…`，可以确认这次用的是哪个通知身份。

## 开发

```powershell
pnpm install
pnpm run check      # typecheck + vitest + build
```

`lib/` 是**故意提交**的：profile 链接的就是这个目录，构建产物随源码一起走。[AGENTS.md](AGENTS.md) 里是仓库规则，
以及那些**不许"优化"掉**的实测约束 —— 宿主 bundle 必须自包含、Toast 子进程必须保留管道 stdio、音频只能走
`System.Media.SoundPlayer`。

## 已知限制

- 没有托盘角标 / 任务栏角标 / 窗口闪烁；那些需要主进程 API，插件够不到。
- 部分场景下点通知只把窗口拉回前台，不跳转会话。
- `error` 与 `max-tokens` 两个结束态只有单测覆盖，没有真机构造过。
- 插件无法感知通知被关闭，所以文件类音效用「封顶 8 秒」代替跟随通知生命周期。
- 一套自定义文本只属于一个情况；同一套文案给多个情况用需要各存一份。手工编辑模板文件后需重启桌面端才会重新读取。
- 仅支持 Windows 桌面端 profile。

## 许可证

[MIT](LICENSE) · 第三方许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

非官方插件：与 DeepSeek 官方无关，未获其背书或赞助。「DeepSeek」「DSH」「DeepSeek Harness」仅用于说明本插件接入的对象。
