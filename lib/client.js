window.__ModuleLoader__.load({
	id: "dsh-notify-desktop",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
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
		//#region src/client/scenario-config.ts
		const SCENARIOS = {
			completed: {
				group: "turn",
				field: "notifyCompleted",
				title: "notify.shortCompleted",
				label: "settings.scenario.completed",
				example: "settings.scenario.completedExample"
			},
			error: {
				group: "turn",
				field: "notifyError",
				title: "notify.shortError",
				label: "settings.scenario.error",
				example: "settings.scenario.errorExample"
			},
			aborted: {
				group: "turn",
				field: "notifyAborted",
				title: "notify.shortAborted",
				label: "settings.scenario.aborted",
				example: "settings.scenario.abortedExample"
			},
			blocked: {
				group: "turn",
				field: "notifyBlocked",
				title: "notify.shortBlocked",
				label: "settings.scenario.blocked",
				example: "settings.scenario.blockedExample"
			},
			"max-tokens": {
				group: "turn",
				field: "notifyMaxTokens",
				title: "notify.shortMaxTokens",
				label: "settings.scenario.maxTokens",
				example: "settings.scenario.maxTokensExample"
			},
			approval: {
				group: "pending",
				field: "notifyApproval",
				title: "notify.shortApproval",
				label: "settings.scenario.approval",
				example: "settings.scenario.approvalExample"
			},
			question: {
				group: "pending",
				field: "notifyQuestion",
				title: "notify.shortQuestion",
				label: "settings.scenario.question",
				example: "settings.scenario.questionExample"
			},
			"plan-review": {
				group: "pending",
				field: "notifyPlanReview",
				title: "notify.shortPlanReview",
				label: "settings.scenario.planReview",
				example: "settings.scenario.planReviewExample"
			},
			reminder: {
				group: "reminder",
				title: "notify.shortReminder",
				label: "settings.scenario.reminder"
			}
		};
		const OUTCOMES = SCENARIO_IDS.filter((id) => SCENARIOS[id].group === "turn");
		const PENDING = SCENARIO_IDS.filter((id) => SCENARIOS[id].group === "pending");
		function fallbackBody(scenario, t, minutes) {
			switch (SCENARIOS[scenario].group) {
				case "turn": return t("notify.emptyBody");
				case "pending": return t("notify.pendingBody");
				case "reminder": return t("notify.reminderBody", { minutes: String(minutes) });
			}
		}
		//#endregion
		//#region src/client/decision.ts
		/** The de-duplication window: two identical signals inside it collapse into one. */
		const DEDUPE_MS = 3e3;
		/** Map a raw projection reason to a notifiable reason, or undefined when unknown. */
		function asReason(reason) {
			return OUTCOMES.find((id) => id === reason);
		}
		/** A reminder still respects the original waiting situation's switch. */
		function pendingEnabled(settings, kind) {
			return settings[SCENARIOS[kind].field];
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
			if (scenario === "reminder") return PENDING.some((kind) => pendingEnabled(settings, kind));
			return settings[SCENARIOS[scenario].field];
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
		* Whether this trigger from a subagent-origin session must stay silent.
		*
		* `all` never mutes; `silent` mutes every trigger (turn ends, approvals,
		* questions — and the caller also drops the reminder for that session);
		* `quiet` mutes only the finished turn, which is the burst this exists for.
		* @param settings - the live settings.
		* @param trigger - what raised the signal.
		* @returns true when the signal must not become a toast.
		*/
		function subagentMuted(settings, trigger) {
			if (settings.subagentMode === "all") return false;
			if (settings.subagentMode === "silent") return true;
			return trigger.kind === "turn";
		}
		/** Use main-view membership even in the background. Legacy never muted only that row. */
		function sessionInScope(mode, isCurrent, focused) {
			switch (mode) {
				case "always": return true;
				case "none": return false;
				case "current": return isCurrent;
				case "never": return !isCurrent;
				case "background": return !(isCurrent && focused);
			}
		}
		/**
		* Decide whether one signal becomes a toast.
		* @param input - the settings, trigger, view state, clock, and dedupe memory.
		* @returns the decision, or null when this signal must stay silent.
		*/
		function decideNotification(input) {
			const { settings, trigger } = input;
			if (!settings.enabled) return null;
			const scenario = trigger.kind === "turn" ? trigger.reason : trigger.pending;
			if (!scenarioEnabled(settings, scenario)) return null;
			if (input.sessionExempt !== true) {
				if (input.sessionOrigin === "subagent" && subagentMuted(settings, trigger)) return null;
				const viewed = input.viewedSessionIds?.has(input.sessionId) === true;
				if (!sessionInScope(settings.viewedSessionMode, viewed, input.focused)) return null;
			}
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
			"settings.feedback": "问题反馈",
			"settings.scope.none": "全都不提醒",
			"settings.scope.noneDesc": "所有会话都不提醒，临时豁免的除外。想全部静音，关掉上面的「启用通知」。",
			"settings.scope.current": "仅提醒当前打开的会话",
			"settings.scope.currentDesc": "只提醒当前打开的这一条，切到后台或最小化也照常提醒。临时豁免的除外。",
			"settings.scope.legacy": "当前生效的是旧版留下的设置。请从这四条新规则里选一条，让新版设置生效。",
			"settings.exemptions.follow": "跟随全局设置",
			"settings.exemptions.include": "同时豁免该会话派出的子代理",
			"settings.exemptions.childrenTitle": "子代理",
			"settings.exemptions.includeOff": "未勾选时，子代理仍按各自设置提醒。",
			"settings.exemptions.depth": "同时豁免多级子代理",
			"settings.exemptions.direct": "仅豁免该会话直接派出的子代理。",
			"settings.exemptions.all": "同时豁免子代理继续派出的下级子代理。",
			"settings.exemptions.inherit": "上述子代理沿用此处设定的通知形式；另有单独豁免的子代理除外。仅父会话完成一轮时扣减 1 轮。",
			"settings.cards.collapse": "收起",
			"settings.cards.expand": "展开",
			"settings.cards.parallel": "并排查看",
			"settings.cards.stack": "上下排列",
			"settings.cards.count": "已选 {count} / 8",
			"settings.language.label": "界面语言",
			"settings.language.auto": "自动",
			"settings.language.autoHint": "跟随 DSH 的语言设置",
			"settings.language.zh": "中文",
			"settings.language.en": "English",
			"settings.subtitle": "会话跑完、出错或停下来等你确认时，按你选的方式提醒。点弹窗可以唤起 DSH。",
			"settings.enabled": "启用通知",
			"settings.enabledDesc": "总开关；关闭后不再弹任何通知，也不响音效。关闭时通知形式、各情况的音效与文本选择、预览和下面的通知情况都会变灰（已选内容保留），只有自定义音效和自定义文本仍可编辑。",
			"settings.test.button": "发送测试通知",
			"settings.test.sending": "发送中…",
			"settings.test.desc": "固定使用默认音效（Windows 通知）并弹窗，不受通知形式和下面任何设置影响；用于检测配置是否正常。",
			"settings.mode.label": "通知形式",
			"settings.mode.desc": "默认用于所有会话。临时豁免的会话可以单独选。",
			"settings.mode.both": "弹窗 + 提示音",
			"settings.mode.notify": "仅弹窗",
			"settings.mode.sound": "仅提示音",
			"settings.customize.title": "通知自定义",
			"settings.customize.desc": "给每个已勾选的情况分别挑选音效和弹窗文本；点「预览效果」马上看/听；右键音效选择框可调节音量。没勾的情况不会出现在这里，如果想新增情况，请在上面的「选择接收以下哪种情况的通知」里勾选。",
			"settings.scenario.sound": "音效",
			"settings.scenario.text": "文本",
			"settings.scenario.preview": "预览效果",
			"settings.volume.title": "音量",
			"settings.volume.hint": "选择音效；右键调节音量（当前 {percent}%）",
			"settings.volume.baseline": "50% 为默认",
			"settings.volume.reset": "重置",
			"settings.scenario.completed": "正常完成",
			"settings.scenario.error": "出错",
			"settings.scenario.aborted": "被中止",
			"settings.scenario.blocked": "被阻塞",
			"settings.scenario.maxTokens": "达到 Token 上限",
			"settings.scenario.approval": "等待审批",
			"settings.scenario.question": "等待回答",
			"settings.scenario.planReview": "等待计划评审",
			"settings.scenario.reminder": "超时催办",
			"settings.scenario.completedExample": "这一轮回复写完了。",
			"settings.scenario.errorExample": "模型或工具报错，这一轮没跑完。",
			"settings.scenario.abortedExample": "你点了停止，或这一轮被中断。",
			"settings.scenario.blockedExample": "这一轮卡住，没能继续。",
			"settings.scenario.maxTokensExample": "上下文太长，这一轮被截断。",
			"settings.scenario.approvalExample": "要执行命令或改文件，先等你允许。",
			"settings.scenario.questionExample": "有问题要你选一个或填一段。",
			"settings.scenario.planReviewExample": "计划模式下等你批准计划。",
			"settings.remind.prefix": "等待超过",
			"settings.remind.suffix": "分钟仍未处理时提醒一次。",
			"settings.remind.every": "之后每隔",
			"settings.remind.everySuffix": "分钟再提醒一次，直到你处理。",
			"settings.remind.modeLabel": "催办方式",
			"settings.remind.mode.once": "只提醒一次",
			"settings.remind.mode.onceDesc": "超过设定时间补一条普通通知。",
			"settings.remind.mode.repeat": "反复提醒",
			"settings.remind.mode.repeatDesc": "按间隔重复发通知，直到你处理为止。",
			"settings.remind.mode.sticky": "常驻提醒",
			"settings.remind.mode.stickyDesc": "补一条会一直留在屏幕上、直到你点关闭的通知；音效只响一次。",
			"notify.dismiss": "知道了",
			"settings.text.default": "默认文本",
			"settings.text.custom": "自定义",
			"settings.text.empty": "这个情况还没有自定义文本",
			"settings.text.missing": "这套文本已被删除，暂用默认文本",
			"settings.text.pickerLabel": "选择弹窗文本",
			"settings.soundLibrary.title": "自定义音效",
			"settings.soundLibrary.hint": "音效来自内置列表，或「自定义音效」里导入的文件；删除某个文件时，用到它的情况会自动改为默认音效。",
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
			"settings.soundLibrary.desc": "点「添加音效…」选一个音频文件，插件会复制一份到 {path} 作为音效本体，之后原文件移动或删除都不影响。支持 .wav / .mp3 / .m4a / .aac / .wma / .flac / .ogg / .opus。",
			"settings.soundLibrary.ffmpegMissing": "本机未安装 ffmpeg，mp3 / m4a / aac / wma / flac / ogg / opus 格式的音效不会播放（.wav 不受影响）。",
			"settings.soundLibrary.ffmpegInstall": "安装后返回本页即可生效：在 PowerShell 执行 winget install Gyan.FFmpeg",
			"settings.soundLibrary.ffmpegPreview": "该音效不是 .wav 格式，需要 ffmpeg 才能播放；本机未安装。",
			"settings.sounds.groupWindows": "Windows 音效",
			"settings.sounds.groupAuthor": "作者音效",
			"settings.sounds.groupCustom": "自定义音效",
			"settings.sounds.authorEmpty": "作者音效：暂无（放在插件 sounds/ 文件夹里）",
			"settings.sounds.author.completed": "任务正常结束",
			"settings.sounds.author.error": "任务出错",
			"settings.sounds.author.attention": "需要你处理",
			"settings.sounds.author.reminder": "超时催办",
			"settings.sounds.customEmpty": "还没有自定义音效，展开下方的 自定义音效 以添加音效",
			"settings.sounds.pickerLabel": "选择音效",
			"settings.cache.title": "缓存管理",
			"settings.cache.description": "在这里管理通知音效产生的缓存",
			"settings.cache.label": "音量缓存",
			"settings.cache.hint": "播放时保存调过音量的音效副本，静音（0%）和默认音量（50%）除外。",
			"settings.cache.transcode": "转换缓存",
			"settings.cache.transcodeDesc": "此处用于管理自定义音效产生的缓存。非 WAV 音效首次播放时会转成 WAV。清理不影响原音效，需要时会重新转换。",
			"settings.cache.unavailable": "暂时无法读取",
			"settings.cache.empty": "暂无缓存",
			"settings.cache.inUse": "占用 {size}（{files} 个文件）",
			"settings.cache.clearing": "清理中…",
			"settings.cache.emptyResult": "缓存已是空的",
			"settings.cache.clear": "清理缓存",
			"settings.cache.cleared": "已清理 {files} 个缓存文件，释放 {size}",
			"settings.cache.failed": "清理失败：宿主没有响应",
			"settings.cache.desc": "清理不影响原音效，下次播放时会重新生成副本。",
			"settings.textLibrary.title": "自定义文本",
			"settings.textLibrary.desc": "每个情况最多保存 3 套自定义标题和正文。编辑时点占位符，会插入到光标所在的标题或正文；不合适的占位符会先请你确认。",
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
			"settings.textEditor.placeholders": "可用占位符（点一下插入到光标所在处）：",
			"settings.textEditor.insertTarget": "将插入到：{field}",
			"settings.textEditor.placeholderType": "子代理会话时显示「子代理 · 」，普通会话为空",
			"settings.textEditor.placeholderSession": "会话名，用来区分是哪个任务",
			"settings.textEditor.placeholderWorkspace": "会话所在的工作目录名，用来区分是哪个项目",
			"settings.textEditor.placeholderStatus": "这条通知表示什么：任务完成 / 待审批 / 仍未处理…",
			"settings.textEditor.placeholderBody": "这一轮回复的摘要；等待类通知是提问或审批的摘要",
			"settings.textEditor.placeholderMinutes": "已经等待的分钟数，只有「超时催办」会出现",
			"settings.textEditor.insertLimit": "已达到字数上限，无法插入这个占位符",
			"settings.textEditor.confirmInsertLabel": "插入确认",
			"settings.textEditor.confirmMinutes": "「{token}」只在「超时催办」里有值，当前情况「{scenario}」里会显示为空。仍要插入到「{field}」吗？",
			"settings.textEditor.confirmContentInTitle": "「{token}」通常是一整段摘要，标题最多显示 50 个半角字符，插入后会被截断。仍要插入到标题吗？",
			"settings.textEditor.insertAnyway": "仍然插入",
			"settings.textEditor.preview": "预览：",
			"settings.textEditor.save": "保存",
			"settings.textEditor.cancel": "取消",
			"settings.textEditor.nameRequired": "名称不能为空（最多 24 字）",
			"settings.textEditor.titleRequired": "标题不能为空（最多 120 字）",
			"settings.textEditor.bodyRequired": "正文不能为空（最多 300 字）",
			"settings.situations.title": "选择接收以下哪种情况的通知",
			"settings.situations.desc": "勾选后，只有这些情况会提醒你；没勾的既不弹窗也不出声。勾选会让下面的「通知自定义」出现对应的设置行。",
			"settings.situations.turnTitle": "会话结束",
			"settings.situations.turnDesc": "DSH 跑完一轮，或者没能跑完。",
			"settings.situations.subagentTitle": "子代理会话",
			"settings.situations.subagentDesc": "子代理同时受上方会话范围与下方勾选的通知情况等多项设置的约束。",
			"settings.situations.subagentSilent": "完全不提醒",
			"settings.situations.subagentSilentDesc": "子代理跑完或等你确认时，都不提醒，也不催办。",
			"settings.situations.subagentQuiet": "结束时静音，等你时提醒（默认）",
			"settings.situations.subagentQuietDesc": "跑完不提醒；需要你确认时照常提醒。",
			"settings.situations.subagentAll": "和主会话一样提醒",
			"settings.situations.subagentAllDesc": "跑完和需要你确认时都提醒。",
			"settings.situations.pendingTitle": "等待你确认",
			"settings.situations.pendingDesc": "DSH 停下来等你审批、回答或评审计划。",
			"settings.scope.title": "哪些会话可以通知你",
			"settings.scope.viewedTitle": "选择接收哪些会话的提醒",
			"settings.scope.viewedDesc": "DSH 在前台时，你当前打开的那条会话就是「正在查看」；切到别的应用或最小化，就算在后台。",
			"settings.scope.viewedBackground": "正在查看的不提醒，其余提醒",
			"settings.scope.viewedBackgroundDesc": "默认。你看着它时不提醒；切到别的应用或最小化后，照常提醒。",
			"settings.scope.viewedAlways": "全都提醒",
			"settings.scope.viewedAlwaysDesc": "连正在看的那条也提醒。子代理仍按下面的设置提醒。",
			"settings.scope.exemptTitle": "临时豁免会话",
			"settings.scope.exemptDesc": "豁免后，这些会话不受上面的会话范围和子代理设置限制。每跑完一轮扣 1 轮，不管这一轮有没有发提醒；等待确认和催办不扣轮数。扣完自动恢复。总开关和通知情况开关仍然对其生效。",
			"settings.exemptions.empty": "还没有临时豁免的会话",
			"settings.exemptions.add": "添加会话…",
			"settings.exemptions.pickerTitle": "选择要豁免的会话",
			"settings.exemptions.pickerHint": "选中的会话在设定轮数内，不受上面的会话范围和子代理设置限制；扣完自动恢复。",
			"settings.exemptions.search": "搜索会话、工作区或子代理",
			"settings.exemptions.searchEmpty": "没有匹配的会话",
			"settings.exemptions.ungrouped": "未分组",
			"settings.exemptions.workspaces": "按工作区选择",
			"settings.exemptions.workspacesEmpty": "还没有工作区",
			"settings.exemptions.sessionsEmpty": "这里没有会话",
			"settings.exemptions.subagentOf": "子代理 · {parent}",
			"settings.exemptions.remaining": "剩余 {rounds} 轮",
			"settings.exemptions.remove": "取消豁免",
			"settings.exemptions.removeLabel": "取消 {title} 的豁免",
			"settings.exemptions.roundsLabel": "豁免轮数",
			"settings.exemptions.roundsUnit": "每跑完一轮扣 1 轮，不管有没有发提醒",
			"settings.exemptions.showMore": "显示更多（还剩 {count} 个）",
			"settings.exemptions.unknown": "当前不可选（可能已归档或不存在）",
			"settings.exemptions.already": "已豁免 · 剩 {rounds} 轮",
			"settings.exemptions.fromParent": "父会话：{parent}",
			"settings.exemptions.close": "关闭",
			"settings.exemptions.ungroupedCount": "{count} 个会话",
			"settings.exemptions.workspaceCount": "{count} 个工作区",
			"settings.exemptions.sessionCount": "{count} 个会话",
			"settings.exemptions.searchCount": "找到 {count} 个会话",
			"settings.exemptions.parentBadge": "父会话",
			"settings.exemptions.subagentBadge": "子代理",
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
			"notify.subagentPrefix": "子代理 · ",
			"notify.previewSession": "示例会话",
			"notify.previewWorkspace": "示例工作区",
			"notify.previewSampleBody": "这是示例内容；真实通知会显示这一轮的回复摘要。"
		};
		/** English dictionary, keyed exactly like {@link zh}. */
		const en = {
			nav: "Notifications",
			"settings.title": "Desktop notifications",
			"settings.feedback": "Report an issue",
			"settings.scope.none": "No sessions",
			"settings.scope.noneDesc": "No session notifies you except temporarily exempt ones. To silence everything, turn off notifications above.",
			"settings.scope.current": "Only the open session",
			"settings.scope.currentDesc": "Only the session you have open notifies you, even when DSH is in the background. Temporarily exempt sessions are not affected.",
			"settings.scope.legacy": "The previous version’s setting is still in effect. Pick one of the four new rules above to apply the new setting.",
			"settings.exemptions.follow": "Use global setting",
			"settings.exemptions.include": "Also exempt the subagents delegated by this session",
			"settings.exemptions.childrenTitle": "Subagents",
			"settings.exemptions.includeOff": "Unchecked: subagents keep their own settings.",
			"settings.exemptions.depth": "Also exempt multi-level subagents",
			"settings.exemptions.direct": "Only the subagents delegated directly by this session.",
			"settings.exemptions.all": "Also exempt subagents delegated further by these subagents.",
			"settings.exemptions.inherit": "The above subagents use the notification mode set here, unless they have their own exemption. A round is deducted only when the parent session completes a turn.",
			"settings.cards.collapse": "Collapse",
			"settings.cards.expand": "Expand",
			"settings.cards.parallel": "Side by side",
			"settings.cards.stack": "Stack vertically",
			"settings.cards.count": "{count} / 8 selected",
			"settings.language.label": "Interface language",
			"settings.language.auto": "Auto",
			"settings.language.autoHint": "Follow the DSH language setting",
			"settings.language.zh": "中文",
			"settings.language.en": "English",
			"settings.subtitle": "Get alerts when a session finishes, fails or needs your input. Click a toast to bring DSH to the front.",
			"settings.enabled": "Enable notifications",
			"settings.enabledDesc": "Master switch; turning it off stops every toast and sound. Every delivery control greys out (the chosen values stay): the mode, each situation's sound and text, the previews and the situations below. Only the custom sounds and the custom texts remain editable.",
			"settings.test.button": "Send a test notification",
			"settings.test.sending": "Sending…",
			"settings.test.desc": "Always the default Windows notification sound plus a toast, unaffected by the delivery mode and every setting below; use it to check that the configuration works.",
			"settings.mode.label": "Delivery mode",
			"settings.mode.desc": "Applies to all sessions by default. Temporarily exempt sessions can use a different mode.",
			"settings.mode.both": "Toast + sound",
			"settings.mode.notify": "Toast only",
			"settings.mode.sound": "Sound only",
			"settings.customize.title": "Notification setup",
			"settings.customize.desc": "Pick a sound and a popup text for each situation you enabled; Preview shows and plays it right away. Right-click a sound picker to adjust its volume. Disabled situations do not appear here; to add one, tick it in the situations card above.",
			"settings.scenario.sound": "Sound",
			"settings.scenario.text": "Text",
			"settings.scenario.preview": "Preview",
			"settings.volume.title": "Volume",
			"settings.volume.hint": "Choose a sound; right-click to adjust its volume (now {percent}%)",
			"settings.volume.baseline": "Default is 50%",
			"settings.volume.reset": "Reset",
			"settings.scenario.completed": "Completed",
			"settings.scenario.error": "Error",
			"settings.scenario.aborted": "Aborted",
			"settings.scenario.blocked": "Blocked",
			"settings.scenario.maxTokens": "Token limit reached",
			"settings.scenario.approval": "Waiting for approval",
			"settings.scenario.question": "Waiting for an answer",
			"settings.scenario.planReview": "Waiting for a plan review",
			"settings.scenario.reminder": "Still-waiting reminder",
			"settings.scenario.completedExample": "This turn's reply was written.",
			"settings.scenario.errorExample": "The model or a tool failed; the turn did not finish.",
			"settings.scenario.abortedExample": "You pressed stop, or the turn was interrupted.",
			"settings.scenario.blockedExample": "The turn got stuck and could not continue.",
			"settings.scenario.maxTokensExample": "The context grew too long and the turn was cut off.",
			"settings.scenario.approvalExample": "It wants to run a command or edit a file and needs your permission.",
			"settings.scenario.questionExample": "It has a question you need to pick or type an answer for.",
			"settings.scenario.planReviewExample": "Plan mode is waiting for you to approve the plan.",
			"settings.remind.prefix": "Remind me after",
			"settings.remind.suffix": "minutes of waiting.",
			"settings.remind.every": "then every",
			"settings.remind.everySuffix": "minutes until you answer it.",
			"settings.remind.modeLabel": "Reminder style",
			"settings.remind.mode.once": "Once",
			"settings.remind.mode.onceDesc": "One ordinary toast after the delay.",
			"settings.remind.mode.repeat": "Repeat",
			"settings.remind.mode.repeatDesc": "Keep toasting on the interval until you answer it.",
			"settings.remind.mode.sticky": "Stay on screen",
			"settings.remind.mode.stickyDesc": "One toast that stays until you dismiss it; the sound plays once.",
			"notify.dismiss": "Dismiss",
			"settings.text.default": "Default text",
			"settings.text.custom": "Custom",
			"settings.text.empty": "No custom text for this situation yet",
			"settings.text.missing": "That text was deleted; the default text is used",
			"settings.text.pickerLabel": "Choose the popup text",
			"settings.soundLibrary.title": "Custom sounds",
			"settings.soundLibrary.hint": "Sounds come from the built-in list or from the files imported here; deleting one of those files switches every situation using it back to its default sound.",
			"settings.soundLibrary.count": "{count} file(s)",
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
			"settings.soundLibrary.desc": "Add sound… copies the audio file you pick into {path}, so moving or deleting the original later changes nothing. .wav / .mp3 / .m4a / .aac / .wma / .flac / .ogg / .opus.",
			"settings.soundLibrary.ffmpegMissing": "ffmpeg is not installed, so mp3 / m4a / aac / wma / flac / ogg / opus sounds will not play (.wav is unaffected).",
			"settings.soundLibrary.ffmpegInstall": "Install it, then return to this page: winget install Gyan.FFmpeg in PowerShell",
			"settings.soundLibrary.ffmpegPreview": "This sound is not a .wav and needs ffmpeg, which is not installed.",
			"settings.sounds.groupWindows": "Windows sounds",
			"settings.sounds.groupAuthor": "Author sounds",
			"settings.sounds.groupCustom": "Custom sounds",
			"settings.sounds.authorEmpty": "No author sounds (they live in the plugin's sounds/ folder)",
			"settings.sounds.author.completed": "Task completed",
			"settings.sounds.author.error": "Task failed",
			"settings.sounds.author.attention": "Needs your attention",
			"settings.sounds.author.reminder": "Overdue reminder",
			"settings.sounds.customEmpty": "No custom sounds yet - expand Custom sounds below to add one",
			"settings.sounds.pickerLabel": "Choose a sound",
			"settings.cache.title": "Cache management",
			"settings.cache.description": "Manage cached copies of notification sounds.",
			"settings.cache.label": "Volume cache",
			"settings.cache.hint": "Playing a sound saves a copy at that volume, except at 0% (muted) or 50% (default).",
			"settings.cache.transcode": "Transcode cache",
			"settings.cache.transcodeDesc": "Manage cached copies of custom sounds here. Other formats are converted to WAV on first play. Clearing keeps your sounds intact. WAVs are rebuilt as needed.",
			"settings.cache.unavailable": "Usage unavailable",
			"settings.cache.empty": "No cache",
			"settings.cache.inUse": "{size} used · {files} file(s)",
			"settings.cache.clearing": "Clearing…",
			"settings.cache.emptyResult": "The cache is already empty",
			"settings.cache.clear": "Clear cache",
			"settings.cache.cleared": "Cleared {files} cached file(s), freed {size}",
			"settings.cache.failed": "Clear failed: the host did not answer",
			"settings.cache.desc": "Clearing keeps your sounds intact. Copies are rebuilt on the next play.",
			"settings.textLibrary.title": "Custom texts",
			"settings.textLibrary.desc": "Up to 3 custom titles and bodies per situation. While editing, a placeholder click inserts at the caret in the title or body; an unsuitable choice asks you to confirm first.",
			"settings.textLibrary.count": "{count} text(s)",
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
			"settings.textEditor.placeholders": "Placeholders (click to insert at the caret):",
			"settings.textEditor.insertTarget": "Inserts into: {field}",
			"settings.textEditor.placeholderType": "Shows \"Subagent · \" for subagent sessions; empty otherwise",
			"settings.textEditor.placeholderSession": "The session title - which task this is",
			"settings.textEditor.placeholderWorkspace": "The session's working directory - which project this is",
			"settings.textEditor.placeholderStatus": "What the notification says: completed / needs approval / still waiting…",
			"settings.textEditor.placeholderBody": "This turn's reply summary; for a wait, the question or approval summary",
			"settings.textEditor.placeholderMinutes": "Minutes already waited - only the reminder has it",
			"settings.textEditor.insertLimit": "Character limit reached; this placeholder cannot be inserted",
			"settings.textEditor.confirmInsertLabel": "Insert confirmation",
			"settings.textEditor.confirmMinutes": "The {token} placeholder only has a value for the overdue reminder; it will be empty for {scenario}. Insert it into the {field} anyway?",
			"settings.textEditor.confirmContentInTitle": "The {token} placeholder is usually a full summary; a title shows at most 50 half-width characters, so it would be truncated. Insert it into the title anyway?",
			"settings.textEditor.insertAnyway": "Insert anyway",
			"settings.textEditor.preview": "Preview:",
			"settings.textEditor.save": "Save",
			"settings.textEditor.cancel": "Cancel",
			"settings.textEditor.nameRequired": "Name cannot be empty (max 24 characters)",
			"settings.textEditor.titleRequired": "Title cannot be empty (max 120 characters)",
			"settings.textEditor.bodyRequired": "Body cannot be empty (max 300 characters)",
			"settings.situations.title": "Notify me in which of these situations",
			"settings.situations.desc": "Only the ticked situations notify you; the rest neither toast nor sound. Ticking one adds its row to the \"Notification setup\" card below.",
			"settings.situations.turnTitle": "A session ends",
			"settings.situations.turnDesc": "DSH finished the turn, or could not.",
			"settings.situations.subagentTitle": "Subagent sessions",
			"settings.situations.subagentDesc": "Subagents are subject to multiple settings: the session scope above and the situations selected below.",
			"settings.situations.subagentSilent": "Never notify",
			"settings.situations.subagentSilentDesc": "No alerts or reminders when a subagent finishes or waits for your confirmation.",
			"settings.situations.subagentQuiet": "Silent on finish, notify while waiting (default)",
			"settings.situations.subagentQuietDesc": "No alert when it finishes; notifies you when it needs your confirmation.",
			"settings.situations.subagentAll": "Notify like the main session",
			"settings.situations.subagentAllDesc": "Notifies both when it finishes and when it needs your confirmation.",
			"settings.situations.pendingTitle": "Waiting on you",
			"settings.situations.pendingDesc": "DSH stopped for an approval, an answer or a plan review.",
			"settings.scope.title": "Which sessions can notify you",
			"settings.scope.viewedTitle": "Choose which sessions can notify you",
			"settings.scope.viewedDesc": "When DSH is in the foreground, the session you have open is the one you’re viewing. Switching apps or minimizing DSH puts it in the background.",
			"settings.scope.viewedBackground": "Mute the session you’re viewing",
			"settings.scope.viewedBackgroundDesc": "Default. It stays quiet while you’re viewing it; switch apps or minimize DSH and it notifies you.",
			"settings.scope.viewedAlways": "All sessions",
			"settings.scope.viewedAlwaysDesc": "Also notifies for the session you’re viewing. Subagents still follow the settings below.",
			"settings.scope.exemptTitle": "Temporary exemptions",
			"settings.scope.exemptDesc": "Once exempt, these sessions bypass the session scope and subagent settings above. Each finished turn uses 1 round, whether or not a notification went out; waiting for your confirmation and reminders use none. When the rounds run out, the normal rules return. The master switch and situation switches still apply to them.",
			"settings.exemptions.empty": "No temporary exemptions yet",
			"settings.exemptions.add": "Add session…",
			"settings.exemptions.pickerTitle": "Choose a session to exempt",
			"settings.exemptions.pickerHint": "For the set number of rounds, the chosen session bypasses the session scope and subagent settings above; then the normal rules return.",
			"settings.exemptions.search": "Search sessions, workspaces or subagents",
			"settings.exemptions.searchEmpty": "No matching sessions",
			"settings.exemptions.ungrouped": "Ungrouped",
			"settings.exemptions.workspaces": "Choose by workspace",
			"settings.exemptions.workspacesEmpty": "No workspaces yet",
			"settings.exemptions.sessionsEmpty": "No sessions here",
			"settings.exemptions.subagentOf": "Subagent · {parent}",
			"settings.exemptions.remaining": "{rounds} turns left",
			"settings.exemptions.remove": "Remove exemption",
			"settings.exemptions.removeLabel": "Remove exemption for {title}",
			"settings.exemptions.roundsLabel": "Exempt for",
			"settings.exemptions.roundsUnit": "Uses 1 round per finished turn, whether or not a notification went out",
			"settings.exemptions.showMore": "Show more ({count} left)",
			"settings.exemptions.unknown": "Not currently selectable (archived or missing)",
			"settings.exemptions.already": "Exempt · {rounds} left",
			"settings.exemptions.fromParent": "Parent: {parent}",
			"settings.exemptions.close": "Close",
			"settings.exemptions.ungroupedCount": "{count} sessions",
			"settings.exemptions.workspaceCount": "{count} workspaces",
			"settings.exemptions.sessionCount": "{count} sessions",
			"settings.exemptions.searchCount": "{count} sessions found",
			"settings.exemptions.parentBadge": "Parent session",
			"settings.exemptions.subagentBadge": "Subagent",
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
			"notify.shortApproval": "approval",
			"notify.shortQuestion": "question",
			"notify.shortPlanReview": "plan review",
			"notify.shortReminder": "waiting",
			"notify.emptyBody": "This turn has ended.",
			"notify.pendingBody": "There is a pending confirmation.",
			"notify.reminderBody": "Waiting for {minutes} minutes already.",
			"notify.legacyTextName": "Original custom text",
			"notify.testTitle": "DSH notification test",
			"notify.testBody": "If you can see this, the toast and the default notification sound both work.",
			"notify.subagentPrefix": "Subagent · ",
			"notify.previewSession": "Example session",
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
		const SOUND_CACHE_ROUTE = "/dsh-notify/sound-cache";
		const VOLUME_CACHE_ROUTE = "/dsh-notify/volume-cache";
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
		/**
		* Clamp a stored or received volume into 0..100.
		* @param value - whatever was stored or posted.
		* @returns an integer percentage; non-numbers fall back to the default 50.
		*/
		function clampSoundVolume(value) {
			if (typeof value !== "number" || !Number.isFinite(value)) return 50;
			return Math.min(100, Math.max(0, Math.round(value)));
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
		function shortScenarioKey(scenario) {
			return SCENARIOS[scenario].title;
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
						tag: request.tag,
						sound: request.sound,
						volume: clampSoundVolume(request.volume),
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
		* @param volume - the sound volume percentage (default 50).
		* @returns true when the request was dispatched.
		*/
		function playSoundOnly(sound, volume) {
			try {
				const fetchImpl = globalThis.fetch;
				if (fetchImpl === void 0) return false;
				fetchImpl(SOUND_ROUTE, {
					method: "POST",
					headers: {
						[FOCUS_HEADER]: "1",
						"content-type": "application/json"
					},
					body: JSON.stringify({
						sound,
						volume: clampSoundVolume(volume)
					})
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
		async function requestCache(kind, method) {
			const route = kind === "volume" ? VOLUME_CACHE_ROUTE : SOUND_CACHE_ROUTE;
			try {
				const response = await fetch(route, {
					method,
					headers: { [FOCUS_HEADER]: "1" }
				});
				if (!response.ok) return null;
				const info = await response.json();
				if (info?.kind !== kind) return null;
				const files = method === "GET" ? info.files : info.removed;
				return typeof files === "number" && typeof info.bytes === "number" ? {
					files,
					bytes: info.bytes
				} : null;
			} catch {
				return null;
			}
		}
		function soundCacheInfo(kind) {
			return requestCache(kind, "GET");
		}
		function clearSoundCache(kind) {
			return requestCache(kind, "POST");
		}
		/**
		* Show one toast through the host channel even when the window has focus.
		*
		* The settings section auditions sounds with this: the renderer path can only
		* mute or not (Chromium's Notification cannot name a Windows sound event), so a
		* preview must take the host path to play the exact sound the user picked.
		* @param request - the toast to show.
		* @returns true when dispatched to the host or constructed locally.
		*/
		function previewToast(request) {
			return dispatchToast(request, "preview");
		}
		function showToast(request) {
			return dispatchToast(request, "toast");
		}
		function dispatchToast(request, kind) {
			if (requestHostToast(request)) {
				report(kind === "preview" ? "preview delegated to host: sound=" + request.sound : "toast delegated to host: " + request.title);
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
					silent: request.sound === "silent" || clampSoundVolume(request.volume) <= 0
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
		/**
		* How a background subagent session's notifications are treated.
		*
		* A delegated subagent session is a step inside its parent turn, not a
		* conversation of its own, and the projection seam delivers it like any other
		* session — so one delegation that spawns N children would otherwise raise N
		* completion toasts.
		*
		* `silent`: nothing at all from a child session — its finished turns, its
		* approvals and questions, and the reminder are all dropped. The quietest
		* gear; a child that really stops for an approval will sit there unheard.
		* `quiet` (default): its finished turn stays silent, but its approvals,
		* questions and reminder still notify.
		* `all`: every child session notifies exactly like an ordinary conversation —
		* the behaviour before this switch existed.
		*/
		const SUBAGENT_MODES = Object.freeze([
			"silent",
			"quiet",
			"all"
		]);
		/**
		* Session scope. Background mutes the focused main view, current allows
		* only that view even after blur. Always and none affect every session.
		* Legacy never keeps the open session muted even in the background.
		*/
		const VIEWED_SESSION_MODES = Object.freeze([
			"background",
			"never",
			"always",
			"none",
			"current"
		]);
		/**
		* The built-in title template. The runtime composes it with a width budget:
		* [子代理 · ]会话名 · 工作区 · 状态. The leading {类型} token expands to the
		* localized subagent prefix with its separator, or to nothing for an ordinary
		* session.
		*/
		const DEFAULT_TITLE_TEMPLATE = "{类型}{会话} · {工作区} · {状态}";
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
		/** The default volume for every situation: the historical playback level. */
		function defaultVolumes() {
			const volumes = {};
			for (const scenario of SCENARIO_IDS) volumes[scenario] = 50;
			return Object.freeze(volumes);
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
			volumes: defaultVolumes(),
			texts: defaultTexts(),
			legacyText: null,
			notifyCompleted: true,
			notifyError: true,
			notifyAborted: false,
			notifyBlocked: true,
			notifyMaxTokens: true,
			subagentMode: "quiet",
			notifyApproval: true,
			notifyQuestion: true,
			notifyPlanReview: true,
			viewedSessionMode: "background",
			exemptions: Object.freeze([]),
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
		/** The one replacement for every over-budget field: four ASCII dots. */
		const TITLE_OVERFLOW_SUFFIX = "....";
		/** How much of the title is the space-dot-space separator between fields. */
		const TITLE_SEPARATOR = " · ";
		const TITLE_SEPARATOR_WIDTH = 3;
		/** The pre-session-name built-in title, preserved for old saved templates. */
		const LEGACY_DEFAULT_TITLE_TEMPLATE$1 = "{工作区} · {状态}";
		/** Per-field worst-case caps from the accepted title budget. */
		const STATUS_WIDTH_CAP = 12;
		const NORMAL_SESSION_WIDTH_CAP = 18;
		const SUBAGENT_SESSION_WIDTH_CAP = 13;
		/** How many characters of one rendered toast body are kept (the host caps at 300). */
		const BODY_LIMIT = 300;
		/**
		* Whether one Unicode code point occupies two display cells in Windows'
		* CJK/Latin UI fonts. Covers CJK, Hangul, full-width forms and emoji.
		* @param codePoint - the code point to classify.
		* @returns true for wide/full-width glyphs.
		*/
		function isWide(codePoint) {
			return codePoint >= 4352 && (codePoint <= 4447 || codePoint === 9001 || codePoint === 9002 || codePoint >= 11904 && codePoint <= 42191 && codePoint !== 12351 || codePoint >= 44032 && codePoint <= 55203 || codePoint >= 63744 && codePoint <= 64255 || codePoint >= 65040 && codePoint <= 65049 || codePoint >= 65072 && codePoint <= 65135 || codePoint >= 65280 && codePoint <= 65376 || codePoint >= 65504 && codePoint <= 65510 || codePoint >= 127744 && codePoint <= 129791 || codePoint >= 131072 && codePoint <= 262141);
		}
		/**
		* Estimate the single-line display width of a string.
		* @param text - the text to measure.
		* @returns width in half-width cells (ASCII/Latin = 1, CJK/full-width/emoji = 2).
		*/
		function displayWidth(text) {
			let total = 0;
			for (const ch of text) {
				const codePoint = ch.codePointAt(0) ?? 0;
				if (codePoint === 0 || codePoint < 32 || codePoint >= 127 && codePoint < 160) continue;
				if (codePoint === 8203 || codePoint === 8204 || codePoint === 8205 || codePoint === 65279) continue;
				if (/\p{Mark}/u.test(ch)) continue;
				total += isWide(codePoint) ? 2 : 1;
			}
			return total;
		}
		/** Collapse whitespace runs and optionally bound the length (code units). */
		function collapse(text, limit = Infinity) {
			const flat = text.trim().replace(/\s+/g, " ");
			if (flat.length <= limit) return flat;
			return flat.slice(0, limit - 1) + "…";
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
		function fitField(text, maxWidth) {
			const flat = collapse(text);
			if (flat === "" || maxWidth <= 0) return "";
			if (displayWidth(flat) <= maxWidth) return flat;
			const suffixWidth = displayWidth(TITLE_OVERFLOW_SUFFIX);
			if (maxWidth <= suffixWidth) return [...TITLE_OVERFLOW_SUFFIX].slice(0, maxWidth).join("");
			const budget = maxWidth - suffixWidth;
			let out = "";
			let used = 0;
			for (const ch of flat) {
				const width = displayWidth(ch);
				if (used + width > budget) break;
				out += ch;
				used += width;
			}
			return out.trimEnd() + TITLE_OVERFLOW_SUFFIX;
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
		function composeDefaultTitle(parts) {
			const kind = (parts.kind ?? "").trimStart().replace(/\s+/g, " ");
			const session = collapse(parts.session ?? "");
			const workspace = collapse(parts.workspace);
			const status = collapse(parts.status);
			const statusShown = status === "" ? "" : fitField(status, STATUS_WIDTH_CAP);
			const present = [
				session,
				workspace,
				status
			].filter((part) => part !== "").length;
			const fieldSeparators = Math.max(0, present - 1) * TITLE_SEPARATOR_WIDTH;
			const available = Math.max(0, 50 - displayWidth(kind) - fieldSeparators - displayWidth(statusShown));
			const sessionShown = session === "" ? "" : fitField(session, Math.min(kind === "" ? NORMAL_SESSION_WIDTH_CAP : SUBAGENT_SESSION_WIDTH_CAP, available));
			const remaining = Math.max(0, available - displayWidth(sessionShown));
			const rest = [
				sessionShown,
				workspace === "" ? "" : fitField(workspace, remaining),
				statusShown
			].filter((part) => part !== "").join(TITLE_SEPARATOR);
			if (kind === "") return rest;
			return rest === "" ? kind.trimEnd() : kind + rest;
		}
		/**
		* Fill the known placeholders in a user template. Both token spellings are
		* accepted; unknown tokens pass through untouched.
		* @param template - the stored template.
		* @param parts - the live values.
		* @returns the filled text before title clamping.
		*/
		function fill(template, parts) {
			const session = collapse(parts.session ?? "");
			const kind = (parts.kind ?? "").trimStart().replace(/\s+/g, " ");
			const workspace = collapse(parts.workspace);
			const status = collapse(parts.status);
			const body = collapse(parts.body, BODY_LIMIT);
			return template.replaceAll("{类型}", kind).replaceAll("{type}", kind).replaceAll("{会话}", session).replaceAll("{session}", session).replaceAll("{工作区}", workspace).replaceAll("{workspace}", workspace).replaceAll("{状态}", status).replaceAll("{status}", status).replaceAll("{内容}", body).replaceAll("{body}", body).replaceAll("{分钟}", parts.minutes ?? "").replaceAll("{minutes}", parts.minutes ?? "");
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
		function renderTitle(template, parts) {
			const chosen = template === "" ? DEFAULT_TITLE_TEMPLATE : template;
			if (chosen === "{类型}{会话} · {工作区} · {状态}") return composeDefaultTitle(parts);
			if (chosen === LEGACY_DEFAULT_TITLE_TEMPLATE$1 && collapse(parts.workspace) === "") return collapse(parts.status);
			const filled = fill(chosen, parts).trim();
			return fitField(filled === "" ? collapse(parts.status) : filled, 50);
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
		* The cross-source wording key for an ask that lacks a stable identity.
		*
		* Identified questions are matched by their session/call id for the whole
		* wait; only legacy service asks without a session or call id fall back to
		* comparing summary text between the two sources.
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
		/**
		* The sessions currently shown in the main view, read from DSH's own session
		* list. `retainedBy.mainView` is maintained by the UiWorkspace service's single
		* replaceMain path, so it covers sidebar clicks, launch restoration, new
		* sessions/workspaces, subagent addresses and archive/clear alike. No method
		* wrapper or click tracking is needed.
		* @param list - a SessionListState-shaped snapshot.
		* @returns ids of rows with a positive `mainView` retention count.
		*/
		function viewedSessionIdsOf(list) {
			const viewed = /* @__PURE__ */ new Set();
			for (const [key, raw] of Object.entries(list.byId)) {
				if (raw === null || typeof raw !== "object") continue;
				const row = raw;
				const retained = row.retainedBy;
				if (retained === null || typeof retained !== "object") continue;
				const count = retained.mainView;
				if (typeof count === "number" && count > 0) viewed.add(typeof row.id === "string" && row.id !== "" ? row.id : key);
			}
			return viewed;
		}
		//#endregion
		//#region src/client/use-picker-dismiss.ts
		/** Leave selection, focus and reset behavior to the picker. */
		function usePickerDismiss(open, root, close) {
			const onClose = (0, react.useRef)(close);
			(0, react.useLayoutEffect)(() => {
				onClose.current = close;
			}, [close]);
			(0, react.useEffect)(() => {
				if (!open) return;
				const onMouseDown = (event) => {
					const node = root.current;
					if (node !== null && event.target instanceof Node && !node.contains(event.target)) onClose.current();
				};
				const onFold = (event) => {
					if (event.detail !== 0 || !(event.target instanceof Element)) return;
					const id = event.target.closest("button[aria-controls]")?.getAttribute("aria-controls");
					if (id && document.getElementById(id)?.contains(root.current)) onClose.current();
				};
				const onKeyDown = (event) => {
					if (event.key === "Escape") onClose.current();
				};
				document.addEventListener("mousedown", onMouseDown);
				document.addEventListener("click", onFold);
				document.addEventListener("keydown", onKeyDown);
				return () => {
					document.removeEventListener("mousedown", onMouseDown);
					document.removeEventListener("click", onFold);
					document.removeEventListener("keydown", onKeyDown);
				};
			}, [open, root]);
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
		*
		* Right-clicking the trigger swaps the same popover to the situation's volume
		* control, so the row needs no extra column or permanent label.
		*/
		/**
		* Render the picker.
		* @param props - see {@link SoundPickerProps}.
		* @returns the trigger and, while open, the grouped panel or volume panel.
		*/
		function SoundPicker(props) {
			const [mode, setMode] = (0, react.useState)(null);
			const [expanded, setExpanded] = (0, react.useState)(null);
			const root = (0, react.useRef)(null);
			const trigger = (0, react.useRef)(null);
			const slider = (0, react.useRef)(null);
			usePickerDismiss(mode !== null, root, () => setMode(null));
			(0, react.useEffect)(() => {
				if (mode === "volume") slider.current?.focus();
			}, [mode]);
			(0, react.useEffect)(() => {
				if (props.disabled === true && mode !== null) setMode(null);
			}, [props.disabled, mode]);
			const sections = mode !== "list" ? [] : [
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
			const title = fmt(props.t("settings.volume.hint"), { percent: String(props.volume) });
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_picker",
				ref: root,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						ref: trigger,
						type: "button",
						className: "dsh_notify_pickerTrigger",
						"aria-haspopup": mode === "volume" ? "dialog" : "listbox",
						"aria-expanded": mode !== null,
						title: mode === "list" ? void 0 : title,
						disabled: props.disabled,
						onClick: () => {
							if (mode !== "list") setExpanded(null);
							setMode(mode === "list" ? null : "list");
						},
						onContextMenu: (event) => {
							event.preventDefault();
							if (props.disabled === true) return;
							setMode(mode === "volume" ? null : "volume");
						},
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_pickerValue",
								children: props.labelOf(props.value)
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_pickerCaret",
								"aria-hidden": "true"
							}),
							props.volume === 50 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_volumeDot",
								"aria-hidden": "true"
							})
						]
					}),
					mode !== "volume" ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_pickerPanel dsh_notify_volumePanel",
						role: "dialog",
						"aria-label": props.t("settings.volume.title"),
						onKeyDown: (event) => {
							if (event.key !== "Escape") return;
							event.stopPropagation();
							setMode(null);
							trigger.current?.focus();
						},
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_volumeHead",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsh_notify_volumeTitle",
									children: props.t("settings.volume.title")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: "dsh_notify_volumeValue",
									children: [String(props.volume), "%"]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								ref: slider,
								type: "range",
								className: "dsh_notify_volumeSlider",
								min: 0,
								max: 100,
								step: 5,
								value: props.volume,
								disabled: props.disabled,
								"aria-label": props.t("settings.volume.title"),
								"aria-valuetext": String(props.volume) + "%",
								style: { "--dsh-notify-fill": String(props.volume) + "%" },
								onChange: (event) => {
									props.onVolume(Number(event.target.value));
								}
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_volumeFoot",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsh_notify_volumeBaseline",
									children: props.t("settings.volume.baseline")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: "dsh_notify_volumeReset",
									disabled: props.disabled === true || props.volume === 50,
									onClick: () => {
										props.onVolume(50);
									},
									children: props.t("settings.volume.reset")
								})]
							})
						]
					}),
					mode !== "list" ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_pickerPanel",
						role: "listbox",
						"aria-label": props.t("settings.sounds.pickerLabel"),
						children: sections.map((section) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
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
								children: section.items.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									role: "option",
									"aria-selected": item.id === props.value,
									className: "dsh_notify_pickerOption" + (item.id === props.value ? " is-selected" : ""),
									onClick: () => {
										props.onPick(item.id);
										setMode(null);
									},
									children: item.label
								}) }, item.id))
							})]
						}, section.id))
					})
				]
			});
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
			const [open, setOpen] = (0, react.useState)(false);
			const root = (0, react.useRef)(null);
			const chosen = props.value === "default" ? void 0 : props.options.find((entry) => entry.id === props.value);
			const label = props.value === "default" ? props.t("settings.text.default") : chosen === void 0 ? props.t("settings.text.missing") : chosen.name;
			usePickerDismiss(open, root, () => setOpen(false));
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_picker dsh_notify_textPicker",
				ref: root,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: "dsh_notify_pickerTrigger",
					"aria-haspopup": "listbox",
					"aria-expanded": open,
					disabled: props.disabled,
					title: label,
					onClick: () => {
						setOpen(!open);
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh_notify_pickerValue",
						children: label
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh_notify_pickerCaret",
						"aria-hidden": "true"
					})]
				}), !open ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh_notify_pickerPanel dsh_notify_textPanel",
					role: "listbox",
					"aria-label": props.t("settings.text.pickerLabel"),
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_pickerSection",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh_notify_pickerHeader dsh_notify_pickerHeaderStatic",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_pickerHeaderLabel",
								children: props.t("settings.text.default")
							})
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: "dsh_notify_pickerList",
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								role: "option",
								"aria-selected": props.value === DEFAULT_TEXT_CHOICE,
								className: "dsh_notify_pickerOption" + (props.value === "default" ? " is-selected" : ""),
								onClick: () => {
									props.onPick(DEFAULT_TEXT_CHOICE);
									setOpen(false);
								},
								children: props.t("settings.text.default")
							}) })
						})]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_pickerSection",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: "dsh_notify_pickerHeader dsh_notify_pickerHeaderStatic",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_pickerHeaderLabel",
								children: props.t("settings.text.custom")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_pickerCount",
								children: props.options.length + "/3"
							})]
						}), props.options.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh_notify_pickerEmpty",
							children: props.t("settings.text.empty")
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: "dsh_notify_pickerList",
							children: props.options.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								role: "option",
								"aria-selected": option.id === props.value,
								className: "dsh_notify_pickerOption" + (option.id === props.value ? " is-selected" : ""),
								title: option.title,
								onClick: () => {
									props.onPick(option.id);
									setOpen(false);
								},
								children: option.name
							}) }, option.id))
						})]
					})]
				})]
			});
		}
		//#endregion
		//#region src/client/placeholder.ts
		/** Clamp a possibly stale selection offset to the value that is there now. */
		function clampOffset(offset, length) {
			if (!Number.isFinite(offset)) return length;
			return Math.max(0, Math.min(Math.trunc(offset), length));
		}
		/**
		* Say whether a placeholder deserves a confirmation in this situation and field.
		* @param scenario - the situation whose template is being edited.
		* @param field - the field that currently owns the caret.
		* @param token - the canonical placeholder token that was clicked.
		* @returns the concern to explain, or null when the placement is suitable.
		*/
		function placeholderConcern(scenario, field, token) {
			if (token === "{分钟}" && scenario !== "reminder") return "minutes-outside-reminder";
			if (token === "{内容}" && field === "title") return "content-in-title";
			return null;
		}
		/**
		* Insert a token at a caret or over the selected range.
		* @param value - the field's current text.
		* @param start - selection start (clamped when the text has changed underneath).
		* @param end - selection end; values before start are read as a collapsed caret.
		* @param token - the text to insert.
		* @param limit - that field's maximum length.
		* @returns the new value and the caret position after the token, or null when the
		*   insertion would exceed the field limit.
		*/
		function insertPlaceholder(value, start, end, token, limit) {
			const from = clampOffset(start, value.length);
			const to = Math.max(from, clampOffset(end, value.length));
			const next = value.slice(0, from) + token + value.slice(to);
			if (next.length > limit) return null;
			return {
				value: next,
				caret: from + token.length
			};
		}
		//#endregion
		//#region src/client/TextManager.tsx
		/**
		* The saved-popup-text manager: one group per enabled situation, each holding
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
		/** The title/body placeholders, with the explanation shown under the editor. */
		const PLACEHOLDER_HINTS = [
			{
				token: "{类型}",
				hint: "settings.textEditor.placeholderType"
			},
			{
				token: "{会话}",
				hint: "settings.textEditor.placeholderSession"
			},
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
								scenarioLabel: props.labelOf(editing.scenario),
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
						"data-notify-field": props.field,
						className: "dsh_notify_textArea" + mono,
						value: props.value,
						maxLength: props.limit,
						rows: 3,
						onChange: (event) => {
							props.onChange(event.target.value);
						}
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						type: "text",
						"data-notify-field": props.field,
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
			const editorRef = (0, react.useRef)(null);
			const [activeField, setActiveField] = (0, react.useState)("body");
			const activeFieldRef = (0, react.useRef)("body");
			const selectionRef = (0, react.useRef)({
				title: {
					start: props.state.title.length,
					end: props.state.title.length
				},
				body: {
					start: props.state.body.length,
					end: props.state.body.length
				}
			});
			const pendingCaretRef = (0, react.useRef)(null);
			const [pendingInsert, setPendingInsert] = (0, react.useState)(null);
			const [insertProblem, setInsertProblem] = (0, react.useState)(null);
			/** The DOM control that owns one placeholder field. */
			const fieldNode = (field) => {
				const root = editorRef.current;
				if (root === null) return null;
				const node = root.querySelector("[data-notify-field=\"" + field + "\"]");
				return node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node : null;
			};
			/** Remember a title/body focus and its caret or selected range. */
			const activate = (field, target) => {
				activeFieldRef.current = field;
				setActiveField((previous) => previous === field ? previous : field);
				const node = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target : fieldNode(field);
				if (node === null) return;
				selectionRef.current[field] = {
					start: node.selectionStart ?? node.value.length,
					end: node.selectionEnd ?? node.value.length
				};
			};
			const eventField = (target) => {
				if (!(target instanceof HTMLElement)) return null;
				const field = target.dataset.notifyField;
				return field === "title" || field === "body" ? field : null;
			};
			/** Focus, click, selection and typing events all refresh the caret snapshot. */
			const captureFieldEvent = (event) => {
				const field = eventField(event.target);
				if (field !== null) activate(field, event.target);
			};
			/** Manual typing closes any pending confirmation and clears old notices. */
			const changeField = (field, value) => {
				setPendingInsert(null);
				setInsertProblem(null);
				props.onChange(field === "title" ? { title: value } : { body: value });
			};
			/** Insert at the remembered range; over-limit insertions leave the text untouched. */
			const applyInsert = (field, token, start, end) => {
				setPendingInsert(null);
				const limit = field === "title" ? 120 : 300;
				const result = insertPlaceholder(props.state[field], start, end, token, limit);
				if (result === null) {
					setInsertProblem("settings.textEditor.insertLimit");
					return;
				}
				setInsertProblem(null);
				pendingCaretRef.current = {
					field,
					caret: result.caret
				};
				props.onChange(field === "title" ? { title: result.value } : { body: result.value });
			};
			/** Place a chip into the field that last held the caret, or ask first. */
			const choosePlaceholder = (token) => {
				const field = activeFieldRef.current;
				const selection = selectionRef.current[field];
				const concern = placeholderConcern(props.state.scenario, field, token);
				setInsertProblem(null);
				if (concern !== null) {
					setPendingInsert({
						field,
						token,
						concern,
						start: selection.start,
						end: selection.end
					});
					return;
				}
				applyInsert(field, token, selection.start, selection.end);
			};
			const confirmInsert = () => {
				if (pendingInsert === null) return;
				applyInsert(pendingInsert.field, pendingInsert.token, pendingInsert.start, pendingInsert.end);
			};
			(0, react.useLayoutEffect)(() => {
				const pending = pendingCaretRef.current;
				if (pending === null) return;
				pendingCaretRef.current = null;
				const node = fieldNode(pending.field);
				if (node === null) return;
				node.focus();
				node.setSelectionRange(pending.caret, pending.caret);
				selectionRef.current[pending.field] = {
					start: pending.caret,
					end: pending.caret
				};
				activeFieldRef.current = pending.field;
				setActiveField((previous) => previous === pending.field ? previous : pending.field);
			}, [props.state.title, props.state.body]);
			const fieldLabel = (field) => props.t(field === "title" ? "settings.textEditor.titleField" : "settings.textEditor.bodyField");
			const pendingMessage = pendingInsert === null ? "" : pendingInsert.concern === "content-in-title" ? fmt(props.t("settings.textEditor.confirmContentInTitle"), { token: pendingInsert.token }) : fmt(props.t("settings.textEditor.confirmMinutes"), {
				token: pendingInsert.token,
				scenario: props.scenarioLabel,
				field: fieldLabel(pendingInsert.field)
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_editor",
				ref: editorRef,
				onFocusCapture: captureFieldEvent,
				onClickCapture: captureFieldEvent,
				onMouseUpCapture: captureFieldEvent,
				onKeyUpCapture: captureFieldEvent,
				onSelectCapture: captureFieldEvent,
				onChangeCapture: captureFieldEvent,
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
						field: "title",
						onChange: (value) => {
							changeField("title", value);
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Field, {
						label: props.t("settings.textEditor.bodyField"),
						value: props.state.body,
						limit: 300,
						multiline: true,
						mono: true,
						field: "body",
						onChange: (value) => {
							changeField("body", value);
						}
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_editorPlaceholders",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_placeholderHead",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_rowDesc",
									children: props.t("settings.textEditor.placeholders")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsh_notify_placeholderTarget",
									children: fmt(props.t("settings.textEditor.insertTarget"), { field: fieldLabel(activeField) })
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh_notify_placeholderHints",
								children: PLACEHOLDER_HINTS.map((placeholder) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_placeholderHint",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_chip",
										onMouseDown: (event) => {
											event.preventDefault();
										},
										onClick: () => {
											choosePlaceholder(placeholder.token);
										},
										children: placeholder.token
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh_notify_placeholderHintText",
										children: props.t(placeholder.hint)
									})]
								}, placeholder.token))
							}),
							pendingInsert === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_placeholderConfirm",
								role: "alertdialog",
								"aria-label": props.t("settings.textEditor.confirmInsertLabel"),
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh_notify_placeholderConfirmText",
										children: pendingMessage
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_button",
										onClick: confirmInsert,
										children: props.t("settings.textEditor.insertAnyway")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_button",
										onClick: () => {
											setPendingInsert(null);
										},
										children: props.t("settings.textEditor.cancel")
									})
								]
							})
						]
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
					insertProblem === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_error",
						children: props.t(insertProblem)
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
		/** Clamp a rounds value into 1..99; non-numeric input falls back to the default. */
		function clampRounds(value) {
			if (typeof value !== "number" || !Number.isFinite(value)) return 3;
			return Math.min(99, Math.max(1, Math.round(value)));
		}
		/**
		* Validate and bound the persisted exemptions array. Unknown shapes are
		* skipped, ids are non-empty strings, and a duplicate session id collapses to
		* its first entry so the list cannot grow unboundedly or carry two counters.
		* @param value - whatever was stored or posted.
		* @returns the clean list.
		*/
		function clampExemptions(value) {
			if (!Array.isArray(value)) return [];
			const out = [];
			const seen = /* @__PURE__ */ new Set();
			for (const raw of value) {
				if (raw === null || typeof raw !== "object") continue;
				const rec = raw;
				const sessionId = typeof rec["sessionId"] === "string" ? rec["sessionId"].trim() : "";
				if (sessionId === "" || seen.has(sessionId)) continue;
				const rawRounds = rec["roundsLeft"];
				if (typeof rawRounds !== "number" || !Number.isFinite(rawRounds) || rawRounds <= 0) continue;
				seen.add(sessionId);
				const { mode, children } = rec;
				out.push({
					sessionId,
					roundsLeft: clampRounds(rawRounds),
					...mode === "both" || mode === "notify" || mode === "sound" ? { mode } : {},
					...children === "direct" || children === "all" ? { children } : {}
				});
			}
			return out;
		}
		/** Whether a session currently has an active exemption. */
		function isExempt(exemptions, sessionId) {
			if (sessionId === "") return false;
			return exemptions.some((entry) => entry.sessionId === sessionId && entry.roundsLeft > 0);
		}
		/**
		* Add or replace one exemption. Re-adding an already exempt session resets its
		* remaining rounds to the newly chosen value.
		*/
		function addExemption(exemptions, sessionId, rounds, mode) {
			const id = sessionId.trim();
			if (id === "") return [...exemptions];
			const rest = exemptions.filter((entry) => entry.sessionId !== id);
			const children = exemptions.find((entry) => entry.sessionId === id)?.children;
			return [...rest, {
				sessionId: id,
				roundsLeft: clampRounds(rounds),
				...mode ? { mode } : {},
				...children ? { children } : {}
			}];
		}
		/** Remove one session's exemption. */
		function removeExemption(exemptions, sessionId) {
			return exemptions.filter((entry) => entry.sessionId !== sessionId);
		}
		/**
		* Consume finished turns from one session's exemption. The helper returns the
		* original array when that session is not exempt, and drops the entry once no
		* rounds remain so the normal rules apply from the next turn on.
		* @param exemptions - current list.
		* @param sessionId - session whose turn ended.
		* @param turns - how many finished turns to consume (default 1).
		* @returns the next list (same reference when nothing changed).
		*/
		function consumeExemptionRound(exemptions, sessionId, turns = 1) {
			if (sessionId === "" || !isExempt(exemptions, sessionId)) return exemptions;
			const decrement = Math.max(1, Math.trunc(turns));
			const out = [];
			for (const entry of exemptions) {
				if (entry.sessionId !== sessionId) {
					out.push(entry);
					continue;
				}
				const left = entry.roundsLeft - decrement;
				if (left > 0) out.push({
					...entry,
					roundsLeft: left
				});
			}
			return out;
		}
		/** Own settings win. Validate the entire delegated chain before trusting an ancestor. */
		function resolveExemption(sessionId, byId, exemptions) {
			if (!sessionId || exemptions.length === 0) return void 0;
			const active = (id) => exemptions.find((entry) => entry.sessionId === id && entry.roundsLeft > 0);
			const own = active(sessionId);
			if (own || !Object.hasOwn(byId, sessionId)) return own;
			let row = byId[sessionId];
			if (row?.origin !== "subagent") return void 0;
			const seen = /* @__PURE__ */ new Set([sessionId]);
			let inherited;
			while (row.origin === "subagent") {
				const parent = row.parentId;
				if (typeof parent !== "string" || !parent.trim() || seen.has(parent) || !Object.hasOwn(byId, parent)) return void 0;
				row = byId[parent];
				if (!row) return void 0;
				if (!inherited) {
					const entry = active(parent);
					if (entry?.children === "all" || entry?.children === "direct" && seen.size === 1) inherited = entry;
				}
				seen.add(parent);
			}
			return inherited;
		}
		Object.freeze({
			ungrouped: Object.freeze([]),
			workspaces: Object.freeze([]),
			all: Object.freeze([])
		});
		/** A trimmed non-empty string, or undefined. */
		function str(value) {
			if (typeof value !== "string") return void 0;
			const trimmed = value.trim();
			return trimmed === "" ? void 0 : trimmed;
		}
		/** Running first, then most recently active, then title. */
		function compareChoices(a, b) {
			if (a.running !== b.running) return a.running ? -1 : 1;
			if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
			return a.title.localeCompare(b.title);
		}
		/**
		* Build the picker model from the live session and workspace snapshots.
		* @param list - the sessions.list snapshot.
		* @param workspaceSnapshot - the workspaces.list snapshot, when available.
		* @returns the grouped and flat views of the offered sessions.
		*/
		function buildSessionChoices(list, workspaceSnapshot) {
			const byId = list.byId !== null && typeof list.byId === "object" ? list.byId : {};
			const wsRaw = workspaceSnapshot !== void 0 && workspaceSnapshot !== null && Array.isArray(workspaceSnapshot.items) ? workspaceSnapshot.items : [];
			const archived = new Set(workspaceSnapshot !== void 0 && workspaceSnapshot !== null && Array.isArray(workspaceSnapshot.archivedSessionIds) ? workspaceSnapshot.archivedSessionIds.filter((id) => typeof id === "string") : []);
			const rowOf = (id) => {
				const raw = byId[id];
				return raw !== null && typeof raw === "object" ? raw : void 0;
			};
			const titleOf = (id, row) => str(row?.displayTitle) ?? str(row?.title) ?? id;
			const workspaces = wsRaw.map((item) => ({
				workspaceId: str(String(item?.workspaceId ?? "")) ?? "",
				title: str(item?.title) ?? str(item?.path) ?? str(String(item?.workspaceId ?? "")) ?? "",
				path: typeof item?.path === "string" ? item.path : "",
				sessionIds: Array.isArray(item?.sessionIds) ? item.sessionIds.filter((v) => typeof v === "string") : []
			})).filter((item) => item.workspaceId !== "");
			const memberOf = /* @__PURE__ */ new Map();
			for (const ws of workspaces) for (const id of ws.sessionIds) memberOf.set(id, ws);
			/** Follow the parent chain until a workspace member is reached. */
			const workspaceFor = (sessionId) => {
				let current = sessionId;
				const seen = /* @__PURE__ */ new Set();
				while (current !== void 0 && current !== "" && !seen.has(current)) {
					seen.add(current);
					const member = memberOf.get(current);
					if (member !== void 0) return member;
					current = str(rowOf(current)?.parentId);
				}
			};
			/** Follow subagent parents to the top-level session for hierarchy display. */
			const lineageOf = (sessionId) => {
				let current = sessionId;
				let depth = 0;
				const seen = /* @__PURE__ */ new Set();
				while (!seen.has(current)) {
					seen.add(current);
					const row = rowOf(current);
					if (row?.origin !== "subagent") break;
					const parent = str(row.parentId);
					if (parent === void 0 || rowOf(parent) === void 0) break;
					depth += 1;
					current = parent;
				}
				return {
					rootId: current,
					depth
				};
			};
			const ungrouped = [];
			const byWorkspace = /* @__PURE__ */ new Map();
			const all = [];
			for (const [key, raw] of Object.entries(byId)) {
				if (raw === null || typeof raw !== "object") continue;
				const row = raw;
				const id = typeof row.id === "string" && row.id !== "" ? row.id : key;
				if (row.blank === true || archived.has(id)) continue;
				const parentId = str(row.parentId);
				const parentRow = parentId === void 0 ? void 0 : rowOf(parentId);
				const ws = workspaceFor(id);
				const lineage = lineageOf(id);
				const choice = {
					id,
					title: titleOf(id, row),
					isSubagent: row.origin === "subagent",
					rootId: lineage.rootId,
					depth: lineage.depth,
					running: row.running === true,
					updatedAt: typeof row.updatedAt === "number" && Number.isFinite(row.updatedAt) ? row.updatedAt : 0,
					...parentId === void 0 ? {} : { parentId },
					...parentId === void 0 || parentRow === void 0 ? {} : { parentTitle: titleOf(parentId, parentRow) },
					...ws === void 0 ? {} : {
						workspaceId: ws.workspaceId,
						workspaceTitle: ws.title
					}
				};
				all.push(choice);
				if (ws === void 0) ungrouped.push(choice);
				else {
					const bucket = byWorkspace.get(ws.workspaceId) ?? [];
					bucket.push(choice);
					byWorkspace.set(ws.workspaceId, bucket);
				}
			}
			all.sort(compareChoices);
			ungrouped.sort(compareChoices);
			const groups = [];
			for (const ws of workspaces) {
				const sessions = (byWorkspace.get(ws.workspaceId) ?? []).sort(compareChoices);
				if (sessions.length === 0) continue;
				groups.push({
					workspaceId: ws.workspaceId,
					title: ws.title,
					path: ws.path,
					sessions
				});
			}
			return {
				ungrouped,
				workspaces: groups,
				all
			};
		}
		/**
		* Case-insensitive, token-AND search over title, parent, workspace and id.
		* @param data - the picker model.
		* @param query - raw search text.
		* @returns matching choices in the model's sorted order.
		*/
		function filterSessionChoices(data, query) {
			const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter((token) => token !== "");
			if (tokens.length === 0) return [...data.all];
			return data.all.filter((choice) => {
				const haystack = [
					choice.title,
					choice.parentTitle ?? "",
					choice.workspaceTitle ?? "",
					choice.id
				].join(" ").toLocaleLowerCase();
				return tokens.every((token) => haystack.includes(token));
			});
		}
		//#endregion
		//#region src/client/ExemptionManager.tsx
		/**
		* Temporary-exemption manager rendered inside the session-notification block of
		* card 1. It lists active exemptions (with remaining turns) and opens a
		* searchable floating picker grouped as Ungrouped / by workspace. The picker
		* lets the user choose the number of turns first, then click a session to add
		* (or refresh) its exemption. Inside a workspace, main sessions are listed as
		* top-level rows and their subagents follow indented, grouped under the root.
		*/
		/** How many rows a list or search result renders before "Show more". */
		const PAGE_SIZE = 20;
		/**
		* Keep the picker inside its settings scrollport: flip above when there is too
		* little room below, bound its height, and never spill horizontally past the
		* section's right edge.
		* @param trigger - the Add session button.
		* @param panel - the floating picker panel.
		*/
		function positionExemptPanel(trigger, panel) {
			const rect = trigger.getBoundingClientRect();
			let top = 0;
			let bottom = window.innerHeight;
			for (let node = trigger.parentElement; node; node = node.parentElement) {
				if (!/(scroll|auto|hidden|clip)/.test(window.getComputedStyle(node).overflowY)) continue;
				const bounds = node.getBoundingClientRect();
				top = Math.max(top, bounds.top);
				bottom = Math.min(bottom, bounds.bottom);
			}
			const above = rect.top - top;
			const below = bottom - rect.bottom;
			const flip = below < 248 && above > below;
			panel.dataset.side = flip ? "above" : "below";
			panel.style.maxHeight = Math.max(80, Math.min(430, (flip ? above : below) - 10)) + "px";
			panel.style.top = flip ? "auto" : "";
			panel.style.bottom = flip ? "calc(100% + 6px)" : "";
			const right = (trigger.closest(".dsh_notify_section")?.getBoundingClientRect())?.right ?? window.innerWidth;
			panel.style.left = Math.min(0, right - rect.left - panel.offsetWidth) + "px";
		}
		/**
		* Order one flat list as a small tree: roots keep their order, each root is
		* followed by the subagent rows that descend from it (depth, then recency).
		* @param list - choices in the current view.
		* @returns the display order.
		*/
		function orderedForView(list) {
			const ids = new Set(list.map((choice) => choice.id));
			const roots = list.filter((choice) => choice.id === choice.rootId || !ids.has(choice.rootId));
			const rootIds = new Set(roots.map((choice) => choice.id));
			const children = /* @__PURE__ */ new Map();
			for (const choice of list) {
				if (rootIds.has(choice.id)) continue;
				const bucket = children.get(choice.rootId) ?? [];
				bucket.push(choice);
				children.set(choice.rootId, bucket);
			}
			const out = [];
			for (const root of roots) {
				out.push(root);
				const kids = (children.get(root.id) ?? []).slice().sort((a, b) => a.depth - b.depth || b.updatedAt - a.updatedAt || a.title.localeCompare(b.title));
				out.push(...kids);
			}
			return out;
		}
		/** Match the themed popovers used elsewhere in the plugin. */
		function ModePicker({ mode, disabled, t, onChange }) {
			const [open, setOpen] = (0, react.useState)(false);
			const root = (0, react.useRef)(null);
			const trigger = (0, react.useRef)(null);
			const close = () => setOpen(false);
			usePickerDismiss(open, root, close);
			(0, react.useEffect)(() => {
				if (disabled) setOpen(false);
			}, [disabled]);
			const label = (value) => t(value === void 0 ? "settings.exemptions.follow" : `settings.mode.${value}`);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				ref: root,
				className: "dsh_notify_picker dsh_notify_exemptMode",
				onBlur: (event) => {
					if (!event.currentTarget.contains(event.relatedTarget)) close();
				},
				onKeyDown: (event) => {
					if (open && event.key === "Escape") {
						event.stopPropagation();
						close();
						trigger.current?.focus();
					}
				},
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					ref: trigger,
					className: "dsh_notify_pickerTrigger",
					disabled,
					"aria-label": t("settings.mode.label") + " · " + label(mode),
					"aria-expanded": open,
					onClick: () => setOpen(!open),
					children: [label(mode), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh_notify_pickerCaretSmall",
						"data-open": open,
						"aria-hidden": "true"
					})]
				}), open && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dsh_notify_pickerPanel",
					role: "group",
					"aria-label": t("settings.mode.label"),
					children: [void 0, ...NOTIFY_MODES].map((value) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						"aria-pressed": value === mode,
						className: "dsh_notify_pickerOption" + (value === mode ? " is-selected" : ""),
						onClick: () => {
							onChange(value);
							close();
							trigger.current?.focus();
						},
						children: label(value)
					}, value ?? "global"))
				})]
			});
		}
		function ModeField({ mode, disabled, t, onChange }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				className: "dsh_notify_exemptModeField",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: "dsh_notify_exemptModeLabel",
					children: t("settings.mode.label")
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModePicker, {
					mode,
					disabled,
					t,
					onChange
				})]
			});
		}
		function ChildControls({ entry, disabled, t, onChange }) {
			const description = (0, react.useId)();
			const { children, ...self } = entry;
			const all = children === "all";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_children",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_exemptChildrenTitle",
						children: t("settings.exemptions.childrenTitle")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: "dsh_notify_childOption",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							type: "checkbox",
							checked: children !== void 0,
							disabled,
							"aria-describedby": description,
							onChange: (event) => onChange(event.target.checked ? {
								...self,
								children: "direct"
							} : self)
						}), t("settings.exemptions.include")]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_childDetails",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh_notify_rowDesc",
							id: description,
							children: t(children ? "settings.exemptions.inherit" : "settings.exemptions.includeOff")
						}), children && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
							className: "dsh_notify_childOption",
							children: [t("settings.exemptions.depth"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								type: "checkbox",
								className: "dsh_notify_switch",
								role: "switch",
								checked: all,
								disabled,
								"aria-describedby": description + "-depth",
								onChange: (event) => onChange({
									...self,
									children: event.target.checked ? "all" : "direct"
								})
							})]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: "dsh_notify_rowDesc",
							id: description + "-depth",
							children: t(all ? "settings.exemptions.all" : "settings.exemptions.direct")
						})] })]
					})
				]
			});
		}
		/**
		* Render active exemptions and the add-session picker.
		* @param props - settings, setter, translator and live picker model.
		* @returns the block.
		*/
		function ExemptionManager(props) {
			const t = props.t;
			const disabled = props.disabled === true;
			const data = (0, react.useSyncExternalStore)(props.subscribeSessionChoices, props.sessionChoices, props.sessionChoices);
			const [open, setOpen] = (0, react.useState)(false);
			const [query, setQuery] = (0, react.useState)("");
			/** 'root' | 'ungrouped' | 'ws:<workspaceId>' */
			const [view, setView] = (0, react.useState)("root");
			const [limit, setLimit] = (0, react.useState)(PAGE_SIZE);
			const [draftMode, setDraftMode] = (0, react.useState)();
			const [rounds, setRounds] = (0, react.useState)(String(3));
			const root = (0, react.useRef)(null);
			const searchRef = (0, react.useRef)(null);
			const addRef = (0, react.useRef)(null);
			const panelRef = (0, react.useRef)(null);
			const resetPanel = () => {
				setQuery("");
				setView("root");
				setLimit(PAGE_SIZE);
				setRounds(String(3));
				setDraftMode(void 0);
			};
			const close = () => {
				setOpen(false);
				resetPanel();
			};
			(0, react.useEffect)(() => {
				if (disabled && open) {
					setOpen(false);
					resetPanel();
				}
			}, [disabled, open]);
			(0, react.useEffect)(() => {
				if (open) searchRef.current?.focus();
			}, [open]);
			usePickerDismiss(open, root, close);
			const byId = (0, react.useMemo)(() => new Map(data.all.map((choice) => [choice.id, choice])), [data]);
			const searching = query.trim() !== "";
			const results = searching ? filterSessionChoices(data, query) : [];
			const workspaceId = view.startsWith("ws:") ? view.slice(3) : "";
			const viewWorkspace = workspaceId === "" ? void 0 : data.workspaces.find((group) => group.workspaceId === workspaceId);
			const rawViewSessions = view === "ungrouped" ? data.ungrouped : view === "root" ? [] : viewWorkspace?.sessions ?? [];
			const viewSessions = (0, react.useMemo)(() => orderedForView(rawViewSessions), [rawViewSessions]);
			const viewTitle = view === "ungrouped" ? t("settings.exemptions.ungrouped") : viewWorkspace?.title ?? "";
			(0, react.useLayoutEffect)(() => {
				if (!open) return void 0;
				const place = () => {
					if (addRef.current !== null && panelRef.current !== null) positionExemptPanel(addRef.current, panelRef.current);
				};
				place();
				window.addEventListener("resize", place);
				window.addEventListener("scroll", place, true);
				return () => {
					window.removeEventListener("resize", place);
					window.removeEventListener("scroll", place, true);
				};
			}, [
				open,
				view,
				query,
				results.length,
				limit,
				disabled
			]);
			const startView = (next) => {
				setView(next);
				setQuery("");
				setLimit(PAGE_SIZE);
			};
			const onQuery = (value) => {
				setQuery(value);
				setLimit(PAGE_SIZE);
			};
			/** Parse the rounds field: empty means the default, anything else clamps 1..99. */
			const parsedRounds = () => {
				const text = rounds.trim();
				return text === "" ? 3 : clampRounds(Number(text));
			};
			/** Short source label for one session row. */
			const metaOf = (choice) => {
				if (!choice.isSubagent) return choice.workspaceTitle ?? t("settings.exemptions.ungrouped");
				const parent = choice.parentTitle ?? choice.workspaceTitle;
				return parent === void 0 ? t("settings.exemptions.subagentBadge") : t("settings.exemptions.subagentOf", { parent });
			};
			const choose = (choice) => {
				const entries = addExemption(props.settings.exemptions, choice.id, parsedRounds(), draftMode);
				props.set({ exemptions: entries });
				close();
			};
			const replace = (next) => {
				props.set({ exemptions: props.settings.exemptions.map((entry) => entry.sessionId === next.sessionId ? next : entry) });
			};
			const remove = (exemption) => {
				props.set({ exemptions: removeExemption(props.settings.exemptions, exemption.sessionId) });
			};
			const more = (total) => total <= limit ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				className: "dsh_notify_button dsh_notify_exemptMore",
				disabled,
				onClick: () => {
					setLimit(limit + PAGE_SIZE);
				},
				children: t("settings.exemptions.showMore", { count: String(total - limit) })
			});
			const option = (choice, context) => {
				const existing = props.settings.exemptions.find((entry) => entry.sessionId === choice.id);
				const depthClass = choice.isSubagent && choice.depth > 0 ? choice.depth > 1 ? " dsh_notify_exemptOptionSub dsh_notify_exemptOptionSubDeep" : " dsh_notify_exemptOptionSub" : "";
				const contextLabel = context ? choice.workspaceTitle ?? t("settings.exemptions.ungrouped") : void 0;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
					type: "button",
					className: "dsh_notify_pickerOption dsh_notify_exemptOption" + (choice.isSubagent ? " dsh_notify_exemptOptionAgent" : " dsh_notify_exemptOptionMain") + depthClass,
					disabled,
					onClick: () => {
						choose(choice);
					},
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: "dsh_notify_exemptOptionBody",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: "dsh_notify_exemptOptionTitleRow",
							children: [
								choice.isSubagent && choice.depth > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsh_notify_exemptBranch",
									"aria-hidden": "true",
									children: "↳"
								}) : null,
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsh_notify_exemptOptionTitle",
									children: choice.title
								}),
								choice.isSubagent ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsh_notify_exemptBadge dsh_notify_exemptBadgeSubagent",
									children: t("settings.exemptions.subagentBadge")
								}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsh_notify_exemptBadge dsh_notify_exemptBadgeParent",
									children: t("settings.exemptions.parentBadge")
								}),
								existing === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: "dsh_notify_exemptBadge dsh_notify_exemptBadgeActive",
									children: t("settings.exemptions.already", { rounds: String(existing.roundsLeft) })
								})
							]
						}), choice.isSubagent && choice.parentTitle !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: "dsh_notify_exemptParent",
							children: t("settings.exemptions.fromParent", { parent: choice.parentTitle })
						}) : null]
					}), contextLabel === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh_notify_exemptTag",
						children: contextLabel
					})]
				}) }, choice.id);
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_scopeGroup",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_scopeSubtitle",
						children: t("settings.scope.exemptTitle")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_rowDesc",
						children: t("settings.scope.exemptDesc")
					}),
					props.settings.exemptions.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_exemptEmpty",
						children: t("settings.exemptions.empty")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_exemptList",
						children: props.settings.exemptions.map((exemption) => {
							const choice = byId.get(exemption.sessionId);
							return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_exemptRow",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: "dsh_notify_exemptRowMain",
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsh_notify_exemptTitle",
											children: choice?.title ?? t("settings.exemptions.unknown")
										}), choice === void 0 ? null : choice.isSubagent ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsh_notify_exemptBadge dsh_notify_exemptBadgeSubagent",
											children: t("settings.exemptions.subagentBadge")
										}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsh_notify_exemptBadge dsh_notify_exemptBadgeParent",
											children: t("settings.exemptions.parentBadge")
										})]
									}),
									choice === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh_notify_exemptTag",
										children: metaOf(choice)
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh_notify_exemptTag",
										children: t("settings.exemptions.remaining", { rounds: String(exemption.roundsLeft) })
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModeField, {
										t,
										disabled,
										mode: exemption.mode,
										onChange: (value) => {
											const { mode, ...rest } = exemption;
											replace(value === void 0 ? rest : {
												...rest,
												mode: value
											});
										}
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_iconButton dsh_notify_danger",
										disabled,
										"aria-label": t("settings.exemptions.removeLabel", { title: choice?.title ?? t("settings.exemptions.unknown") }),
										onClick: () => {
											remove(exemption);
										},
										children: t("settings.exemptions.remove")
									}),
									choice?.isSubagent === false && /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ChildControls, {
										entry: exemption,
										t,
										disabled,
										onChange: replace
									})
								]
							}, exemption.sessionId);
						})
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_exemptAddWrap",
						ref: root,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							ref: addRef,
							type: "button",
							className: "dsh_notify_button",
							"aria-haspopup": "dialog",
							"aria-expanded": open,
							disabled,
							onClick: () => {
								if (open) close();
								else {
									resetPanel();
									setOpen(true);
								}
							},
							children: t("settings.exemptions.add")
						}), !open ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							ref: panelRef,
							className: "dsh_notify_pickerPanel dsh_notify_exemptPicker",
							role: "dialog",
							"aria-label": t("settings.exemptions.pickerTitle"),
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_exemptPanelHead",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: "dsh_notify_exemptPanelTitle",
										children: t("settings.exemptions.pickerTitle")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_exemptClose",
										"aria-label": t("settings.exemptions.close"),
										disabled,
										onClick: () => {
											close();
										},
										children: "×"
									})]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_exemptPickerHint",
									children: t("settings.exemptions.pickerHint")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									ref: searchRef,
									className: "dsh_notify_exemptSearch",
									type: "search",
									disabled,
									value: query,
									placeholder: t("settings.exemptions.search"),
									"aria-label": t("settings.exemptions.search"),
									onChange: (event) => {
										onQuery(event.target.value);
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_exemptRoundsRow",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
											className: "dsh_notify_exemptRoundsLabel",
											htmlFor: "dsh-notify-exempt-rounds",
											children: t("settings.exemptions.roundsLabel")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
											id: "dsh-notify-exempt-rounds",
											className: "dsh_notify_number",
											type: "number",
											min: 1,
											max: 99,
											value: rounds,
											onChange: (event) => {
												setRounds(event.target.value);
											},
											disabled,
											onBlur: () => {
												setRounds(String(parsedRounds()));
											}
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsh_notify_exemptTag",
											children: t("settings.exemptions.roundsUnit")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ModeField, {
											t,
											disabled,
											mode: draftMode,
											onChange: setDraftMode
										})
									]
								}),
								searching ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [results.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_pickerEmpty",
									children: t("settings.exemptions.searchEmpty")
								}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_exemptResultCount",
									children: t("settings.exemptions.searchCount", { count: String(results.length) })
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
									className: "dsh_notify_pickerList",
									children: results.slice(0, limit).map((choice) => option(choice, true))
								})] }), more(results.length)] }) : view === "root" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_pickerSection",
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										className: "dsh_notify_pickerHeader dsh_notify_exemptNavRow",
										disabled,
										onClick: () => {
											startView("ungrouped");
										},
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_pickerHeaderLabel",
												children: t("settings.exemptions.ungrouped")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_pickerCount",
												children: t("settings.exemptions.ungroupedCount", { count: String(data.ungrouped.length) })
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_exemptChevron",
												"aria-hidden": "true",
												children: "›"
											})
										]
									})
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_pickerSection",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh_notify_pickerHeader dsh_notify_pickerHeaderStatic",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_pickerHeaderLabel",
												children: t("settings.exemptions.workspaces")
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_pickerCount",
												children: t("settings.exemptions.workspaceCount", { count: String(data.workspaces.length) })
											})]
										}),
										data.workspaces.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh_notify_pickerEmpty",
											children: t("settings.exemptions.workspacesEmpty")
										}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
											className: "dsh_notify_pickerList",
											children: data.workspaces.slice(0, limit).map((group) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
												type: "button",
												className: "dsh_notify_pickerOption dsh_notify_exemptOption dsh_notify_exemptWorkspaceRow",
												title: group.path,
												disabled,
												onClick: () => {
													startView("ws:" + group.workspaceId);
												},
												children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh_notify_exemptOptionTitle",
														children: group.title
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh_notify_exemptTag",
														children: t("settings.exemptions.sessionCount", { count: String(group.sessions.length) })
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh_notify_exemptChevron",
														"aria-hidden": "true",
														children: "›"
													})
												]
											}) }, group.workspaceId))
										}),
										more(data.workspaces.length)
									]
								})] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_pickerSection",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
										type: "button",
										className: "dsh_notify_pickerHeader dsh_notify_exemptNavRow",
										disabled,
										onClick: () => {
											startView("root");
										},
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
											className: "dsh_notify_pickerHeaderLabel",
											children: ["← ", viewTitle]
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: "dsh_notify_pickerCount",
											children: t("settings.exemptions.sessionCount", { count: String(viewSessions.length) })
										})]
									}), viewSessions.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsh_notify_pickerEmpty",
										children: t("settings.exemptions.sessionsEmpty")
									}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
										className: "dsh_notify_pickerList",
										children: viewSessions.slice(0, limit).map((choice) => option(choice, false))
									})]
								}), more(viewSessions.length)] })
							]
						})]
					})
				]
			});
		}
		//#endregion
		//#region src/client/SettingsSection.tsx
		/**
		* The settings-page section, three cards.
		*
		*  1. Desktop notifications, delivery, session filters and exemptions.
		*  2. Eight situations, grouped by turn outcomes and pending requests.
		*  3. Per-situation sounds, text, reminders, custom libraries and cache management.
		*
		* Every control writes straight through to the persisted store, except the
		* sound and text libraries, which live in the host (a folder and a JSON file).
		*/
		/** Human-readable byte size for the cache row. */
		function formatBytes(bytes) {
			if (bytes < 1024) return String(bytes) + " B";
			if (bytes < 1048576) return (bytes / 1024).toFixed(0) + " KB";
			return (bytes / 1024 / 1024).toFixed(1) + " MB";
		}
		/**
		* One native-checkbox preference row.
		*
		* The hit area is deliberately small: only the checkbox itself and the title
		* text toggle it. Wrapping the whole row in a label made a stray click anywhere
		* on the card flip a setting (user feedback: the target was too large).
		*/
		function Toggle(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: props.disabled === true ? "dsh_notify_row dsh_notify_rowDisabled" : "dsh_notify_row",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
					id: props.id,
					type: "checkbox",
					checked: props.checked,
					disabled: props.disabled === true,
					onChange: (event) => {
						props.onChange(event.target.checked);
					}
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh_notify_rowText",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
						className: "dsh_notify_rowLabel",
						htmlFor: props.id,
						children: props.label
					}), props.desc === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: "dsh_notify_rowDesc",
						children: props.desc
					})]
				})]
			});
		}
		/** A collapsed/expanded block inside the customization card. */
		function Collapse(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_customRow dsh_notify_collapse",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "dsh_notify_collapseHeader",
						id: props.id,
						"aria-expanded": props.open,
						"aria-controls": props.open ? props.id + "-body" : void 0,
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
							props.count !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_collapseCount",
								children: props.count
							})
						]
					}),
					props.description === void 0 ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_collapseDesc",
						children: props.description
					}),
					props.open ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						id: props.id + "-body",
						className: "dsh_notify_collapseBody",
						children: props.children
					}) : null
				]
			});
		}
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
		/** The subagent gears, in presentation order; SUBAGENT_MODES is the domain. */
		const SUBAGENT_GEARS = [
			{
				value: "silent",
				labelKey: "settings.situations.subagentSilent",
				descKey: "settings.situations.subagentSilentDesc"
			},
			{
				value: "quiet",
				labelKey: "settings.situations.subagentQuiet",
				descKey: "settings.situations.subagentQuietDesc"
			},
			{
				value: "all",
				labelKey: "settings.situations.subagentAll",
				descKey: "settings.situations.subagentAllDesc"
			}
		];
		/** The viewed-session choices, in presentation order. */
		const VIEWED_OPTIONS = [
			{
				value: "background",
				labelKey: "settings.scope.viewedBackground",
				descKey: "settings.scope.viewedBackgroundDesc"
			},
			{
				value: "always",
				labelKey: "settings.scope.viewedAlways",
				descKey: "settings.scope.viewedAlwaysDesc"
			},
			{
				value: "none",
				labelKey: "settings.scope.none",
				descKey: "settings.scope.noneDesc"
			},
			{
				value: "current",
				labelKey: "settings.scope.current",
				descKey: "settings.scope.currentDesc"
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
		/** Display label of each reminder style. */
		const REMIND_MODE_KEYS = {
			once: "settings.remind.mode.once",
			repeat: "settings.remind.mode.repeat",
			sticky: "settings.remind.mode.sticky"
		};
		/** One-line explanation of each reminder style. */
		const REMIND_MODE_DESC = {
			once: "settings.remind.mode.onceDesc",
			repeat: "settings.remind.mode.repeatDesc",
			sticky: "settings.remind.mode.stickyDesc"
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
		/** Inherit the settings navigation's size and selected colour: a small bell. */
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
		/** Keep display preferences separate from notification state. */
		function useLayoutFlag(name) {
			const key = "dsh-notify-desktop.layout." + name;
			const [active, setActive] = (0, react.useState)(() => {
				try {
					return localStorage.getItem(key) === "1";
				} catch {
					return false;
				}
			});
			return [active, () => {
				setActive(!active);
				try {
					localStorage.setItem(key, active ? "0" : "1");
				} catch {}
			}];
		}
		function CardHeading({ title, children, id, folded, toggle, t }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_cardHead",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: "dsh_notify_cardTitle",
					children: title
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: "dsh_notify_tools",
					children: [children, /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: "dsh_notify_outline",
						"aria-expanded": !folded,
						"aria-controls": id,
						onClick: toggle,
						children: [t(folded ? "settings.cards.expand" : "settings.cards.collapse"), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							"aria-hidden": "true",
							className: "dsh_notify_pickerCaretSmall",
							"data-open": !folded
						})]
					})]
				})]
			});
		}
		/** The two rows share a disclosure but keep their own requests and feedback. */
		function useCacheControls(kind, open, props) {
			const { tr: t, cacheInfo, clearCache } = props;
			const [info, setInfo] = (0, react.useState)(null);
			const [busy, setBusy] = (0, react.useState)(false);
			const [result, setResult] = (0, react.useState)(null);
			const revision = (0, react.useRef)(0);
			(0, react.useEffect)(() => {
				if (!open) return;
				setResult(null);
				const request = ++revision.current;
				cacheInfo(kind).catch(() => null).then((next) => {
					if (request === revision.current) setInfo(next);
				});
			}, [
				cacheInfo,
				kind,
				open
			]);
			async function clear() {
				if (busy || info === null) return;
				if (!info.files) {
					setResult("empty");
					return;
				}
				revision.current++;
				setBusy(true);
				setResult(null);
				const removed = await clearCache(kind).catch(() => null);
				setResult(removed ?? "failed");
				if (removed !== null) {
					const request = ++revision.current;
					const remaining = await cacheInfo(kind).catch(() => null);
					if (request === revision.current) setInfo(remaining);
				}
				setBusy(false);
			}
			const usage = info === null ? t("settings.cache.unavailable") : !info.files ? t("settings.cache.empty") : fmt(t("settings.cache.inUse"), {
				files: String(info.files),
				size: formatBytes(info.bytes)
			});
			const label = t(kind === "volume" ? "settings.cache.label" : "settings.cache.transcode");
			const note = result === null ? null : result === "failed" ? t("settings.cache.failed") : result === "empty" ? t("settings.cache.emptyResult") : fmt(t("settings.cache.cleared"), {
				files: String(result.files),
				size: formatBytes(result.bytes)
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: "dsh_notify_cacheBlock",
				role: "group",
				"aria-label": label,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_customControls",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_soundLabel",
								children: label
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_cacheText",
								children: usage
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: "dsh_notify_button",
								"aria-label": t("settings.cache.clear") + " · " + label,
								"aria-disabled": busy || !info?.files,
								"aria-busy": busy,
								onClick: () => {
									clear();
								},
								children: busy ? t("settings.cache.clearing") : t("settings.cache.clear")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: "dsh_notify_rowDesc",
						children: kind === "volume" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
							t("settings.cache.hint"),
							" ",
							t("settings.cache.desc")
						] }) : t("settings.cache.transcodeDesc")
					}),
					note !== null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						role: "status",
						className: result === "failed" ? "dsh_notify_warn" : "dsh_notify_note",
						children: note
					})
				]
			});
		}
		/**
		* The notification settings section.
		* @param props - section props supplied by the settings slot.
		* @returns the rendered section.
		*/
		function NotifySettingsSection(props) {
			const settings = (0, react.useSyncExternalStore)(props.store.subscribe, props.store.getSnapshot);
			const language = (0, react.useSyncExternalStore)(props.subscribeLanguage, props.language);
			const texts = (0, react.useSyncExternalStore)(props.texts.subscribe, props.texts.getSnapshot);
			const [error, setError] = (0, react.useState)(null);
			const [library, setLibrary] = (0, react.useState)({
				author: [],
				custom: [],
				ffmpeg: true
			});
			const [libraryNote, setLibraryNote] = (0, react.useState)(null);
			const [soundConfirm, setSoundConfirm] = (0, react.useState)(null);
			const [renaming, setRenaming] = (0, react.useState)(null);
			const [renameDraft, setRenameDraft] = (0, react.useState)("");
			const [situationsFolded, toggleSituations] = useLayoutFlag("situationsFolded");
			const [customFolded, toggleCustom] = useLayoutFlag("customFolded");
			const [parallel, toggleParallel] = useLayoutFlag("parallel");
			const [cacheOpen, setCacheOpen] = (0, react.useState)(false);
			const [soundsOpen, setSoundsOpen] = (0, react.useState)(false);
			const [textsOpen, setTextsOpen] = (0, react.useState)(false);
			const [reminderOpen, setReminderOpen] = (0, react.useState)(false);
			const reminderPicker = (0, react.useRef)(null);
			const [testBusy, setTestBusy] = (0, react.useState)(false);
			const t = props.tr;
			const volumeCache = useCacheControls("volume", cacheOpen, props);
			const transcodeCache = useCacheControls("transcode", cacheOpen, props);
			const readLibrary = props.loadLibrary;
			const formEnabled = settings.enabled;
			(0, react.useEffect)(() => {
				readLibrary().then((next) => {
					setLibrary(next);
				}, () => void 0);
			}, [readLibrary]);
			usePickerDismiss(reminderOpen, reminderPicker, () => setReminderOpen(false));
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
					setError(t("settings.soundLibrary.addFailed"));
					return;
				}
				setError(null);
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
				if (fromLibrary && !known) {
					setError(t("settings.soundLibrary.missing"));
					return;
				}
				setError(null);
				props.previewScenario(scenario);
			};
			/** The label of one situation. */
			const scenarioLabel = (scenario) => t(SCENARIOS[scenario].label);
			/** The placeholder values one editor preview renders with. */
			const previewParts = (scenario) => ({
				session: t("notify.previewSession"),
				workspace: t("notify.previewWorkspace"),
				status: t(shortScenarioKey(scenario)),
				body: t("notify.previewSampleBody"),
				minutes: String(settings.remindAfterMinutes)
			});
			const previewFallback = (scenario) => fallbackBody(scenario, t, settings.remindAfterMinutes);
			const renderSwitch = (scenario) => {
				const { field, label, example } = SCENARIOS[scenario];
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Toggle, {
					id: "dsh-notify-" + field,
					checked: settings[field],
					disabled: !formEnabled,
					label: t(label),
					desc: t(example),
					onChange: (checked) => props.set({ [field]: checked })
				}, field);
			};
			const visibleScenarios = SCENARIO_IDS.filter((scenario) => scenarioEnabled(settings, scenario));
			const textCount = SCENARIO_IDS.reduce((sum, scenario) => sum + texts[scenario].length, 0);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: "dsh_notify_section",
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_card",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_cardHead",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_cardHeadText",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsh_notify_tools dsh_notify_links",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh_notify_cardTitle",
												children: t("settings.title")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("a", {
												className: "dsh_notify_outline",
												href: "https://github.com/paleech0/dsh-notify-desktop",
												target: "_blank",
												rel: "noopener noreferrer",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
													"aria-hidden": "true",
													width: "15",
													height: "15",
													viewBox: "0 0 24 24",
													fill: "currentColor",
													children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M12 .8a11.4 11.4 0 0 0-3.6 22.2c.6.1.8-.25.8-.55v-2.1c-3.2.7-3.9-1.35-3.9-1.35-.5-1.3-1.27-1.65-1.27-1.65-1-.7.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.02 1.74 2.68 1.24 3.34.95.1-.74.4-1.24.73-1.52-2.56-.29-5.24-1.28-5.24-5.67 0-1.25.45-2.27 1.18-3.07-.12-.29-.51-1.46.12-3.04 0 0 .96-.31 3.15 1.17a11 11 0 0 1 5.74 0c2.19-1.48 3.15-1.17 3.15-1.17.63 1.58.24 2.75.12 3.04a4.4 4.4 0 0 1 1.18 3.07c0 4.4-2.69 5.38-5.25 5.67.42.36.78 1.05.78 2.13v3.06c0 .3.21.65.8.55A11.4 11.4 0 0 0 12 .8Z" })
												}), "GitHub"]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("a", {
												className: "dsh_notify_outline",
												href: "https://github.com/paleech0/dsh-notify-desktop/issues/new/choose",
												target: "_blank",
												rel: "noopener noreferrer",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
													"aria-hidden": "true",
													width: "15",
													height: "15",
													viewBox: "0 0 24 24",
													fill: "none",
													stroke: "currentColor",
													strokeWidth: "1.7",
													strokeLinejoin: "round",
													children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M10 20H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v5M7 8h9M7 12h5m1 6 6-6 3 3-6 6-4 1z" })
												}), t("settings.feedback")]
											})
										]
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsh_notify_cardDesc",
										children: t("settings.subtitle")
									})]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_langSwitch",
									role: "group",
									"aria-label": t("settings.language.label"),
									"data-language": language,
									children: LANGUAGE_OPTIONS.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										className: "dsh_notify_langOption",
										"aria-pressed": settings.language === option.value,
										title: option.value === "auto" ? t("settings.language.autoHint") : void 0,
										onClick: () => {
											props.setLanguage(option.value);
										},
										children: t(option.labelKey)
									}, option.value))
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_master",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("label", {
										className: "dsh_notify_rowLabel",
										htmlFor: "dsh-notify-enabled",
										children: t("settings.enabled")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										type: "checkbox",
										role: "switch",
										id: "dsh-notify-enabled",
										className: "dsh_notify_switch",
										checked: settings.enabled,
										"aria-describedby": "dsh-notify-enabled-desc",
										onChange: (event) => props.set({ enabled: event.target.checked })
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										id: "dsh-notify-enabled-desc",
										className: "dsh_notify_rowDesc",
										children: t("settings.enabledDesc")
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_testBlock",
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
									type: "button",
									className: "dsh_notify_button",
									disabled: !formEnabled || testBusy,
									onClick: () => {
										if (testBusy) return;
										setTestBusy(true);
										props.sendTest();
										window.setTimeout(() => setTestBusy(false), 2e3);
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
										"aria-hidden": "true",
										width: "15",
										height: "15",
										viewBox: "0 0 24 24",
										fill: "none",
										stroke: "currentColor",
										strokeWidth: "1.8",
										strokeLinejoin: "round",
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M22 2 15 22 10 14 2 9 22 2Zm0 0L10 14" })
									}), testBusy ? t("settings.test.sending") : t("settings.test.button")]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_rowDesc",
									children: t("settings.test.desc")
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_modeBlock",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsh_notify_modeLabel",
										children: t("settings.mode.label")
									}),
									MODES.map((mode) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: formEnabled ? "dsh_notify_modeRow" : "dsh_notify_modeRow dsh_notify_modeRowDisabled",
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
											className: "dsh_notify_modeHit",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												type: "radio",
												name: "dsh-notify-mode",
												disabled: !formEnabled,
												checked: settings.mode === mode.value,
												onChange: () => {
													props.set({ mode: mode.value });
												}
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_rowLabel",
												children: t(mode.labelKey)
											})]
										})
									}, mode.value)),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsh_notify_rowDesc",
										children: t("settings.mode.desc")
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_scopeBlock",
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: "dsh_notify_scopeTitle",
										children: t("settings.scope.title")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsh_notify_scopeGroup",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh_notify_scopeSubtitle",
												children: t("settings.scope.viewedTitle")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh_notify_rowDesc",
												children: t("settings.scope.viewedDesc")
											}),
											settings.viewedSessionMode === "never" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh_notify_legacy",
												children: t("settings.scope.legacy")
											}),
											VIEWED_OPTIONS.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: formEnabled ? "dsh_notify_modeRow" : "dsh_notify_modeRow dsh_notify_modeRowDisabled",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
													className: "dsh_notify_modeHit",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
														type: "radio",
														name: "dsh-notify-viewed-session-mode",
														id: "dsh-notify-viewed-" + option.value,
														disabled: !formEnabled,
														checked: settings.viewedSessionMode === option.value,
														onChange: () => {
															props.set({ viewedSessionMode: option.value });
														}
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh_notify_rowLabel",
														children: t(option.labelKey)
													})]
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: "dsh_notify_rowDesc dsh_notify_modeDesc",
													children: t(option.descKey)
												})]
											}, option.value))
										]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsh_notify_scopeGroup",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh_notify_scopeSubtitle",
												children: t("settings.situations.subagentTitle")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
												className: "dsh_notify_rowDesc",
												children: t("settings.situations.subagentDesc")
											}),
											SUBAGENT_GEARS.map((gear) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: formEnabled ? "dsh_notify_modeRow" : "dsh_notify_modeRow dsh_notify_modeRowDisabled",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
													className: "dsh_notify_modeHit",
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
														type: "radio",
														name: "dsh-notify-subagent-mode",
														id: "dsh-notify-subagent-" + gear.value,
														disabled: !formEnabled,
														checked: settings.subagentMode === gear.value,
														onChange: () => {
															props.set({ subagentMode: gear.value });
														}
													}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh_notify_rowLabel",
														children: t(gear.labelKey)
													})]
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
													className: "dsh_notify_rowDesc dsh_notify_modeDesc",
													children: t(gear.descKey)
												})]
											}, gear.value))
										]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ExemptionManager, {
										settings,
										set: props.set,
										t,
										sessionChoices: props.sessionChoices,
										subscribeSessionChoices: props.subscribeSessionChoices,
										disabled: !formEnabled
									})
								]
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_card",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(CardHeading, {
							title: t("settings.situations.title"),
							id: "dsh-notify-events",
							folded: situationsFolded,
							toggle: toggleSituations,
							t,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: "dsh_notify_count",
								children: t("settings.cards.count", { count: String(visibleScenarios.filter((id) => id !== "reminder").length) })
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								className: "dsh_notify_outline",
								"aria-pressed": parallel,
								onClick: toggleParallel,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
									"aria-hidden": "true",
									width: "14",
									height: "14",
									viewBox: "0 0 16 16",
									fill: "none",
									stroke: "currentColor",
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
										x: "1",
										y: "2",
										width: "14",
										height: "12",
										rx: "2"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: parallel ? "M1 8h14" : "M8 2v12" })]
								}), t(parallel ? "settings.cards.stack" : "settings.cards.parallel")]
							})]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							hidden: situationsFolded,
							id: "dsh-notify-events",
							className: "dsh_notify_cardBody",
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: "dsh_notify_cardDesc",
								children: t("settings.situations.desc")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: "dsh_notify_eventGroups",
								"data-parallel": parallel,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_subcard",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh_notify_subcardTitle",
											children: t("settings.situations.turnTitle")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh_notify_rowDesc",
											children: t("settings.situations.turnDesc")
										}),
										OUTCOMES.map(renderSwitch)
									]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_subcard",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh_notify_subcardTitle",
											children: t("settings.situations.pendingTitle")
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh_notify_rowDesc",
											children: t("settings.situations.pendingDesc")
										}),
										PENDING.map(renderSwitch)
									]
								})]
							})]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: "dsh_notify_card",
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(CardHeading, {
							title: t("settings.customize.title"),
							id: "dsh-notify-custom",
							folded: customFolded,
							toggle: () => {
								setReminderOpen(false);
								toggleCustom();
							},
							t
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							id: "dsh-notify-custom",
							hidden: customFolded,
							className: "dsh_notify_cardBody",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_cardDesc",
									children: t("settings.customize.desc")
								}),
								error === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_error",
									children: error
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: "dsh_notify_scenarios",
									children: visibleScenarios.map((scenario) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: "dsh_notify_scenarioRow",
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_scenarioName",
												children: scenarioLabel(scenario)
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_rowPrefix",
												children: t("settings.scenario.sound")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(SoundPicker, {
												value: settings.sounds[scenario],
												volume: settings.volumes[scenario],
												library,
												labelOf: soundLabel,
												t,
												disabled: !formEnabled,
												onPick: (chosen) => {
													const nextSounds = {
														...settings.sounds,
														[scenario]: chosen
													};
													props.set({ sounds: nextSounds });
												},
												onVolume: (volume) => {
													const nextVolumes = {
														...settings.volumes,
														[scenario]: volume
													};
													props.set({ volumes: nextVolumes });
												}
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_rowPrefix",
												children: t("settings.scenario.text")
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)(TextPicker, {
												value: settings.texts[scenario],
												options: texts[scenario],
												t,
												disabled: !formEnabled,
												onPick: (chosen) => {
													const nextTexts = {
														...settings.texts,
														[scenario]: chosen
													};
													props.set({ texts: nextTexts });
												}
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
												type: "button",
												className: "dsh_notify_button dsh_notify_scenarioPreview",
												disabled: !formEnabled,
												onClick: () => {
													if (!library.ffmpeg && needsFfmpeg(settings.sounds[scenario])) {
														setError(t("settings.soundLibrary.ffmpegPreview"));
														return;
													}
													preview(scenario);
												},
												children: t("settings.scenario.preview")
											})
										]
									}, scenario))
								}),
								visibleScenarios.includes("reminder") ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: "dsh_notify_remindBlock",
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh_notify_remindRow",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_remindLabel",
												children: t("settings.remind.prefix")
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh_notify_remindControl",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
													className: "dsh_notify_number",
													type: "number",
													min: 1,
													max: 240,
													disabled: !formEnabled,
													value: settings.remindAfterMinutes,
													onChange: (event) => {
														const next = Number(event.target.value);
														if (Number.isFinite(next)) props.set({ remindAfterMinutes: next });
													}
												}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
													className: "dsh_notify_remindHint",
													children: t("settings.remind.suffix")
												})]
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh_notify_remindRow",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_remindLabel",
												children: t("settings.remind.modeLabel")
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
												className: "dsh_notify_remindControl",
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
													className: "dsh_notify_picker dsh_notify_remindPicker",
													ref: reminderPicker,
													children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
														type: "button",
														className: "dsh_notify_pickerTrigger",
														"aria-haspopup": "listbox",
														"aria-expanded": reminderOpen,
														disabled: !formEnabled,
														onClick: () => {
															setReminderOpen(!reminderOpen);
														},
														children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh_notify_pickerValue",
															children: t(REMIND_MODE_KEYS[settings.reminderMode])
														}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
															className: "dsh_notify_pickerCaret",
															"aria-hidden": "true"
														})]
													}), !reminderOpen ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
														className: "dsh_notify_pickerPanel dsh_notify_remindPanel",
														role: "listbox",
														"aria-label": t("settings.remind.modeLabel"),
														children: REMINDER_MODES.map((mode) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
															type: "button",
															role: "option",
															"aria-selected": settings.reminderMode === mode,
															className: "dsh_notify_pickerOption dsh_notify_remindOption" + (settings.reminderMode === mode ? " is-selected" : ""),
															onClick: () => {
																props.set({ reminderMode: mode });
																setReminderOpen(false);
															},
															children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
																className: "dsh_notify_remindCheck",
																"aria-hidden": "true",
																children: settings.reminderMode === mode ? "✓" : ""
															}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
																className: "dsh_notify_remindOptionLabel",
																children: t(REMIND_MODE_KEYS[mode])
															})]
														}, mode))
													})]
												}), settings.reminderMode === "repeat" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh_notify_remindHint",
														children: t("settings.remind.every")
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
														className: "dsh_notify_number",
														type: "number",
														min: 1,
														max: 240,
														disabled: !formEnabled,
														value: settings.remindEveryMinutes,
														onChange: (event) => {
															const next = Number(event.target.value);
															if (Number.isFinite(next)) props.set({ remindEveryMinutes: next });
														}
													}),
													/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
														className: "dsh_notify_remindHint",
														children: t("settings.remind.everySuffix")
													})
												] }) : null]
											})]
										}),
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
											className: "dsh_notify_remindDesc",
											children: t(REMIND_MODE_DESC[settings.reminderMode])
										})
									]
								}) : null,
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Collapse, {
									id: "dsh-notify-sounds",
									title: t("settings.soundLibrary.title"),
									description: t("settings.soundLibrary.hint"),
									count: fmt(t("settings.soundLibrary.count"), { count: String(library.custom.length) }),
									open: soundsOpen,
									onToggle: () => {
										setSoundsOpen(!soundsOpen);
									},
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
											className: "dsh_notify_customControls",
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: "dsh_notify_cacheText",
												children: library.custom.length === 0 ? t("settings.soundLibrary.empty") : fmt(t("settings.soundLibrary.count"), { count: String(library.custom.length) })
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
										})
									]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Collapse, {
									id: "dsh-notify-texts",
									title: t("settings.textLibrary.title"),
									description: t("settings.textLibrary.desc"),
									count: fmt(t("settings.textLibrary.count"), { count: String(textCount) }),
									open: textsOpen,
									onToggle: () => {
										setTextsOpen(!textsOpen);
									},
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(TextManager, {
										scenarios: visibleScenarios,
										library: texts,
										t,
										labelOf: scenarioLabel,
										partsOf: previewParts,
										fallbackOf: previewFallback,
										onSave: (scenario, draft, id) => props.texts.save(scenario, draft, id),
										onDelete: (scenario, id) => props.texts.remove(scenario, id)
									})
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Collapse, {
									id: "dsh-notify-cache",
									title: t("settings.cache.title"),
									description: t("settings.cache.description"),
									open: cacheOpen,
									onToggle: () => setCacheOpen(!cacheOpen),
									children: [volumeCache, transcodeCache]
								})
							]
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
		/** One subagent notification mode, or the default for anything unknown. */
		function clampSubagentMode(value) {
			return SUBAGENT_MODES.includes(value) ? value : DEFAULT_SETTINGS.subagentMode;
		}
		/** One viewed-session mode, or the default for anything unknown. */
		function clampViewedSessionMode(value) {
			return VIEWED_SESSION_MODES.includes(value) ? value : DEFAULT_SETTINGS.viewedSessionMode;
		}
		/**
		* Read the viewed-session mode, migrating the old two-boolean shape.
		* Old semantics: `notifyViewedUnfocused=false` muted the viewed session in all
		* states; otherwise `notifyForeground=false` always notified it. Anything
		* missing or malformed falls back to the default (notify only in background).
		*/
		function readViewedSessionMode(saved) {
			if (saved["viewedSessionMode"] !== void 0) return clampViewedSessionMode(saved["viewedSessionMode"]);
			if (saved["notifyViewedUnfocused"] === false) return "never";
			if (saved["notifyForeground"] === false) return "always";
			return DEFAULT_SETTINGS.viewedSessionMode;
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
		* Clamp the stored per-situation volumes back into 0..100, defaulting every
		* missing or malformed entry to 50 (the historical playback level).
		* @param value - whatever was persisted.
		* @returns a complete map, defaulted per situation.
		*/
		function clampVolumes(value) {
			const saved = value ?? {};
			const out = {};
			for (const scenario of SCENARIO_IDS) out[scenario] = clampSoundVolume(saved[scenario]);
			return out;
		}
		/** Title template shipped before session names and the subagent prefix were added. */
		const LEGACY_DEFAULT_TITLE_TEMPLATE = "{工作区} · {状态}";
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
			if ((normalizedTitle === "{类型}{会话} · {工作区} · {状态}" || normalizedTitle === LEGACY_DEFAULT_TITLE_TEMPLATE) && normalizedBody === "{内容}") return null;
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
					volumes: clampVolumes(saved["volumes"]),
					texts: clampTexts(saved["texts"]),
					legacyText,
					notifyCompleted: clampBoolean(saved["notifyCompleted"], DEFAULT_SETTINGS.notifyCompleted),
					notifyError: clampBoolean(saved["notifyError"], DEFAULT_SETTINGS.notifyError),
					notifyAborted: clampBoolean(saved["notifyAborted"], DEFAULT_SETTINGS.notifyAborted),
					notifyBlocked: clampBoolean(saved["notifyBlocked"], DEFAULT_SETTINGS.notifyBlocked),
					notifyMaxTokens: clampBoolean(saved["notifyMaxTokens"], DEFAULT_SETTINGS.notifyMaxTokens),
					subagentMode: clampSubagentMode(saved["subagentMode"]),
					notifyApproval: clampBoolean(saved["notifyApproval"], DEFAULT_SETTINGS.notifyApproval),
					notifyQuestion: clampBoolean(saved["notifyQuestion"], DEFAULT_SETTINGS.notifyQuestion),
					notifyPlanReview: clampBoolean(saved["notifyPlanReview"], DEFAULT_SETTINGS.notifyPlanReview),
					viewedSessionMode: readViewedSessionMode(saved),
					exemptions: clampExemptions(saved["exemptions"]),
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
						subagentMode: patch.subagentMode === void 0 ? snapshot.subagentMode : clampSubagentMode(patch.subagentMode),
						viewedSessionMode: patch.viewedSessionMode === void 0 ? snapshot.viewedSessionMode : clampViewedSessionMode(patch.viewedSessionMode),
						exemptions: patch.exemptions === void 0 ? snapshot.exemptions : clampExemptions(patch.exemptions),
						remindAfterMinutes: patch.remindAfterMinutes === void 0 ? snapshot.remindAfterMinutes : clampMinutes(patch.remindAfterMinutes),
						reminderMode: patch.reminderMode === void 0 ? snapshot.reminderMode : clampReminderMode(patch.reminderMode),
						remindEveryMinutes: patch.remindEveryMinutes === void 0 ? snapshot.remindEveryMinutes : clampMinutes(patch.remindEveryMinutes),
						sounds: patch.sounds === void 0 ? snapshot.sounds : clampSounds(patch.sounds),
						volumes: patch.volumes === void 0 ? snapshot.volumes : clampVolumes(patch.volumes),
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
`;
		/**
		* Keep one stylesheet and refresh its contents on a live plugin upgrade.
		* @param doc - the document to inject into (defaults to the ambient one).
		*/
		function adoptStyles(doc = typeof document === "undefined" ? void 0 : document) {
			if (doc === void 0) return;
			const current = doc.getElementById(STYLE_ID);
			if (current !== null) {
				if (current.tagName === "STYLE" && current.textContent !== cssText) current.textContent = cssText;
				return;
			}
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
		* Whether a due reminder may be delivered to the desktop notification.
		*
		* A reminder is consumed only when a delivery really happens. A wait that is due
		* while it is muted (the window focused on the viewed session, a subagent
		* switched to `silent` mid-wait) must stay unconsumed, so if the user later
		* backgrounds the window or changes the gear, the same reminder fires then.
		* `once` and `sticky` would otherwise lose the only reminder they are allowed.
		* An active exemption bypasses the two session-level rules; the caller's
		* `dueReminders` already enforces the master and situation switches.
		* @param settings - the live settings.
		* @param subagentSilent - whether the session is a non-exempt subagent on the `silent` gear.
		* @param viewedMatch - whether the session is the one being viewed.
		* @param focused - whether the window has focus.
		* @param exempt - whether the session has an active temporary exemption.
		* @returns whether the desktop notification should fire.
		*/
		function reminderDelivery(settings, subagentSilent, viewedMatch, focused, exempt = false) {
			if (exempt) return { desktop: true };
			if (subagentSilent) return { desktop: false };
			if (!sessionInScope(settings.viewedSessionMode, viewedMatch, focused)) return { desktop: false };
			return { desktop: true };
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
			const workspaces = () => {
				try {
					return ctx.get("workspaces");
				} catch {
					return;
				}
			};
			const recent = /* @__PURE__ */ new Map();
			const recentQuestions = /* @__PURE__ */ new Map();
			/** Cached picker model; rebuilt only when the session or workspace snapshot changes. */
			let cachedChoicesList;
			let cachedChoicesWorkspaces;
			let cachedChoices;
			const sessionChoices = () => {
				const list = sessions.list.getSnapshot();
				const ws = workspaces()?.list?.getSnapshot();
				if (cachedChoices !== void 0 && cachedChoicesList === list && cachedChoicesWorkspaces === ws) return cachedChoices;
				cachedChoicesList = list;
				cachedChoicesWorkspaces = ws;
				cachedChoices = buildSessionChoices(list, ws);
				return cachedChoices;
			};
			/** Subscribe to both snapshots so an open exemption picker follows live changes. */
			const subscribeSessionChoices = (listener) => {
				const offList = sessions.list.subscribe(listener);
				const offWorkspaces = workspaces()?.list?.subscribe(listener);
				return () => {
					offList();
					offWorkspaces?.();
				};
			};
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
			const sessionTitleOf = (row) => ({
				session: (row?.displayTitle || row?.title || "").trim(),
				workspace: workspaceName(row?.cwd).trim(),
				subagent: row?.origin === "subagent"
			});
			/** Look up a session's title fields from the current list snapshot. */
			const sessionTitleById = (sessionId) => {
				if (sessionId === "") return {
					session: "",
					workspace: "",
					subagent: false
				};
				const rows = sessions.list.getSnapshot().byId;
				return sessionTitleOf(rows[sessionId]);
			};
			function forSession(settings, state, id) {
				const match = resolveExemption(id, state.byId, settings.exemptions);
				const mode = match?.mode ?? settings.mode;
				return {
					match,
					effective: mode === settings.mode ? settings : {
						...settings,
						mode
					}
				};
			}
			const activate = (sessionId) => {
				activateSession({
					focusWindow: () => focusWindowRequest(),
					openSession: (id) => workspace?.openSession?.(id)
				}, sessionId);
			};
			/** Whether a session is a delegated child (a subagent row on the list). */
			const isSubagentSession = (sessionId) => sessionTitleById(sessionId).subagent;
			/**
			* Build the live title/body fields for one notification.
			* @param sessionId - the owning session, or '' for a sessionless service ask.
			* @param row - the list row when the caller already has it.
			* @param scenario - selects the localized short status.
			* @param body - the already-summarized body text.
			* @param minutes - reminder minutes only.
			* @returns the parts consumed by renderTitle/renderBody.
			*/
			const noticeParts = (sessionId, row, scenario, body, minutes) => {
				const names = row === void 0 ? sessionTitleById(sessionId) : sessionTitleOf(row);
				return {
					...names.session !== "" ? { session: names.session } : {},
					workspace: names.workspace,
					status: t(shortScenarioKey(scenario)),
					body,
					...names.subagent ? { kind: t("notify.subagentPrefix") } : {},
					...minutes !== void 0 ? { minutes } : {}
				};
			};
			/**
			* Compose one situation's popup text: its chosen template, or the built-in
			* one when the choice is `default` or the saved template vanished.
			* @param scenario - the situation being announced.
			* @param parts - the live placeholder values.
			* @returns the title and body to hand to the toast layer.
			*/
			const textFor = (scenario, parts) => {
				const settings = store.getSnapshot();
				const choice = settings.texts[scenario];
				const template = choice === "default" ? void 0 : templateOf(texts.getSnapshot(), scenario, choice);
				if (choice !== "default" && template === void 0) report("text template missing: " + scenario + " " + choice + " -> default");
				return {
					title: renderTitle(template?.title ?? "{类型}{会话} · {工作区} · {状态}", parts),
					body: renderBody(template?.body ?? "{内容}", parts, fallbackBody(scenario, t, settings.remindAfterMinutes))
				};
			};
			const deliver = (settings, { scenario, sound }, notice) => {
				const volume = settings.volumes[scenario];
				if (isSoundOnly(settings)) {
					playSoundOnly(sound, volume);
					return;
				}
				const minutes = scenario === "reminder" ? String(settings.remindAfterMinutes) : void 0;
				const parts = noticeParts(notice.sessionId, notice.row, scenario, plainSummary(notice.body), minutes);
				showToast({
					...textFor(scenario, parts),
					tag: notice.tag,
					sound,
					volume,
					onClick: notice.onClick,
					...notice.sticky === void 0 ? {} : { sticky: notice.sticky },
					...notice.sticky ? { dismissLabel: t("notify.dismiss") } : {}
				});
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
				if (resumeWait(key, ask.source === "host queue" ? ask.firstSeenAt : void 0) && waits.get(key)?.notified !== false) return;
				const previousWait = waits.get(key);
				const settings = store.getSnapshot();
				const now = Date.now();
				const focused = isFocused();
				const sessionOrigin = ask.sessionOrigin ?? (isSubagentSession(ask.sessionId) ? "subagent" : void 0);
				if (sessionOrigin === "subagent" && ask.kind === "question") {
					report("pending " + ask.kind + " " + ask.requestId + " (" + ask.source + ") -> suppressed (subagent question unavailable)");
					return;
				}
				const state = sessions.list.getSnapshot();
				const viewed = viewedSessionIdsOf(state);
				const { match, effective } = forSession(settings, state, ask.sessionId);
				const exempt = match !== void 0;
				const silencedChild = !exempt && sessionOrigin === "subagent" && settings.subagentMode === "silent";
				const where = ask.kind + " " + ask.requestId + " (" + ask.source + ")";
				const projected = ask.source === "projection";
				const fallback = ask.kind === "question" && (projected || ask.sessionId === "" || ask.requestId.startsWith("q:"));
				const shared = askKey(ask.summary);
				const twin = (projected ? "host:" : "projection:") + shared;
				if (fallback && recentlyKeyed(recentQuestions, twin, now, 5e3)) {
					report("pending " + where + " twin of the other source -> suppressed");
					return;
				}
				const decision = decideNotification({
					settings: effective,
					trigger: {
						kind: "pending",
						pending: ask.kind
					},
					sessionId: ask.sessionId,
					...sessionOrigin === void 0 ? {} : { sessionOrigin },
					viewedSessionIds: viewed,
					sessionExempt: exempt,
					focused,
					dedupeKey: ask.sessionId + ":request:" + ask.requestId,
					now,
					recent
				});
				if (!silencedChild) {
					if (previousWait !== void 0) waits.set(key, {
						...previousWait,
						notified: decision !== null
					});
					else waits.set(key, {
						key,
						sessionId: ask.sessionId,
						requestId: ask.requestId,
						kind: ask.kind,
						summary: ask.summary,
						firstSeenAt: ask.firstSeenAt,
						notified: decision !== null,
						reminded: false,
						lastRemindedAt: 0
					});
				}
				const mutedViewed = decision === null && !exempt && !sessionInScope(settings.viewedSessionMode, viewed.has(ask.sessionId), focused);
				const delivery = decision === null ? silencedChild ? "suppressed (subagent silent)" : mutedViewed ? "suppressed (viewed session)" : "suppressed" : isSoundOnly(effective) ? "sound-only" : "toast";
				report("pending " + where + " focused=" + String(focused) + " -> " + delivery);
				if (decision === null) return;
				deliver(effective, decision, {
					sessionId: ask.sessionId,
					body: ask.summary,
					tag: pendingTag(ask.sessionId, ask.requestId),
					onClick: ask.sessionId === "" ? () => void focusWindowRequest() : () => activate(ask.sessionId)
				});
				rememberDecision(recent, decision.dedupeKey, now);
				if (fallback) rememberDecision(recentQuestions, (projected ? "projection:" : "host:") + shared, now, ASK_TWIN_MS);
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
			const tick = () => {
				const state = sessions.list.getSnapshot();
				const settings = store.getSnapshot();
				const now = Date.now();
				const focused = isFocused();
				const viewed = viewedSessionIdsOf(state);
				let exemptions = settings.exemptions;
				for (const id of state.ids) {
					const summary = state.byId[id];
					if (summary === void 0) continue;
					const isViewedSession = viewed.has(id);
					const sessionOrigin = summary.origin;
					const projection = summary.projectionValues?.[NOTIFY_PROJECTION_KEY];
					if (lastProjection.has(id) && lastProjection.get(id) === projection) continue;
					lastProjection.set(id, projection);
					const { match, effective } = forSession(settings, state, id);
					const sessionExempt = match !== void 0;
					const shape = projection === void 0 ? "absent" : projection.turn + "/" + projection.reason + "/pending:" + String(projection.pending.length);
					if (projection !== void 0 && seenShape.get(id) !== shape) {
						seenShape.set(id, shape);
						const ownList = projection.pending.map((entry) => entry.kind + ":" + entry.requestId).join("|");
						report("scan " + id.slice(0, 12) + " projection=" + shape + " own=[" + ownList + "] focused=" + String(focused));
					}
					const previousTurn = observedTurn.get(id);
					const advanced = turnAdvance(previousTurn, projection);
					observedTurn.set(id, advanced.nextTurn);
					const turnIsFresh = projection !== void 0 && isFresh(projection.updatedAt, now);
					if (advanced.fresh && projection !== void 0 && !turnIsFresh) report("turn " + String(projection.turn) + " reason=" + String(projection.reason) + " stale (" + String(Math.max(0, Math.round((now - projection.updatedAt) / 1e3))) + "s old) -> suppressed");
					if (advanced.fresh && projection !== void 0 && turnIsFresh) {
						const reason = asReason(projection.reason);
						const dedupeKey = id + ":turn:" + String(projection.turn);
						const decision = reason === void 0 ? null : decideNotification({
							settings: effective,
							trigger: {
								kind: "turn",
								reason
							},
							sessionId: id,
							...sessionOrigin === void 0 ? {} : { sessionOrigin },
							viewedSessionIds: viewed,
							sessionExempt,
							focused,
							dedupeKey,
							now,
							recent
						});
						const mutedSubagent = decision === null && !sessionExempt && sessionOrigin === "subagent";
						const mutedViewed = decision === null && !sessionExempt && !sessionInScope(settings.viewedSessionMode, isViewedSession, focused);
						const delivery = decision === null ? mutedSubagent ? "suppressed (subagent " + settings.subagentMode + ")" : mutedViewed ? "suppressed (viewed session)" : "suppressed" : isSoundOnly(effective) ? "sound-only" : "toast";
						report("turn " + String(projection.turn) + " reason=" + String(reason) + " focused=" + String(focused) + " -> " + delivery);
						if (decision !== null) {
							deliver(effective, decision, {
								sessionId: id,
								row: summary,
								body: projection.body,
								tag: notificationTag(id, projection.turn),
								onClick: () => activate(id)
							});
							rememberDecision(recent, decision.dedupeKey, now);
						}
					}
					if (match?.sessionId === id && projection !== void 0 && advanced.fresh && previousTurn !== void 0) {
						const completed = projection.turn - previousTurn;
						if (completed > 0) exemptions = consumeExemptionRound(exemptions, id, completed);
					}
					const pending = projection?.pending ?? [];
					const previous = knownPending.get(id);
					if (previous === void 0) {
						const seeded = /* @__PURE__ */ new Set();
						for (const entry of pending) {
							seeded.add(entry.requestId);
							if (sessionOrigin === "subagent" && entry.kind === "question") continue;
							const key = waitKey(id, entry.requestId);
							if (resumeWait(key)) continue;
							waits.set(key, {
								key,
								sessionId: id,
								requestId: entry.requestId,
								kind: entry.kind,
								summary: entry.summary,
								firstSeenAt: now,
								notified: true,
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
							...sessionOrigin === void 0 ? {} : { sessionOrigin }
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
				if (exemptions !== settings.exemptions) store.update({ exemptions });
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
			* This is the only source of question notifications: a service-level ask
			* (the plan review) never reaches a projection, and a global client plugin
			* cannot subscribe to the agent-scoped waterfall that carries it (measured),
			* so the host observes and the client decides.
			*/
			const pollQuestions = () => {
				if (typeof document === "undefined" || !document.hasFocus()) refreshHostFocus();
				else hostFocused = false;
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
							kind: item.kind === "approval" || item.kind === "plan-review" ? item.kind : "question",
							summary: typeof item.summary === "string" ? item.summary : "",
							firstSeenAt: typeof item.at === "number" ? item.at : Date.now(),
							source: "host queue"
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
				const state = sessions.list.getSnapshot();
				const viewed = viewedSessionIdsOf(state);
				for (const due of dueReminders([...waits.values()], settings, now)) {
					const wait = waits.get(due.key);
					if (wait === void 0) continue;
					if (due.kind === "question" && isSubagentSession(due.sessionId)) continue;
					const { match, effective } = forSession(settings, state, due.sessionId);
					const exempt = match !== void 0;
					const { desktop: desktopFires } = reminderDelivery(settings, !exempt && settings.subagentMode === "silent" && isSubagentSession(due.sessionId), viewed.has(due.sessionId), focused, exempt);
					if (!desktopFires) continue;
					waits.set(due.key, {
						...wait,
						reminded: true,
						lastRemindedAt: now
					});
					const sticky = settings.reminderMode === "sticky" && !wait.reminded;
					deliver(effective, {
						scenario: "reminder",
						sound: scenarioSound(effective, "reminder")
					}, {
						sessionId: due.sessionId,
						body: wait.summary,
						tag: reminderTag(due.sessionId, due.requestId) + (sticky ? "-s" : ""),
						sticky,
						onClick: () => activate(due.sessionId)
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
				const names = first === void 0 ? {
					session: "",
					workspace: "",
					subagent: false
				} : sessionTitleById(first);
				const parts = {
					session: names.session === "" ? t("notify.previewSession") : names.session,
					workspace: names.workspace === "" ? t("notify.previewWorkspace") : names.workspace,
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
				const volume = settings.volumes[scenario];
				if (isSoundOnly(settings)) {
					report("preview sound-only: " + scenario + " sound=" + sound);
					playSoundOnly(sound, volume);
					return;
				}
				const parts = previewParts(scenario);
				const text = textFor(scenario, parts);
				report("preview " + scenario + " mode=" + settings.mode + " sound=" + sound);
				previewToast({
					title: text.title,
					body: text.body,
					tag: "dsh-notify-preview-" + scenario + "-" + String(Date.now()),
					sound,
					volume,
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
					for (const [key, wait] of closedWaits) if (!beforeReset.has(key)) beforeReset.set(key, wait);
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
				refreshHostFocus(true);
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
						sessionChoices,
						subscribeSessionChoices,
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
		exports.reminderDelivery = reminderDelivery;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map