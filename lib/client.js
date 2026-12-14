window.__ModuleLoader__.load({
	id: "dsh-notify-desktop",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
		//#region src/client/decision.ts
		/** The de-duplication window: two identical signals inside it collapse into one. */
		const DEDUPE_MS = 3e3;
		/** Map a raw projection reason to a notifiable reason, or undefined when unknown. */
		function asReason(reason) {
			switch (reason) {
				case "completed":
				case "error":
				case "aborted":
				case "blocked":
				case "max-tokens": return reason;
				default: return;
			}
		}
		/** Whether the switch for one kind of blocking interaction is on. */
		function pendingEnabled(settings, kind) {
			switch (kind) {
				case "approval": return settings.notifyApproval;
				case "question": return settings.notifyQuestion;
				case "plan-review": return settings.notifyPlanReview;
			}
		}
		/** The situation one turn-end reason belongs to. */
		function scenarioOfReason(reason) {
			switch (reason) {
				case "completed": return "completed";
				case "error": return "error";
				case "aborted": return "aborted";
				case "blocked": return "blocked";
				case "max-tokens": return "max-tokens";
			}
		}
		/** The situation one blocking interaction belongs to. */
		function scenarioOfPending(kind) {
			switch (kind) {
				case "approval": return "approval";
				case "question": return "question";
				case "plan-review": return "plan-review";
			}
		}
		/** The situation one trigger belongs to. */
		function scenarioOfTrigger(trigger) {
			return trigger.kind === "turn" ? scenarioOfReason(trigger.reason) : scenarioOfPending(trigger.pending);
		}
		/**
		* Whether a situation is switched on.
		*
		* The reminder has no switch of its own: it only exists while at least one
		* waiting situation is enabled, and each tracked wait is additionally filtered
		* by its own kind inside {@link dueReminders}.
		* @param settings - the live settings.
		* @param scenario - the situation to test.
		* @returns true when the situation may notify.
		*/
		function scenarioEnabled(settings, scenario) {
			switch (scenario) {
				case "completed": return settings.notifyCompleted;
				case "error": return settings.notifyError;
				case "aborted": return settings.notifyAborted;
				case "blocked": return settings.notifyBlocked;
				case "max-tokens": return settings.notifyMaxTokens;
				case "approval": return settings.notifyApproval;
				case "question": return settings.notifyQuestion;
				case "plan-review": return settings.notifyPlanReview;
				case "reminder": return settings.notifyApproval || settings.notifyQuestion || settings.notifyPlanReview;
			}
		}
		/**
		* The sound one situation plays.
		*
		* `sound`-only mode plays the situation's own choice; `notify`-only mode mutes
		* every toast (the sound-only route never runs for it); `both` is the
		* historical behaviour. The old `soundEnabled` boolean and its AND with the
		* master switch collapse into this one field.
		* @param settings - the live settings.
		* @param scenario - the situation.
		* @returns the chosen sound, or 'silent' when toasts are muted.
		*/
		function scenarioSound(settings, scenario) {
			return settings.mode === "notify" ? "silent" : settings.sounds[scenario];
		}
		/**
		* Whether a notification in this mode plays a sound without raising a toast.
		* The caller routes the decision to the host's sound-only route instead of
		* showing anything.
		* @param settings - the live settings.
		* @returns true when nothing visual is raised.
		*/
		function isSoundOnly(settings) {
			return settings.mode === "sound";
		}
		/**
		* Decide whether one signal becomes a toast.
		* @param input - the settings, trigger, view state, clock, and dedupe memory.
		* @returns the decision, or null when this signal must stay silent.
		*/
		function decideNotification(input) {
			const { settings, trigger } = input;
			if (!settings.enabled) return null;
			const scenario = scenarioOfTrigger(trigger);
			if (!scenarioEnabled(settings, scenario)) return null;
			if (trigger.kind === "turn" && trigger.reason === "completed") {
				if (trigger.mnemonIdleReview) {
					if (settings.silenceMnemonIdleReview) return null;
				} else if (trigger.subagent && !settings.notifySubagentCompleted) return null;
			}
			if (input.focused) return null;
			const window = input.dedupeWindowMs ?? 3e3;
			const seenAt = input.recent.get(input.dedupeKey);
			if (seenAt !== void 0 && input.now - seenAt < window) return null;
			return {
				scenario,
				sound: scenarioSound(settings, scenario),
				dedupeKey: input.dedupeKey
			};
		}
		/**
		* Record one shown decision in the dedupe memory, pruning entries older than
		* the window so the map cannot grow without bound.
		* @param recent - the existing memory (mutated in place).
		* @param dedupeKey - the key to record.
		* @param now - the current clock (ms).
		* @param windowMs - the retention window.
		*/
		function rememberDecision(recent, dedupeKey, now, windowMs = DEDUPE_MS) {
			recent.set(dedupeKey, now);
			for (const [key, at] of recent) if (now - at >= windowMs) recent.delete(key);
		}
		//#endregion
		//#region src/client/locales.ts
		/**
		* The `notify` locale namespace: the settings-section copy and the toast
		* titles. Chinese is the product copy; English mirrors it key for key.
		*/
		/** Simplified Chinese dictionary (the key-set source of truth). */
		const zh = {
			nav: "通知",
			"settings.title": "桌面通知",
			"settings.language.label": "界面语言",
			"settings.language.auto": "自动",
			"settings.language.autoHint": "跟随 DSH 的语言设置",
			"settings.language.zh": "中文",
			"settings.language.en": "English",
			"settings.subtitle": "DSH 窗口失去焦点时提醒，点击通知可回到 DSH。",
			"settings.disabled": "通知已关闭，语言和自定义库仍可编辑。",
			"settings.libraries": "自定义库",
			"settings.expandHint": "展开可选音效、改文本和预览",
			"settings.remind.unit": "分钟",
			"settings.remind.summary": "{minutes} 分钟后",
			"settings.enabled": "启用通知",
			"settings.test.button": "测试通知",
			"settings.test.desc": "发送一条带 Windows 默认提示音的测试通知。",
			"settings.mode.label": "通知形式",
			"settings.mode.both": "通知和提示音",
			"settings.mode.notify": "仅通知",
			"settings.mode.sound": "仅提示音",
			"settings.scenario.sound": "音效",
			"settings.scenario.text": "文本",
			"settings.scenario.preview": "预览",
			"settings.scenario.completed": "正常完成",
			"settings.subagentCompleted": "子智能体完成时也提醒",
			"settings.silenceMnemonIdleReview": "静默 Mnemon 自动空闲审查的完成提醒",
			"settings.silenceMnemonIdleReviewDesc": "仅在安装 Mnemon 后生效。静默时仍会写回记忆，出错和等待处理时照常提醒。",
			"settings.scenario.error": "出错",
			"settings.scenario.aborted": "被中止",
			"settings.scenario.blocked": "被阻塞",
			"settings.scenario.maxTokens": "达到 Token 上限",
			"settings.scenario.approval": "等待审批",
			"settings.scenario.question": "等待回答",
			"settings.scenario.planReview": "等待计划评审",
			"settings.scenario.reminder": "超时催办",
			"settings.remind.prefix": "首次提醒",
			"settings.remind.every": "重复间隔",
			"settings.remind.modeLabel": "催办方式",
			"settings.remind.mode.once": "只提醒一次",
			"settings.remind.mode.onceDesc": "等待超过设定时间后，只提醒一次。",
			"settings.remind.mode.repeat": "反复提醒",
			"settings.remind.mode.repeatDesc": "按设定间隔提醒，直到你处理。",
			"settings.remind.mode.sticky": "常驻提醒",
			"settings.remind.mode.stickyDesc": "通知一直留在屏幕上，直到你关闭它。提示音只响一次。",
			"notify.dismiss": "知道了",
			"settings.text.default": "默认文本",
			"settings.text.custom": "自定义",
			"settings.text.empty": "这个情况还没有自定义文本",
			"settings.text.missing": "已恢复默认文本",
			"settings.text.pickerLabel": "选择弹窗文本",
			"settings.soundLibrary.title": "自定义音效",
			"settings.soundLibrary.count": "{count} 个文件",
			"settings.soundLibrary.empty": "还没有自定义音效",
			"settings.soundLibrary.add": "添加音效…",
			"settings.soundLibrary.added": "已添加：{name}",
			"settings.soundLibrary.removed": "已删除",
			"settings.soundLibrary.addFailed": "操作失败：宿主没有响应，或这个格式不支持",
			"settings.soundLibrary.missing": "这个音效文件不在了，重新选一个或再添加一次",
			"settings.soundLibrary.remove": "删除",
			"settings.soundLibrary.rename": "重命名",
			"settings.soundLibrary.renameSave": "保存",
			"settings.soundLibrary.renamed": "已重命名",
			"settings.soundLibrary.renameEmpty": "名称不能为空",
			"settings.soundLibrary.renameFailed": "重命名失败：名字不能用，或宿主没有响应",
			"settings.soundLibrary.removeConfirm": "删除「{name}」？插件里的这份副本会被移除，用到它的情况自动改为默认音效。",
			"settings.soundLibrary.desc": "音效会复制到 {path}，移动原文件不影响播放。",
			"settings.soundLibrary.ffmpegMissing": "缺少 FFmpeg，目前只能播放 WAV 音效。",
			"settings.soundLibrary.ffmpegInstall": "安装后返回本页即可生效：在 PowerShell 执行 winget install Gyan.FFmpeg",
			"settings.soundLibrary.ffmpegPreview": "请安装 FFmpeg，或选择 WAV 音效。",
			"settings.sounds.groupWindows": "Windows 音效",
			"settings.sounds.groupAuthor": "作者音效",
			"settings.sounds.groupCustom": "自定义音效",
			"settings.sounds.authorEmpty": "作者音效：暂无（放在插件 sounds/ 文件夹里）",
			"settings.sounds.author.completed": "任务正常结束",
			"settings.sounds.author.error": "任务出错",
			"settings.sounds.author.attention": "需要你处理",
			"settings.sounds.author.reminder": "超时催办",
			"settings.sounds.customEmpty": "请先在下方的「自定义音效」中添加文件。",
			"settings.sounds.pickerLabel": "选择音效",
			"settings.cache.label": "转换缓存",
			"settings.cache.empty": "暂无转换缓存",
			"settings.cache.inUse": "缓存占用：{files} 个文件 · {size}",
			"settings.cache.clear": "清理缓存",
			"settings.cache.cleared": "已清理 {files} 个缓存文件，释放 {size}",
			"settings.cache.failed": "清理失败：宿主没有响应",
			"settings.cache.desc": "清理仅删除临时文件，下次播放时会重新转换。",
			"settings.textLibrary.title": "自定义文本",
			"settings.textLibrary.count": "{count} 套",
			"settings.textLibrary.empty": "还没有自定义文本",
			"settings.textLibrary.add": "新建文本",
			"settings.textLibrary.limit": "每个情况最多 3 套，删一套再建",
			"settings.textLibrary.edit": "编辑",
			"settings.textLibrary.delete": "删除",
			"settings.textLibrary.deleteConfirm": "删除「{name}」？如果它正被这个情况使用，会回退到默认文本。",
			"settings.textLibrary.saveFailed": "保存失败：宿主没有响应",
			"settings.textLibrary.deleteFailed": "删除失败：宿主没有响应",
			"settings.textLibrary.saving": "保存中…",
			"settings.textEditor.title": "编辑文本 · {scenario}",
			"settings.textEditor.newTitle": "新建文本 · {scenario}",
			"settings.textEditor.name": "名称",
			"settings.textEditor.namePlaceholder": "例如：简洁版",
			"settings.textEditor.defaultName": "自定义 {n}",
			"settings.textEditor.titleField": "标题",
			"settings.textEditor.bodyField": "正文",
			"settings.textEditor.placeholders": "点击占位符可插入正文",
			"settings.textEditor.placeholderWorkspace": "会话所在的工作目录名，用来区分是哪个项目",
			"settings.textEditor.placeholderStatus": "这条通知表示什么：任务完成 / 待审批 / 仍未处理…",
			"settings.textEditor.placeholderBody": "这一轮回复的摘要；等待类通知是提问或审批的摘要",
			"settings.textEditor.placeholderMinutes": "已经等待的分钟数，只有「超时催办」会出现",
			"settings.textEditor.preview": "预览",
			"settings.textEditor.save": "保存",
			"settings.textEditor.cancel": "取消",
			"settings.textEditor.nameRequired": "名称不能为空（最多 24 字）",
			"settings.textEditor.titleRequired": "标题不能为空（最多 120 字）",
			"settings.textEditor.bodyRequired": "正文不能为空（最多 300 字）",
			"settings.situations.turnTitle": "会话结束",
			"settings.situations.pendingTitle": "等待你处理",
			"settings.sound.systemDefault": "系统提示音（叮）",
			"settings.sound.systemIm": "系统消息",
			"settings.sound.systemMail": "系统邮件",
			"settings.sound.systemCalendar": "系统日历",
			"settings.sound.fileDing": "叮（轻）",
			"settings.sound.fileChimes": "和弦（柔和）",
			"settings.sound.fileNotify": "Windows 通知",
			"settings.sound.fileNotifyLegacy": "旧版通知",
			"settings.sound.fileMessageNudge": "消息轻推",
			"settings.sound.fileTada": "完成号角",
			"settings.sound.fileExclamation": "警告",
			"settings.sound.fileError": "错误",
			"settings.sound.fileCriticalStop": "严重错误",
			"settings.sound.fileAlarm1": "闹钟 1",
			"settings.sound.fileAlarm2": "闹钟 2",
			"settings.sound.fileAlarm3": "闹钟 3",
			"settings.sound.fileRing1": "铃声 1",
			"settings.sound.fileRing2": "铃声 2",
			"settings.sound.fileRing3": "铃声 3",
			"settings.sound.silent": "静音",
			"notify.shortCompleted": "任务完成",
			"notify.shortError": "任务出错",
			"notify.shortAborted": "任务中止",
			"notify.shortBlocked": "任务阻塞",
			"notify.shortMaxTokens": "Token 达上限",
			"notify.shortApproval": "等待审批",
			"notify.shortQuestion": "等待回答",
			"notify.shortPlanReview": "等待计划评审",
			"notify.shortReminder": "仍未处理",
			"notify.emptyBody": "这一轮已结束。",
			"notify.pendingBody": "有一条待处理的确认。",
			"notify.reminderBody": "已经等了 {minutes} 分钟，还没有处理。",
			"notify.legacyTextName": "原来的自定义文本",
			"notify.testTitle": "测试通知",
			"notify.testBody": "看到这条通知，说明弹窗与默认提示音（Windows 通知）均正常。",
			"notify.previewWorkspace": "示例工作区",
			"notify.previewSampleBody": "这是示例内容；真实通知会显示这一轮的回复摘要。"
		};
		/** English dictionary, keyed exactly like {@link zh}. */
		const en = {
			nav: "Notifications",
			"settings.title": "Desktop notifications",
			"settings.language.label": "Interface language",
			"settings.language.auto": "Auto",
			"settings.language.autoHint": "Follow the DSH language setting",
			"settings.language.zh": "中文",
			"settings.language.en": "English",
			"settings.subtitle": "Get notified when DSH is out of focus. Click a notification to return.",
			"settings.disabled": "Notifications are off. Language and libraries remain available.",
			"settings.libraries": "Libraries",
			"settings.expandHint": "Expand to edit or preview",
			"settings.remind.unit": "min",
			"settings.remind.summary": "After {minutes} min",
			"settings.enabled": "Enable notifications",
			"settings.test.button": "Send test",
			"settings.test.desc": "Send a test notification with the default Windows sound.",
			"settings.mode.label": "Delivery",
			"settings.mode.both": "Toast and sound",
			"settings.mode.notify": "Toast only",
			"settings.mode.sound": "Sound only",
			"settings.scenario.sound": "Sound",
			"settings.scenario.text": "Text",
			"settings.scenario.preview": "Preview",
			"settings.scenario.completed": "Completed",
			"settings.subagentCompleted": "Also notify when subagents finish",
			"settings.silenceMnemonIdleReview": "Silence completed Mnemon idle reviews",
			"settings.silenceMnemonIdleReviewDesc": "Only applies with Mnemon installed. Reviews still write back to memory. Errors and requests for input follow your usual settings.",
			"settings.scenario.error": "Error",
			"settings.scenario.aborted": "Aborted",
			"settings.scenario.blocked": "Blocked",
			"settings.scenario.maxTokens": "Token limit reached",
			"settings.scenario.approval": "Waiting for approval",
			"settings.scenario.question": "Waiting for an answer",
			"settings.scenario.planReview": "Waiting for a plan review",
			"settings.scenario.reminder": "Reminder",
			"settings.remind.prefix": "First reminder",
			"settings.remind.every": "Repeat every",
			"settings.remind.modeLabel": "Reminder style",
			"settings.remind.mode.once": "Once",
			"settings.remind.mode.onceDesc": "Send one reminder if you are still being asked.",
			"settings.remind.mode.repeat": "Repeat",
			"settings.remind.mode.repeatDesc": "Repeat at this interval until you respond.",
			"settings.remind.mode.sticky": "Stay on screen",
			"settings.remind.mode.stickyDesc": "Keep the toast on screen until dismissed. Play the sound once.",
			"notify.dismiss": "Dismiss",
			"settings.text.default": "Default text",
			"settings.text.custom": "Custom",
			"settings.text.empty": "No custom text for this situation yet",
			"settings.text.missing": "Using default text",
			"settings.text.pickerLabel": "Choose the popup text",
			"settings.soundLibrary.title": "Custom sounds",
			"settings.soundLibrary.count": "Files · {count}",
			"settings.soundLibrary.empty": "No custom sounds yet",
			"settings.soundLibrary.add": "Add sound…",
			"settings.soundLibrary.added": "Added: {name}",
			"settings.soundLibrary.removed": "Removed",
			"settings.soundLibrary.addFailed": "Failed: the host did not answer, or the format is unsupported",
			"settings.soundLibrary.missing": "That sound file is gone: pick another one, or add it again",
			"settings.soundLibrary.remove": "Remove",
			"settings.soundLibrary.rename": "Rename",
			"settings.soundLibrary.renameSave": "Save",
			"settings.soundLibrary.renamed": "Renamed",
			"settings.soundLibrary.renameEmpty": "The name cannot be empty",
			"settings.soundLibrary.renameFailed": "Rename failed: that name is not usable, or the host did not answer",
			"settings.soundLibrary.removeConfirm": "Delete \"{name}\"? The plugin's copy is removed, and any situation using it switches to its default sound.",
			"settings.soundLibrary.desc": "Files are copied to {path}. You can move the originals.",
			"settings.soundLibrary.ffmpegMissing": "Only WAV files can play without FFmpeg.",
			"settings.soundLibrary.ffmpegInstall": "Install it, then return to this page: winget install Gyan.FFmpeg in PowerShell",
			"settings.soundLibrary.ffmpegPreview": "Install FFmpeg or choose a WAV file.",
			"settings.sounds.groupWindows": "Windows sounds",
			"settings.sounds.groupAuthor": "Author sounds",
			"settings.sounds.groupCustom": "Custom sounds",
			"settings.sounds.authorEmpty": "No author sounds (they live in the plugin's sounds/ folder)",
			"settings.sounds.author.completed": "Task completed",
			"settings.sounds.author.error": "Task failed",
			"settings.sounds.author.attention": "Needs your attention",
			"settings.sounds.author.reminder": "Overdue reminder",
			"settings.sounds.customEmpty": "Add a file under Custom sounds first.",
			"settings.sounds.pickerLabel": "Choose a sound",
			"settings.cache.label": "Transcode cache",
			"settings.cache.empty": "No transcoded sounds yet",
			"settings.cache.inUse": "Cache in use: {files} file(s) · {size}",
			"settings.cache.clear": "Clear cache",
			"settings.cache.cleared": "Cleared {files} cached file(s), freed {size}",
			"settings.cache.failed": "Clear failed: the host did not answer",
			"settings.cache.desc": "Clearing temporary files keeps your sounds. They are converted again on the next play.",
			"settings.textLibrary.title": "Custom texts",
			"settings.textLibrary.count": "Templates · {count}",
			"settings.textLibrary.empty": "No custom text yet",
			"settings.textLibrary.add": "New text",
			"settings.textLibrary.limit": "At most 3 per situation; delete one to add another",
			"settings.textLibrary.edit": "Edit",
			"settings.textLibrary.delete": "Delete",
			"settings.textLibrary.deleteConfirm": "Delete \"{name}\"? If this situation is using it, it falls back to the default text.",
			"settings.textLibrary.saveFailed": "Save failed: the host did not answer",
			"settings.textLibrary.deleteFailed": "Delete failed: the host did not answer",
			"settings.textLibrary.saving": "Saving…",
			"settings.textEditor.title": "Edit text · {scenario}",
			"settings.textEditor.newTitle": "New text · {scenario}",
			"settings.textEditor.name": "Name",
			"settings.textEditor.namePlaceholder": "e.g. Short version",
			"settings.textEditor.defaultName": "Custom {n}",
			"settings.textEditor.titleField": "Title",
			"settings.textEditor.bodyField": "Body",
			"settings.textEditor.placeholders": "Insert a placeholder in the message",
			"settings.textEditor.placeholderWorkspace": "The session's working directory - which project this is",
			"settings.textEditor.placeholderStatus": "What the notification says: completed / needs approval / still waiting…",
			"settings.textEditor.placeholderBody": "This turn's reply summary; for a wait, the question or approval summary",
			"settings.textEditor.placeholderMinutes": "Minutes already waited - only the reminder has it",
			"settings.textEditor.preview": "Preview",
			"settings.textEditor.save": "Save",
			"settings.textEditor.cancel": "Cancel",
			"settings.textEditor.nameRequired": "Name cannot be empty (max 24 characters)",
			"settings.textEditor.titleRequired": "Title cannot be empty (max 120 characters)",
			"settings.textEditor.bodyRequired": "Body cannot be empty (max 300 characters)",
			"settings.situations.turnTitle": "Session outcomes",
			"settings.situations.pendingTitle": "Waiting for you",
			"settings.sound.systemDefault": "System chime",
			"settings.sound.systemIm": "System message",
			"settings.sound.systemMail": "System mail",
			"settings.sound.systemCalendar": "System calendar",
			"settings.sound.fileDing": "Ding (soft)",
			"settings.sound.fileChimes": "Chimes (gentle)",
			"settings.sound.fileNotify": "Windows notify",
			"settings.sound.fileNotifyLegacy": "Legacy notify",
			"settings.sound.fileMessageNudge": "Message nudge",
			"settings.sound.fileTada": "Tada",
			"settings.sound.fileExclamation": "Exclamation",
			"settings.sound.fileError": "Error",
			"settings.sound.fileCriticalStop": "Critical stop",
			"settings.sound.fileAlarm1": "Alarm 1",
			"settings.sound.fileAlarm2": "Alarm 2",
			"settings.sound.fileAlarm3": "Alarm 3",
			"settings.sound.fileRing1": "Ring 1",
			"settings.sound.fileRing2": "Ring 2",
			"settings.sound.fileRing3": "Ring 3",
			"settings.sound.silent": "Silent",
			"notify.shortCompleted": "done",
			"notify.shortError": "failed",
			"notify.shortAborted": "aborted",
			"notify.shortBlocked": "blocked",
			"notify.shortMaxTokens": "token limit",
			"notify.shortApproval": "needs approval",
			"notify.shortQuestion": "needs an answer",
			"notify.shortPlanReview": "needs a plan review",
			"notify.shortReminder": "still waiting",
			"notify.emptyBody": "This turn has ended.",
			"notify.pendingBody": "There is a pending confirmation.",
			"notify.reminderBody": "Waiting for {minutes} minutes already.",
			"notify.legacyTextName": "Original custom text",
			"notify.testTitle": "DSH notification test",
			"notify.testBody": "If you can see this, the toast and the default notification sound both work.",
			"notify.previewWorkspace": "Example workspace",
			"notify.previewSampleBody": "This is sample text; a real notification shows the turn's reply summary."
		};
		/** The locale namespace registered under ctx.locale. */
		const NS = "notify";
		/**
		* Fill one dictionary template's `{name}` placeholders.
		* @param template - dictionary text.
		* @param params - placeholder values.
		* @returns the filled text.
		*/
		function fmt(template, params) {
			if (params === void 0) return template;
			return template.replace(/\{(\w+)\}/g, (whole, key) => params[key] ?? whole);
		}
		//#endregion
		//#region src/client/language.ts
		/**
		* Resolve the effective language.
		* @param setting - the stored choice.
		* @param activeLocale - the DSH interface locale id (e.g. `zh`, `en`, `ja`).
		* @returns the dictionary to read.
		*/
		function resolveLanguage(setting, activeLocale) {
			if (setting === "zh" || setting === "en") return setting;
			return activeLocale.toLowerCase().startsWith("zh") ? "zh" : "en";
		}
		/**
		* Build the translate function the section and the toast composer share.
		*
		* The language is read on every call rather than captured, so a toggle takes
		* effect on the next render (and on the next toast) without rebuilding
		* anything.
		* @param getLanguage - reads the current resolved language.
		* @returns a `t(key, params)` lookup with `{name}` placeholders filled.
		*/
		function createTranslator(getLanguage) {
			return (key, params) => {
				return fmt((getLanguage() === "zh" ? zh : en)[key], params);
			};
		}
		//#endregion
		//#region src/protocol.ts
		/**
		* The one piece of wire vocabulary both halves must agree on: the same-origin
		* route a toast click posts to, and the header that keeps drive-by requests out.
		* It lives alone so the browser bundle never has to import the host entry (and
		* with it node:child_process and the host's zod schemas).
		*/
		/** The same-origin route the client posts to when a toast is clicked. */
		const FOCUS_ROUTE = "/dsh-notify/focus";
		/** Header the client sets; keeps drive-by requests from other origins out. */
		const FOCUS_HEADER = "x-dsh-notify";
		/**
		* The route the client posts one-line diagnostics to. The desktop shell cannot
		* show a plugin's renderer console to anyone but a human with DevTools open, so
		* the client reports what it decided and what the platform answered, and the
		* host keeps the last few lines for the debug route to serve.
		*/
		const REPORT_ROUTE = "/dsh-notify/report";
		/**
		* The route the client posts a toast to when its own renderer cannot present
		* one. Measured on 0.2.0-rc.2: while the app window is minimized/hidden the
		* renderer constructs the Notification but the platform never shows it (no
		* `show`, no `error`), so the host raises the toast through the shell's own
		* Windows notification channel instead.
		*/
		const HOST_TOAST_ROUTE = "/dsh-notify/toast";
		/**
		* The sound-only route: play one catalog sound without raising a toast.
		*
		* Every sound used to ride on the toast that showed it, which made
		* "sound without a toast" impossible. The host resolves the id exactly as it
		* does for a toast — catalog id only, never a path — and plays it in its own
		* child, so the silence route and the 8-second cap apply here too.
		*/
		const SOUND_ROUTE = "/dsh-notify/sound";
		/**
		* The route the client polls for questions the host observed on the
		* `user-questions/request` waterfall.
		*
		* Questions cannot be read from any projection (a service-level ask such as
		* the plan review never reaches the session log), and a global client plugin
		* cannot subscribe to the agent-scoped waterfall either (measured: the
		* subscription registers and then receives nothing). The host can: it fires
		* that waterfall itself, so a `{ global: true }` listener sees every question.
		*/
		const QUESTIONS_ROUTE = "/dsh-notify/questions";
		/**
		* Stop whatever notification sound is playing right now.
		*
		* The host plays file sounds in a child PowerShell process (`PlaySync`), which
		* keeps going even after the user switches sounds off; the client posts here on
		* that switch so the sound stops immediately instead of finishing its file.
		*/
		const SILENCE_ROUTE = "/dsh-notify/silence";
		/**
		* Ask the host whether this app's window is the OS foreground window.
		*
		* The renderer's own `document.hasFocus()` reports false in situations where the
		* user is plainly looking at the window (measured: the question view takes
		* document focus), so the client defers to the host's OS-level answer whenever
		* its own signal says "unfocused".
		*/
		const FOREGROUND_ROUTE = "/dsh-notify/foreground";
		/**
		* The sound library the settings section offers: the sounds shipped with the
		* plugin (`author`) and the ones the user imported (`custom`).
		*/
		const SOUND_LIBRARY_ROUTE = "/dsh-notify/sound-library";
		/** Copy one picked audio file into the user's custom-sound folder. */
		const IMPORT_SOUND_ROUTE = "/dsh-notify/import-sound";
		/** Remove one imported custom sound. */
		const DELETE_SOUND_ROUTE = "/dsh-notify/delete-sound";
		/** Rename one imported custom sound, keeping its extension. */
		const RENAME_SOUND_ROUTE = "/dsh-notify/rename-sound";
		/** Ask the host to open a Windows file picker and return the chosen wav path. */
		const PICK_FILE_ROUTE = "/dsh-notify/pick-file";
		/**
		* The transcoded-wav cache: GET reports its size, POST empties it.
		*
		* Custom sounds in any format other than wav are transcoded once into this
		* folder; the settings section shows the占用 and offers to clear it.
		*/
		const SOUND_CACHE_ROUTE = "/dsh-notify/sound-cache";
		/**
		* The user's saved popup texts: GET returns every situation's library, POST
		* saves or deletes one entry. The templates live on disk (next to the custom
		* sounds) so hand-written wording survives a storage clear and can be copied
		* between machines; only the chosen id stays in the client settings.
		*/
		const TEXT_TEMPLATES_ROUTE = "/dsh-notify/text-templates";
		//#endregion
		//#region src/client/navigate.ts
		/**
		* What a toast click does: raise the DSH window and jump to the session the
		* toast was about. The window raise goes through the desktop shell (the
		* renderer cannot raise its own window — verified on 0.2.0-rc.2), and the jump
		* goes through the workspace service. Both halves are injected so the flow is
		* testable without a browser.
		*/
		/**
		* Post the focus request to the host route.
		* @param fetchImpl - the fetch implementation (defaults to the ambient fetch).
		* @returns a promise that settles when the request was dispatched.
		*/
		function focusWindowRequest(fetchImpl = globalThis.fetch) {
			if (fetchImpl === void 0) return Promise.resolve();
			return fetchImpl(FOCUS_ROUTE, {
				method: "POST",
				headers: { [FOCUS_HEADER]: "1" }
			}).catch(() => void 0);
		}
		/**
		* Run a toast click: raise the window first, then select the session.
		* @param deps - the injected window and workspace faces.
		* @param sessionId - the session the toast was about.
		*/
		async function activateSession(deps, sessionId) {
			try {
				await deps.focusWindow();
			} catch {}
			try {
				deps.openSession?.(sessionId);
			} catch {}
		}
		//#endregion
		//#region src/client/notifier.ts
		/**
		* Send one diagnostics line to the host's report route. The desktop shell
		* cannot show a plugin's renderer console to anyone without DevTools open, so
		* every interesting step is mirrored to the host, where the debug route serves
		* it over plain HTTP.
		* @param line - the line to report.
		*/
		function report(line) {
			console.info("[dsh-notify] " + line);
			try {
				const fetchImpl = globalThis.fetch;
				if (fetchImpl === void 0) return;
				fetchImpl(REPORT_ROUTE, {
					method: "POST",
					headers: { [FOCUS_HEADER]: "1" },
					body: line
				}).catch(() => void 0);
			} catch {}
		}
		/** The short status key for one situation (composed into the title, and the preview). */
		function shortScenarioKey(scenario) {
			switch (scenario) {
				case "completed": return "notify.shortCompleted";
				case "error": return "notify.shortError";
				case "aborted": return "notify.shortAborted";
				case "blocked": return "notify.shortBlocked";
				case "max-tokens": return "notify.shortMaxTokens";
				case "approval": return "notify.shortApproval";
				case "question": return "notify.shortQuestion";
				case "plan-review": return "notify.shortPlanReview";
				case "reminder": return "notify.shortReminder";
			}
		}
		/**
		* The grouping tag. Turn- and request-scoped rather than session-scoped: the
		* OS replaces same-tag toasts, and a stale same-tag entry left in the action
		* center silently swallows every later toast carrying it.
		*/
		function notificationTag(sessionId, turn) {
			return `dsh-notify-${sessionId}-t${turn}`;
		}
		/** The tag for one blocking interaction's toast. */
		function pendingTag(sessionId, requestId) {
			return `dsh-notify-${sessionId}-r-${requestId}`;
		}
		/** The tag for one reminder toast. */
		function reminderTag(sessionId, requestId) {
			return `dsh-notify-${sessionId}-m-${requestId}`;
		}
		/** The notification surface this code may use (absent outside a browser). */
		function notificationsApi() {
			return typeof Notification === "undefined" ? void 0 : Notification;
		}
		/**
		* Ask the shell for notification permission when it has not decided yet.
		*
		* Load-bearing: Electron reports `permission === 'default'` for a freshly
		* started app, and Chromium then refuses to present the toast — a plugin that
		* only checks `permission === 'granted'` silently shows nothing until some
		* other page happens to request permission first. The desktop shell's own
		* permission handler answers `true` for every non-media permission, so this
		* resolves to `granted` on the first call.
		* @returns the effective permission after the request.
		*/
		async function ensureNotificationPermission() {
			const api = notificationsApi();
			if (api === void 0) return "denied";
			if (api.permission !== "default") return api.permission;
			try {
				return await api.requestPermission();
			} catch {
				return api.permission;
			}
		}
		/**
		* Show one toast when the platform allows it.
		* @param request - the toast to show.
		* @returns true when a notification object was constructed.
		*/
		/**
		* Ask the host to raise the toast through the shell's Windows channel.
		* @param request - the toast to show.
		* @returns true when the request was dispatched.
		*/
		function requestHostToast(request) {
			try {
				const fetchImpl = globalThis.fetch;
				if (fetchImpl === void 0) return false;
				fetchImpl(HOST_TOAST_ROUTE, {
					method: "POST",
					headers: {
						[FOCUS_HEADER]: "1",
						"content-type": "application/json"
					},
					body: JSON.stringify({
						title: request.title,
						body: request.body,
						sound: request.sound,
						sticky: request.sticky === true,
						dismissLabel: request.dismissLabel ?? ""
					})
				}).catch(() => void 0);
				return true;
			} catch {
				return false;
			}
		}
		/**
		* Stop whatever notification sound is playing right now.
		*
		* The host plays file sounds in its own child process; this is the client half
		* of "switching the sound off also stops the sound that is already playing".
		* @returns a promise that settles when the host answered (failures are silent).
		*/
		function silenceSounds() {
			const fetchImpl = globalThis.fetch;
			if (fetchImpl === void 0) return Promise.resolve();
			return fetchImpl(SILENCE_ROUTE, {
				method: "POST",
				headers: { [FOCUS_HEADER]: "1" }
			}).then(() => void 0, () => void 0);
		}
		/**
		* Play one sound without raising a toast (sound-only notification mode, and
		* the audition in that mode).
		*
		* The id is validated by the host exactly as it is for a toast — the client
		* never sends a path — so this is as safe as the toast channel and just as
		* silencable.
		* @param sound - the sound id to play.
		* @returns true when the request was dispatched.
		*/
		function playSoundOnly(sound) {
			try {
				const fetchImpl = globalThis.fetch;
				if (fetchImpl === void 0) return false;
				fetchImpl(SOUND_ROUTE, {
					method: "POST",
					headers: {
						[FOCUS_HEADER]: "1",
						"content-type": "application/json"
					},
					body: JSON.stringify({ sound })
				}).catch(() => void 0);
				return true;
			} catch {
				return false;
			}
		}
		/**
		* Ask the host to open the Windows file picker for a wav.
		* @returns the chosen absolute path, or '' when the user cancelled.
		*/
		function pickSoundFile() {
			const fetchImpl = globalThis.fetch;
			if (fetchImpl === void 0) return Promise.resolve("");
			return fetchImpl(PICK_FILE_ROUTE, {
				method: "POST",
				headers: { [FOCUS_HEADER]: "1" }
			}).then((response) => response.ok ? response.json() : void 0).then((payload) => {
				const path = payload?.path;
				return typeof path === "string" ? path : "";
			}, () => "");
		}
		/**
		* Ask the host whether this app's window is the OS foreground window.
		*
		* `document.hasFocus()` is not trustworthy on its own: measured, it returned
		* false while the user was looking straight at the window (the question view
		* takes document focus), which produced toasts aimed at someone already there.
		* The host answers from the OS, and any failure falls back to false so the
		* renderer's own signal keeps deciding.
		* @returns true when the foreground window belongs to this app.
		*/
		function appWindowFocused(fresh = false) {
			const fetchImpl = globalThis.fetch;
			if (fetchImpl === void 0) return Promise.resolve(false);
			return fetchImpl(fresh ? FOREGROUND_ROUTE + "?fresh=1" : FOREGROUND_ROUTE, { headers: { [FOCUS_HEADER]: "1" } }).then((response) => response.ok ? response.json() : null).then((payload) => payload?.focused === true, () => false);
		}
		/**
		* Read the sound library: what the plugin ships and what the user imported.
		* @returns both lists, or an empty library when the host is unreachable.
		*/
		function soundLibrary() {
			const empty = {
				author: [],
				custom: [],
				ffmpeg: true
			};
			const fetchImpl = globalThis.fetch;
			if (fetchImpl === void 0) return Promise.resolve(empty);
			return fetchImpl(SOUND_LIBRARY_ROUTE, { headers: { [FOCUS_HEADER]: "1" } }).then((response) => response.ok ? response.json() : null).then((payload) => {
				const value = payload;
				return {
					author: Array.isArray(value?.author) ? value.author : [],
					custom: Array.isArray(value?.custom) ? value.custom : [],
					ffmpeg: value?.ffmpeg !== false
				};
			}, () => empty);
		}
		/**
		* Copy one picked file into the user's custom-sound folder.
		* @param file - the absolute path the picker returned.
		* @returns the imported name, or null when the host refused it.
		*/
		function importSound(file) {
			const fetchImpl = globalThis.fetch;
			if (fetchImpl === void 0) return Promise.resolve(null);
			return fetchImpl(IMPORT_SOUND_ROUTE, {
				method: "POST",
				headers: {
					[FOCUS_HEADER]: "1",
					"content-type": "application/json"
				},
				body: JSON.stringify({ file })
			}).then((response) => response.ok ? response.json() : null).then((payload) => {
				const name = payload?.name;
				return typeof name === "string" ? name : null;
			}, () => null);
		}
		/**
		* Rename one imported custom sound.
		* @param id - the 'custom:<file>' id.
		* @param name - the new display name (the host keeps the extension).
		* @returns the new id, or null when the host refused the name.
		*/
		function renameSound(id, name) {
			const fetchImpl = globalThis.fetch;
			if (fetchImpl === void 0) return Promise.resolve(null);
			return fetchImpl(RENAME_SOUND_ROUTE, {
				method: "POST",
				headers: {
					[FOCUS_HEADER]: "1",
					"content-type": "application/json"
				},
				body: JSON.stringify({
					id,
					name
				})
			}).then((response) => response.ok ? response.json() : null).then((payload) => {
				const value = payload;
				return value?.ok === true && typeof value.name === "string" ? "custom:" + value.name : null;
			}, () => null);
		}
		/**
		* Delete one imported custom sound.
		* @param id - the 'custom:<file>' id.
		* @returns true when the host removed it.
		*/
		function deleteSound(id) {
			const fetchImpl = globalThis.fetch;
			if (fetchImpl === void 0) return Promise.resolve(false);
			return fetchImpl(DELETE_SOUND_ROUTE, {
				method: "POST",
				headers: {
					[FOCUS_HEADER]: "1",
					"content-type": "application/json"
				},
				body: JSON.stringify({ id })
			}).then((response) => response.ok ? response.json() : null).then((payload) => payload?.ok === true, () => false);
		}
		/**
		* Read the sound-cache size from the host.
		* @returns the file count and total bytes, or null when the host is unreachable.
		*/
		function soundCacheInfo() {
			const fetchImpl = globalThis.fetch;
			if (fetchImpl === void 0) return Promise.resolve(null);
			return fetchImpl(SOUND_CACHE_ROUTE, { headers: { [FOCUS_HEADER]: "1" } }).then((response) => response.ok ? response.json() : null).then((payload) => {
				const info = payload;
				return typeof info?.files === "number" && typeof info.bytes === "number" ? info : null;
			}, () => null);
		}
		/**
		* Empty the sound cache.
		* @returns how many files were removed and how many bytes they held, or null.
		*/
		function clearSoundCache() {
			const fetchImpl = globalThis.fetch;
			if (fetchImpl === void 0) return Promise.resolve(null);
			return fetchImpl(SOUND_CACHE_ROUTE, {
				method: "POST",
				headers: { [FOCUS_HEADER]: "1" }
			}).then((response) => response.ok ? response.json() : null).then((payload) => {
				const info = payload;
				return typeof info?.removed === "number" && typeof info.bytes === "number" ? {
					files: info.removed,
					bytes: info.bytes
				} : null;
			}, () => null);
		}
		/**
		* Show one toast through the host channel even when the window has focus.
		*
		* The settings section auditions sounds with this: the renderer path can only
		* mute or not (Chromium's Notification cannot name a Windows sound event), so a
		* preview must take the host path to play the exact sound the user picked.
		* @param request - the toast to show.
		* @returns true when the platform accepted a notification.
		*/
		function previewToast(request) {
			if (requestHostToast(request)) {
				report("preview delegated to host: sound=" + request.sound);
				return true;
			}
			return showToast(request);
		}
		function showToast(request) {
			if (typeof document !== "undefined" && !document.hasFocus() && requestHostToast(request)) {
				report("toast delegated to host (window unfocused): " + request.title);
				return true;
			}
			const api = notificationsApi();
			if (api === void 0) {
				report("toast no-api " + request.title);
				return false;
			}
			if (api.permission !== "granted") {
				report("toast permission=" + api.permission + " attempting anyway: " + request.title);
				api.requestPermission().then((next) => {
					report("toast permission-after-request=" + next);
				}, () => void 0);
			}
			try {
				const notification = new api(request.title, {
					body: request.body,
					tag: request.tag,
					silent: request.sound === "silent"
				});
				report("toast created perm=" + api.permission + " tag=" + request.tag);
				notification.onshow = () => {
					report("toast shown: " + request.title);
				};
				notification.onerror = () => {
					report("toast rejected by the platform: " + request.title);
				};
				notification.onclick = () => {
					report("toast clicked: " + request.title);
					request.onClick();
				};
				return true;
			} catch (error) {
				report("toast threw: " + String(error));
				return false;
			}
		}
		//#endregion
		//#region src/scenarios.ts
		/**
		* The notification situations, shared by both halves of the plugin.
		*
		* A "scenario" is one event that can raise a notification: the five ways a turn
		* can end, the three blocking interactions, and the reminder for a wait that is
		* still unanswered. Each scenario carries its own sound and its own popup-text
		* choice, and owns a small library of named custom texts (at most
		* {@link TEXT_LIMIT_PER_SCENARIO}).
		*
		* The host validates text templates against this list; the client keys its
		* sound map, its text map and the settings UI by it. It lives outside
		* `types.ts` so the host bundle can pull it in without the client's preference
		* shapes.
		*/
		/** Every notifiable situation, in the order the settings page lists them. */
		const SCENARIO_IDS = Object.freeze([
			"completed",
			"error",
			"aborted",
			"blocked",
			"max-tokens",
			"approval",
			"question",
			"plan-review",
			"reminder"
		]);
		Object.freeze([
			"completed",
			"error",
			"aborted",
			"blocked",
			"max-tokens"
		]);
		Object.freeze([
			"approval",
			"question",
			"plan-review"
		]);
		/** The shape of a stored template id. */
		const TEMPLATE_ID = /^t_[a-z0-9]{4,}$/i;
		/** A library with every situation empty. */
		function emptyTextLibrary() {
			const library = {};
			for (const scenario of SCENARIO_IDS) library[scenario] = [];
			return library;
		}
		/** Whether a value is one stored template's id. */
		function isTemplateId(value) {
			return typeof value === "string" && TEMPLATE_ID.test(value);
		}
		/**
		* Find one situation's template by id.
		* @param library - the loaded library.
		* @param scenario - the situation it belongs to.
		* @param id - the settings' stored choice.
		* @returns the template, or undefined when it is gone.
		*/
		function templateOf(library, scenario, id) {
			if (id === void 0) return void 0;
			return library[scenario].find((entry) => entry.id === id);
		}
		//#endregion
		//#region src/types.ts
		/** The selectable sounds, softest first. */
		const SOUND_CHOICES = Object.freeze([
			{
				id: "system:default",
				event: "ms-winsoundevent:Notification.Default"
			},
			{
				id: "system:im",
				event: "ms-winsoundevent:Notification.IM"
			},
			{
				id: "system:mail",
				event: "ms-winsoundevent:Notification.Mail"
			},
			{
				id: "system:calendar",
				event: "ms-winsoundevent:Notification.Reminder"
			},
			{
				id: "file:ding",
				file: "ding.wav"
			},
			{
				id: "file:chimes",
				file: "chimes.wav"
			},
			{
				id: "file:notify",
				file: "Windows Notify.wav"
			},
			{
				id: "file:notify-legacy",
				file: "notify.wav"
			},
			{
				id: "file:message-nudge",
				file: "Windows Message Nudge.wav"
			},
			{
				id: "file:tada",
				file: "tada.wav"
			},
			{
				id: "file:exclamation",
				file: "Windows Exclamation.wav"
			},
			{
				id: "file:error",
				file: "Windows Error.wav"
			},
			{
				id: "file:critical-stop",
				file: "Windows Critical Stop.wav"
			},
			{
				id: "file:alarm-1",
				file: "Alarm01.wav"
			},
			{
				id: "file:alarm-2",
				file: "Alarm02.wav"
			},
			{
				id: "file:alarm-3",
				file: "Alarm03.wav"
			},
			{
				id: "file:ring-1",
				file: "Ring01.wav"
			},
			{
				id: "file:ring-2",
				file: "Ring02.wav"
			},
			{
				id: "file:ring-3",
				file: "Ring03.wav"
			},
			{ id: "silent" }
		]);
		/** Every selectable id, for validation. */
		const SOUND_IDS = Object.freeze(SOUND_CHOICES.map((choice) => choice.id));
		/** The choice that means "use the built-in default text". */
		const DEFAULT_TEXT_CHOICE = "default";
		/**
		* How a notification is delivered.
		*
		* `both` raises the toast and plays the chosen sound (the historical behaviour);
		* `notify` raises a muted toast; `sound` plays the chosen sound without raising
		* anything — the host's sound-only route, because every sound in the catalog
		* otherwise rides on the toast that shows it.
		*/
		const NOTIFY_MODES = Object.freeze([
			"both",
			"notify",
			"sound"
		]);
		/**
		* Which language the plugin's own interface and popup text use.
		*
		* `auto` follows the DSH interface language (Chinese when DSH runs in Chinese,
		* English otherwise); `zh` and `en` pin the plugin without touching the rest
		* of the app. The dictionaries already ship both languages, so this only picks
		* one of them.
		*/
		const PLUGIN_LANGUAGES = Object.freeze([
			"auto",
			"zh",
			"en"
		]);
		/**
		* How the reminder for a long-unanswered wait behaves.
		*
		* `once` sends a single extra toast (the original behaviour), `repeat` keeps
		* nudging every `remindEveryMinutes` until the wait is answered, and `sticky`
		* raises one reminder that stays on screen until the user dismisses it (Windows
		* reminder-scenario toasts) with the sound played once.
		*/
		const REMINDER_MODES = Object.freeze([
			"once",
			"repeat",
			"sticky"
		]);
		/** The built-in title: what the composed title was before templates existed. */
		const DEFAULT_TITLE_TEMPLATE = "{工作区} · {状态}";
		/** The built-in body: just the summary. */
		const DEFAULT_BODY_TEMPLATE = "{内容}";
		/** The default sound for every situation, one entry per scenario. */
		function defaultSounds() {
			const sounds = {};
			for (const scenario of SCENARIO_IDS) switch (scenario) {
				case "error":
					sounds[scenario] = "file:error";
					break;
				case "approval":
				case "question":
				case "plan-review":
					sounds[scenario] = "file:ding";
					break;
				case "reminder":
					sounds[scenario] = "file:exclamation";
					break;
				default: sounds[scenario] = "file:chimes";
			}
			return Object.freeze(sounds);
		}
		/** The default text choice for every situation: the built-in wording. */
		function defaultTexts() {
			const texts = {};
			for (const scenario of SCENARIO_IDS) texts[scenario] = DEFAULT_TEXT_CHOICE;
			return Object.freeze(texts);
		}
		/**
		* Defaults: everything on, sounds on, one reminder after ten minutes.
		*
		* The sound defaults are the set the user auditioned against: chimes for work
		* that simply finished, the unmistakable Windows error for a failure, ding for
		* anything waiting on the user, and Exclamation for the nudge that it is still
		* waiting.
		*/
		const DEFAULT_SETTINGS = Object.freeze({
			enabled: true,
			mode: "both",
			sounds: defaultSounds(),
			texts: defaultTexts(),
			legacyText: null,
			notifyCompleted: true,
			silenceMnemonIdleReview: true,
			notifySubagentCompleted: false,
			notifyError: true,
			notifyAborted: false,
			notifyBlocked: true,
			notifyMaxTokens: true,
			notifyApproval: true,
			notifyQuestion: true,
			notifyPlanReview: true,
			remindAfterMinutes: 10,
			reminderMode: "once",
			remindEveryMinutes: 5,
			language: "auto"
		});
		Object.freeze([
			"completed",
			"error",
			"aborted",
			"blocked",
			"max-tokens"
		]);
		/**
		* Flatten markdown into one bounded plain-text line.
		* @param text - the projected reply text (may be markdown, may be empty).
		* @param limit - the character budget.
		* @returns the plain summary, ellipsized on overflow.
		*/
		function plainSummary(text, limit = 78) {
			let out = text;
			out = out.replace(/```[\s\S]*?```/g, " ");
			out = out.replace(/`([^`]*)`/g, "$1");
			out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
			out = out.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
			out = out.replace(/^\s{0,3}#{1,6}\s+/gm, "");
			out = out.replace(/^\s{0,3}>\s?/gm, "");
			out = out.replace(/^\s{0,3}(?:[-*+]|\d+\.)\s+/gm, "");
			out = out.replace(/^\s*\|.*\|\s*$/gm, " ");
			out = out.replace(/\*\*(.+?)\*\*/g, "$1");
			out = out.replace(/(?:\*|_)([^*_]+)(?:\*|_)/g, "$1");
			out = out.replace(/<[^>]+>/g, " ");
			out = out.replace(/\s+/g, " ").trim();
			if (out.length <= limit) return out;
			let cut = Math.max(1, limit - 2);
			const wordChar = (ch) => ch !== void 0 && /[A-Za-z0-9]/.test(ch);
			while (cut > 1 && wordChar(out[cut - 1]) && wordChar(out[cut])) cut -= 1;
			return out.slice(0, cut).trimEnd() + "…";
		}
		/**
		* The workspace name a session belongs to: the last segment of its directory.
		*
		* Sessions are named by DSH itself (a one-word summary of the first prompt),
		* which reads poorly in a toast; the workspace is what the user actually
		* recognises.
		* @param cwd - the session's working directory, when known.
		* @returns the workspace name, or an empty string.
		*/
		function workspaceName(cwd) {
			if (cwd === void 0) return "";
			return cwd.split(/[\\/]+/).filter((part) => part !== "").at(-1) ?? "";
		}
		//#endregion
		//#region src/client/template.ts
		/**
		* The user-facing toast text templates (decision: global title + body template).
		*
		* The settings store two plain-text templates; this module fills them with the
		* notification's live values. Deliberately NOT a general formatter: four known
		* placeholders are replaced, everything else — including unknown `{tokens}` —
		* passes through untouched, so a template can talk about e.g. `{内容}` in its
		* help text without that text being eaten.
		*/
		/** How many characters of one rendered toast body are kept (the host caps at 300). */
		const BODY_LIMIT = 300;
		/**
		* Fill one template's known placeholders.
		*
		* Both token spellings are accepted (the Chinese product copy and the English
		* mirror), because a stored template outlives any one UI language. `{分钟}`
		* with no value renders as nothing, so a reminder-only token does not litter
		* the other toasts with an empty gap the user never typed.
		* @param template - the stored template (already clamped non-empty).
		* @param parts - the live values.
		* @returns the filled text.
		*/
		function fill(template, parts) {
			const workspace = collapse(parts.workspace, 40);
			const body = collapse(parts.body, BODY_LIMIT);
			return template.replaceAll("{工作区}", workspace).replaceAll("{workspace}", workspace).replaceAll("{状态}", parts.status).replaceAll("{status}", parts.status).replaceAll("{内容}", body).replaceAll("{body}", body).replaceAll("{分钟}", parts.minutes ?? "").replaceAll("{minutes}", parts.minutes ?? "");
		}
		/** Collapse whitespace runs and bound the length the way the old title did. */
		function collapse(text, limit) {
			const flat = text.trim().replace(/\s+/g, " ");
			if (flat.length <= limit) return flat;
			return flat.slice(0, limit - 1) + "…";
		}
		/**
		* Render the toast title from the title template.
		* @param template - the stored title template.
		* @param parts - the live values.
		* @returns the title; a template that renders empty falls back to the status.
		*/
		function renderTitle(template, parts) {
			if ((template === "" || template === "{工作区} · {状态}") && parts.workspace.trim() === "") return parts.status;
			const filled = fill(template === "" ? DEFAULT_TITLE_TEMPLATE : template, parts).trim();
			return filled === "" ? parts.status : filled;
		}
		/**
		* Render the toast body from the body template.
		*
		* An empty summary falls back to the whole fallback line: a template like
		* `{工作区} 需要你：{内容}` must not render its own punctuation with nothing
		* after it.
		* @param template - the stored body template.
		* @param parts - the live values.
		* @param fallback - the line to use when there is no content at all.
		* @returns the body.
		*/
		function renderBody(template, parts, fallback) {
			if (parts.body.trim() === "") return fallback;
			const filled = fill(template === "" ? DEFAULT_BODY_TEMPLATE : template, parts).trim();
			return filled === "" ? fallback : filled;
		}
		//#endregion
		//#region src/client/reminder.ts
		/** Convert the configured minutes into milliseconds (at least one minute). */
		function remindAfterMs(minutes) {
			return Math.max(1, Math.round(minutes)) * 6e4;
		}
		/**
		* When a wait's next reminder is due.
		*
		* The first one counts from the moment the wait appeared; later ones count from
		* the previous reminder, so `repeat` stays on its own cadence even when the
		* timer ticks late.
		* @param wait - the tracked wait.
		* @param settings - the live settings.
		* @returns the clock value at which the next reminder may fire.
		*/
		function nextReminderAt(wait, settings) {
			return wait.lastRemindedAt === 0 ? wait.firstSeenAt + remindAfterMs(settings.remindAfterMinutes) : wait.lastRemindedAt + remindAfterMs(settings.remindEveryMinutes);
		}
		/**
		* Pick the waits that are due for a reminder.
		*
		* `once` and `sticky` fire a single time each; `repeat` keeps firing on the
		* shorter interval until the wait is answered.
		* @param waits - every currently tracked, still-unanswered wait.
		* @param settings - the live settings (master and per-scenario switches).
		* @param now - the current clock (ms).
		* @returns the waits to remind about, in tracking order.
		*/
		function dueReminders(waits, settings, now) {
			if (!settings.enabled) return [];
			return waits.filter((wait) => pendingEnabled(settings, wait.kind) && (settings.reminderMode === "repeat" || !wait.reminded) && now >= nextReminderAt(wait, settings));
		}
		//#endregion
		//#region src/questions.ts
		/** DSH can send a permission decision through the question service. */
		function questionKind(intent) {
			return intent === "approval" || intent === "plan-review" ? intent : "question";
		}
		//#endregion
		//#region src/client/runner.ts
		/** The projection key this plugin reads off `projectionValues`. */
		const NOTIFY_PROJECTION_KEY = "notify";
		/**
		* Fold one session's projection turn observation.
		* @param previousTurn - the turn last observed for this session (undefined = seed).
		* @param projection - the current projection value (absent = nothing yet).
		* @returns the next observed turn and whether it advanced past the previous.
		*/
		function turnAdvance(previousTurn, projection) {
			const turn = projection?.turn ?? 0;
			return {
				nextTurn: turn,
				fresh: previousTurn !== void 0 && turn > previousTurn
			};
		}
		/**
		* Whether a folded event is recent enough to notify about.
		* @param updatedAt - the projection's event time (0 = nothing folded yet).
		* @param now - the client clock (ms).
		* @returns true when the event happened inside the freshness window.
		*/
		function isFresh(updatedAt, now) {
			return updatedAt > 0 && now - updatedAt <= 6e4;
		}
		/**
		* The blocking interactions that appeared since the last tick.
		* @param known - request ids already observed for this session.
		* @param pending - the projection's current pending list.
		* @returns the newly appeared interactions, in projection order.
		*/
		function newPending(known, pending) {
			return pending.filter((entry) => !known.has(entry.requestId));
		}
		/**
		* The cross-source key for one ask.
		*
		* Fallback for a host observation that lacks a session or tool call id.
		* Timed questions with both ids are matched by identity for their whole wait.
		* @param summary - the ask's one-line summary.
		* @returns the dedupe key.
		*/
		function askKey(summary) {
			return "ask:" + summary.slice(0, 40);
		}
		/**
		* Whether a dedupe key was recorded inside the window.
		* @param recent - the record of recent decisions.
		* @param key - the key to test.
		* @param now - the current clock (ms).
		* @param windowMs - how long a recorded key suppresses its twin.
		* @returns true when the twin was recorded recently.
		*/
		function recentlyKeyed(recent, key, now, windowMs) {
			const at = recent.get(key);
			return at !== void 0 && now - at < windowMs;
		}
		/** How long one ask's cross-source twin stays suppressed, in milliseconds. */
		const ASK_TWIN_MS = 5e3;
		//#endregion
		//#region src/client/Picker.tsx
		/**
		* Keep the popup inside the settings scrollport, even near its lower edge.
		* The desktop shell can render native select options invisibly.
		*/
		function positionPanel(trigger, panel) {
			const rect = trigger.getBoundingClientRect();
			let top = 0;
			let bottom = window.innerHeight;
			for (let node = trigger.parentElement; node; node = node.parentElement) {
				if (!/(scroll|auto|hidden|clip)/.test(getComputedStyle(node).overflowY)) continue;
				const bounds = node.getBoundingClientRect();
				top = Math.max(top, bounds.top);
				bottom = Math.min(bottom, bounds.bottom);
			}
			const above = rect.top - top;
			const below = bottom - rect.bottom;
			const flip = below < 248 && above > below;
			panel.dataset.side = flip ? "above" : "below";
			panel.style.maxHeight = Math.max(80, Math.min(240, (flip ? above : below) - 10)) + "px";
			const right = (trigger.closest(".dsh_notify_section")?.getBoundingClientRect())?.right ?? window.innerWidth;
			panel.style.left = Math.min(0, right - rect.left - panel.offsetWidth) + "px";
		}
		/** Shared focus, positioning and dismissal for all three notification pickers. */
		function Picker(props) {
			const [open, setOpen] = (0, react.useState)(null);
			const root = (0, react.useRef)(null);
			const trigger = (0, react.useRef)(null);
			const panel = (0, react.useRef)(null);
			const id = (0, react.useId)();
			const visible = open !== null && !props.disabled;
			const close = () => {
				setOpen(null);
				trigger.current?.focus({ preventScroll: true });
			};
			(0, react.useLayoutEffect)(() => {
				if (!visible) {
					setOpen(null);
					return;
				}
				const place = () => {
					if (trigger.current && panel.current) positionPanel(trigger.current, panel.current);
				};
				const outside = (event) => {
					if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(null);
				};
				place();
				if (open === "first" || open === "last") {
					const items = panel.current?.querySelectorAll("button:enabled");
					if (items) items[open === "first" ? 0 : items.length - 1]?.focus();
				}
				document.addEventListener("mousedown", outside);
				window.addEventListener("resize", place);
				return () => {
					document.removeEventListener("mousedown", outside);
					window.removeEventListener("resize", place);
				};
			}, [open, visible]);
			const onKeyDown = (event) => {
				if (visible && event.key === "Escape") {
					event.preventDefault();
					event.stopPropagation();
					close();
					return;
				}
				if (![
					"ArrowDown",
					"ArrowUp",
					"Home",
					"End"
				].includes(event.key)) return;
				if (!visible && !event.key.startsWith("Arrow")) return;
				event.preventDefault();
				if (!visible) {
					setOpen(event.key === "ArrowDown" ? "first" : "last");
					return;
				}
				const items = Array.from(panel.current?.querySelectorAll("button:enabled") ?? []);
				const at = items.findIndex((item) => item === document.activeElement);
				let next = event.key === "ArrowUp" ? at - 1 : at + 1;
				if (event.key === "Home" || next >= items.length) next = 0;
				if (event.key === "End" || next < 0) next = items.length - 1;
				items[next]?.focus();
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_picker " + (props.className ?? ""),
				ref: root,
				onKeyDown,
				onBlur: (event) => {
					if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null);
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					ref: trigger,
					type: "button",
					className: "dsh_notify_pickerTrigger",
					"aria-label": props.label + " · " + props.value,
					"aria-haspopup": props.grouped ? void 0 : "listbox",
					"aria-expanded": visible,
					"aria-controls": visible ? id : void 0,
					disabled: props.disabled,
					title: props.value,
					onClick: () => setOpen(open ? null : "trigger"),
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh_notify_pickerValue",
						children: props.value
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh_notify_pickerCaret",
						"aria-hidden": "true"
					})]
				}), visible && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					id,
					ref: panel,
					className: "dsh_notify_pickerPanel " + (props.panelClassName ?? ""),
					role: props.grouped ? "group" : "listbox",
					"aria-label": props.label,
					children: props.children(close)
				})]
			});
		}
		//#endregion
		//#region src/client/SoundPicker.tsx
		/**
		* The two-level sound picker.
		*
		* A native select cannot nest: its optgroups are one flat level, so the twenty
		* Windows sounds sat in the same list as everything else and made the control
		* unwieldy. This is a small popover instead - level one is the source (Windows /
		* author / custom), level two is that source's sounds - which keeps each row one
		* line tall and the list scannable.
		*/
		/**
		* Render the picker.
		* @param props - see {@link SoundPickerProps}.
		* @returns the trigger and, while open, the grouped panel.
		*/
		function SoundPicker(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Picker, {
				label: props.t("settings.sounds.pickerLabel"),
				value: props.labelOf(props.value),
				disabled: props.disabled,
				grouped: true,
				children: (close) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SoundPanel, {
					...props,
					close
				})
			});
		}
		/** Mount the source lists only while the popover is open. */
		function SoundPanel(props) {
			const [expanded, setExpanded] = (0, react.useState)(null);
			const sections = [
				{
					id: "windows",
					label: props.t("settings.sounds.groupWindows"),
					items: SOUND_CHOICES.map((choice) => ({
						id: choice.id,
						label: props.labelOf(choice.id)
					})),
					empty: ""
				},
				{
					id: "author",
					label: props.t("settings.sounds.groupAuthor"),
					items: props.library.author.map((item) => ({
						id: item.id,
						label: props.labelOf(item.id)
					})),
					empty: props.t("settings.sounds.authorEmpty")
				},
				{
					id: "custom",
					label: props.t("settings.sounds.groupCustom"),
					items: props.library.custom.map((item) => ({
						id: item.id,
						label: item.name
					})),
					empty: props.t("settings.sounds.customEmpty")
				}
			];
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react_jsx_runtime.Fragment, { children: sections.map((section) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_pickerSection",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: "dsh_notify_pickerHeader",
					"aria-expanded": expanded === section.id,
					onClick: () => {
						setExpanded(expanded === section.id ? null : section.id);
					},
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh_notify_pickerCaretSmall",
							"data-open": expanded === section.id,
							"aria-hidden": "true"
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh_notify_pickerHeaderLabel",
							children: section.label
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh_notify_pickerCount",
							children: section.items.length
						})
					]
				}), expanded !== section.id ? null : section.items.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dsh_notify_pickerEmpty",
					children: section.empty
				}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
					className: "dsh_notify_pickerList",
					role: "listbox",
					"aria-label": section.label,
					children: section.items.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						role: "option",
						title: item.label,
						"aria-selected": item.id === props.value,
						className: "dsh_notify_pickerOption",
						onClick: () => {
							props.onPick(item.id);
							props.close();
						},
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh_notify_optionText",
							children: item.label
						})
					}) }, item.id))
				})]
			}, section.id)) });
		}
		//#endregion
		//#region src/client/TextPicker.tsx
		/**
		* The popup-text picker for one situation.
		*
		* Same shape as {@link SoundPicker}: a trigger that shows the current choice and
		* a floating panel with two level-one groups — the built-in default wording and
		* the situation's own saved texts (at most {@link TEXT_LIMIT_PER_SCENARIO}).
		* The panel is flat (no second click to expand a group): with two short lists
		* the extra fold only costs a click.
		*/
		/**
		* Render the picker.
		* @param props - see {@link TextPickerProps}.
		* @returns the trigger and, while open, the two-section panel.
		*/
		function TextPicker(props) {
			const chosen = props.value === "default" ? void 0 : props.options.find((entry) => entry.id === props.value);
			const label = props.value === "default" ? props.t("settings.text.default") : chosen === void 0 ? props.t("settings.text.missing") : chosen.name;
			const choose = (id, close) => {
				props.onPick(id);
				close();
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Picker, {
				className: "dsh_notify_textPicker",
				label: props.t("settings.text.pickerLabel"),
				value: label,
				disabled: props.disabled,
				children: (close) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						role: "option",
						"aria-selected": props.value === DEFAULT_TEXT_CHOICE,
						className: "dsh_notify_pickerOption",
						onClick: () => choose(DEFAULT_TEXT_CHOICE, close),
						children: props.t("settings.text.default")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_pickerHeaderStatic",
						role: "presentation",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: props.t("settings.text.custom") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh_notify_pickerCount",
							children: props.options.length + "/3"
						})]
					}),
					props.options.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_pickerEmpty",
						children: props.t("settings.text.empty")
					}) : props.options.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						role: "option",
						"aria-selected": option.id === props.value,
						className: "dsh_notify_pickerOption",
						title: option.title,
						onClick: () => choose(option.id, close),
						children: option.name
					}, option.id))
				] })
			});
		}
		//#endregion
		//#region src/client/ReminderSettings.tsx
		const REMIND_MODE_KEYS = {
			once: "settings.remind.mode.once",
			repeat: "settings.remind.mode.repeat",
			sticky: "settings.remind.mode.sticky"
		};
		const DESCRIPTIONS = {
			once: "settings.remind.mode.onceDesc",
			repeat: "settings.remind.mode.repeatDesc",
			sticky: "settings.remind.mode.stickyDesc"
		};
		/** Let the field be empty while replacing a number, without persisting a blank. */
		function Minutes(props) {
			const [draft, setDraft] = (0, react.useState)();
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
				className: "dsh_notify_remindRow",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: props.label }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					className: "dsh_notify_duration",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						className: "dsh_notify_number",
						type: "number",
						min: 1,
						max: 240,
						disabled: props.disabled,
						value: draft ?? props.value,
						onChange: (event) => {
							setDraft(event.target.value);
							if (event.target.value !== "") props.onChange(event.target.valueAsNumber);
						},
						onBlur: () => setDraft(void 0)
					}), props.unit]
				})]
			});
		}
		/** The reminder shares the waiting switches, with no extra on/off setting. */
		function ReminderSettings({ settings, tr: t, set }) {
			const mode = settings.reminderMode;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_remindBlock",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Minutes, {
						label: t("settings.remind.prefix"),
						unit: t("settings.remind.unit"),
						disabled: !settings.enabled,
						value: settings.remindAfterMinutes,
						onChange: (remindAfterMinutes) => set({ remindAfterMinutes })
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_remindRow",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("settings.remind.modeLabel") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Picker, {
							className: "dsh_notify_remindPicker",
							panelClassName: "dsh_notify_remindPanel",
							label: t("settings.remind.modeLabel"),
							value: t(REMIND_MODE_KEYS[mode]),
							disabled: !settings.enabled,
							children: (close) => REMINDER_MODES.map((choice) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								role: "option",
								"aria-selected": mode === choice,
								className: "dsh_notify_pickerOption dsh_notify_remindOption",
								onClick: () => {
									set({ reminderMode: choice });
									close();
								},
								children: t(REMIND_MODE_KEYS[choice])
							}, choice))
						})]
					}),
					mode === "repeat" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Minutes, {
						label: t("settings.remind.every"),
						unit: t("settings.remind.unit"),
						disabled: !settings.enabled,
						value: settings.remindEveryMinutes,
						onChange: (remindEveryMinutes) => set({ remindEveryMinutes })
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_rowDesc",
						children: t(DESCRIPTIONS[mode])
					})
				]
			});
		}
		//#endregion
		//#region src/client/TextManager.tsx
		/**
		* The saved-popup-text manager: one group per situation, each holding
		* that situation's templates (at most {@link TEXT_LIMIT_PER_SCENARIO}), the
		* inline editor and the delete confirmation.
		*
		* The manager owns no storage: the section injects the text store's save/delete
		* calls, so the same code path refreshes the notification cache the runner
		* reads. Only situations that are switched on are listed; the caller decides
		* which those are.
		*/
		/** Why the last save failed, as a locale key. */
		const PROBLEM_KEY = {
			name: "settings.textEditor.nameRequired",
			title: "settings.textEditor.titleRequired",
			body: "settings.textEditor.bodyRequired",
			limit: "settings.textLibrary.limit"
		};
		/** The four placeholders, with the explanation shown under the editor. */
		const PLACEHOLDER_HINTS = [
			{
				token: "{工作区}",
				hint: "settings.textEditor.placeholderWorkspace"
			},
			{
				token: "{状态}",
				hint: "settings.textEditor.placeholderStatus"
			},
			{
				token: "{内容}",
				hint: "settings.textEditor.placeholderBody"
			},
			{
				token: "{分钟}",
				hint: "settings.textEditor.placeholderMinutes"
			}
		];
		/**
		* Render the manager.
		* @param props - see {@link TextManagerProps}.
		* @returns the per-situation groups, editor and confirmations.
		*/
		function TextManager(props) {
			const [editor, setEditor] = (0, react.useState)(null);
			const [problem, setProblem] = (0, react.useState)(null);
			const [saving, setSaving] = (0, react.useState)(false);
			const [confirming, setConfirming] = (0, react.useState)(null);
			const [note, setNote] = (0, react.useState)(null);
			/** Start a new template, pre-filled with the built-in wording. */
			const startNew = (scenario) => {
				setProblem(null);
				setNote(null);
				setEditor({
					scenario,
					name: fmt(props.t("settings.textEditor.defaultName"), { n: String(props.library[scenario].length + 1) }),
					title: DEFAULT_TITLE_TEMPLATE,
					body: DEFAULT_BODY_TEMPLATE
				});
			};
			/** Edit one existing template. */
			const startEdit = (scenario, template) => {
				setProblem(null);
				setNote(null);
				setEditor({
					scenario,
					id: template.id,
					name: template.name,
					title: template.title,
					body: template.body
				});
			};
			/** Validate locally, then hand the draft to the store. */
			const save = async () => {
				if (editor === null || saving) return;
				const name = editor.name.trim();
				const title = editor.title.trim();
				const body = editor.body.trim();
				if (name === "" || name.length > 24) {
					setProblem("settings.textEditor.nameRequired");
					return;
				}
				if (title === "" || title.length > 120) {
					setProblem("settings.textEditor.titleRequired");
					return;
				}
				if (body === "" || body.length > 300) {
					setProblem("settings.textEditor.bodyRequired");
					return;
				}
				setSaving(true);
				const outcome = await props.onSave(editor.scenario, {
					name,
					title,
					body
				}, editor.id);
				setSaving(false);
				if (!outcome.ok) {
					setProblem(PROBLEM_KEY[outcome.problem] ?? "settings.textLibrary.saveFailed");
					return;
				}
				setEditor(null);
				setProblem(null);
				setNote(null);
			};
			/** Delete one template after the inline confirmation. */
			const remove = async (scenario, id) => {
				const result = await props.onDelete(scenario, id);
				setConfirming(null);
				setNote(result.ok ? props.t("settings.soundLibrary.removed") : props.t("settings.textLibrary.deleteFailed"));
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_textManager",
				children: [props.scenarios.map((scenario) => {
					const templates = props.library[scenario];
					const editing = editor !== null && editor.scenario === scenario ? editor : null;
					const parts = props.partsOf(scenario);
					return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_textGroup",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_textGroupHeader",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh_notify_textGroupName",
										children: props.labelOf(scenario)
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh_notify_textGroupCount",
										children: String(templates.length) + "/" + String(3)
									}),
									editing === null ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_button dsh_notify_textGroupAdd",
										disabled: templates.length >= 3,
										...templates.length >= 3 ? { title: props.t("settings.textLibrary.limit") } : {},
										onClick: () => {
											startNew(scenario);
										},
										children: props.t("settings.textLibrary.add")
									}) : null
								]
							}),
							templates.length === 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
								className: "dsh_notify_textList",
								children: templates.map((template) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
									className: "dsh_notify_textItem",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsh_notify_textItemName",
											title: template.name,
											children: template.name
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsh_notify_textItemBody",
											title: template.body,
											children: renderBody(template.body, parts, "")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: "dsh_notify_iconButton",
											onClick: () => {
												startEdit(scenario, template);
											},
											children: props.t("settings.textLibrary.edit")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: "dsh_notify_iconButton dsh_notify_danger",
											onClick: () => {
												setProblem(null);
												setConfirming({
													scenario,
													template
												});
											},
											children: props.t("settings.textLibrary.delete")
										})
									]
								}, template.id))
							}),
							confirming !== null && confirming.scenario === scenario ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_confirm",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: fmt(props.t("settings.textLibrary.deleteConfirm"), { name: confirming.template.name }) }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_button dsh_notify_dangerButton",
										onClick: () => {
											remove(confirming.scenario, confirming.template.id);
										},
										children: props.t("settings.textLibrary.delete")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_button",
										onClick: () => {
											setConfirming(null);
										},
										children: props.t("settings.textEditor.cancel")
									})
								]
							}) : null,
							editing === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TextEditor, {
								state: editing,
								t: props.t,
								parts: props.partsOf(editing.scenario),
								fallback: props.fallbackOf(editing.scenario),
								problem,
								saving,
								onChange: (next) => {
									setEditor({
										...editing,
										...next
									});
								},
								onCancel: () => {
									setEditor(null);
									setProblem(null);
								},
								onSave: () => {
									save();
								}
							}, editing.id ?? "new")
						]
					}, scenario);
				}), note === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dsh_notify_note",
					children: note
				})]
			});
		}
		/** One input field of the editor. */
		function Field(props) {
			const count = String(props.value.length) + "/" + String(props.limit);
			const mono = props.mono === true ? " dsh_notify_mono" : "";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
				className: "dsh_notify_editorRow",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh_notify_editorLabel",
						children: props.label
					}),
					props.multiline === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
						className: "dsh_notify_textArea" + mono,
						value: props.value,
						maxLength: props.limit,
						rows: 3,
						onChange: (event) => {
							props.onChange(event.target.value);
						}
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						type: "text",
						className: "dsh_notify_textInput" + mono,
						value: props.value,
						maxLength: props.limit,
						onChange: (event) => {
							props.onChange(event.target.value);
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh_notify_editorCount",
						children: count
					})
				]
			});
		}
		/** The inline editor for one template. */
		function TextEditor(props) {
			const title = props.state.title === "" ? DEFAULT_TITLE_TEMPLATE : props.state.title;
			const body = props.state.body === "" ? DEFAULT_BODY_TEMPLATE : props.state.body;
			const previewTitle = renderTitle(title, props.parts);
			const previewBody = renderBody(body, props.parts, props.fallback);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_editor",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Field, {
						label: props.t("settings.textEditor.name"),
						value: props.state.name,
						limit: 24,
						onChange: (value) => {
							props.onChange({ name: value });
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Field, {
						label: props.t("settings.textEditor.titleField"),
						value: props.state.title,
						limit: 120,
						mono: true,
						onChange: (value) => {
							props.onChange({ title: value });
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Field, {
						label: props.t("settings.textEditor.bodyField"),
						value: props.state.body,
						limit: 300,
						multiline: true,
						mono: true,
						onChange: (value) => {
							props.onChange({ body: value });
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_editorPlaceholders",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh_notify_rowDesc",
							children: props.t("settings.textEditor.placeholders")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh_notify_placeholderHints",
							children: PLACEHOLDER_HINTS.map((placeholder) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_placeholderHint",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dsh_notify_chip",
									onClick: () => {
										props.onChange({ body: props.state.body + placeholder.token });
									},
									children: placeholder.token
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsh_notify_placeholderHintText",
									children: props.t(placeholder.hint)
								})]
							}, placeholder.token))
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_editorPreview",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh_notify_rowDesc",
								children: props.t("settings.textEditor.preview")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh_notify_previewTitle",
								children: previewTitle
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh_notify_previewBody",
								children: previewBody
							})
						]
					}),
					props.problem === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_error",
						children: props.t(props.problem)
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_editorActions",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dsh_notify_button",
							disabled: props.saving,
							onClick: props.onSave,
							children: props.saving ? props.t("settings.textLibrary.saving") : props.t("settings.textEditor.save")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: "dsh_notify_button",
							onClick: props.onCancel,
							children: props.t("settings.textEditor.cancel")
						})]
					})
				]
			});
		}
		//#endregion
		//#region src/client/SettingsSection.tsx
		/** DSH desktop notification settings. One expandable row owns each rule. */
		/** Human-readable byte size for the cache row. */
		function formatBytes(bytes) {
			if (bytes < 1024) return String(bytes) + " B";
			if (bytes < 1048576) return (bytes / 1024).toFixed(0) + " KB";
			return (bytes / 1024 / 1024).toFixed(1) + " MB";
		}
		/** Inherit the settings navigation's size and selected colour. */
		function NotifySectionIcon({ size = 16 }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: 1.8,
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": "true",
				focusable: "false",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M4 16.8h16c-1.1-.8-1.8-2-1.8-3.3V9.8a6.2 6.2 0 1 0-12.4 0v3.7c0 1.3-.7 2.5-1.8 3.3Z" }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M10 18.6a2.1 2.1 0 0 0 4 0" })]
			});
		}
		/** The checkbox owns delivery only. Opening a row never changes this value. */
		function Toggle(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
				id: props.id,
				type: "checkbox",
				role: "switch",
				className: "dsh_notify_switch",
				"aria-label": props.label,
				"aria-describedby": props.describedBy,
				checked: props.checked,
				disabled: props.disabled,
				onChange: (event) => props.onChange(event.target.checked)
			});
		}
		/** A rule and its editor stay together even when its switch is off. */
		function ScenarioRow(props) {
			const [open, setOpen] = (0, react.useState)(false);
			const id = "dsh-notify-editor-" + props.scenario;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_scenarioRow",
				"data-scenario": props.scenario,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh_notify_rule",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "dsh_notify_ruleHeader",
						"aria-expanded": open,
						"aria-controls": open ? id : void 0,
						onClick: () => setOpen(!open),
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_pickerCaretSmall",
								"data-open": open,
								"aria-hidden": "true"
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_scenarioName",
								children: props.title
							}),
							!open && props.summary && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_summary",
								title: props.summary,
								children: props.summary
							})
						]
					}), props.control]
				}), open && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					id,
					className: "dsh_notify_details",
					role: "group",
					"aria-label": props.title,
					children: props.children
				})]
			});
		}
		/** An independently expandable library. */
		function Collapse(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_collapse",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: "dsh_notify_collapseHeader",
					id: props.id,
					"aria-controls": props.open ? props.id + "-body" : void 0,
					"aria-expanded": props.open,
					onClick: props.onToggle,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh_notify_pickerCaretSmall",
							"data-open": props.open,
							"aria-hidden": "true"
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh_notify_collapseLabel",
							children: props.title
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh_notify_collapseCount",
							children: props.count
						})
					]
				}), props.open ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					id: props.id + "-body",
					className: "dsh_notify_collapseBody",
					children: props.children
				}) : null]
			});
		}
		/** The turn-outcome switches, in presentation order. */
		const OUTCOMES = [
			{
				field: "notifyCompleted",
				scenario: "completed"
			},
			{
				field: "notifyError",
				scenario: "error"
			},
			{
				field: "notifyAborted",
				scenario: "aborted"
			},
			{
				field: "notifyBlocked",
				scenario: "blocked"
			},
			{
				field: "notifyMaxTokens",
				scenario: "max-tokens"
			}
		];
		/** The waiting-on-you switches, in presentation order. */
		const PENDING = [
			{
				field: "notifyApproval",
				scenario: "approval"
			},
			{
				field: "notifyQuestion",
				scenario: "question"
			},
			{
				field: "notifyPlanReview",
				scenario: "plan-review"
			}
		];
		/** The delivery modes, in presentation order. */
		const MODES = [
			{
				value: "both",
				labelKey: "settings.mode.both"
			},
			{
				value: "notify",
				labelKey: "settings.mode.notify"
			},
			{
				value: "sound",
				labelKey: "settings.mode.sound"
			}
		];
		/** The locale key of each selectable sound; an unknown id falls back to the first. */
		const SOUND_LABEL_KEYS = {
			"system:default": "settings.sound.systemDefault",
			"system:im": "settings.sound.systemIm",
			"system:mail": "settings.sound.systemMail",
			"system:calendar": "settings.sound.systemCalendar",
			"file:ding": "settings.sound.fileDing",
			"file:chimes": "settings.sound.fileChimes",
			"file:notify": "settings.sound.fileNotify",
			"file:notify-legacy": "settings.sound.fileNotifyLegacy",
			"file:message-nudge": "settings.sound.fileMessageNudge",
			"file:tada": "settings.sound.fileTada",
			"file:exclamation": "settings.sound.fileExclamation",
			"file:error": "settings.sound.fileError",
			"file:critical-stop": "settings.sound.fileCriticalStop",
			"file:alarm-1": "settings.sound.fileAlarm1",
			"file:alarm-2": "settings.sound.fileAlarm2",
			"file:alarm-3": "settings.sound.fileAlarm3",
			"file:ring-1": "settings.sound.fileRing1",
			"file:ring-2": "settings.sound.fileRing2",
			"file:ring-3": "settings.sound.fileRing3",
			silent: "settings.sound.silent"
		};
		/** The display name of each situation. */
		const SCENARIO_LABEL_KEYS = {
			completed: "settings.scenario.completed",
			error: "settings.scenario.error",
			aborted: "settings.scenario.aborted",
			blocked: "settings.scenario.blocked",
			"max-tokens": "settings.scenario.maxTokens",
			approval: "settings.scenario.approval",
			question: "settings.scenario.question",
			"plan-review": "settings.scenario.planReview",
			reminder: "settings.scenario.reminder"
		};
		/**
		* Whether playing this sound needs ffmpeg.
		* @param id - a stored sound id.
		* @returns true for a library file that is not a wav.
		*/
		function needsFfmpeg(id) {
			if (!id.startsWith("custom:") && !id.startsWith("author:")) return false;
			return !id.toLowerCase().endsWith(".wav");
		}
		/**
		* Locale keys for the sounds shipped in the plugin's `sounds/` folder.
		*
		* Keyed by the stored id, which is the file name the host reports, so only the
		* four shipped files are translated and anything else falls back to its name.
		*/
		const AUTHOR_SOUND_KEYS = {
			"author:1-任务正常结束.wav": "settings.sounds.author.completed",
			"author:2-任务出错.wav": "settings.sounds.author.error",
			"author:3-需要你处理.wav": "settings.sounds.author.attention",
			"author:4-超时催办.wav": "settings.sounds.author.reminder"
		};
		/** The three language choices, in display order. */
		const LANGUAGE_OPTIONS = [
			{
				value: "auto",
				labelKey: "settings.language.auto"
			},
			{
				value: "zh",
				labelKey: "settings.language.zh"
			},
			{
				value: "en",
				labelKey: "settings.language.en"
			}
		];
		/**
		* The notification settings section.
		* @param props - section props supplied by the settings slot.
		* @returns the rendered section.
		*/
		function NotifySettingsSection(props) {
			const settings = (0, react.useSyncExternalStore)(props.store.subscribe, props.store.getSnapshot);
			const language = (0, react.useSyncExternalStore)(props.subscribeLanguage, props.language);
			const texts = (0, react.useSyncExternalStore)(props.texts.subscribe, props.texts.getSnapshot);
			const [previewError, setPreviewError] = (0, react.useState)(null);
			const [cache, setCache] = (0, react.useState)(null);
			const [cacheNote, setCacheNote] = (0, react.useState)(null);
			const [library, setLibrary] = (0, react.useState)({
				author: [],
				custom: [],
				ffmpeg: true
			});
			const [libraryNote, setLibraryNote] = (0, react.useState)(null);
			const [soundConfirm, setSoundConfirm] = (0, react.useState)(null);
			const [renaming, setRenaming] = (0, react.useState)(null);
			const [renameDraft, setRenameDraft] = (0, react.useState)("");
			const [soundsOpen, setSoundsOpen] = (0, react.useState)(false);
			const [textsOpen, setTextsOpen] = (0, react.useState)(false);
			const t = props.tr;
			const readCache = props.cacheInfo;
			const wipeCache = props.clearCache;
			const readLibrary = props.loadLibrary;
			const formEnabled = settings.enabled;
			(0, react.useEffect)(() => {
				readCache().then((info) => {
					setCache(info);
				}, () => void 0);
				readLibrary().then((next) => {
					setLibrary(next);
				}, () => void 0);
			}, [readCache, readLibrary]);
			/**
			* The display label of one sound id.
			*
			* Built-ins come from the locale table; a library sound is shown by its file
			* name (without the extension), which is what the picker lists too.
			*/
			const soundLabel = (id) => {
				if (id.startsWith("author:")) {
					const known = AUTHOR_SOUND_KEYS[id];
					if (known !== void 0) return t(known);
					const item = library.author.find((entry) => entry.id === id);
					return item === void 0 ? id : item.name;
				}
				if (id.startsWith("custom:")) {
					const item = library.custom.find((entry) => entry.id === id);
					return item === void 0 ? id : item.name;
				}
				const key = SOUND_LABEL_KEYS[id];
				return t(key ?? "settings.sound.systemDefault");
			};
			/** Reload the library after the folder changed. */
			const refreshLibrary = () => readLibrary().then((next) => {
				setLibrary(next);
			}, () => void 0);
			/** Pick a file, copy it into the custom folder, and reload the list. */
			const addCustomSound = async () => {
				const file = await props.pickFile();
				if (file === "") return;
				const name = await props.importSound(file);
				if (name === null) {
					setLibraryNote(t("settings.soundLibrary.addFailed"));
					return;
				}
				setLibraryNote(fmt(t("settings.soundLibrary.added"), { name }));
				await refreshLibrary();
			};
			/** Remove one imported sound after the inline confirmation. */
			const removeCustomSound = async (id) => {
				const removed = await props.deleteSound(id);
				setSoundConfirm(null);
				setLibraryNote(removed ? t("settings.soundLibrary.removed") : t("settings.soundLibrary.addFailed"));
				if (!removed) return;
				const next = { ...settings.sounds };
				let changed = false;
				for (const scenario of SCENARIO_IDS) if (next[scenario] === id) {
					next[scenario] = DEFAULT_SETTINGS.sounds[scenario];
					changed = true;
				}
				if (changed) props.set({ sounds: next });
				await refreshLibrary();
			};
			/** Rename one imported sound and carry the new id into every situation. */
			const commitRename = async (id) => {
				const next = renameDraft.trim();
				if (next === "") {
					setLibraryNote(t("settings.soundLibrary.renameEmpty"));
					return;
				}
				const renamed = await props.renameSound(id, next);
				if (renamed === null) {
					setLibraryNote(t("settings.soundLibrary.renameFailed"));
					return;
				}
				setRenaming(null);
				const nextSounds = { ...settings.sounds };
				let changed = false;
				for (const scenario of SCENARIO_IDS) if (nextSounds[scenario] === id) {
					nextSounds[scenario] = renamed;
					changed = true;
				}
				if (changed) props.set({ sounds: nextSounds });
				setLibraryNote(t("settings.soundLibrary.renamed"));
				await refreshLibrary();
			};
			/**
			* Audition one situation.
			*
			* A library sound that is no longer in the folder (deleted, or the settings
			* outlived the file) must not silently preview the system chime instead.
			*/
			const preview = (scenario) => {
				const sound = settings.sounds[scenario];
				const fromLibrary = sound.startsWith("custom:") || sound.startsWith("author:");
				const known = library.custom.some((item) => item.id === sound) || library.author.some((item) => item.id === sound);
				if (settings.mode !== "notify" && fromLibrary && !known) {
					setPreviewError({
						scenario,
						key: "settings.soundLibrary.missing"
					});
					return;
				}
				if (settings.mode !== "notify" && !library.ffmpeg && needsFfmpeg(sound)) {
					setPreviewError({
						scenario,
						key: "settings.soundLibrary.ffmpegPreview"
					});
					return;
				}
				setPreviewError(null);
				props.previewScenario(scenario);
			};
			/** The label of one situation. */
			const scenarioLabel = (scenario) => t(SCENARIO_LABEL_KEYS[scenario]);
			/** The placeholder values one editor preview renders with. */
			const previewParts = (scenario) => ({
				workspace: t("notify.previewWorkspace"),
				status: t(shortScenarioKey(scenario)),
				body: t("notify.previewSampleBody"),
				...scenario === "reminder" ? { minutes: String(settings.remindAfterMinutes) } : {}
			});
			/** The body fallback of one situation's built-in wording. */
			const previewFallback = (scenario) => {
				switch (scenario) {
					case "approval":
					case "question":
					case "plan-review": return t("notify.pendingBody");
					case "reminder": return fmt(t("notify.reminderBody"), { minutes: String(settings.remindAfterMinutes) });
					default: return t("notify.emptyBody");
				}
			};
			const textCount = SCENARIO_IDS.reduce((sum, scenario) => sum + texts[scenario].length, 0);
			const summaryOf = (scenario) => {
				if (scenario === "reminder") return fmt(t("settings.remind.summary"), { minutes: String(settings.remindAfterMinutes) }) + " · " + t(REMIND_MODE_KEYS[settings.reminderMode]);
				const sound = settings.sounds[scenario];
				const text = texts[scenario].find((item) => item.id === settings.texts[scenario]);
				return [settings.mode !== "notify" && sound !== DEFAULT_SETTINGS.sounds[scenario] && soundLabel(sound), settings.mode !== "sound" && text?.name].filter(Boolean).join(" · ");
			};
			const rule = ({ scenario, field }) => {
				const title = scenarioLabel(scenario);
				const disabled = !formEnabled || !scenarioEnabled(settings, scenario);
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(ScenarioRow, {
					scenario,
					title,
					summary: summaryOf(scenario),
					control: field && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Toggle, {
						id: "dsh-notify-" + field,
						checked: settings[field],
						disabled: !formEnabled,
						label: title,
						onChange: (checked) => props.set({ [field]: checked })
					}),
					children: [
						scenario === "completed" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh_notify_completionOptions",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_generalRow",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
									htmlFor: "dsh-notify-notifySubagentCompleted",
									children: t("settings.subagentCompleted")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Toggle, {
									id: "dsh-notify-notifySubagentCompleted",
									checked: settings.notifySubagentCompleted,
									disabled,
									label: t("settings.subagentCompleted"),
									onChange: (notifySubagentCompleted) => props.set({ notifySubagentCompleted })
								})]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_generalRow",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
									htmlFor: "dsh-notify-silence-mnemon-idle-review",
									children: t("settings.silenceMnemonIdleReview")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Toggle, {
									id: "dsh-notify-silence-mnemon-idle-review",
									checked: settings.silenceMnemonIdleReview,
									disabled,
									label: t("settings.silenceMnemonIdleReview"),
									describedBy: "dsh-notify-mnemon-hint",
									onChange: (silenceMnemonIdleReview) => props.set({ silenceMnemonIdleReview })
								})]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								id: "dsh-notify-mnemon-hint",
								className: "dsh_notify_rowDesc",
								children: t("settings.silenceMnemonIdleReviewDesc")
							})] })]
						}),
						scenario === "reminder" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ReminderSettings, {
							settings,
							set: props.set,
							tr: t
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh_notify_choices",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_field",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("settings.scenario.sound") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SoundPicker, {
										value: settings.sounds[scenario],
										library,
										labelOf: soundLabel,
										t,
										disabled,
										onPick: (chosen) => {
											setPreviewError(null);
											props.set({ sounds: {
												...settings.sounds,
												[scenario]: chosen
											} });
										}
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_field",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("settings.scenario.text") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TextPicker, {
										value: settings.texts[scenario],
										options: texts[scenario],
										t,
										disabled,
										onPick: (chosen) => props.set({ texts: {
											...settings.texts,
											[scenario]: chosen
										} })
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
									type: "button",
									className: "dsh_notify_button dsh_notify_scenarioPreview",
									disabled,
									onClick: () => preview(scenario),
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
										width: "14",
										height: "14",
										viewBox: "0 0 16 16",
										fill: "none",
										"aria-hidden": "true",
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
											d: "M4.5 2.8 13 8l-8.5 5.2z",
											stroke: "currentColor",
											strokeWidth: "1.5",
											strokeLinejoin: "round"
										})
									}), t("settings.scenario.preview")]
								})
							]
						}),
						previewError?.scenario === scenario && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							role: "alert",
							className: "dsh_notify_error",
							children: t(previewError.key)
						})
					]
				}, scenario);
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "dsh_notify_section",
				lang: language === "zh" ? "zh-CN" : "en",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
						className: "dsh_notify_header",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", { children: t("settings.title") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh_notify_segments dsh_notify_langSwitch",
							role: "group",
							"aria-label": t("settings.language.label"),
							children: LANGUAGE_OPTIONS.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "dsh_notify_langOption",
								"aria-pressed": settings.language === option.value,
								title: option.value === "auto" ? t("settings.language.autoHint") : void 0,
								onClick: () => props.setLanguage(option.value),
								children: t(option.labelKey)
							}, option.value))
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_group",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh_notify_general",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_generalRow",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
										htmlFor: "dsh-notify-enabled",
										children: t("settings.enabled")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_button dsh_notify_test",
										disabled: !formEnabled,
										title: t("settings.test.desc"),
										"aria-description": t("settings.test.desc"),
										onClick: props.sendTest,
										children: t("settings.test.button")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Toggle, {
										id: "dsh-notify-enabled",
										checked: settings.enabled,
										label: t("settings.enabled"),
										onChange: (enabled) => props.set({ enabled })
									})
								]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh_notify_rowDesc",
								children: t(formEnabled ? "settings.subtitle" : "settings.disabled")
							})]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh_notify_generalRow dsh_notify_delivery",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("settings.mode.label") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh_notify_segments",
								role: "radiogroup",
								"aria-label": t("settings.mode.label"),
								children: MODES.map((mode) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
									className: "dsh_notify_mode",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										type: "radio",
										name: "dsh-notify-mode",
										value: mode.value,
										disabled: !formEnabled,
										checked: settings.mode === mode.value,
										onChange: () => {
											setPreviewError(null);
											props.set({ mode: mode.value });
										}
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t(mode.labelKey) })]
								}, mode.value))
							})]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_groupHead",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("settings.situations.turnTitle") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh_notify_rowDesc",
							children: t("settings.expandHint")
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_group",
						children: OUTCOMES.map(rule)
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("settings.situations.pendingTitle") }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_group",
						children: [PENDING.map(rule), scenarioEnabled(settings, "reminder") && rule({ scenario: "reminder" })]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: t("settings.libraries") }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_group",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Collapse, {
							id: "dsh-notify-sounds",
							title: t("settings.soundLibrary.title"),
							count: fmt(t("settings.soundLibrary.count"), { count: String(library.custom.length) }),
							open: soundsOpen,
							onToggle: () => {
								setSoundsOpen(!soundsOpen);
							},
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_customControls",
									children: [library.custom.length === 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh_notify_cacheText",
										children: t("settings.soundLibrary.empty")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_button",
										onClick: () => {
											addCustomSound();
										},
										children: t("settings.soundLibrary.add")
									})]
								}),
								library.custom.length === 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
									className: "dsh_notify_soundList",
									children: library.custom.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
										className: "dsh_notify_soundItem",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh_notify_soundItemMain",
											children: renaming === item.id ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												className: "dsh_notify_renameInput",
												value: renameDraft,
												maxLength: 60,
												autoFocus: true,
												"aria-label": t("settings.soundLibrary.rename"),
												onChange: (event) => {
													setRenameDraft(event.target.value);
												},
												onKeyDown: (event) => {
													if (event.key === "Enter") commitRename(item.id);
													if (event.key === "Escape") setRenaming(null);
												}
											}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_soundItemName",
												title: item.name,
												children: item.name
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_soundItemSize",
												children: formatBytes(item.bytes)
											})] })
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh_notify_soundItemActions",
											children: renaming === item.id ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dsh_notify_iconButton",
												onClick: () => {
													commitRename(item.id);
												},
												children: t("settings.soundLibrary.renameSave")
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dsh_notify_iconButton",
												onClick: () => {
													setRenaming(null);
												},
												children: t("settings.textEditor.cancel")
											})] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dsh_notify_iconButton",
												onClick: () => {
													setLibraryNote(null);
													setRenaming(item.id);
													setRenameDraft(item.name);
												},
												children: t("settings.soundLibrary.rename")
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dsh_notify_iconButton dsh_notify_danger",
												onClick: () => {
													setLibraryNote(null);
													setSoundConfirm(item.id);
												},
												children: t("settings.soundLibrary.remove")
											})] })
										})]
									}, item.id))
								}),
								soundConfirm === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_confirm",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: fmt(t("settings.soundLibrary.removeConfirm"), { name: library.custom.find((item) => item.id === soundConfirm)?.name ?? soundConfirm }) }),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: "dsh_notify_button dsh_notify_dangerButton",
											onClick: () => {
												if (soundConfirm !== null) removeCustomSound(soundConfirm);
											},
											children: t("settings.textLibrary.delete")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											className: "dsh_notify_button",
											onClick: () => {
												setSoundConfirm(null);
											},
											children: t("settings.textEditor.cancel")
										})
									]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_rowDesc",
									children: fmt(t("settings.soundLibrary.desc"), { path: "%LOCALAPPDATA%\\dsh-notify\\custom" })
								}),
								library.ffmpeg ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_warn",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: t("settings.soundLibrary.ffmpegMissing") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsh_notify_warnHint",
										children: t("settings.soundLibrary.ffmpegInstall")
									})]
								}),
								libraryNote === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_note",
									children: libraryNote
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_cacheBlock",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh_notify_customControls",
											children: [
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: "dsh_notify_soundLabel",
													children: t("settings.cache.label")
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: "dsh_notify_cacheText",
													children: cache === null || cache.files === 0 ? t("settings.cache.empty") : fmt(t("settings.cache.inUse"), {
														files: String(cache.files),
														size: formatBytes(cache.bytes)
													})
												}),
												/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
													type: "button",
													className: "dsh_notify_button",
													onClick: () => {
														wipeCache().then((result) => {
															if (result === null) {
																setCacheNote(t("settings.cache.failed"));
																return;
															}
															setCache({
																files: 0,
																bytes: 0
															});
															setCacheNote(fmt(t("settings.cache.cleared"), {
																files: String(result.files),
																size: formatBytes(result.bytes)
															}));
														}, () => void 0);
													},
													children: t("settings.cache.clear")
												})
											]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh_notify_rowDesc",
											children: t("settings.cache.desc")
										}),
										cacheNote === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh_notify_note",
											children: cacheNote
										})
									]
								})
							]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Collapse, {
							id: "dsh-notify-texts",
							title: t("settings.textLibrary.title"),
							count: fmt(t("settings.textLibrary.count"), { count: String(textCount) }),
							open: textsOpen,
							onToggle: () => {
								setTextsOpen(!textsOpen);
							},
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TextManager, {
								scenarios: SCENARIO_IDS,
								library: texts,
								t,
								labelOf: scenarioLabel,
								partsOf: previewParts,
								fallbackOf: previewFallback,
								onSave: (scenario, draft, id) => props.texts.save(scenario, draft, id),
								onDelete: (scenario, id) => props.texts.remove(scenario, id)
							})
						})]
					})
				]
			});
		}
		//#endregion
		//#region src/client/settings.ts
		/**
		* The client-persisted notification preferences: a tiny observable store over
		* localStorage. The host knows nothing of these preferences — the client owns
		* them, and every read is tolerant of a missing or unwritable storage.
		*
		* The stored shape grew twice: an old `soundEnabled` boolean became the
		* delivery `mode`, and the first template iteration's single title/body pair
		* became per-situation text choices. Both migrations happen here, at read time,
		* so no version bump or separate migration step is needed.
		*/
		/** Persist key; the version suffix lets a shape change migrate instead of crash. */
		const PERSIST_KEY = "dsh-notify-desktop.v1";
		/** The ambient storage, or undefined when the embedding has none. */
		function ambientStorage() {
			try {
				return typeof localStorage === "undefined" ? void 0 : localStorage;
			} catch {
				return;
			}
		}
		/** Clamp one stored value back into the settings domain. */
		function clampMinutes(value) {
			if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_SETTINGS.remindAfterMinutes;
			return Math.min(240, Math.max(1, Math.round(value)));
		}
		/** One delivery mode, or the default for anything the catalog does not name. */
		function clampMode(value) {
			return NOTIFY_MODES.includes(value) ? value : DEFAULT_SETTINGS.mode;
		}
		/** One reminder behaviour, or `once` for anything the catalog does not name. */
		function clampReminderMode(value) {
			return REMINDER_MODES.includes(value) ? value : DEFAULT_SETTINGS.reminderMode;
		}
		/** One plugin language, or `auto` for anything the catalog does not name. */
		function clampLanguage(value) {
			return PLUGIN_LANGUAGES.includes(value) ? value : DEFAULT_SETTINGS.language;
		}
		/** A library id: what a folder listing produced, and the only ids not in SOUND_IDS. */
		const LIBRARY_ID = /^(?:custom|author):[^\\/:*?"<>|]+$/;
		/**
		* One sound id, or the default for that situation when the stored value is
		* unknown. Library ids (`custom:` / `author:`) are accepted even though they
		* are not in the static catalog: the host's folder listing decides what exists,
		* and rejecting them here silently reset every custom choice back to the
		* default.
		*/
		function clampSound(scenario, value) {
			if (typeof value !== "string") return DEFAULT_SETTINGS.sounds[scenario];
			if (SOUND_IDS.includes(value)) return value;
			return LIBRARY_ID.test(value) ? value : DEFAULT_SETTINGS.sounds[scenario];
		}
		/** Which pre-per-situation group used to feed a situation's sound. */
		const LEGACY_SOUND_GROUP = {
			completed: "finished",
			error: "error",
			aborted: "finished",
			blocked: "finished",
			"max-tokens": "finished",
			approval: "attention",
			question: "attention",
			"plan-review": "attention",
			reminder: "reminder"
		};
		/**
		* Clamp the stored sound map back into the settings domain, situation by
		* situation. A stored value under the new shape wins; otherwise the old
		* four-group value is inherited, which is how a pre-upgrade sound choice
		* survives.
		* @param value - whatever was persisted.
		* @returns a complete map, defaulted per situation.
		*/
		function clampSounds(value) {
			const saved = value ?? {};
			const out = {};
			for (const scenario of SCENARIO_IDS) {
				const direct = saved[scenario];
				const inherited = direct === void 0 ? saved[LEGACY_SOUND_GROUP[scenario]] : void 0;
				out[scenario] = clampSound(scenario, direct === void 0 ? inherited : direct);
			}
			return out;
		}
		/**
		* Clamp the stored text choices: `default` or a template id. Unknown values
		* (including a template deleted while the settings survived) read as the
		* default text; the runner falls back the same way if a chosen id is missing.
		* @param value - whatever was persisted.
		* @returns a complete choice map.
		*/
		function clampTexts(value) {
			const saved = value ?? {};
			const out = {};
			for (const scenario of SCENARIO_IDS) {
				const choice = saved[scenario];
				out[scenario] = choice === "default" || isTemplateId(choice) ? choice : DEFAULT_TEXT_CHOICE;
			}
			return out;
		}
		/**
		* Recover the first template iteration's global pair, when it was customized.
		*
		* That shape stored one title/body pair for every real notification. It is
		* carried in the settings only until the client has written it into each
		* enabled situation's library on disk (the store cannot do that itself: it is
		* synchronous and host-free).
		* @param saved - the parsed persisted payload.
		* @returns the pair to migrate, or null when nothing was customized.
		*/
		function readLegacyTemplates(saved) {
			const title = typeof saved["titleTemplate"] === "string" ? saved["titleTemplate"].trim() : "";
			const body = typeof saved["bodyTemplate"] === "string" ? saved["bodyTemplate"].trim() : "";
			const normalizedTitle = title === "" ? DEFAULT_TITLE_TEMPLATE : title;
			const normalizedBody = body === "" ? DEFAULT_BODY_TEMPLATE : body;
			if (normalizedTitle === "{工作区} · {状态}" && normalizedBody === "{内容}") return null;
			return {
				title: normalizedTitle,
				body: normalizedBody
			};
		}
		/** One boolean field, defaulted when the stored value is not a boolean. */
		function clampBoolean(value, fallback) {
			return typeof value === "boolean" ? value : fallback;
		}
		/**
		* Read the persisted settings, layering them over the defaults so a partial or
		* older payload never yields a half-formed settings object.
		* @param storage - the storage to read (defaults to the ambient localStorage).
		* @returns the effective settings.
		*/
		function readSettings(storage = ambientStorage()) {
			if (storage === void 0) return DEFAULT_SETTINGS;
			try {
				const raw = storage.getItem(PERSIST_KEY);
				if (raw === null) return DEFAULT_SETTINGS;
				const saved = JSON.parse(raw);
				const mode = saved["mode"] === void 0 && saved["soundEnabled"] === false ? "notify" : clampMode(saved["mode"]);
				const legacyText = readLegacyTemplates(saved);
				return {
					enabled: clampBoolean(saved["enabled"], DEFAULT_SETTINGS.enabled),
					mode,
					sounds: clampSounds(saved["sounds"]),
					texts: clampTexts(saved["texts"]),
					legacyText,
					notifyCompleted: clampBoolean(saved["notifyCompleted"], DEFAULT_SETTINGS.notifyCompleted),
					silenceMnemonIdleReview: clampBoolean(saved["silenceMnemonIdleReview"], DEFAULT_SETTINGS.silenceMnemonIdleReview),
					notifySubagentCompleted: clampBoolean(saved["notifySubagentCompleted"], DEFAULT_SETTINGS.notifySubagentCompleted),
					notifyError: clampBoolean(saved["notifyError"], DEFAULT_SETTINGS.notifyError),
					notifyAborted: clampBoolean(saved["notifyAborted"], DEFAULT_SETTINGS.notifyAborted),
					notifyBlocked: clampBoolean(saved["notifyBlocked"], DEFAULT_SETTINGS.notifyBlocked),
					notifyMaxTokens: clampBoolean(saved["notifyMaxTokens"], DEFAULT_SETTINGS.notifyMaxTokens),
					notifyApproval: clampBoolean(saved["notifyApproval"], DEFAULT_SETTINGS.notifyApproval),
					notifyQuestion: clampBoolean(saved["notifyQuestion"], DEFAULT_SETTINGS.notifyQuestion),
					notifyPlanReview: clampBoolean(saved["notifyPlanReview"], DEFAULT_SETTINGS.notifyPlanReview),
					remindAfterMinutes: clampMinutes(saved["remindAfterMinutes"]),
					reminderMode: clampReminderMode(saved["reminderMode"]),
					remindEveryMinutes: clampMinutes(saved["remindEveryMinutes"]),
					language: clampLanguage(saved["language"])
				};
			} catch {
				return DEFAULT_SETTINGS;
			}
		}
		/**
		* Persist the settings; a storage failure is swallowed (preferences are a
		* convenience, never a correctness requirement).
		* @param settings - the settings to write.
		* @param storage - the storage to write to (defaults to the ambient localStorage).
		*/
		function writeSettings(settings, storage = ambientStorage()) {
			if (storage === void 0) return;
			try {
				storage.setItem(PERSIST_KEY, JSON.stringify(settings));
			} catch {}
		}
		/**
		* Create the settings store backing both the settings section and the
		* notification runner.
		* @param storage - the storage to persist into (defaults to the ambient localStorage).
		* @returns the observable store.
		*/
		function createSettingsStore(storage = ambientStorage()) {
			let snapshot = readSettings(storage);
			const listeners = /* @__PURE__ */ new Set();
			return {
				getSnapshot: () => snapshot,
				subscribe(listener) {
					listeners.add(listener);
					return () => {
						listeners.delete(listener);
					};
				},
				update(patch) {
					const next = {
						...snapshot,
						...patch,
						mode: patch.mode === void 0 ? snapshot.mode : clampMode(patch.mode),
						remindAfterMinutes: patch.remindAfterMinutes === void 0 ? snapshot.remindAfterMinutes : clampMinutes(patch.remindAfterMinutes),
						reminderMode: patch.reminderMode === void 0 ? snapshot.reminderMode : clampReminderMode(patch.reminderMode),
						remindEveryMinutes: patch.remindEveryMinutes === void 0 ? snapshot.remindEveryMinutes : clampMinutes(patch.remindEveryMinutes),
						sounds: patch.sounds === void 0 ? snapshot.sounds : clampSounds(patch.sounds),
						texts: patch.texts === void 0 ? snapshot.texts : clampTexts(patch.texts),
						legacyText: patch.legacyText === void 0 ? snapshot.legacyText : patch.legacyText
					};
					snapshot = next;
					writeSettings(next, storage);
					for (const listener of [...listeners]) listener();
				}
			};
		}
		//#endregion
		//#region src/client/texts.ts
		/**
		* The client half of the saved popup texts: a tiny observable cache over the
		* host's template route.
		*
		* The notification path reads this cache synchronously while it composes a
		* toast, so the library is loaded once at start-up and refreshed after every
		* edit. Only the chosen template id lives in the settings; the wording itself
		* lives on disk and is validated by the host.
		*/
		/** Read one stored template defensively. */
		function sanitizeTemplate(value) {
			if (value === null || typeof value !== "object") return null;
			const record = value;
			if (!isTemplateId(record["id"])) return null;
			const name = typeof record["name"] === "string" ? record["name"].trim() : "";
			const title = typeof record["title"] === "string" ? record["title"] : "";
			const body = typeof record["body"] === "string" ? record["body"] : "";
			if (name === "" || title === "" || body === "") return null;
			const updatedAt = typeof record["updatedAt"] === "number" && Number.isFinite(record["updatedAt"]) ? record["updatedAt"] : 0;
			return {
				id: record["id"],
				name,
				title,
				body,
				updatedAt
			};
		}
		/**
		* Turn an arbitrary payload into a complete library: every scenario present,
		* malformed entries dropped, the per-situation cap enforced.
		* @param value - the wire payload's `library` (or anything at all).
		* @returns a safe library, empty when the payload is unusable.
		*/
		function sanitizeTextLibrary(value) {
			const source = value ?? {};
			const library = {};
			for (const scenario of SCENARIO_IDS) {
				const entries = source[scenario];
				const kept = [];
				if (Array.isArray(entries)) for (const entry of entries) {
					const template = sanitizeTemplate(entry);
					if (template === null) continue;
					kept.push(template);
					if (kept.length >= 3) break;
				}
				library[scenario] = kept;
			}
			return library;
		}
		/** Narrow one wire problem string into the store's vocabulary. */
		function asProblem(value) {
			switch (value) {
				case "limit":
				case "scenario":
				case "missing":
				case "io":
				case "name":
				case "title":
				case "body": return value;
				default: return "invalid";
			}
		}
		/** The ambient fetch, or undefined when the embedding has none. */
		function fetchImpl() {
			return typeof fetch === "undefined" ? void 0 : fetch;
		}
		/**
		* Create the library cache.
		* @returns the store; nothing is fetched until {@link TextStore.load} runs.
		*/
		function createTextStore() {
			let snapshot = emptyTextLibrary();
			const listeners = /* @__PURE__ */ new Set();
			const emit = () => {
				for (const listener of [...listeners]) listener();
			};
			const apply = (library) => {
				snapshot = library;
				emit();
				return snapshot;
			};
			return {
				getSnapshot: () => snapshot,
				subscribe(listener) {
					listeners.add(listener);
					return () => {
						listeners.delete(listener);
					};
				},
				load() {
					const request = fetchImpl();
					if (request === void 0) return Promise.resolve(snapshot);
					return request(TEXT_TEMPLATES_ROUTE, { headers: { [FOCUS_HEADER]: "1" } }).then((response) => response.ok ? response.json() : void 0).then((payload) => {
						const library = payload?.library;
						if (library === void 0) return snapshot;
						return apply(sanitizeTextLibrary(library));
					}, () => snapshot);
				},
				save(scenario, draft, id) {
					const request = fetchImpl();
					if (request === void 0) return Promise.resolve({
						ok: false,
						problem: "unreachable"
					});
					const body = JSON.stringify(id === void 0 ? {
						action: "save",
						scenario,
						template: draft
					} : {
						action: "save",
						scenario,
						id,
						template: draft
					});
					return request(TEXT_TEMPLATES_ROUTE, {
						method: "POST",
						headers: {
							[FOCUS_HEADER]: "1",
							"content-type": "application/json"
						},
						body
					}).then((response) => response.ok ? response.json() : void 0).then((payload) => {
						const result = payload;
						if (result?.ok !== true) return {
							ok: false,
							problem: asProblem(result?.problem)
						};
						const library = sanitizeTextLibrary(result.library);
						apply(library);
						const template = sanitizeTemplate(result.template);
						if (template === null) return {
							ok: false,
							problem: "invalid"
						};
						return {
							ok: true,
							template
						};
					}, () => ({
						ok: false,
						problem: "unreachable"
					}));
				},
				remove(scenario, id) {
					const request = fetchImpl();
					if (request === void 0) return Promise.resolve({
						ok: false,
						problem: "unreachable"
					});
					return request(TEXT_TEMPLATES_ROUTE, {
						method: "POST",
						headers: {
							[FOCUS_HEADER]: "1",
							"content-type": "application/json"
						},
						body: JSON.stringify({
							action: "delete",
							scenario,
							id
						})
					}).then((response) => response.ok ? response.json() : void 0).then((payload) => {
						const result = payload;
						if (result?.ok !== true) return {
							ok: false,
							problem: asProblem(result?.problem)
						};
						apply(sanitizeTextLibrary(result.library));
						return { ok: true };
					}, () => ({
						ok: false,
						problem: "unreachable"
					}));
				}
			};
		}
		//#endregion
		//#region src/client/styles.ts
		/**
		* The settings-section stylesheet. The web server serves exactly one file per
		* client plugin, so the CSS ships inside the bundle and is injected once.
		*/
		/** Stable `<style>` id (idempotent across hot reloads). */
		const STYLE_ID = "dsh-notify-desktop-style";
		/** The section's stylesheet text. */
		const cssText = `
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
`;
		/**
		* Inject the stylesheet once.
		* @param doc - the document to inject into (defaults to the ambient one).
		*/
		function adoptStyles(doc = typeof document === "undefined" ? void 0 : document) {
			if (doc === void 0) return;
			if (doc.getElementById("dsh-notify-desktop-style") !== null) return;
			const style = doc.createElement("style");
			style.id = STYLE_ID;
			style.textContent = cssText;
			doc.head.appendChild(style);
		}
		//#endregion
		//#region src/client/index.ts
		/**
		* Required client services: the session list, the slot registry, the locale
		* registry, and the remote channel that forwards questions.
		*/
		const inject = [
			"sessions",
			"slots",
			"locale"
		];
		/** How often unanswered waits are re-checked, in milliseconds. */
		const REMINDER_TICK_MS = 3e4;
		/** How often the client polls the host's question queue, in milliseconds. */
		const QUESTION_POLL_MS = 2e3;
		/** The identity of one tracked wait. */
		function waitKey(sessionId, requestId) {
			return sessionId + ":" + requestId;
		}
		/**
		* Compose the notification surface.
		* @param ctx - client root context.
		*/
		function apply(ctx) {
			adoptStyles();
			report("client bundle loaded");
			ensureNotificationPermission().then((permission) => {
				report("notification permission=" + permission);
			});
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en
			}), "dsh-notify-desktop: dictionaries");
			const store = createSettingsStore();
			/** The DSH interface locale id, which the `auto` language choice follows. */
			const activeLocale = () => {
				try {
					return ctx.locale.getSnapshot().active;
				} catch {
					return "en";
				}
			};
			/** The language the plugin's own copy uses right now. */
			const language = () => resolveLanguage(store.getSnapshot().language, activeLocale());
			const t = createTranslator(language);
			const texts = createTextStore();
			const set = (patch) => {
				store.update(patch);
				if (patch.enabled === false || patch.mode === "notify") silenceSounds();
			};
			const sessions = ctx.get("sessions");
			const workspace = ctx.get("uiWorkspace");
			const recent = /* @__PURE__ */ new Map();
			/** Last logged projection shape per session (diagnostics only). */
			const seenShape = /* @__PURE__ */ new Map();
			const observedTurn = /* @__PURE__ */ new Map();
			const knownPending = /* @__PURE__ */ new Map();
			const waits = /* @__PURE__ */ new Map();
			const beforeReset = /* @__PURE__ */ new Map();
			let closedWaits = /* @__PURE__ */ new Map();
			/** Last notify projection seen per session: a stable reference means "unchanged". */
			const lastProjection = /* @__PURE__ */ new Map();
			/** The previous tick's session ids, compared without allocating a Set per publish. */
			let lastTickIds;
			/** Highest question sequence already handled from the host queue. */
			let questionSeq = 0;
			let sentPoll = 0;
			let acceptedPoll = 0;
			/** Reuse a timer (including its reminded flag) without replaying the first toast. */
			const resumeWait = (key, hostStartedAt) => {
				if (waits.has(key)) return true;
				const previous = beforeReset.get(key) ?? closedWaits.get(key);
				if (previous === void 0) return false;
				beforeReset.delete(key);
				closedWaits.delete(key);
				if (previous.requestId.startsWith("q:") && hostStartedAt !== previous.firstSeenAt) return false;
				waits.set(key, previous);
				return true;
			};
			/**
			* The workspace label of a session, for a toast title.
			* @param sessionId - the session to name.
			* @returns the workspace name, the session display title, or an empty string.
			*/
			const sessionLabel = (sessionId) => {
				const row = sessions.list.getSnapshot().byId[sessionId];
				return workspaceName(row?.cwd) || row?.displayTitle || "";
			};
			const activate = (sessionId) => {
				activateSession({
					focusWindow: () => focusWindowRequest(),
					openSession: (id) => workspace?.openSession?.(id)
				}, sessionId);
			};
			/**
			* Compose one situation's popup text: its chosen template, or the built-in
			* one when the choice is `default` or the saved template vanished.
			* @param scenario - the situation being announced.
			* @param parts - the live placeholder values.
			* @param fallbackBody - the line used when the body has no content at all.
			* @returns the title and body to hand to the toast layer.
			*/
			const textFor = (scenario, parts, fallbackBody) => {
				const choice = store.getSnapshot().texts[scenario];
				const template = choice === "default" ? void 0 : templateOf(texts.getSnapshot(), scenario, choice);
				if (choice !== "default" && template === void 0) report("text template missing: " + scenario + " " + choice + " -> default");
				return {
					title: renderTitle(template === void 0 ? DEFAULT_TITLE_TEMPLATE : template.title, parts),
					body: renderBody(template === void 0 ? DEFAULT_BODY_TEMPLATE : template.body, parts, fallbackBody)
				};
			};
			/**
			* The body fallback of one situation's built-in wording: the line shown when
			* a template's `{内容}` has nothing to fill in.
			* @param scenario - the situation.
			* @returns the fallback line.
			*/
			const fallbackBodyOf = (scenario) => {
				switch (scenario) {
					case "completed":
					case "error":
					case "aborted":
					case "blocked":
					case "max-tokens": return t("notify.emptyBody");
					case "approval":
					case "question":
					case "plan-review": return t("notify.pendingBody");
					case "reminder": return fmt(t("notify.reminderBody"), { minutes: String(store.getSnapshot().remindAfterMinutes) });
				}
			};
			/**
			* Move the first template iteration's global title/body pair into the saved
			* text library: one template per enabled situation, selected for it.
			*
			* The pair lived in the settings; its content belongs on disk now. Running
			* this at start-up (after the library has loaded) keeps the migration out of
			* the synchronous settings reader, and leaving `legacyText` in place until it
			* succeeds makes a failed host call retry on the next launch.
			*/
			const migrateLegacyText = async () => {
				const settings = store.getSnapshot();
				const legacy = settings.legacyText;
				if (legacy === null) return;
				const name = t("notify.legacyTextName");
				const nextTexts = { ...settings.texts };
				let migrated = 0;
				for (const scenario of SCENARIO_IDS) {
					if (!scenarioEnabled(settings, scenario)) continue;
					const library = texts.getSnapshot();
					const existing = library[scenario].find((entry) => entry.title === legacy.title && entry.body === legacy.body);
					if (existing !== void 0) {
						if (nextTexts[scenario] === "default") nextTexts[scenario] = existing.id;
						continue;
					}
					if (library[scenario].length >= 3) continue;
					const saved = await texts.save(scenario, {
						name,
						title: legacy.title,
						body: legacy.body
					});
					if (!saved.ok) {
						report("legacy text migration failed: " + scenario + " " + saved.problem);
						return;
					}
					nextTexts[scenario] = saved.template.id;
					migrated += 1;
				}
				store.update({
					texts: nextTexts,
					legacyText: null
				});
				report("legacy text migrated into " + String(migrated) + " situation(s)");
			};
			/**
			* Decide one ask, show its toast, and start tracking its wait.
			*
			* Both sources funnel through here: the projection (approvals and tool-call
			* questions) and the host's question queue (service-level asks such as the
			* plan review). One ask can arrive from both, so the shared key decides which
			* source gets to toast.
			* @param ask - the ask to consider.
			*/
			const notifyAsk = (ask) => {
				const key = waitKey(ask.sessionId, ask.requestId);
				if (resumeWait(key, ask.source === "host queue" ? ask.firstSeenAt : void 0)) return;
				const settings = store.getSnapshot();
				const now = Date.now();
				const focused = isFocused();
				const where = ask.kind + " " + ask.requestId + " (" + ask.source + ")";
				const projected = ask.source === "projection";
				const fallback = ask.kind === "question" && (projected || ask.sessionId === "" || ask.requestId.startsWith("q:"));
				const shared = askKey(ask.summary);
				const twin = (projected ? "host:" : "projection:") + shared;
				if (fallback && recentlyKeyed(recent, twin, now, 5e3)) {
					report("pending " + where + " twin of the other source -> suppressed");
					return;
				}
				const decision = decideNotification({
					settings,
					trigger: {
						kind: "pending",
						pending: ask.kind
					},
					sessionId: ask.sessionId,
					focused,
					dedupeKey: ask.sessionId + ":request:" + ask.requestId,
					now,
					recent
				});
				waits.set(key, {
					key,
					sessionId: ask.sessionId,
					requestId: ask.requestId,
					kind: ask.kind,
					summary: ask.summary,
					firstSeenAt: ask.firstSeenAt,
					reminded: false,
					lastRemindedAt: 0
				});
				const delivery = decision === null ? "suppressed" : isSoundOnly(settings) ? "sound-only" : "toast";
				report("pending " + where + " focused=" + String(focused) + " -> " + delivery);
				if (decision === null) return;
				const scenario = scenarioOfPending(ask.kind);
				const parts = {
					workspace: ask.label,
					status: t(shortScenarioKey(scenario)),
					body: plainSummary(ask.summary)
				};
				if (isSoundOnly(settings)) playSoundOnly(decision.sound);
				else {
					const text = textFor(scenario, parts, fallbackBodyOf(scenario));
					showToast({
						title: text.title,
						body: text.body,
						tag: pendingTag(ask.sessionId, ask.requestId),
						sound: decision.sound,
						onClick: ask.sessionId === "" ? () => {
							focusWindowRequest();
						} : () => {
							activate(ask.sessionId);
						}
					});
				}
				rememberDecision(recent, ask.sessionId + ":request:" + ask.requestId, now);
				if (fallback) rememberDecision(recent, (projected ? "projection:" : "host:") + shared, now, ASK_TWIN_MS);
			};
			/**
			* The host's OS-level answer to "is our window the foreground window?".
			*
			* `document.hasFocus()` alone is not enough: measured twice in six seconds it
			* claimed "unfocused" while the user was looking at the window, and every
			* toast that decision produced was one the user was already staring at. When
			* the document says unfocused the host's answer gets the final say.
			*/
			let hostFocused = false;
			/**
			* When the document last held focus.
			*
			* The document loses focus for reasons that do not mean the user left — the
			* question view and the settings panel are separate views — so a focus the
			* document held moments ago still counts as "the user is here". The cost is a
			* notification raised in the first seconds after the user really does switch
			* away being suppressed, which is the harmless direction.
			*/
			let lastFocusAt = 0;
			/** How long a document focus keeps counting after the document lost it. */
			const FOCUS_GRACE_MS = 5e3;
			/** Whether the user is plausibly looking at the app right now. */
			const isFocused = () => typeof document !== "undefined" && document.hasFocus() || hostFocused || Date.now() - lastFocusAt < FOCUS_GRACE_MS;
			/**
			* Ask the host for the OS-level answer and remember it.
			* @param fresh - bypass the host's cache (the window just lost focus).
			*/
			const refreshHostFocus = (fresh = false) => {
				appWindowFocused(fresh).then((focused) => {
					hostFocused = focused;
				}, () => void 0);
			};
			/**
			* The name a notification shows for one session.
			*
			* The workspace (recognisable) rather than the session's DSH-generated
			* one-word title. Computed only when a toast is actually composed.
			* @param summary - the session row.
			* @returns the display name, or '' when the row carries none.
			*/
			const toastNameOf = (summary) => workspaceName(summary.cwd) || summary.displayTitle || summary.title || "";
			const tick = () => {
				const state = sessions.list.getSnapshot();
				const settings = store.getSnapshot();
				const now = Date.now();
				const focused = isFocused();
				for (const id of state.ids) {
					const summary = state.byId[id];
					if (summary === void 0) continue;
					const projection = summary.projectionValues?.[NOTIFY_PROJECTION_KEY];
					if (lastProjection.has(id) && lastProjection.get(id) === projection) continue;
					lastProjection.set(id, projection);
					const shape = projection === void 0 ? "absent" : projection.turn + "/" + projection.reason + "/pending:" + String(projection.pending.length);
					if (projection !== void 0 && seenShape.get(id) !== shape) {
						seenShape.set(id, shape);
						const ownList = projection.pending.map((entry) => entry.kind + ":" + entry.requestId).join("|");
						report("scan " + id.slice(0, 12) + " projection=" + shape + " own=[" + ownList + "] focused=" + String(focused));
					}
					const advanced = turnAdvance(observedTurn.get(id), projection);
					observedTurn.set(id, advanced.nextTurn);
					const turnIsFresh = projection !== void 0 && isFresh(projection.updatedAt, now);
					if (advanced.fresh && projection !== void 0 && !turnIsFresh) report("turn " + String(projection.turn) + " reason=" + String(projection.reason) + " stale (" + String(Math.max(0, Math.round((now - projection.updatedAt) / 1e3))) + "s old) -> suppressed");
					if (advanced.fresh && projection !== void 0 && turnIsFresh) {
						const reason = asReason(projection.reason);
						const dedupeKey = id + ":turn:" + String(projection.turn);
						const decision = reason === void 0 ? null : decideNotification({
							settings,
							trigger: {
								kind: "turn",
								reason,
								mnemonIdleReview: projection.mnemonIdleReview === true,
								subagent: summary.origin === "subagent"
							},
							sessionId: id,
							focused,
							dedupeKey,
							now,
							recent
						});
						const delivery = decision === null ? "suppressed" : isSoundOnly(settings) ? "sound-only" : "toast";
						report("turn " + String(projection.turn) + " reason=" + String(reason) + " focused=" + String(focused) + " -> " + delivery);
						if (decision !== null && reason !== void 0) {
							const scenario = scenarioOfReason(reason);
							const parts = {
								workspace: toastNameOf(summary),
								status: t(shortScenarioKey(scenario)),
								body: plainSummary(projection.body)
							};
							if (isSoundOnly(settings)) playSoundOnly(decision.sound);
							else {
								const text = textFor(scenario, parts, fallbackBodyOf(scenario));
								showToast({
									title: text.title,
									body: text.body,
									tag: notificationTag(id, projection.turn),
									sound: decision.sound,
									onClick: () => {
										activate(id);
									}
								});
							}
							rememberDecision(recent, dedupeKey, now);
						}
					}
					const pending = projection?.pending ?? [];
					const previous = knownPending.get(id);
					if (previous === void 0) {
						const seeded = /* @__PURE__ */ new Set();
						for (const entry of pending) {
							seeded.add(entry.requestId);
							const key = waitKey(id, entry.requestId);
							if (resumeWait(key)) continue;
							waits.set(key, {
								key,
								sessionId: id,
								requestId: entry.requestId,
								kind: entry.kind,
								summary: entry.summary,
								firstSeenAt: now,
								reminded: false,
								lastRemindedAt: 0
							});
						}
						knownPending.set(id, seeded);
						continue;
					}
					const askIsFresh = projection !== void 0 && isFresh(projection.updatedAt, now);
					const arrivals = newPending(previous, pending);
					for (const entry of arrivals) previous.add(entry.requestId);
					for (const entry of arrivals) {
						if (!askIsFresh) {
							if (resumeWait(waitKey(id, entry.requestId))) continue;
							report("pending " + entry.kind + " " + entry.requestId + " (projection) stale -> suppressed");
							continue;
						}
						notifyAsk({
							sessionId: id,
							requestId: entry.requestId,
							kind: entry.kind,
							summary: entry.summary,
							firstSeenAt: now,
							source: "projection",
							label: toastNameOf(summary)
						});
					}
					if (previous.size !== pending.length) {
						const live = /* @__PURE__ */ new Set();
						for (const entry of pending) live.add(entry.requestId);
						for (const requestId of previous) {
							if (live.has(requestId)) continue;
							previous.delete(requestId);
							waits.delete(waitKey(id, requestId));
						}
					}
					knownPending.set(id, previous);
				}
				const ids = state.ids;
				let idsChanged = lastTickIds === void 0 || lastTickIds.length !== ids.length;
				if (!idsChanged) {
					for (let index = 0; index < ids.length; index += 1) if (lastTickIds?.[index] !== ids[index]) {
						idsChanged = true;
						break;
					}
				}
				if (idsChanged) {
					lastTickIds = ids;
					const liveSessions = new Set(ids);
					for (const id of [...observedTurn.keys()]) if (!liveSessions.has(id)) observedTurn.delete(id);
					for (const id of [...knownPending.keys()]) if (!liveSessions.has(id)) knownPending.delete(id);
					for (const id of [...seenShape.keys()]) if (!liveSessions.has(id)) seenShape.delete(id);
					for (const id of [...lastProjection.keys()]) if (!liveSessions.has(id)) lastProjection.delete(id);
					for (const entry of [...waits.values()]) if (entry.sessionId !== "" && !liveSessions.has(entry.sessionId)) waits.delete(entry.key);
				}
			};
			/**
			* Poll the host's question queue and notify for every new open question.
			*
			* This is the only source for service-level asks: a plan review
			* never reaches a projection, and a global client plugin
			* cannot subscribe to the agent-scoped waterfall that carries it (measured),
			* so the host observes and the client decides.
			*/
			const pollQuestions = () => {
				if (typeof document === "undefined" || !document.hasFocus()) refreshHostFocus();
				else {
					hostFocused = false;
					lastFocusAt = Date.now();
				}
				const fetchImpl = globalThis.fetch;
				if (fetchImpl === void 0) return;
				const poll = ++sentPoll;
				fetchImpl(QUESTIONS_ROUTE, { headers: { [FOCUS_HEADER]: "1" } }).then((response) => response.ok ? response.json() : void 0).then((payload) => {
					if (poll <= acceptedPoll) return;
					const items = payload?.items;
					if (!Array.isArray(items)) return;
					acceptedPoll = poll;
					const closed = /* @__PURE__ */ new Map();
					for (const raw of items) {
						const item = raw;
						const seq = typeof item.seq === "number" ? item.seq : 0;
						const key = typeof item.key === "string" ? item.key : "";
						const sessionId = typeof item.sessionId === "string" ? item.sessionId : "";
						if (seq === 0 || key === "") continue;
						const waitId = waitKey(sessionId, key);
						if (item.open !== true) {
							if (!knownPending.get(sessionId)?.has(key)) {
								const wait = waits.get(waitId) ?? closedWaits.get(waitId);
								if (wait !== void 0 && !key.startsWith("q:")) closed.set(waitId, wait);
								waits.delete(waitId);
							}
							continue;
						}
						if (seq <= questionSeq) continue;
						questionSeq = seq;
						notifyAsk({
							sessionId,
							requestId: key,
							kind: questionKind(item.kind),
							summary: typeof item.summary === "string" ? item.summary : "",
							firstSeenAt: typeof item.at === "number" ? item.at : Date.now(),
							source: "host queue",
							label: sessionLabel(sessionId)
						});
					}
					closedWaits = closed;
					for (const [key, wait] of beforeReset) if (wait.requestId.startsWith("q:")) beforeReset.delete(key);
				}).catch(() => void 0);
			};
			const remind = () => {
				const settings = store.getSnapshot();
				const now = Date.now();
				const focused = isFocused();
				const minutes = String(settings.remindAfterMinutes);
				for (const due of dueReminders([...waits.values()], settings, now)) {
					const wait = waits.get(due.key);
					if (wait === void 0) continue;
					if (wait.reminded && settings.reminderMode !== "repeat") continue;
					waits.set(due.key, {
						...wait,
						reminded: true,
						lastRemindedAt: now
					});
					if (focused) continue;
					const parts = {
						workspace: sessionLabel(due.sessionId),
						status: t(shortScenarioKey("reminder")),
						body: plainSummary(wait.summary),
						minutes
					};
					const sound = scenarioSound(settings, "reminder");
					if (isSoundOnly(settings)) {
						playSoundOnly(sound);
						continue;
					}
					const text = textFor("reminder", parts, fallbackBodyOf("reminder"));
					const sticky = settings.reminderMode === "sticky" && !wait.reminded;
					showToast({
						title: text.title,
						body: text.body,
						tag: reminderTag(due.sessionId, due.requestId) + (sticky ? "-s" : ""),
						sound,
						sticky,
						...sticky ? { dismissLabel: t("notify.dismiss") } : {},
						onClick: () => {
							activate(due.sessionId);
						}
					});
				}
			};
			/** The test toast: fixed copy, fixed default sound, immune to every setting below the master switch. */
			const sendTest = () => {
				previewToast({
					title: t("notify.testTitle"),
					body: t("notify.testBody"),
					tag: "dsh-notify-test-" + String(Date.now()),
					sound: "system:default",
					onClick: () => {
						focusWindowRequest();
					}
				});
			};
			/**
			* The placeholder values one preview renders with: a real workspace name when
			* there is one, and obvious sample text for everything else.
			* @param scenario - the situation being previewed.
			* @returns the values the chosen text is filled with.
			*/
			const previewParts = (scenario) => {
				const ids = sessions.list.getSnapshot().ids;
				const first = ids.length > 0 ? ids[0] : void 0;
				const label = first === void 0 ? "" : sessionLabel(first);
				const parts = {
					workspace: label === "" ? t("notify.previewWorkspace") : label,
					status: t(shortScenarioKey(scenario)),
					body: t("notify.previewSampleBody")
				};
				return scenario === "reminder" ? {
					...parts,
					minutes: String(store.getSnapshot().remindAfterMinutes)
				} : parts;
			};
			/**
			* Audition one situation the way a real notification in the current mode
			* would deliver it: its chosen text and sound, toast + sound, muted toast, or
			* the sound alone.
			* @param scenario - the situation whose settings to show.
			*/
			const previewScenario = (scenario) => {
				const settings = store.getSnapshot();
				const sound = scenarioSound(settings, scenario);
				if (isSoundOnly(settings)) {
					report("preview sound-only: " + scenario + " sound=" + sound);
					playSoundOnly(sound);
					return;
				}
				const parts = previewParts(scenario);
				const text = textFor(scenario, parts, fallbackBodyOf(scenario));
				report("preview " + scenario + " mode=" + settings.mode + " sound=" + sound);
				previewToast({
					title: text.title,
					body: text.body,
					tag: "dsh-notify-preview-" + scenario + "-" + String(Date.now()),
					sound,
					onClick: () => {
						focusWindowRequest();
					}
				});
			};
			ctx.effect(() => {
				const onFocus = () => {
					lastFocusAt = Date.now();
					hostFocused = false;
					silenceSounds().then(() => void 0, () => {
						report("silence request failed");
					});
				};
				const onBlur = () => {
					refreshHostFocus(true);
				};
				window.addEventListener("focus", onFocus);
				window.addEventListener("blur", onBlur);
				return () => {
					window.removeEventListener("focus", onFocus);
					window.removeEventListener("blur", onBlur);
				};
			});
			texts.load().then(() => migrateLegacyText(), () => void 0);
			ctx.effect(() => {
				const reseed = () => {
					if (knownPending.size > 0) {
						for (const [key, wait] of beforeReset) if (!wait.requestId.startsWith("q:")) beforeReset.delete(key);
					}
					for (const [key, wait] of waits) beforeReset.set(key, wait);
					waits.clear();
					observedTurn.clear();
					knownPending.clear();
					acceptedPoll = sentPoll;
					questionSeq = 0;
					closedWaits.clear();
					lastProjection.clear();
				};
				const offReset = ctx.on("connection/reset", reseed);
				tick();
				const off = sessions.list.subscribe(tick);
				return () => {
					off();
					offReset();
				};
			}, "dsh-notify-desktop: session watcher");
			ctx.effect(() => {
				const timer = setInterval(remind, REMINDER_TICK_MS);
				return () => {
					clearInterval(timer);
				};
			}, "dsh-notify-desktop: reminder timer");
			ctx.effect(() => {
				const timer = setInterval(pollQuestions, QUESTION_POLL_MS);
				return () => {
					clearInterval(timer);
					acceptedPoll = sentPoll;
				};
			}, "dsh-notify-desktop: question poll");
			ctx.slots.inject("settings.section.icon", () => ctx.slots.register({
				name: "settings.section.icon",
				id: "notify"
			}, NotifySectionIcon));
			ctx.slots.inject("settings.section", () => {
				const register = () => ctx.slots.register({
					name: "settings.section",
					id: "notify",
					order: 60,
					label: () => t("nav"),
					locale: NS,
					inject: () => ({
						store,
						set,
						sendTest,
						previewScenario,
						texts,
						pickFile: pickSoundFile,
						loadLibrary: soundLibrary,
						importSound,
						deleteSound,
						renameSound,
						cacheInfo: soundCacheInfo,
						clearCache: clearSoundCache,
						tr: t,
						language,
						setLanguage: (value) => {
							set({ language: value });
						},
						subscribeLanguage: (listener) => {
							const offStore = store.subscribe(listener);
							const offLocale = ctx.locale.subscribe(listener);
							return () => {
								offStore();
								offLocale();
							};
						}
					})
				}, NotifySettingsSection);
				let dispose = register();
				let current = language();
				/** Re-register only when the resolved language really changed. */
				const refresh = () => {
					const next = language();
					if (next === current) return;
					current = next;
					dispose();
					dispose = register();
				};
				const offStore = store.subscribe(refresh);
				const offLocale = ctx.locale.subscribe(refresh);
				return () => {
					offStore();
					offLocale();
					dispose();
				};
			});
		}
		//#endregion
		exports.QUESTION_POLL_MS = QUESTION_POLL_MS;
		exports.REMINDER_TICK_MS = REMINDER_TICK_MS;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map