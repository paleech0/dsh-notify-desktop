import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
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
/** Never accept free-form renderer text, including from an older client. */
const CLIENT_EVENTS = [
	"client bundle loaded",
	"notification permission=default",
	"notification permission=denied",
	"notification permission=granted",
	"text template missing",
	"legacy text migration failed",
	"legacy text migrated",
	"projection updated",
	"pending duplicate",
	"pending stale",
	"pending subagent suppressed",
	"pending viewed suppressed",
	"pending suppressed",
	"pending sound-only",
	"pending toast",
	"turn stale",
	"turn subagent suppressed",
	"turn viewed suppressed",
	"turn suppressed",
	"turn sound-only",
	"turn toast",
	"preview sound-only",
	"preview toast",
	"silence request failed",
	"preview delegated to host",
	"toast delegated to host",
	"toast no-api",
	"toast permission requested",
	"toast created",
	"toast shown",
	"toast rejected",
	"toast clicked",
	"toast failed"
];
function isClientEvent(value) {
	return CLIENT_EVENTS.includes(value);
}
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
//#region src/questions.ts
/** DSH can send a permission decision through the question service. */
function questionKind(intent) {
	return intent === "approval" || intent === "plan-review" ? intent : "question";
}
/** A one-line string, bounded to a toast-sized length. */
function text(value, limit = 200) {
	if (typeof value !== "string") return "";
	return value.length > limit ? value.slice(0, limit - 1) + "…" : value;
}
/** The presentation intent kind of one item, when present. */
function intentKind(item) {
	return item?.intent?.kind ?? "";
}
/**
* Pick the record's `kind` from the whole question list.
*
* Rules (DSH contract):
* - a request carrying `intent.kind === 'approval'` is an `approval` (RC.2
*   guarantees exactly one such question — no batched approvals are invented);
* - a request carrying `intent.kind === 'plan-review'` is a `plan-review`,
*   even when an ordinary question shares the batch;
* - a request with neither intent stays a `question`.
*/
function classify(items) {
	let planReview = false;
	for (const item of items) {
		const kind = intentKind(item);
		if (kind === "approval") return "approval";
		if (kind === "plan-review") planReview = true;
	}
	return planReview ? "plan-review" : "question";
}
/** The item the summary should be built from (the primary intent item). */
function primaryItem(items) {
	for (const item of items) if (item.intent !== void 0) return item;
	return items[0];
}
/**
* One-line summary for the toast.
* @param items - the full question list.
* @param primary - the summary source item.
*/
function summarize(items, primary) {
	const base = text(primary?.header) || text(primary?.question) || text(primary?.id) || "提问";
	const hasIntentItem = items.some((item) => item.intent !== void 0);
	return items.length > 1 && !hasIntentItem ? base + `（共 ${items.length} 个问题）` : base;
}
/**
* A stable dedupe key for requests without a `wait.callId`.
*
* The question ids are stable per request, so keying on them distinguishes two
* requests that happen to carry the same summary text.
*/
function questionKey(items, seq) {
	const ids = items.map((item) => text(item.id, 60)).filter((id) => id !== "");
	const tail = ids.length === 0 ? text(items[0]?.question, 80) : ids.join("|").slice(0, 160);
	return "q:" + seq + ":" + tail;
}
/**
* Describe one forwarded ask.
* @param input - the request the waterfall handed over.
* @param seq - the sequence number to stamp on the record.
* @param at - the observation time.
* @returns the record, or undefined when the request carries no question.
*/
function questionRecordOf(input, seq, at) {
	const request = input;
	const list = request?.questions;
	if (!Array.isArray(list) || list.length === 0) return void 0;
	const items = list.filter((item) => item !== null && typeof item === "object");
	if (items.length === 0) return void 0;
	const kind = classify(items);
	const summary = summarize(items, primaryItem(items));
	const callId = text(request?.wait?.callId, 120);
	const key = callId !== "" ? callId : questionKey(items, seq);
	const agent = request?.agent;
	const session = agent?.session;
	return {
		seq,
		key,
		sessionId: (typeof session === "string" ? text(session, 120) : text(session?.id, 120)) || text(agent?.id, 120) || text(agent?.sessionId, 120),
		kind,
		summary,
		at,
		open: true
	};
}
/**
* Keep a bounded, oldest-first window of question records.
* @param records - the live list (mutated in place).
* @param limit - how many records to keep.
*/
function trimQuestions(records, limit) {
	while (records.length > limit) records.shift();
}
//#endregion
//#region src/event-wav.ts
/**
* Sound-scheme parsing for the sound-only route.
*
* `reg.exe query HKCU\AppEvents\Schemes\Apps\.Default /s /ve` prints one key
* line followed by that key's default value. A notification event lives at
* `...\Notification.<Event>\.Current`, and the event name (not the full key)
* is what the wire sound id resolves to.
*
* The value label is locale-dependent (`(Default)` on an English shell,
* `(默认)` on a Chinese one) and the child's output is decoded as UTF-8, so a
* non-ASCII label may arrive mangled. Only the ASCII `REG_SZ` and the path are
* read here; every notification event points at a `C:\Windows\Media\*.wav`.
*/
/** A `.Current` key for one notification event, capturing the event name. */
const EVENT_KEY = /\\Notification\.([A-Za-z]+)\\.Current$/;
/** A default-value line: a localized label, the `REG_SZ` type, then the path. */
const DEFAULT_VALUE = /REG_SZ\s+(.+)$/;
/**
* Resolve the notification events in one `reg query` output.
* @param output - the child's stdout, decoded as text.
* @param exists - file-existence probe (injected so this stays a pure function).
* @returns one entry per notification event whose wav exists, in output order.
*/
function parseEventWavs(output, exists) {
	const hits = [];
	let key = "";
	for (const line of output.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (trimmed.startsWith("HKEY_")) {
			key = trimmed;
			continue;
		}
		const event = EVENT_KEY.exec(key)?.[1];
		if (event === void 0) continue;
		const wav = DEFAULT_VALUE.exec(trimmed)?.[1]?.trim() ?? "";
		if (wav === "" || !isAbsolute(wav) || !exists(wav)) continue;
		hits.push({
			event: "Notification." + event,
			wav
		});
	}
	return hits;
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
* Validate one editor draft: trim every field, require each to be non-empty,
* and bound the lengths to what the toast can actually show.
* @param value - whatever the editor or an HTTP client sent.
* @returns the normalized draft, or the first field that failed.
*/
function normalizeTextDraft(value) {
	const record = value ?? {};
	const name = typeof record.name === "string" ? record.name.trim() : "";
	const title = typeof record.title === "string" ? record.title.trim() : "";
	const body = typeof record.body === "string" ? record.body.trim() : "";
	if (name === "" || name.length > 24) return {
		ok: false,
		problem: "name"
	};
	if (title === "" || title.length > 120) return {
		ok: false,
		problem: "title"
	};
	if (body === "" || body.length > 300) return {
		ok: false,
		problem: "body"
	};
	return {
		ok: true,
		value: {
			name,
			title,
			body
		}
	};
}
//#endregion
//#region src/text-store.ts
/**
* The host-side store for the user's saved popup texts.
*
* One JSON file under `%LOCALAPPDATA%\dsh-notify\templates\` holds every
* situation's small library (at most {@link TEXT_LIMIT_PER_SCENARIO} entries
* each). It sits next to the custom-sound folder, so a user can back the
* wording up or copy it to another machine like the sounds themselves. Writes
* go through a temp file plus a rename, so a crash mid-write never leaves a
* half-written file that the next read would reject.
*
* Everything here takes the `root` directory explicitly: the tests point it at
* a temp folder, the routes pass `LOCALAPPDATA`.
*/
/** The folder the template file lives in. */
function textTemplateDir(root) {
	return join(root, "dsh-notify", "templates");
}
/** The template file itself. */
function textTemplateFile(root) {
	return join(textTemplateDir(root), "templates.json");
}
/** Whether a value names a known situation. */
function isNotifyScenario(value) {
	return typeof value === "string" && SCENARIO_IDS.includes(value);
}
/** Read one stored entry, dropping anything malformed. */
function readStoredTemplate(value) {
	if (value === null || typeof value !== "object") return null;
	const record = value;
	if (!isTemplateId(record["id"])) return null;
	const draft = normalizeTextDraft(record);
	if (!draft.ok) return null;
	const updatedAt = typeof record["updatedAt"] === "number" && Number.isFinite(record["updatedAt"]) ? record["updatedAt"] : 0;
	return {
		id: record["id"],
		...draft.value,
		updatedAt
	};
}
/**
* Read the whole library. A missing, unreadable or malformed file reads as an
* empty library rather than an error: the caller always has something usable.
* @param root - the app-data root (the folder that holds `dsh-notify`).
* @returns every situation's templates, capped and validated.
*/
function readTextLibrary(root) {
	const library = {};
	for (const scenario of SCENARIO_IDS) library[scenario] = [];
	let raw = "";
	try {
		raw = readFileSync(textTemplateFile(root), "utf8");
	} catch {
		return emptyTextLibrary();
	}
	raw = raw.replace(/^\uFEFF/, "");
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return emptyTextLibrary();
	}
	const scenarios = parsed?.scenarios;
	if (scenarios === null || typeof scenarios !== "object") return emptyTextLibrary();
	const record = scenarios;
	for (const scenario of SCENARIO_IDS) {
		const entries = record[scenario];
		if (!Array.isArray(entries)) continue;
		const kept = [];
		for (const entry of entries) {
			const template = readStoredTemplate(entry);
			if (template === null) continue;
			kept.push(template);
			if (kept.length >= 3) break;
		}
		library[scenario] = kept;
	}
	return library;
}
/**
* Write the whole library back, atomically.
* @param root - the app-data root.
* @param library - the complete library to store.
* @returns true when the file was replaced.
*/
function writeTextLibrary(root, library) {
	const directory = textTemplateDir(root);
	const target = textTemplateFile(root);
	const temporary = target + "." + randomUUID().slice(0, 8) + ".tmp";
	const payload = {
		version: 1,
		scenarios: library
	};
	try {
		mkdirSync(directory, { recursive: true });
		writeFileSync(temporary, JSON.stringify(payload, null, 2), "utf8");
		renameSync(temporary, target);
		return true;
	} catch {
		try {
			if (existsSync(temporary)) writeFileSync(temporary, "", "utf8");
		} catch {}
		return false;
	}
}
/**
* Save one template: replace an existing entry by id, or add a new one while
* the situation still has room.
* @param root - the app-data root.
* @param scenario - the situation the template belongs to.
* @param draft - the editor's name/title/body.
* @param id - the existing template's id, or undefined to create one.
* @returns the new library, or the reason it was refused.
*/
function saveTextTemplate(root, scenario, draft, id) {
	if (!isNotifyScenario(scenario)) return {
		ok: false,
		problem: "scenario"
	};
	const normalized = normalizeTextDraft(draft);
	if (!normalized.ok) return {
		ok: false,
		problem: normalized.problem
	};
	const library = readTextLibrary(root);
	const existing = library[scenario];
	const now = Date.now();
	let next = [...existing];
	let template;
	if (id !== void 0) {
		if (!isTemplateId(id)) return {
			ok: false,
			problem: "missing"
		};
		const index = next.findIndex((entry) => entry.id === id);
		if (index < 0) return {
			ok: false,
			problem: "missing"
		};
		template = {
			id,
			...normalized.value,
			updatedAt: now
		};
		next[index] = template;
	} else {
		if (next.length >= 3) return {
			ok: false,
			problem: "limit"
		};
		template = {
			id: "t_" + randomUUID().replace(/-/g, "").slice(0, 12),
			...normalized.value,
			updatedAt: now
		};
		next = [...next, template];
	}
	const updated = {
		...library,
		[scenario]: next
	};
	if (!writeTextLibrary(root, updated)) return {
		ok: false,
		problem: "io"
	};
	return {
		ok: true,
		library: updated,
		template
	};
}
/**
* Delete one template.
* @param root - the app-data root.
* @param scenario - the situation the template belongs to.
* @param id - the template's id.
* @returns the new library, or the reason it was refused.
*/
function deleteTextTemplate(root, scenario, id) {
	if (!isNotifyScenario(scenario)) return {
		ok: false,
		problem: "scenario"
	};
	if (!isTemplateId(id)) return {
		ok: false,
		problem: "missing"
	};
	const library = readTextLibrary(root);
	const existing = library[scenario];
	if (!existing.some((entry) => entry.id === id)) return {
		ok: false,
		problem: "missing"
	};
	const updated = {
		...library,
		[scenario]: existing.filter((entry) => entry.id !== id)
	};
	if (!writeTextLibrary(root, updated)) return {
		ok: false,
		problem: "io"
	};
	return {
		ok: true,
		library: updated
	};
}
//#endregion
//#region src/aumid.ts
/**
* Which identity the host uses when it raises a Windows toast.
*
* Windows attributes a toast to an AppUserModelID (AUMID), and shows the
* application's display name and icon only when it can resolve that id: from a
* Start-menu shortcut, or from a registry entry under
* `HKCU\SOFTWARE\Classes\AppUserModelId\<id>` (see identity.ts). DSH releases
* have used two shortcut identities: the historical Electron id
* (`electron.app.DeepSeek Harness`) and the manifest id (`com.deepseek.dsh`),
* and `CreateToastNotifier(...).Setting` is a coarse filter that reports both
* as Enabled even when only one resolves.
*
* The host therefore registers its own stable AUMID at startup and the probe
* prefers a fully registered entry. It never writes DSH's own ids. Until the
* plugin-owned entry is registered, its Setting value is null and the Setting
* tier skips it; the historical legacy id stays first among the fallback
* candidates because current DSH 0.3.0-rc.2 installs still carry that shortcut.
*/
/** The plugin-owned identity the host registers (identity.ts) and the probe prefers. */
const REGISTERED_IDENTITY_ID = "paleech0.dsh-notify-desktop";
/** Candidate identities: our registered id first, then the DSH shortcut ids. */
const AUMID_CANDIDATES = Object.freeze([
	REGISTERED_IDENTITY_ID,
	"electron.app.DeepSeek Harness",
	"com.deepseek.dsh"
]);
/**
* Environment variable that overrides the candidate list.
*
* Semicolon-separated ids, tried in the written order. Empty or missing means
* {@link AUMID_CANDIDATES}; it exists so a future identity can be adopted (or a
* machine diagnosis forced) without rebuilding the plugin. An override that
* omits {@link REGISTERED_IDENTITY_ID} also opts out of the startup registry
* registration, giving an escape hatch from the HKCU side effect.
*/
const AUMID_OVERRIDE_ENV = "DSH_NOTIFY_AUMID";
/**
* Resolve the candidate identities to try, in candidate order.
* @param override - the raw override environment value, when set.
* @returns a non-empty list: the override ids in order, else the built-in ones.
*/
function aumidCandidates(override) {
	const ids = (override ?? "").split(";").map((id) => id.trim()).filter((id) => id !== "");
	return ids.length > 0 ? ids : AUMID_CANDIDATES;
}
/**
* Whether startup should register the plugin-owned toast identity.
*
* The registration is self-owned and never touches DSH's ids, but an explicit
* `DSH_NOTIFY_AUMID` list that does not include our id means the user does not
* want to use it; then there is no reason to write the registry at all.
* @param override - the raw override environment value, when set.
* @returns true when the plugin-owned id is one of the active candidates.
*/
function shouldRegisterIdentity(override) {
	return aumidCandidates(override).includes(REGISTERED_IDENTITY_ID);
}
/**
* Read the identity the toast child printed.
*
* The child writes one `DSH_NOTIFY_AUMID=<id>` line before showing the toast;
* diagnostics retain built-in ids only and label overrides as other.
* @param stdout - everything the toast child wrote to stdout.
* @returns the chosen id, or undefined when the line is absent or empty.
*/
function parseAumidLine(stdout) {
	const value = /^DSH_NOTIFY_AUMID=(.+)$/m.exec(stdout)?.[1]?.trim();
	return value === void 0 || value === "" ? void 0 : value;
}
//#endregion
//#region src/identity.ts
/** The registry tool, fixed to System32 so PATH cannot redirect it. */
const REG_EXE = "C:\\Windows\\System32\\reg.exe";
/** The per-user toast identity table. */
const APP_USER_MODEL_ID_KEY_PREFIX = "HKCU\\SOFTWARE\\Classes\\AppUserModelId\\";
/** The name Windows shows on our toasts. */
const IDENTITY_DISPLAY_NAME = "DeepSeek Harness";
/**
* Full reg.exe key path for one AppUserModelID.
* @param id - the AUMID to read or register.
* @returns the per-user registry path reg.exe accepts.
*/
function identityKeyPath(id) {
	return APP_USER_MODEL_ID_KEY_PREFIX + id;
}
/**
* Locate the DSH desktop app's own icon inside its installation directory.
*
* Only the path is stored in the registry; the image is never copied into the
* plugin package. The caller's process is the DSH desktop executable, so its
* `resources/icon.png` is the official 1024x1024 asset shipped in the app.
* @param executablePath - the host executable; `process.execPath` at runtime.
* @param fileExists - injectable existence check for tests.
* @returns the absolute icon path, or undefined when that resource is absent.
*/
function installedIdentityIcon(executablePath = process.execPath, fileExists = existsSync) {
	if (executablePath === "") return void 0;
	const candidate = join(dirname(executablePath), "resources", "icon.png");
	return fileExists(candidate) ? candidate : void 0;
}
function cleanValue(value) {
	if (value === void 0) return void 0;
	const trimmed = value.trim();
	return trimmed === "" ? void 0 : trimmed;
}
/**
* Parse one `reg query` answer.
*
* Both REG_SZ and REG_EXPAND_SZ are recognized as existing values. Empty data
* is treated as missing. Only the named values are read; unknown values in the
* key are ignored and never rewritten.
* @param stdout - everything the query child wrote.
* @returns the values the entry carries (empty when the key is absent).
*/
function parseRegQuery(stdout) {
	const displayName = cleanValue(/^[ \t]*DisplayName[ \t]+REG_(?:EXPAND_)?SZ[ \t]+(.*)$/im.exec(stdout)?.[1]);
	const iconUri = cleanValue(/^[ \t]*IconUri[ \t]+REG_(?:EXPAND_)?SZ[ \t]+(.*)$/im.exec(stdout)?.[1]);
	return {
		...displayName !== void 0 ? { displayName } : {},
		...iconUri !== void 0 ? { iconUri } : {}
	};
}
function unquote(value) {
	const trimmed = value.trim();
	return trimmed.length >= 2 && trimmed.startsWith("\"") && trimmed.endsWith("\"") ? trimmed.slice(1, -1) : trimmed;
}
function samePath(left, right) {
	return unquote(left).toLowerCase() === unquote(right).toLowerCase();
}
/**
* Decide which values need writing, without overwriting usable external ones.
*
* `DisplayName` is only added when missing or empty. `IconUri` is only added
* when missing, or replaced when it points at a file that no longer exists and
* differs from the installed icon we can prove is present. Existing valid
* values from DSH, an installer or the user are left untouched.
*
* IconUri is written before DisplayName: the probe requires both fields, so a
* partially written entry is never selected as a registered identity.
* @param current - what the entry carries now.
* @param displayName - the display name the toast should show.
* @param iconPath - the installed app icon, or undefined when absent.
* @param fileExists - injectable existence check for tests.
* @returns the missing or broken values, in write order.
*/
function identityValueWrites(current, displayName, iconPath, fileExists = existsSync) {
	const writes = [];
	if (iconPath !== void 0) {
		const existing = cleanValue(current.iconUri);
		if (existing === void 0) writes.push({
			name: "IconUri",
			data: iconPath
		});
		else {
			const existingPath = unquote(existing);
			if (!samePath(existingPath, iconPath) && !fileExists(existingPath)) writes.push({
				name: "IconUri",
				data: iconPath
			});
		}
	}
	if (cleanValue(current.displayName) === void 0) writes.push({
		name: "DisplayName",
		data: displayName
	});
	return writes;
}
/**
* reg.exe argv that writes one value, creating the key when absent.
* @param keyPath - the full registry key path.
* @param write - the value to write.
* @returns a static argv array; the data travels as one argument, never through a shell.
*/
function identityAddArgs(keyPath, write) {
	return [
		"add",
		keyPath,
		"/v",
		write.name,
		"/t",
		"REG_SZ",
		"/d",
		write.data,
		"/f"
	];
}
function decodeRegOutput(bytes) {
	if (bytes.length === 0) return "";
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {}
	try {
		return new TextDecoder("gbk").decode(bytes);
	} catch {
		return bytes.toString("latin1");
	}
}
/**
* Run one reg.exe child with a deadline and optional cancellation.
* Exit code 0 is `ok`, exit code 1 is `missing` (reg query's absent key), any
* other outcome is `failed`. stdout is raw bytes decoded only after close.
*/
function runReg(args, spawnFn, timeoutMs, signal) {
	return new Promise((resolve) => {
		let settled = false;
		let timer;
		let child;
		const buffers = [];
		const cleanup = () => {
			if (timer !== void 0) clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
		};
		const settle = (result) => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve(result);
		};
		const onAbort = () => {
			try {
				child?.kill();
			} catch {}
			settle({
				status: "failed",
				stdout: "",
				error: "aborted"
			});
		};
		if (signal?.aborted === true) {
			settle({
				status: "failed",
				stdout: "",
				error: "aborted"
			});
			return;
		}
		try {
			child = spawnFn(REG_EXE, [...args], { windowsHide: true });
		} catch {
			settle({
				status: "failed",
				stdout: "",
				error: "spawn failed"
			});
			return;
		}
		timer = setTimeout(() => {
			try {
				child?.kill();
			} catch {}
			settle({
				status: "failed",
				stdout: "",
				error: "timed out"
			});
		}, timeoutMs);
		signal?.addEventListener("abort", onAbort, { once: true });
		child.stdout?.on("data", (chunk) => {
			buffers.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
		});
		child.stderr?.resume();
		child.on("error", () => {
			settle({
				status: "failed",
				stdout: "",
				error: "spawn failed"
			});
		});
		child.on("close", (code) => {
			const stdout = decodeRegOutput(Buffer.concat(buffers));
			if (code === 0) settle({
				status: "ok",
				stdout
			});
			else if (code === 1) settle({
				status: "missing",
				stdout
			});
			else settle({
				status: "failed",
				stdout,
				error: "exit " + String(code)
			});
		});
	});
}
async function readIdentityValues(keyPath, spawnFn, timeoutMs, signal) {
	const result = await runReg(["query", keyPath], spawnFn, timeoutMs, signal);
	if (result.status === "failed") return {
		ok: false,
		error: "reg query failed: " + (result.error ?? "unknown")
	};
	if (result.status === "missing") return {
		ok: true,
		exists: false,
		values: {}
	};
	return {
		ok: true,
		exists: true,
		values: parseRegQuery(result.stdout)
	};
}
async function writeIdentityValue(keyPath, write, spawnFn, timeoutMs, signal) {
	const result = await runReg(identityAddArgs(keyPath, write), spawnFn, timeoutMs, signal);
	if (result.status === "ok") return { ok: true };
	return {
		ok: false,
		error: "reg add " + write.name + " failed" + (result.error !== void 0 ? ": " + result.error : "")
	};
}
function identityValuesUsable(values, iconPath, fileExists) {
	if (cleanValue(values.displayName) === void 0) return false;
	if (iconPath !== void 0) {
		const existing = cleanValue(values.iconUri);
		if (existing === void 0) return false;
		const existingPath = unquote(existing);
		if (!fileExists(existingPath) && !samePath(existingPath, iconPath)) return false;
	}
	return true;
}
/**
* Ensure the plugin-owned toast identity is registered, fire-and-forget.
*
* Reads the HKCU entry first. A failed/timed-out query is not treated as an
* empty key (no writes then). Missing or broken values are written, then read
* back to verify. Every step survives failure: a refused write simply leaves
* the existing shortcut-based candidates in charge.
* @param deps - the identity to register and the collaborators to use.
*/
async function ensureToastIdentity(deps) {
	if ((deps.platform ?? process.platform) !== "win32") return;
	const timeoutMs = deps.timeoutMs ?? 4e3;
	const fileExists = deps.fileExists ?? existsSync;
	const iconPath = deps.iconPath;
	const keyPath = identityKeyPath(deps.identityId);
	const state = {
		id: deps.identityId,
		displayName: IDENTITY_DISPLAY_NAME,
		icon: iconPath === void 0 ? "absent" : "present",
		writes: [],
		registered: true
	};
	try {
		const current = await readIdentityValues(keyPath, deps.spawn, timeoutMs, deps.signal);
		if (!current.ok) {
			state.registered = false;
			state.error = current.error;
		} else {
			const writes = identityValueWrites(current.exists ? current.values : {}, IDENTITY_DISPLAY_NAME, iconPath, fileExists);
			for (const write of writes) {
				const result = await writeIdentityValue(keyPath, write, deps.spawn, timeoutMs, deps.signal);
				if (!result.ok) {
					state.registered = false;
					state.error = result.error;
					break;
				}
				state.writes.push(write.name);
			}
			if (state.registered && writes.length > 0) {
				const after = await readIdentityValues(keyPath, deps.spawn, timeoutMs, deps.signal);
				if (!after.ok) {
					state.registered = false;
					state.error = after.error;
				} else if (!after.exists || !identityValuesUsable(after.values, iconPath, fileExists)) {
					state.registered = false;
					state.error = "identity verification failed";
				}
			}
		}
	} catch {
		state.registered = false;
		state.error = "identity check failed";
	}
	const summary = state.registered ? "identity " + (state.writes.length === 0 ? "current" : "registered") + " id=" + deps.identityId + " writes=" + (state.writes.length === 0 ? "none" : state.writes.join("|")) + " icon=" + state.icon : "identity failed id=" + deps.identityId + " error=" + (state.error ?? "unknown");
	try {
		deps.note(summary);
	} catch {}
	try {
		deps.onState(state);
	} catch {}
}
//#endregion
//#region node_modules/zod/v4/core/util.js
function getEnumValues(entries) {
	const numericValues = Object.values(entries).filter((v) => typeof v === "number");
	return Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
}
function joinValues(array, separator = "|") {
	return array.map((val) => stringifyPrimitive(val)).join(separator);
}
function jsonStringifyReplacer(_, value) {
	if (typeof value === "bigint") return value.toString();
	return value;
}
var Cached = class {
	constructor(getter) {
		this._getter = getter;
		this._value = void 0;
	}
	get value() {
		const getter = this._getter;
		if (getter !== void 0) {
			this._value = getter();
			this._getter = void 0;
		}
		return this._value;
	}
};
function cached(getter) {
	return new Cached(getter);
}
function nullish(input) {
	return input === null || input === void 0;
}
function cleanRegex(source) {
	const start = source.startsWith("^") ? 1 : 0;
	const end = source.endsWith("$") ? source.length - 1 : source.length;
	return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
	const ratio = val / step;
	const roundedRatio = Math.round(ratio);
	const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(ratio), 1);
	if (Math.abs(ratio - roundedRatio) < tolerance) return 0;
	return ratio - roundedRatio;
}
function assignProp(target, prop, value) {
	Object.defineProperty(target, prop, {
		value,
		writable: true,
		enumerable: true,
		configurable: true
	});
}
/**
* Whichever object a def's `shape` currently answers from: the one the caller passed until the first read, the frozen copy after it.
*
* Its keys and descriptors read without invoking anything, which is what lets a discriminated union check its discriminator, and the cycle walk read a shape, without resolving a getter that references the schema being constructed. A def that answers `shape` from an accessor of its own has none.
*/
function rawShape(def) {
	const desc = Object.getOwnPropertyDescriptor(def, "shape");
	return desc?.get ? desc.get.raw : desc?.value;
}
function sourceShape(schema) {
	return rawShape(schema._zod.def) ?? schema._zod.def.shape;
}
function deferProp(target, key, getter) {
	Object.defineProperty(target, key, {
		get() {
			const value = getter();
			assignProp(this, key, value);
			return value;
		},
		enumerable: true,
		configurable: true
	});
}
function putProp(target, key, value) {
	if (key in target) assignProp(target, key, value);
	else target[key] = value;
}
/**
* Copies `keys` of `source`'s shape onto `target`, each value passed through `wrap`.
*
* A key the source has resolved is copied through now, so the derived shape states it outright and nothing has to resolve it to learn what it holds. A key the source still defers stays deferred, and reads back through the source's own `shape`, so it resolves once and both shapes get that one schema.
*/
function mirrorShape(target, source, keys, wrap) {
	const raw = sourceShape(source);
	for (const key of keys) {
		const desc = Object.getOwnPropertyDescriptor(raw, key);
		if (!desc.enumerable) continue;
		if (desc.get) deferProp(target, key, () => {
			const value = source._zod.def.shape[key];
			return wrap ? wrap(value, key) : value;
		});
		else putProp(target, key, wrap ? wrap(desc.value, key) : desc.value);
	}
}
function mirrorProps(target, source) {
	for (const key of Reflect.ownKeys(source)) {
		const desc = Object.getOwnPropertyDescriptor(source, key);
		if (!desc.enumerable) continue;
		if (desc.get) deferProp(target, key, () => source[key]);
		else putProp(target, key, desc.value);
	}
}
function mergeDefs(...defs) {
	const mergedDescriptors = {};
	for (const def of defs) {
		const descriptors = Object.getOwnPropertyDescriptors(def);
		Object.assign(mergedDescriptors, descriptors);
	}
	return Object.defineProperties({}, mergedDescriptors);
}
function esc(str) {
	return JSON.stringify(str);
}
function slugify(input) {
	return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
const captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {};
function isObject$1(data) {
	return typeof data === "object" && data !== null && !Array.isArray(data);
}
const allowsEval = /* @__PURE__*/ cached(() => {
	if (globalConfig.jitless) return false;
	if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) return false;
	try {
		new Function("");
		return true;
	} catch (_) {
		return false;
	}
});
function isPlainObject(o) {
	if (isObject$1(o) === false) return false;
	const ctor = o.constructor;
	if (ctor === void 0) return true;
	if (typeof ctor !== "function") return true;
	const prot = ctor.prototype;
	if (isObject$1(prot) === false) return false;
	if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) return false;
	return true;
}
function shallowClone(o) {
	if (isPlainObject(o)) return { ...o };
	if (Array.isArray(o)) return [...o];
	if (o instanceof Map) return new Map(o);
	if (o instanceof Set) return new Set(o);
	return o;
}
const propertyKeyTypes = /* @__PURE__*/ new Set([
	"string",
	"number",
	"symbol"
]);
function escapeRegex(str) {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
	const cl = new inst._zod.constr(def ?? inst._zod.def);
	if (!def || params?.parent) cl._zod.parent = inst;
	return cl;
}
function normalizeParams(_params) {
	const params = _params;
	if (!params) return {};
	if (typeof params === "string") return { error: () => params };
	if (params?.message !== void 0) {
		if (params?.error !== void 0) throw new Error("Cannot specify both `message` and `error` params");
		params.error = params.message;
	}
	delete params.message;
	if (typeof params.error === "string") return {
		...params,
		error: () => params.error
	};
	return params;
}
function stringifyPrimitive(value) {
	if (typeof value === "bigint") return value.toString() + "n";
	if (typeof value === "string") return `"${value}"`;
	return `${value}`;
}
function optionalKeys(shape) {
	return Object.keys(shape).filter((k) => {
		return shape[k]._zod.optin !== void 0 && shape[k]._zod.optout === "optional";
	});
}
const NUMBER_FORMAT_RANGES = /*@__PURE__*/ (() => ({
	safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
	int32: [-2147483648, 2147483647],
	uint32: [0, 4294967295],
	float32: [-34028234663852886e22, 34028234663852886e22],
	float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
}))();
const BIGINT_FORMAT_RANGES = {
	int64: [/* @__PURE__*/ BigInt("-9223372036854775808"), /* @__PURE__*/ BigInt("9223372036854775807")],
	uint64: [/* @__PURE__*/ BigInt(0), /* @__PURE__*/ BigInt("18446744073709551615")]
};
function pick(schema, mask) {
	const currDef = schema._zod.def;
	const checks = currDef.checks;
	if (checks && checks.length > 0) throw new Error(".pick() cannot be used on object schemas containing refinements");
	const newShape = {};
	mirrorShape(newShape, schema, maskedKeys(schema, mask));
	return clone(schema, mergeDefs(currDef, {
		shape: newShape,
		checks: []
	}));
}
function maskedKeys(schema, mask) {
	const raw = sourceShape(schema);
	const keys = [];
	for (const key of Reflect.ownKeys(mask)) {
		if (!Object.getOwnPropertyDescriptor(raw, key)?.enumerable) throw new Error(`Unrecognized key: "${String(key)}"`);
		if (mask[key]) keys.push(key);
	}
	return keys;
}
function omit(schema, mask) {
	const currDef = schema._zod.def;
	const checks = currDef.checks;
	if (checks && checks.length > 0) throw new Error(".omit() cannot be used on object schemas containing refinements");
	const omitted = new Set(maskedKeys(schema, mask));
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)).filter((key) => !omitted.has(key)));
	return clone(schema, mergeDefs(currDef, {
		shape: newShape,
		checks: []
	}));
}
function extend(schema, shape) {
	if (!isPlainObject(shape)) throw new Error("Invalid input to extend: expected a plain object");
	const checks = schema._zod.def.checks;
	if (checks && checks.length > 0) {
		const existingShape = sourceShape(schema);
		for (const key of Reflect.ownKeys(shape)) if (Object.getOwnPropertyDescriptor(existingShape, key) !== void 0) throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
	}
	return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function extended(schema, shape) {
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)));
	mirrorProps(newShape, shape);
	return newShape;
}
function safeExtend(schema, shape) {
	if (!isPlainObject(shape)) throw new Error("Invalid input to safeExtend: expected a plain object");
	return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function merge(a, b) {
	if (!b?._zod?.def) throw new Error("Invalid input to merge: expected an object schema. To merge a plain shape, use `.extend()`.");
	if (a._zod.def.checks?.length) throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
	const newShape = {};
	mirrorShape(newShape, a, Reflect.ownKeys(sourceShape(a)));
	mirrorShape(newShape, b, Reflect.ownKeys(sourceShape(b)));
	return clone(a, mergeDefs(a._zod.def, {
		shape: newShape,
		get catchall() {
			return b._zod.def.catchall;
		},
		checks: b._zod.def.checks ?? []
	}));
}
function partial(Class, schema, mask, name = "partial") {
	const checks = schema._zod.def.checks;
	if (checks && checks.length > 0) throw new Error(`.${name}() cannot be used on object schemas containing refinements`);
	const selected = mask ? new Set(maskedKeys(schema, mask)) : void 0;
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), Class && ((value, key) => selected && !selected.has(key) ? value : new Class({
		type: "optional",
		innerType: value
	})));
	return clone(schema, mergeDefs(schema._zod.def, {
		shape: newShape,
		checks: []
	}));
}
function required(Class, schema, mask) {
	const selected = mask ? new Set(maskedKeys(schema, mask)) : void 0;
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), (value, key) => selected && !selected.has(key) ? value : new Class({
		type: "nonoptional",
		innerType: value
	}));
	return clone(schema, mergeDefs(schema._zod.def, { shape: newShape }));
}
function aborted(x, startIndex = 0) {
	if (x.aborted === true) return true;
	for (let i = startIndex; i < x.issues.length; i++) if (x.issues[i]?.continue !== true) return true;
	return false;
}
function explicitlyAborted(x, startIndex = 0) {
	if (x.aborted === true) return true;
	for (let i = startIndex; i < x.issues.length; i++) if (x.issues[i]?.continue === false) return true;
	return false;
}
function prefixIssues(path, issues) {
	return issues.map((iss) => {
		var _a;
		(_a = iss).path ?? (_a.path = []);
		iss.path.unshift(path);
		return iss;
	});
}
function unwrapMessage(message) {
	return typeof message === "string" ? message : message?.message;
}
/** The leading size checks of `defChecks` that set an upper bound, each paired with it. */
function sizeCaps(defChecks) {
	const caps = [];
	for (const ch of defChecks ?? []) {
		const d = ch._zod.def;
		if (!/_(length|size)$|_equals$/.test(d.check)) break;
		const max = d.maximum ?? d.length ?? d.size;
		if (max >= 0) caps.push([max, ch]);
	}
	return caps;
}
function attachSchema(issues, start, inst) {
	var _a;
	for (let i = start; i < issues.length; i++) (_a = issues[i]).schema ?? (_a.schema = inst);
}
function finalizeIssue(iss, ctx, config) {
	var _a;
	const traits = iss.inst?._zod?.traits;
	if (traits?.has("$ZodType")) {
		if (traits.has("$ZodCheck")) (_a = iss).schema ?? (_a.schema = iss.inst);
		else iss.schema = iss.inst;
	}
	const schemaError = iss.schema !== iss.inst ? iss.schema?._zod.def?.error : void 0;
	const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(schemaError?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config.customError?.(iss)) ?? unwrapMessage(config.localeError?.(iss)) ?? "Invalid input";
	const full = {};
	for (const k of Object.keys(iss)) {
		if (k === "inst" || k === "schema" || k === "continue" || k === "input" || k === "__proto__") continue;
		full[k] = iss[k];
	}
	full.path ?? (full.path = []);
	full.message = message;
	if (ctx?.reportInput) full.input = iss.input;
	return full;
}
const highSurrogate = /[\uD800-\uDBFF]/;
function codePointLength(str) {
	const units = str.length;
	if (!highSurrogate.test(str)) return units;
	let count = units;
	for (let i = 0; i < units - 1; i++) if ((str.charCodeAt(i) & 64512) === 55296 && (str.charCodeAt(i + 1) & 64512) === 56320) {
		count--;
		i++;
	}
	return count;
}
function getLengthableOrigin(input) {
	if (Array.isArray(input)) return "array";
	if (typeof input === "string") return "string";
	return "unknown";
}
function parsedType(data) {
	const t = typeof data;
	switch (t) {
		case "number": return Number.isNaN(data) ? "nan" : "number";
		case "object": {
			if (data === null) return "null";
			if (Array.isArray(data)) return "array";
			const obj = data;
			if (obj && Object.getPrototypeOf(obj) !== Object.prototype && "constructor" in obj && obj.constructor) return obj.constructor.name;
		}
	}
	return t;
}
function issue(...args) {
	const [iss, input, inst] = args;
	if (typeof iss === "string") return {
		message: iss,
		code: "custom",
		input,
		inst
	};
	return { ...iss };
}
/**
* Installs a trait's members on its prototype. Each value builds that member for the instance on first read; the built value shadows the accessor as an own property, so a detached `const { parse } = schema` keeps working.
*
* Call this from a `proto` initializer, which runs once per prototype — never per instance.
*/
function members(proto, table) {
	for (const key in table) {
		const desc = Object.getOwnPropertyDescriptor(table, key);
		if (desc.get) Object.defineProperty(proto, key, {
			...desc,
			enumerable: false
		});
		else defineBound(proto, key, desc.value);
	}
}
/** Shadows a prototype member with an own value, so a getter that builds from the instance runs once. */
function own(inst, key, value, enumerable = true) {
	Object.defineProperty(inst, key, {
		configurable: true,
		writable: true,
		enumerable,
		value
	});
	return value;
}
/** Like {@link own}, for a member that was never an own data property and has to stay out of `Object.keys`. */
function hide(inst, key, value) {
	return own(inst, key, value, false);
}
/** Adds members a table derives from the instance: each builds on first read and shadows as own data, and assignment shadows the same way, as when these were own properties. */
function derived(computes, table) {
	for (const key in computes) {
		const compute = computes[key];
		Object.defineProperty(table, key, {
			configurable: true,
			enumerable: true,
			get() {
				return own(this, key, compute(this));
			},
			set(value) {
				own(this, key, value);
			}
		});
	}
	return table;
}
function defineBound(proto, key, fn) {
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			return this == null ? fn : own(this, key, fn.bind(this));
		},
		set(value) {
			own(this, key, value);
		}
	});
}
/** Returns the prototype to install on, or `undefined` if this group is already installed on it. */
function claim(inst, sentinel) {
	const proto = Object.getPrototypeOf(inst);
	return sentinel in proto ? void 0 : proto;
}
let installing;
let broke = false;
const breaker = {
	configurable: true,
	get() {
		broke = true;
	}
};
/**
* Installs a lazily-derived internal on the `_zod` prototype of `inst`'s
* constructor, computed from the internals object itself and cached there on
* first read. One accessor per constructor rather than one per instance.
*/
function defineLazyInternal(inst, key, compute) {
	const proto = Object.getPrototypeOf(inst._zod);
	if (key in proto && installing !== inst._zod) {
		installing = void 0;
		return;
	}
	installing = inst._zod;
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			Object.defineProperty(this, key, breaker);
			const outer = broke;
			broke = false;
			try {
				const value = compute(this);
				if (broke) delete this[key];
				else Object.defineProperty(this, key, {
					configurable: true,
					writable: true,
					value
				});
				broke = broke || outer;
				return value;
			} catch (err) {
				delete this[key];
				broke = broke || outer;
				throw err;
			}
		},
		set(value) {
			Object.defineProperty(this, key, {
				configurable: true,
				writable: true,
				value
			});
		}
	});
}
/**
* Installs `key` on `inst`'s prototype, computed by `make` on first read and cached there as an own
* data property. One accessor per constructor rather than one per instance, because an own accessor
* puts every instance after the first into v8 dictionary mode. The key doubles as the sentinel.
*/
function installLazyProp(inst, key, make, enumerable) {
	const proto = claim(inst, key);
	if (!proto) return;
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			const desc = {
				configurable: true,
				writable: true,
				enumerable,
				value: void 0
			};
			Object.defineProperty(this, key, desc);
			desc.value = make(this);
			Object.defineProperty(this, key, desc);
			return desc.value;
		},
		set(value) {
			Object.defineProperty(this, key, {
				configurable: true,
				writable: true,
				enumerable,
				value
			});
		}
	});
}
/** Marks the thunk `_catch` synthesises for a constant catch value. `Function.length` cannot tell that thunk from a user callback — rest and defaulted parameters both report arity 0 — and a user callback reads `ctx.error`, whose issues only finalize correctly against the caller's per-parse error map. Provenance can say what arity cannot. A plain string key rather than `Symbol.for`, whose call at module scope no bundler can prove pure — the same shape that anchored `urlCanParse` into every build. */
const CONSTANT_CATCH = "~constantCatch";
/** Wraps a constant catch value in a thunk tagged with {@link CONSTANT_CATCH}. */
function constantCatch(value) {
	const fn = () => value;
	fn[CONSTANT_CATCH] = true;
	return fn;
}
//#endregion
//#region node_modules/zod/v4/core/core.js
var _a$1;
const _zodDesc = {
	value: void 0,
	enumerable: false
};
let _E = "captureStackTrace" in Error ? Error : null;
function newError(Definition) {
	const E = _E;
	if (E) {
		const saved = E.stackTraceLimit;
		if (typeof saved === "number") {
			try {
				E.stackTraceLimit = 0;
			} catch {
				_E = null;
				return new Definition();
			}
			try {
				return new Definition();
			} finally {
				E.stackTraceLimit = saved;
			}
		}
	}
	return new Definition();
}
function $constructor(name, initializer, proto, params) {
	const zodProto = {};
	function Internals(def) {
		this.def = def;
		this.constr = _;
		this.traits = /* @__PURE__ */ new Set();
	}
	Internals.prototype = zodProto;
	const protoMembers = proto;
	const initialized = protoMembers && /* @__PURE__ */ new WeakSet();
	function init(inst, def) {
		if (!inst._zod) {
			_zodDesc.value = new Internals(def);
			try {
				Object.defineProperty(inst, "_zod", _zodDesc);
			} finally {
				_zodDesc.value = void 0;
			}
		} else if (inst._zod.traits.has(name)) return;
		inst._zod.traits.add(name);
		initializer(inst, def);
		if (initialized) {
			const own = Object.getPrototypeOf(inst);
			const ctorProto = inst._zod.constr.prototype;
			let up = own;
			while (up && up !== ctorProto) up = Object.getPrototypeOf(up);
			const target = up ?? own;
			if (!initialized.has(target)) {
				initialized.add(target);
				members(target, protoMembers);
			}
		}
		const proto = _.prototype;
		for (const k in proto) {
			if (!Object.prototype.hasOwnProperty.call(proto, k)) continue;
			if (!(k in inst)) inst[k] = proto[k].bind(inst);
		}
	}
	const Parent = params?.Parent ?? Object;
	class Definition extends Parent {}
	Object.defineProperty(Definition, "name", { value: name });
	function _(def) {
		const inst = params?.Parent ? newError(Definition) : this;
		init(inst, def);
		const deferred = inst._zod.deferred;
		if (deferred) {
			for (const fn of deferred) fn();
			inst._zod.deferred = void 0;
		}
		const pp = globalThis.__zod_globalConfig?.postProcessor;
		if (pp) pp(inst);
		return inst;
	}
	Object.defineProperty(_, "init", { value: init });
	Object.defineProperty(_, Symbol.hasInstance, { value: (inst) => {
		if (params?.Parent && inst instanceof params.Parent) return true;
		return inst?._zod?.traits?.has(name);
	} });
	Object.defineProperty(_, "name", { value: name });
	return _;
}
var $ZodAsyncError = class extends Error {
	constructor() {
		super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
	}
};
var $ZodEncodeError = class extends Error {
	constructor(name) {
		super(`Encountered unidirectional transform during encode: ${name}`);
		this.name = "ZodEncodeError";
	}
};
(_a$1 = globalThis).__zod_globalConfig ?? (_a$1.__zod_globalConfig = {});
const globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
	if (newConfig) Object.assign(globalConfig, newConfig);
	return globalConfig;
}
//#endregion
//#region node_modules/zod/v4/core/errors.js
function _getMessage() {
	const internals = this._zod;
	internals.message ?? (internals.message = JSON.stringify(internals.def, jsonStringifyReplacer, 2));
	return internals.message;
}
function _setMessage(value) {
	this._zod.message = value;
}
const _messageDesc = {
	get: _getMessage,
	set: _setMessage,
	enumerable: true,
	configurable: true
};
const _issuesDesc = {
	value: void 0,
	enumerable: false
};
const _installedToString = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
const initializer$1 = (inst, def) => {
	inst.name = "$ZodError";
	_issuesDesc.value = def;
	Object.defineProperty(inst, "issues", _issuesDesc);
	_issuesDesc.value = void 0;
	Object.defineProperty(inst, "message", _messageDesc);
	const proto = Object.getPrototypeOf(inst);
	if (!_installedToString.has(proto)) {
		_installedToString.add(proto);
		Object.defineProperty(proto, "toString", {
			configurable: true,
			enumerable: false,
			get() {
				const value = () => this.message;
				Object.defineProperty(this, "toString", {
					value,
					configurable: true,
					writable: true
				});
				return value;
			},
			set(value) {
				Object.defineProperty(this, "toString", {
					value,
					configurable: true,
					writable: true
				});
			}
		});
	}
};
const $ZodError = $constructor("$ZodError", initializer$1);
$constructor("$ZodError", initializer$1, void 0, { Parent: Error });
/** Get-or-create `obj[key]` as an own data property. A path segment naming an inherited member
* ("toString", "constructor") would otherwise read through to the prototype, and assigning
* "__proto__" would hit the setter instead of creating a key. */
function node(obj, key, make) {
	if (!Object.prototype.hasOwnProperty.call(obj, key)) {
		if (key === "__proto__") Object.defineProperty(obj, key, {
			value: make(),
			writable: true,
			enumerable: true,
			configurable: true
		});
		else obj[key] = make();
	}
	return obj[key];
}
function flattenError(error, mapper = (issue) => issue.message) {
	const fieldErrors = {};
	const formErrors = [];
	for (const sub of error.issues) if (sub.path.length > 0) node(fieldErrors, sub.path[0], () => []).push(mapper(sub));
	else formErrors.push(mapper(sub));
	return {
		formErrors,
		fieldErrors
	};
}
function formatError(error, mapper = (issue) => issue.message) {
	const fieldErrors = { _errors: [] };
	const processError = (error, path = []) => {
		for (const issue of error.issues) if (issue.code === "invalid_union" && issue.errors.length) issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
		else if (issue.code === "invalid_key") processError({ issues: issue.issues }, [...path, ...issue.path]);
		else if (issue.code === "invalid_element") processError({ issues: issue.issues }, [...path, ...issue.path]);
		else {
			const fullpath = [...path, ...issue.path];
			if (fullpath.length === 0) fieldErrors._errors.push(mapper(issue));
			else {
				let curr = fieldErrors;
				let i = 0;
				while (i < fullpath.length) {
					const el = fullpath[i];
					const terminal = i === fullpath.length - 1;
					if (el === "_errors") {
						if (terminal) curr._errors.push(mapper(issue));
						i++;
						continue;
					}
					if (!Object.prototype.hasOwnProperty.call(curr, el)) Object.defineProperty(curr, el, {
						value: { _errors: [] },
						enumerable: true,
						writable: true,
						configurable: true
					});
					const node = curr[el];
					if (terminal) node._errors.push(mapper(issue));
					curr = node;
					i++;
				}
			}
		}
	};
	processError(error);
	return fieldErrors;
}
//#endregion
//#region node_modules/zod/v4/core/parse.js
function finalizeParams(callee, params) {
	return {
		callee: params?.callee ?? callee,
		Err: params?.Err
	};
}
const _parse = (_Err) => {
	const fn = (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			async: false
		} : { async: false };
		const result = schema._zod.run({
			value,
			issues: []
		}, ctx);
		if (result instanceof Promise) throw new $ZodAsyncError();
		if (result.issues.length) {
			const e = new ((_params?.Err) ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
			captureStackTrace(e, _params?.callee ?? fn);
			throw e;
		}
		return result.value;
	};
	return fn;
};
const _parseAsync = (_Err) => {
	const fn = async (schema, value, _ctx, params) => {
		const ctx = _ctx ? {
			..._ctx,
			async: true
		} : { async: true };
		let result = schema._zod.run({
			value,
			issues: []
		}, ctx);
		if (result instanceof Promise) result = await result;
		if (result.issues.length) {
			const e = new ((params?.Err) ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
			captureStackTrace(e, params?.callee ?? fn);
			throw e;
		}
		return result.value;
	};
	return fn;
};
const _safeParse = (_Err) => (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: false
	} : { async: false };
	const result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) throw new $ZodAsyncError();
	return result.issues.length ? failure(_Err, result.issues, ctx) : {
		success: true,
		data: result.value
	};
};
function failure(Err, issues, ctx) {
	let error;
	return {
		success: false,
		get error() {
			if (!error) {
				error = new Err(issues.map((iss) => finalizeIssue(iss, ctx, config())));
				issues = void 0;
				ctx = void 0;
			}
			return error;
		},
		set error(e) {
			error = e;
			issues = void 0;
			ctx = void 0;
		}
	};
}
const _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: true
	} : { async: true };
	let result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) result = await result;
	return result.issues.length ? failure(_Err, result.issues, ctx) : {
		success: true,
		data: result.value
	};
};
const COMPILE_INVALID = /* @__PURE__ */ Symbol.for("zod.compile.invalid");
const COMPILE_FALLBACK = /* @__PURE__ */ Symbol.for("zod.compile.fallback");
const validate = ((schema, value, _ctx) => {
	const validator = schema._zod.bag.validator;
	if (validator !== void 0) {
		if (validator(value) !== COMPILE_INVALID) return true;
		if (validator.definite === true && _ctx === void 0) return false;
	}
	return validateFallback(schema, value, _ctx);
});
function validateFallback(schema, value, _ctx) {
	const ctx = _ctx ? {
		..._ctx,
		async: false,
		abortEarly: true
	} : {
		async: false,
		abortEarly: true
	};
	const fallbackRun = schema._zod.bag.fallbackRun;
	let result;
	if (fallbackRun) {
		ctx[COMPILE_FALLBACK] = true;
		result = fallbackRun({
			value,
			issues: []
		}, ctx);
	} else result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) throw new $ZodAsyncError();
	return result.issues.length === 0;
}
const validateAsync$1 = async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: true,
		abortEarly: true
	} : {
		async: true,
		abortEarly: true
	};
	let result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) result = await result;
	return result.issues.length === 0;
};
const _encode = (_Err) => {
	const parse = _parse(_Err);
	const fn = (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			direction: "backward"
		} : { direction: "backward" };
		return parse(schema, value, ctx, finalizeParams(fn, _params));
	};
	return fn;
};
const _decode = (_Err) => {
	const parse = _parse(_Err);
	const fn = (schema, value, _ctx, _params) => {
		return parse(schema, value, _ctx, finalizeParams(fn, _params));
	};
	return fn;
};
const _encodeAsync = (_Err) => {
	const parseAsync = _parseAsync(_Err);
	const fn = async (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			direction: "backward"
		} : { direction: "backward" };
		return await parseAsync(schema, value, ctx, finalizeParams(fn, _params));
	};
	return fn;
};
const _decodeAsync = (_Err) => {
	const parseAsync = _parseAsync(_Err);
	const fn = async (schema, value, _ctx, _params) => {
		return await parseAsync(schema, value, _ctx, finalizeParams(fn, _params));
	};
	return fn;
};
const _safeEncode = (_Err) => (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		direction: "backward"
	} : { direction: "backward" };
	return _safeParse(_Err)(schema, value, ctx);
};
const _safeDecode = (_Err) => (schema, value, _ctx) => {
	return _safeParse(_Err)(schema, value, _ctx);
};
const _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		direction: "backward"
	} : { direction: "backward" };
	return _safeParseAsync(_Err)(schema, value, ctx);
};
const _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
	return _safeParseAsync(_Err)(schema, value, _ctx);
};
//#endregion
//#region node_modules/zod/v4/core/regexes.js
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link cuid2} instead.
* See https://github.com/paralleldrive/cuid.
*/
const cuid = /^[cC][0-9a-z]{6,}$/;
const cuid2 = /^[0-9a-z]+$/;
const ulid = /^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$/;
const xid = /^[0-9a-vA-V]{20}$/;
const ksuid = /^[A-Za-z0-9]{27}$/;
const nanoid = /^[a-zA-Z0-9_-]{21}$/;
function nanoidOfLength(length) {
	return new RegExp(`^[a-zA-Z0-9_-]{${length}}$`);
}
/** ISO 8601-1 duration regex. Does not support the 8601-2 extensions like negative durations or fractional/negative components. */
const duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
/** A regex for any UUID-like identifier: 8-4-4-4-12 hex pattern */
const guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
/** Returns a regex for validating an RFC 9562/4122 UUID.
*
* @param version Optionally specify a version 1-8. If no version is specified, all versions are supported. */
const uuid = (version) => {
	if (!version) return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
	return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
/** Practical email validation */
const email = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
const _emoji$1 = `^(?=[\\s\\S]*[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\u20E3])[\\p{Extended_Pictographic}\\p{Emoji_Component}]+$`;
function emoji() {
	return new RegExp(_emoji$1, "u");
}
const ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
const ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
const cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
const cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
const base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
const base64url = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$/;
const httpProtocol = /^https?$/;
const e164 = /^\+[1-9]\d{6,14}$/;
const dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
/** Anchors a pattern source. The interpolation lives here rather than at the call site because
* esbuild will not drop a `@__PURE__` call whose own argument interpolates a variable, but it
* will drop `anchor(dateSource)`. Keeping it inline pinned `date` into every bundle. */
function anchor(source) {
	return new RegExp(`^${source}$`);
}
const date = /*@__PURE__*/ anchor(dateSource);
function timeSource(args) {
	const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
	return typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : args.seconds ? `${hhmm}:[0-5]\\d(?:\\.\\d+)?` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
}
function time(args) {
	return new RegExp(`^${timeSource(args)}$`);
}
function datetime(args) {
	const opts = ["Z"];
	if (args.offset) opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
	const qualified = `${timeSource({
		precision: args.precision,
		seconds: true
	})}(?:${opts.join("|")})`;
	const timeRegex = args.local ? `${qualified}|${timeSource({ precision: args.precision })}` : qualified;
	return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
const anyString = /^[\s\S]{0,}$/;
const number$1 = /^-?\d+(?:\.\d+)?$/;
const boolean$1 = /^(?:true|false)$/i;
const lowercase = /^[^A-Z]*$/;
const uppercase = /^[^a-z]*$/;
//#endregion
//#region node_modules/zod/v4/core/checks.js
const $ZodCheck = /*@__PURE__*/ $constructor("$ZodCheck", (inst, def) => {
	var _a;
	inst._zod ?? (inst._zod = {});
	inst._zod.def = def;
	(_a = inst._zod).onattach ?? (_a.onattach = []);
});
/** Default `when` for length-based checks: run only on non-nullish values with a `length`. */
const _whenHasLength = (payload) => {
	const val = payload.value;
	return !nullish(val) && val.length !== void 0;
};
const numericOriginMap = {
	number: "number",
	bigint: "bigint",
	object: "date"
};
const $ZodCheckLessThan = /*@__PURE__*/ $constructor("$ZodCheckLessThan", (inst, def) => {
	$ZodCheck.init(inst, def);
	const origin = numericOriginMap[typeof def.value];
	inst._zod.check = (payload) => {
		if (def.inclusive ? payload.value <= def.value : payload.value < def.value) return;
		payload.issues.push({
			origin: numericOriginMap[typeof payload.value] ?? origin,
			code: "too_big",
			maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
			input: payload.value,
			inclusive: def.inclusive,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckGreaterThan = /*@__PURE__*/ $constructor("$ZodCheckGreaterThan", (inst, def) => {
	$ZodCheck.init(inst, def);
	const origin = numericOriginMap[typeof def.value];
	inst._zod.check = (payload) => {
		if (def.inclusive ? payload.value >= def.value : payload.value > def.value) return;
		payload.issues.push({
			origin: numericOriginMap[typeof payload.value] ?? origin,
			code: "too_small",
			minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
			input: payload.value,
			inclusive: def.inclusive,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckMultipleOf = /*@__PURE__*/ $constructor("$ZodCheckMultipleOf", (inst, def) => {
	$ZodCheck.init(inst, def);
	inst._zod.check = (payload) => {
		if (typeof payload.value !== typeof def.value) throw new Error("Cannot mix number and bigint in multiple_of check.");
		if (typeof payload.value === "bigint" ? def.value !== BigInt(0) && payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0) return;
		payload.issues.push({
			origin: typeof payload.value,
			code: "not_multiple_of",
			divisor: def.value,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckNumberFormat = /*@__PURE__*/ $constructor("$ZodCheckNumberFormat", (inst, def) => {
	$ZodCheck.init(inst, def);
	def.format = def.format || "float64";
	const isInt = def.format?.includes("int");
	const origin = isInt ? "int" : "number";
	const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
	inst._zod.check = (payload) => {
		const input = payload.value;
		if (isInt) {
			if (!Number.isInteger(input)) {
				payload.issues.push({
					expected: origin,
					format: def.format,
					code: "invalid_type",
					continue: false,
					input,
					inst
				});
				return;
			}
			if (!Number.isSafeInteger(input)) {
				if (input > 0) payload.issues.push({
					input,
					code: "too_big",
					maximum: Number.MAX_SAFE_INTEGER,
					note: "Integers must be within the safe integer range.",
					inst,
					origin,
					inclusive: true,
					continue: !def.abort
				});
				else payload.issues.push({
					input,
					code: "too_small",
					minimum: Number.MIN_SAFE_INTEGER,
					note: "Integers must be within the safe integer range.",
					inst,
					origin,
					inclusive: true,
					continue: !def.abort
				});
				return;
			}
		}
		if (input < minimum) payload.issues.push({
			origin: "number",
			input,
			code: "too_small",
			minimum,
			inclusive: true,
			inst,
			continue: !def.abort
		});
		if (input > maximum) payload.issues.push({
			origin: "number",
			input,
			code: "too_big",
			maximum,
			inclusive: true,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckMaxLength = /*@__PURE__*/ $constructor("$ZodCheckMaxLength", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		if ((typeof input === "string" && units > def.maximum ? codePointLength(input) : units) <= def.maximum) return;
		const origin = getLengthableOrigin(input);
		payload.issues.push({
			origin,
			code: "too_big",
			maximum: def.maximum,
			inclusive: true,
			input,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckMinLength = /*@__PURE__*/ $constructor("$ZodCheckMinLength", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		if ((typeof input === "string" && units >= def.minimum && units < def.minimum * 2 ? codePointLength(input) : units) >= def.minimum) return;
		const origin = getLengthableOrigin(input);
		payload.issues.push({
			origin,
			code: "too_small",
			minimum: def.minimum,
			inclusive: true,
			input,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckLengthEquals = /*@__PURE__*/ $constructor("$ZodCheckLengthEquals", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		const length = typeof input === "string" && units >= def.length && units <= def.length * 2 ? codePointLength(input) : units;
		if (length === def.length) return;
		const origin = getLengthableOrigin(input);
		const tooBig = length > def.length;
		payload.issues.push({
			origin,
			...tooBig ? {
				code: "too_big",
				maximum: def.length
			} : {
				code: "too_small",
				minimum: def.length
			},
			inclusive: true,
			exact: true,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckStringFormat = /*@__PURE__*/ $constructor("$ZodCheckStringFormat", (inst, def) => {
	var _a, _b;
	$ZodCheck.init(inst, def);
	if (def.pattern) (_a = inst._zod).check ?? (_a.check = (payload) => {
		def.pattern.lastIndex = 0;
		if (def.pattern.test(payload.value)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: def.format,
			input: payload.value,
			...def.pattern ? { pattern: def.pattern.toString() } : {},
			inst,
			continue: !def.abort
		});
	});
	else (_b = inst._zod).check ?? (_b.check = () => {});
});
const $ZodCheckRegex = /*@__PURE__*/ $constructor("$ZodCheckRegex", (inst, def) => {
	$ZodCheckStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		def.pattern.lastIndex = 0;
		if (def.pattern.test(payload.value)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "regex",
			input: payload.value,
			pattern: def.pattern.toString(),
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckLowerCase = /*@__PURE__*/ $constructor("$ZodCheckLowerCase", (inst, def) => {
	def.pattern ?? (def.pattern = lowercase);
	$ZodCheckStringFormat.init(inst, def);
});
const $ZodCheckUpperCase = /*@__PURE__*/ $constructor("$ZodCheckUpperCase", (inst, def) => {
	def.pattern ?? (def.pattern = uppercase);
	$ZodCheckStringFormat.init(inst, def);
});
const $ZodCheckIncludes = /*@__PURE__*/ $constructor("$ZodCheckIncludes", (inst, def) => {
	$ZodCheck.init(inst, def);
	const escapedRegex = escapeRegex(def.includes);
	def.pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position},}${escapedRegex}` : escapedRegex);
	inst._zod.check = (payload) => {
		if (payload.value.includes(def.includes, def.position)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "includes",
			includes: def.includes,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckStartsWith = /*@__PURE__*/ $constructor("$ZodCheckStartsWith", (inst, def) => {
	$ZodCheck.init(inst, def);
	const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
	def.pattern ?? (def.pattern = pattern);
	inst._zod.check = (payload) => {
		if (payload.value.startsWith(def.prefix)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "starts_with",
			prefix: def.prefix,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckEndsWith = /*@__PURE__*/ $constructor("$ZodCheckEndsWith", (inst, def) => {
	$ZodCheck.init(inst, def);
	const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
	def.pattern ?? (def.pattern = pattern);
	inst._zod.check = (payload) => {
		if (payload.value.endsWith(def.suffix)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "ends_with",
			suffix: def.suffix,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCheckOverwrite = /*@__PURE__*/ $constructor("$ZodCheckOverwrite", (inst, def) => {
	$ZodCheck.init(inst, def);
	inst._zod.check = (payload) => {
		payload.value = def.tx(payload.value);
	};
});
//#endregion
//#region node_modules/zod/v4/core/doc.js
var Doc = class {
	constructor(args = [], closed = {}) {
		this.content = [];
		this.indent = 0;
		this.args = args;
		this.closed = closed;
	}
	indented(fn) {
		this.indent += 1;
		try {
			fn(this);
		} finally {
			this.indent -= 1;
		}
	}
	write(arg) {
		if (typeof arg === "function") {
			arg(this, { execution: "sync" });
			arg(this, { execution: "async" });
			return;
		}
		const lines = arg.split("\n").filter((x) => x);
		const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
		const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
		for (const line of dedented) this.content.push(line);
	}
	compile() {
		const F = Function;
		const content = this?.content ?? [``];
		return new F(...Object.keys(this.closed), `return function (${this.args.join(", ")}) {\n${content.join("\n")}\n};`)(...Object.values(this.closed));
	}
};
//#endregion
//#region node_modules/zod/v4/core/versions.js
const version = {
	major: 4,
	minor: 6,
	patch: 6
};
//#endregion
//#region node_modules/zod/v4/core/schemas.js
const $ZodType = /*@__PURE__*/ $constructor("$ZodType", (inst, def) => {
	var _a;
	inst ?? (inst = {});
	inst._zod.def = def;
	inst._zod.bag = inst._zod.bag || {};
	inst._zod.version = version;
	const defChecks = inst._zod.def.checks;
	const checks = inst._zod.traits.has("$ZodCheck") ? [inst, ...defChecks ?? []] : defChecks?.length ? [...defChecks] : [];
	for (const ch of checks) for (const fn of ch._zod.onattach) fn(inst);
	if (checks.length === 0) {
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred?.push(() => {
			inst._zod.run = inst._zod.parse;
		});
	} else {
		const runChecks = (payload, checks, ctx) => {
			if (payload.memo) return payload;
			let isAborted = aborted(payload);
			let asyncResult;
			for (const ch of checks) {
				if (ch._zod.def.when) {
					if (explicitlyAborted(payload)) continue;
					if (!ch._zod.def.when(payload)) continue;
				} else if (isAborted) continue;
				const currLen = payload.issues.length;
				const _ = ch._zod.check(payload);
				if (_ instanceof Promise && ctx?.async === false) throw new $ZodAsyncError();
				if (asyncResult || _ instanceof Promise) asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
					await _;
					if (payload.issues.length === currLen) return;
					attachSchema(payload.issues, currLen, inst);
					if (!isAborted) isAborted = aborted(payload, currLen);
				});
				else {
					if (payload.issues.length === currLen) continue;
					attachSchema(payload.issues, currLen, inst);
					if (!isAborted) isAborted = aborted(payload, currLen);
				}
			}
			if (asyncResult) return asyncResult.then(() => {
				return payload;
			});
			return payload;
		};
		const handleCanaryResult = (canary, payload, ctx) => {
			if (aborted(canary)) {
				canary.aborted = true;
				return canary;
			}
			const checkResult = runChecks(payload, checks, ctx);
			if (checkResult instanceof Promise) {
				if (ctx.async === false) throw new $ZodAsyncError();
				return checkResult.then((checkResult) => inst._zod.parse(checkResult, ctx));
			}
			return inst._zod.parse(checkResult, ctx);
		};
		inst._zod.run = (payload, ctx) => {
			if (ctx.skipChecks) return inst._zod.parse(payload, ctx);
			if (ctx.direction === "backward") {
				const canary = inst._zod.parse({
					value: payload.value,
					issues: []
				}, {
					...ctx,
					skipChecks: true
				});
				if (canary instanceof Promise) return canary.then((canary) => {
					return handleCanaryResult(canary, payload, ctx);
				});
				return handleCanaryResult(canary, payload, ctx);
			}
			const result = inst._zod.parse(payload, ctx);
			if (result instanceof Promise) {
				if (ctx.async === false) throw new $ZodAsyncError();
				return result.then((result) => runChecks(result, checks, ctx));
			}
			return runChecks(result, checks, ctx);
		};
	}
}, {
	get "~standard"() {
		return hide(this, "~standard", standardProps(this));
	},
	set "~standard"(value) {
		own(this, "~standard", value);
	}
});
/** The Standard Schema surface for `inst`. Shared so wrappers can extend it without forcing it. */
const toStandardResult = (r, ctx) => r.issues.length ? { issues: r.issues.map((iss) => finalizeIssue(iss, ctx, config())) } : { value: r.value };
async function validateAsync(inst, value) {
	const ctx = { async: true };
	return toStandardResult(await inst._zod.run({
		value,
		issues: []
	}, ctx), ctx);
}
function standardProps(inst) {
	return {
		validate: (value) => {
			const ctx = { async: false };
			try {
				const r = inst._zod.run({
					value,
					issues: []
				}, ctx);
				if (!(r instanceof Promise)) return toStandardResult(r, ctx);
			} catch (_) {}
			return validateAsync(inst, value);
		},
		vendor: "zod",
		version: 1
	};
}
const $ZodString = /*@__PURE__*/ $constructor("$ZodString", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = def.pattern ?? anyString;
	inst._zod.parse = (payload, _) => {
		if (def.coerce) try {
			payload.value = String(payload.value);
		} catch (_) {}
		if (typeof payload.value === "string") return payload;
		payload.issues.push({
			expected: "string",
			code: "invalid_type",
			input: payload.value,
			inst
		});
		return payload;
	};
});
const $ZodStringFormat = /*@__PURE__*/ $constructor("$ZodStringFormat", (inst, def) => {
	$ZodCheckStringFormat.init(inst, def);
	$ZodString.init(inst, def);
});
const $ZodGUID = /*@__PURE__*/ $constructor("$ZodGUID", (inst, def) => {
	def.pattern ?? (def.pattern = guid);
	$ZodStringFormat.init(inst, def);
});
const $ZodUUID = /*@__PURE__*/ $constructor("$ZodUUID", (inst, def) => {
	if (def.version) {
		const v = {
			v1: 1,
			v2: 2,
			v3: 3,
			v4: 4,
			v5: 5,
			v6: 6,
			v7: 7,
			v8: 8
		}[def.version];
		if (v === void 0) throw new Error(`Invalid UUID version: "${def.version}"`);
		def.pattern ?? (def.pattern = uuid(v));
	} else def.pattern ?? (def.pattern = uuid());
	$ZodStringFormat.init(inst, def);
});
const $ZodEmail = /*@__PURE__*/ $constructor("$ZodEmail", (inst, def) => {
	def.pattern ?? (def.pattern = email);
	$ZodStringFormat.init(inst, def);
});
function canParseURL(input) {
	try {
		if (typeof URL !== "undefined" && typeof URL.canParse === "function") return URL.canParse(input);
		new URL(input);
		return true;
	} catch {
		return false;
	}
}
function validateURL(trimmed, def) {
	if (!("normalize" in def) && !("hostname" in def) && !("protocol" in def)) return canParseURL(trimmed) || 2;
	return parseURLObject(trimmed, def);
}
/** Parses a URL while preserving the non-normalizing HTTP guard. */
function parseURLObject(trimmed, def) {
	if (!def.normalize && def.protocol?.source === httpProtocol.source && !/^https?:\/\//i.test(trimmed)) return 1;
	try {
		if (typeof URL !== "undefined") {
			const URLStatic = URL;
			if (typeof URLStatic.parse === "function") return URLStatic.parse(trimmed) ?? 2;
		}
		return new URL(trimmed);
	} catch {
		return 2;
	}
}
const asciiTabOrNewline = /[\t\n\r]/g;
/** The URL parser deletes every ASCII tab, LF and CR from its input before it parses, so `new URL("https://exa\nmple.com")` reports on `example.com`. Applying the same deletion to the returned value closes the half of that divergence which can move the host; the parser's other rewrite, stripping C0 controls at the edges, cannot. */
function stripTabAndNewline(value) {
	return value.replace(asciiTabOrNewline, "");
}
function urlHostnameOk(url, hostname) {
	hostname.lastIndex = 0;
	return hostname.test(url.hostname);
}
function urlProtocolOk(url, protocol) {
	protocol.lastIndex = 0;
	return protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol);
}
const $ZodURL = /*@__PURE__*/ $constructor("$ZodURL", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		try {
			const trimmed = payload.value.trim();
			const url = validateURL(trimmed, def);
			if (url === 1) {
				payload.issues.push({
					code: "invalid_format",
					format: "url",
					note: "Invalid URL format",
					input: payload.value,
					inst,
					continue: !def.abort
				});
				return;
			}
			if (url === 2) {
				payload.issues.push({
					code: "invalid_format",
					format: "url",
					input: payload.value,
					inst,
					continue: !def.abort
				});
				return;
			}
			if (url === true) {
				payload.value = stripTabAndNewline(trimmed);
				return;
			}
			if (def.hostname && !urlHostnameOk(url, def.hostname)) payload.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid hostname",
				pattern: def.hostname.source,
				input: payload.value,
				inst,
				continue: !def.abort
			});
			if (def.protocol && !urlProtocolOk(url, def.protocol)) payload.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid protocol",
				pattern: def.protocol.source,
				input: payload.value,
				inst,
				continue: !def.abort
			});
			payload.value = def.normalize ? url.href : stripTabAndNewline(trimmed);
			return;
		} catch (_) {
			payload.issues.push({
				code: "invalid_format",
				format: "url",
				input: payload.value,
				inst,
				continue: !def.abort
			});
		}
	};
});
const $ZodEmoji = /*@__PURE__*/ $constructor("$ZodEmoji", (inst, def) => {
	def.pattern ?? (def.pattern = emoji());
	$ZodStringFormat.init(inst, def);
});
const $ZodNanoID = /*@__PURE__*/ $constructor("$ZodNanoID", (inst, def) => {
	if (def.length !== void 0 && (!Number.isInteger(def.length) || def.length < 1)) throw new Error(`Invalid nanoid length: ${def.length}`);
	def.pattern ?? (def.pattern = def.length === void 0 ? nanoid : nanoidOfLength(def.length));
	$ZodStringFormat.init(inst, def);
});
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link $ZodCUID2} instead.
* See https://github.com/paralleldrive/cuid.
*/
const $ZodCUID = /*@__PURE__*/ $constructor("$ZodCUID", (inst, def) => {
	def.pattern ?? (def.pattern = cuid);
	$ZodStringFormat.init(inst, def);
});
const $ZodCUID2 = /*@__PURE__*/ $constructor("$ZodCUID2", (inst, def) => {
	def.pattern ?? (def.pattern = cuid2);
	$ZodStringFormat.init(inst, def);
});
const $ZodULID = /*@__PURE__*/ $constructor("$ZodULID", (inst, def) => {
	def.pattern ?? (def.pattern = ulid);
	$ZodStringFormat.init(inst, def);
});
const $ZodXID = /*@__PURE__*/ $constructor("$ZodXID", (inst, def) => {
	def.pattern ?? (def.pattern = xid);
	$ZodStringFormat.init(inst, def);
});
const $ZodKSUID = /*@__PURE__*/ $constructor("$ZodKSUID", (inst, def) => {
	def.pattern ?? (def.pattern = ksuid);
	$ZodStringFormat.init(inst, def);
});
const $ZodISODateTime = /*@__PURE__*/ $constructor("$ZodISODateTime", (inst, def) => {
	def.pattern ?? (def.pattern = datetime(def));
	$ZodStringFormat.init(inst, def);
});
const $ZodISODate = /*@__PURE__*/ $constructor("$ZodISODate", (inst, def) => {
	def.pattern ?? (def.pattern = date);
	$ZodStringFormat.init(inst, def);
});
const $ZodISOTime = /*@__PURE__*/ $constructor("$ZodISOTime", (inst, def) => {
	def.pattern ?? (def.pattern = time(def));
	$ZodStringFormat.init(inst, def);
});
const $ZodISODuration = /*@__PURE__*/ $constructor("$ZodISODuration", (inst, def) => {
	def.pattern ?? (def.pattern = duration);
	$ZodStringFormat.init(inst, def);
});
const $ZodIPv4 = /*@__PURE__*/ $constructor("$ZodIPv4", (inst, def) => {
	def.pattern ?? (def.pattern = ipv4);
	$ZodStringFormat.init(inst, def);
});
/** An IPv6 address is written with hex digits, colons and dots, and nothing else. The guard is what makes the check below an IPv6 check: `new URL("http://[...]")` parses an authority, not an address, so `@` and `\` re-delimit it and `"::@1\\"` validates against the host `0.0.0.1`. The URL parser also deletes ASCII tab, LF and CR rather than failing, which is how `"::1\n"` validated as `::1`. */
const ipv6Alphabet = /^[0-9a-fA-F:.]+$/;
function isValidIPv6(value) {
	if (!ipv6Alphabet.test(value)) return false;
	return canParseURL(`http://[${value}]`);
}
const $ZodIPv6 = /*@__PURE__*/ $constructor("$ZodIPv6", (inst, def) => {
	def.pattern ?? (def.pattern = ipv6);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (!isValidIPv6(payload.value)) payload.issues.push({
			code: "invalid_format",
			format: "ipv6",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodCIDRv4 = /*@__PURE__*/ $constructor("$ZodCIDRv4", (inst, def) => {
	def.pattern ?? (def.pattern = cidrv4);
	$ZodStringFormat.init(inst, def);
});
function isValidCIDRv6(value) {
	const parts = value.split("/");
	if (parts.length !== 2) return false;
	const [address, prefix] = parts;
	if (!prefix) return false;
	const prefixNum = Number(prefix);
	if (`${prefixNum}` !== prefix) return false;
	if (prefixNum < 0 || prefixNum > 128) return false;
	return isValidIPv6(address);
}
const $ZodCIDRv6 = /*@__PURE__*/ $constructor("$ZodCIDRv6", (inst, def) => {
	def.pattern ?? (def.pattern = cidrv6);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (!isValidCIDRv6(payload.value)) payload.issues.push({
			code: "invalid_format",
			format: "cidrv6",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
function isValidBase64(data) {
	if (data === "") return true;
	if (/\s/.test(data)) return false;
	if (data.length % 4 !== 0) return false;
	try {
		atob(data);
		return true;
	} catch {
		return false;
	}
}
const base64Charset = /^[0-9a-zA-Z+/]*={0,2}$/;
const $ZodBase64 = /*@__PURE__*/ $constructor("$ZodBase64", (inst, def) => {
	def.pattern ?? (def.pattern = base64Charset);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidBase64(payload.value)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "base64",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const base64urlCharset = /^[A-Za-z0-9_-]*$/;
function isValidBase64URL(data) {
	if (!base64urlCharset.test(data)) return false;
	const base64 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
	return isValidBase64(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
}
const $ZodBase64URL = /*@__PURE__*/ $constructor("$ZodBase64URL", (inst, def) => {
	def.pattern ?? (def.pattern = base64urlCharset);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidBase64URL(payload.value)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "base64url",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodE164 = /*@__PURE__*/ $constructor("$ZodE164", (inst, def) => {
	def.pattern ?? (def.pattern = e164);
	$ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
	try {
		const tokensParts = token.split(".");
		if (tokensParts.length !== 3) return false;
		const [header] = tokensParts;
		if (!header) return false;
		const parsedHeader = JSON.parse(atob(header));
		if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT") return false;
		if (!parsedHeader.alg) return false;
		if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm)) return false;
		return true;
	} catch {
		return false;
	}
}
const $ZodJWT = /*@__PURE__*/ $constructor("$ZodJWT", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidJWT(payload.value, def.alg)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "jwt",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
const $ZodNumber = /*@__PURE__*/ $constructor("$ZodNumber", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = number$1;
	inst._zod.parse = (payload, _ctx) => {
		if (def.coerce) try {
			payload.value = Number(payload.value);
		} catch (_) {}
		const input = payload.value;
		if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) return payload;
		const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? String(input) : void 0 : void 0;
		payload.issues.push({
			expected: "number",
			code: "invalid_type",
			input,
			inst,
			...received ? { received } : {}
		});
		return payload;
	};
});
const $ZodNumberFormat = /*@__PURE__*/ $constructor("$ZodNumberFormat", (inst, def) => {
	$ZodCheckNumberFormat.init(inst, def);
	$ZodNumber.init(inst, def);
});
const $ZodBoolean = /*@__PURE__*/ $constructor("$ZodBoolean", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = boolean$1;
	inst._zod.parse = (payload, _ctx) => {
		if (def.coerce) try {
			payload.value = Boolean(payload.value);
		} catch (_) {}
		const input = payload.value;
		if (typeof input === "boolean") return payload;
		payload.issues.push({
			expected: "boolean",
			code: "invalid_type",
			input,
			inst
		});
		return payload;
	};
});
const $ZodUnknown = /*@__PURE__*/ $constructor("$ZodUnknown", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload) => payload;
});
const $ZodNever = /*@__PURE__*/ $constructor("$ZodNever", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, _ctx) => {
		payload.issues.push({
			expected: "never",
			code: "invalid_type",
			input: payload.value,
			inst
		});
		return payload;
	};
});
function capSize(inst, size) {
	const caps = sizeCaps(inst._zod.def.checks);
	if (!caps.length) return;
	const cap = Math.min(...caps.map((c) => c[0]));
	const parse = inst._zod.parse;
	inst._zod.parse = (payload, ctx) => {
		const n = size(payload.value);
		if (n > cap && !ctx?.skipChecks && ctx?.direction !== "backward") {
			for (const [max, ch] of sizeCaps(inst._zod.def.checks)) if (n > max && ch._zod.def.when(payload)) {
				const start = payload.issues.length;
				ch._zod.check(payload);
				payload.issues[start].continue = false;
				attachSchema(payload.issues, start, inst);
				return payload;
			}
		}
		return parse(payload, ctx);
	};
}
const arraySize = (input) => Array.isArray(input) ? input.length : -1;
function handleArrayResult(result, final, index) {
	if (result.issues.length) final.issues.push(...prefixIssues(index, result.issues));
	final.value[index] = result.value;
}
const $ZodArray = /*@__PURE__*/ $constructor("$ZodArray", (inst, def) => {
	$ZodType.init(inst, def);
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!Array.isArray(input)) {
			payload.issues.push({
				expected: "array",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		payload.value = memo ? memo.alloc(inst, payload, Array(input.length), ctx) : Array(input.length);
		const proms = [];
		const abortEarly = ctx?.abortEarly;
		for (let i = 0; i < input.length; i++) {
			const item = input[i];
			const result = def.element._zod.run({
				value: item,
				issues: []
			}, ctx);
			if (result instanceof Promise) proms.push(result.then((result) => handleArrayResult(result, payload, i)));
			else {
				handleArrayResult(result, payload, i);
				if (abortEarly && result.issues.length !== 0 && aborted(result)) break;
			}
		}
		if (proms.length) return Promise.all(proms).then(() => payload);
		return payload;
	};
	capSize(inst, arraySize);
});
function handlePropertyResult(result, final, key, input, optin, optout) {
	const isPresent = key in input;
	const isOptionalOut = optout === "optional";
	if (!isPresent && isOptionalOut && optin === "optional") return;
	if (result.issues.length) {
		if (optin !== void 0 && isOptionalOut && !isPresent) return;
		final.issues.push(...prefixIssues(key, result.issues));
	}
	if (!isPresent && optin === void 0) {
		if (!result.issues.length) final.issues.push({
			code: "invalid_type",
			expected: "nonoptional",
			input: void 0,
			path: [key]
		});
		return;
	}
	if (result.value === void 0) {
		if (isPresent || optin === "defaulted" && !isOptionalOut) final.value[key] = void 0;
	} else final.value[key] = result.value;
}
const NO_SYMBOL_KEYS = [];
function normalizeDef(def) {
	const keys = Object.keys(def.shape);
	const ownSymbols = Object.getOwnPropertySymbols(def.shape);
	const symbolKeys = ownSymbols.length ? ownSymbols : NO_SYMBOL_KEYS;
	const allKeys = symbolKeys.length ? [...keys, ...symbolKeys] : keys;
	for (const k of allKeys) if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) throw new Error(`Invalid element at key "${String(k)}": expected a Zod schema`);
	const okeys = optionalKeys(def.shape);
	return {
		...def,
		allKeys,
		symbolKeys,
		keySet: new Set(keys),
		numKeys: keys.length,
		optionalKeys: new Set(okeys)
	};
}
function handleCatchall(proms, input, payload, ctx, def, inst, abortEarly) {
	const unrecognized = [];
	const keySet = def.keySet;
	const _catchall = def.catchall._zod;
	const t = _catchall.def.type;
	const optin = _catchall.optin;
	const optout = _catchall.optout;
	let seen = 0;
	for (const key in input) {
		if (abortEarly && payload.issues.length !== seen) {
			if (aborted(payload, seen)) break;
			seen = payload.issues.length;
		}
		if (keySet.has(key)) continue;
		if (key === "__proto__") {
			if (t === "never") unrecognized.push(key);
			continue;
		}
		if (t === "never") {
			unrecognized.push(key);
			continue;
		}
		const r = _catchall.run({
			value: input[key],
			issues: []
		}, ctx);
		if (r instanceof Promise) proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
		else handlePropertyResult(r, payload, key, input, optin, optout);
	}
	if (unrecognized.length) payload.issues.push({
		code: "unrecognized_keys",
		keys: unrecognized,
		input,
		inst,
		continue: true
	});
	if (!proms.length) return payload;
	return Promise.all(proms).then(() => {
		return payload;
	});
}
const $ZodObject = /*@__PURE__*/ $constructor("$ZodObject", (inst, def) => {
	$ZodType.init(inst, def);
	const desc = Object.getOwnPropertyDescriptor(def, "shape");
	const sh = desc?.get ? desc.get.raw : def.shape ?? {};
	if (sh) {
		const get = () => {
			const newSh = { ...sh };
			Object.defineProperty(def, "shape", { value: newSh });
			get.raw = newSh;
			return newSh;
		};
		get.raw = sh;
		Object.defineProperty(def, "shape", { get });
	}
	const _normalized = cached(() => normalizeDef(def));
	defineLazyInternal(inst, "propValues", (zod) => {
		const shape = zod.def.shape;
		const propValues = {};
		for (const key in shape) {
			const field = shape[key]._zod;
			if (field.values) {
				if (!Object.prototype.hasOwnProperty.call(propValues, key)) assignProp(propValues, key, /* @__PURE__ */ new Set());
				for (const v of field.values) propValues[key].add(v);
				if (field.optin !== void 0) propValues[key].add(void 0);
			}
		}
		return propValues;
	});
	const isObject = isObject$1;
	const catchall = def.catchall;
	let value;
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		value ?? (value = _normalized.value);
		const input = payload.value;
		if (!isObject(input)) {
			payload.issues.push({
				expected: "object",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
		const proms = [];
		const shape = value.shape;
		const abortEarly = ctx?.abortEarly;
		let seen = payload.issues.length;
		for (const key of value.allKeys) {
			if (abortEarly && payload.issues.length !== seen) {
				if (aborted(payload, seen)) break;
				seen = payload.issues.length;
			}
			if (key === "__proto__") continue;
			const el = shape[key];
			const optin = el._zod.optin;
			const optout = el._zod.optout;
			const r = el._zod.run({
				value: input[key],
				issues: []
			}, ctx);
			if (r instanceof Promise) proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
			else handlePropertyResult(r, payload, key, input, optin, optout);
		}
		if (!catchall) return proms.length ? Promise.all(proms).then(() => payload) : payload;
		return handleCatchall(proms, input, payload, ctx, _normalized.value, inst, abortEarly === true);
	};
});
const $ZodObjectJIT = /*@__PURE__*/ $constructor("$ZodObjectJIT", (inst, def) => {
	$ZodObject.init(inst, def);
	const superParse = inst._zod.parse;
	const _normalized = cached(() => normalizeDef(def));
	const memo = globalConfig.memoizer;
	const generateFastpass = (shape) => {
		const normalized = _normalized.value;
		const syms = normalized.symbolKeys;
		const doc = new Doc(["payload", "ctx"], {
			shape,
			inst,
			memo,
			syms
		});
		const parseStr = (k) => `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
		const prefixStr = (id, k) => `
          let ${id}_ab = false;
          for (let i = 0; i < ${id}.issues.length; i++) {
            const iss = ${id}.issues[i];
            iss.path = iss.path ? [${k}, ...iss.path] : [${k}];
            payload.issues.push(iss);
            if (iss.continue !== true) ${id}_ab = true;
          }
          if (${id}_ab && ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }`;
		doc.write(`const input = payload.value;`);
		const ids = Object.create(null);
		let counter = 0;
		for (const key of normalized.allKeys) ids[key] = `key_${counter++}`;
		doc.write(memo ? `const newResult = memo.alloc(inst, payload, {}, ctx);` : `const newResult = {};`);
		for (const key of normalized.allKeys) {
			if (key === "__proto__") continue;
			const id = ids[key];
			const k = typeof key === "symbol" ? `syms[${syms.indexOf(key)}]` : esc(key);
			const isPresent = `${k} in input`;
			const schema = shape[key];
			const optin = schema?._zod?.optin;
			const isOptionalIn = optin !== void 0;
			const isOptionalOut = schema?._zod?.optout === "optional";
			doc.write(`const ${id} = ${parseStr(k)};`);
			if (isOptionalIn && isOptionalOut) {
				const assign = optin === "optional" ? `${id}_present` : `${id}.value !== undefined || ${id}_present`;
				doc.write(`
        const ${id}_present = ${isPresent};
        if (!${id}.issues.length || ${id}_present) {
          if (${id}.issues.length) {${prefixStr(id, k)}
          }

          if (${assign}) {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
			} else if (!isOptionalIn) doc.write(`
        const ${id}_present = ${isPresent};
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
          if (ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }
        }

        if (${id}_present) {
          newResult[${k}] = ${id}.value;
        }

      `);
			else {
				doc.write(`
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
      `);
				if (optin === "defaulted") doc.write(`newResult[${k}] = ${id}.value;`);
				else doc.write(`
        if (${id}.value !== undefined || ${isPresent}) {
          newResult[${k}] = ${id}.value;
        }
      `);
			}
		}
		doc.write(`payload.value = newResult;`);
		doc.write(`return payload;`);
		return doc.compile();
	};
	let fastpass;
	const isObject = isObject$1;
	const jit = !globalConfig.jitless;
	const fastEnabled = jit && allowsEval.value;
	const catchall = def.catchall;
	let value;
	inst._zod.parse = (payload, ctx) => {
		value ?? (value = _normalized.value);
		const input = payload.value;
		if (!isObject(input)) {
			payload.issues.push({
				expected: "object",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
			if (!fastpass) fastpass = generateFastpass(def.shape);
			payload = fastpass(payload, ctx);
			if (!catchall) return payload;
			return handleCatchall([], input, payload, ctx, value, inst, ctx?.abortEarly === true);
		}
		return superParse(payload, ctx);
	};
});
function handleUnionResults(results, final, inst, ctx) {
	for (const result of results) if (result.issues.length === 0) {
		final.value = result.value;
		return final;
	}
	const nonaborted = results.filter((r) => !aborted(r));
	if (nonaborted.length === 1) {
		final.value = nonaborted[0].value;
		return nonaborted[0];
	}
	final.issues.push({
		code: "invalid_union",
		input: final.value,
		inst,
		errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
	});
	return final;
}
const $ZodUnion = /*@__PURE__*/ $constructor("$ZodUnion", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.options.some((o) => o._zod.optin === "defaulted") ? "defaulted" : zod.def.options.some((o) => o._zod.optin !== void 0) ? "optional" : void 0);
	defineLazyInternal(inst, "optout", (zod) => zod.def.options.some((o) => o._zod.optout === "optional") ? "optional" : void 0);
	defineLazyInternal(inst, "values", (zod) => {
		if (zod.def.options.every((o) => o._zod.values)) return new Set(zod.def.options.flatMap((option) => Array.from(option._zod.values)));
	});
	defineLazyInternal(inst, "pattern", (zod) => {
		if (zod.def.options.every((o) => o._zod.pattern)) {
			const patterns = zod.def.options.map((o) => o._zod.pattern);
			return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
		}
	});
	const first = def.options.length === 1 ? def.options[0]._zod.run : null;
	inst._zod.parse = (payload, ctx) => {
		if (first) return first(payload, ctx);
		let async = false;
		const results = [];
		for (const option of def.options) {
			const result = option._zod.run({
				value: payload.value,
				issues: []
			}, ctx);
			if (result instanceof Promise) {
				results.push(result);
				async = true;
			} else {
				if (result.issues.length === 0) return result;
				results.push(result);
			}
		}
		if (!async) return handleUnionResults(results, payload, inst, ctx);
		return Promise.all(results).then((results) => {
			return handleUnionResults(results, payload, inst, ctx);
		});
	};
});
const $ZodIntersection = /*@__PURE__*/ $constructor("$ZodIntersection", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		const left = def.left._zod.run({
			value: input,
			issues: []
		}, ctx);
		const right = def.right._zod.run({
			value: input,
			issues: []
		}, ctx);
		if (left instanceof Promise || right instanceof Promise) return Promise.all([left, right]).then(([left, right]) => {
			return handleIntersectionResults(payload, left, right);
		});
		return handleIntersectionResults(payload, left, right);
	};
});
function mergeValues(a, b) {
	if (a === b) return {
		valid: true,
		data: a
	};
	if (a instanceof Date && b instanceof Date && +a === +b) return {
		valid: true,
		data: a
	};
	if (isPlainObject(a) && isPlainObject(b)) {
		const bKeys = Object.keys(b);
		const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
		const newObj = {
			...a,
			...b
		};
		if (Object.prototype.hasOwnProperty.call(newObj, "__proto__")) delete newObj.__proto__;
		for (const key of sharedKeys) {
			if (key === "__proto__") continue;
			const sharedValue = mergeValues(a[key], b[key]);
			if (!sharedValue.valid) return {
				valid: false,
				mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
			};
			newObj[key] = sharedValue.data;
		}
		return {
			valid: true,
			data: newObj
		};
	}
	if (Array.isArray(a) && Array.isArray(b)) {
		if (a.length !== b.length) return {
			valid: false,
			mergeErrorPath: []
		};
		const newArray = [];
		for (let index = 0; index < a.length; index++) {
			const itemA = a[index];
			const itemB = b[index];
			const sharedValue = mergeValues(itemA, itemB);
			if (!sharedValue.valid) return {
				valid: false,
				mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
			};
			newArray.push(sharedValue.data);
		}
		return {
			valid: true,
			data: newArray
		};
	}
	return {
		valid: false,
		mergeErrorPath: []
	};
}
function handleIntersectionResults(result, left, right) {
	const unrecKeys = /* @__PURE__ */ new Map();
	let unrecIssue;
	const keyIssues = /* @__PURE__ */ new Map();
	const collect = (iss, side) => {
		let keys;
		if (iss.code === "unrecognized_keys" && !iss.path?.length) {
			unrecIssue ?? (unrecIssue = iss);
			keys = iss.keys;
		} else if (iss.code === "invalid_key" && iss.origin === "record" && iss.path?.length === 1) {
			const k = String(iss.path[0]);
			if (!keyIssues.has(k)) keyIssues.set(k, iss);
			keys = [k];
		} else return false;
		for (const k of keys) {
			if (!unrecKeys.has(k)) unrecKeys.set(k, {});
			unrecKeys.get(k)[side] = true;
		}
		return true;
	};
	for (const iss of left.issues) if (!collect(iss, "l")) result.issues.push(iss);
	for (const iss of right.issues) if (!collect(iss, "r")) result.issues.push(iss);
	const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
	if (bothKeys.length) {
		const aggregated = unrecIssue ? bothKeys.filter((k) => unrecIssue.keys.includes(k)) : [];
		if (aggregated.length) result.issues.push({
			...unrecIssue,
			keys: aggregated
		});
		for (const k of bothKeys) if (!aggregated.includes(k) && keyIssues.has(k)) result.issues.push(keyIssues.get(k));
	}
	const merged = mergeValues(left.value, right.value);
	if (!merged.valid) {
		if (aborted(result)) return result;
		throw new Error(`Unmergable intersection. Error path: ${JSON.stringify(merged.mergeErrorPath)}`);
	}
	result.value = merged.data;
	return result;
}
const $ZodEnum = /*@__PURE__*/ $constructor("$ZodEnum", (inst, def) => {
	$ZodType.init(inst, def);
	const values = getEnumValues(def.entries);
	const valuesSet = new Set(values);
	inst._zod.values = valuesSet;
	defineLazyInternal(inst, "pattern", (zod) => {
		const patternValues = getEnumValues(zod.def.entries).filter((k) => propertyKeyTypes.has(typeof k));
		return new RegExp(patternValues.length ? `^(${patternValues.map((o) => escapeRegex(o.toString())).join("|")})$` : "^[^\\s\\S]$");
	});
	inst._zod.parse = (payload, _ctx) => {
		const input = payload.value;
		if (valuesSet.has(input)) return payload;
		payload.issues.push({
			code: "invalid_value",
			values,
			input,
			inst
		});
		return payload;
	};
});
const $ZodTransform = /*@__PURE__*/ $constructor("$ZodTransform", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "optional";
	globalConfig.memoizer?.guard(inst);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") throw new $ZodEncodeError(inst.constructor.name);
		const _out = def.transform(payload.value, payload);
		if (ctx.async) return (_out instanceof Promise ? _out : Promise.resolve(_out)).then((output) => {
			payload.value = output;
			return payload;
		});
		if (_out instanceof Promise) throw new $ZodAsyncError();
		payload.value = _out;
		return payload;
	};
});
function handleOptionalResult(payload, result) {
	payload.value = result.issues.length ? void 0 : result.value;
	return payload;
}
const $ZodOptional = /*@__PURE__*/ $constructor("$ZodOptional", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
	inst._zod.optout = "optional";
	defineLazyInternal(inst, "values", (zod) => {
		const values = zod.def.innerType._zod.values;
		return values ? /* @__PURE__ */ new Set([...values, void 0]) : void 0;
	});
	defineLazyInternal(inst, "pattern", (zod) => {
		const pattern = zod.def.innerType._zod.pattern;
		return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		if (payload.value === void 0) {
			if (def.innerType._zod.optin !== "defaulted") return payload;
			const result = def.innerType._zod.run({
				value: payload.value,
				issues: []
			}, ctx);
			if (result instanceof Promise) return result.then((result) => handleOptionalResult(payload, result));
			return handleOptionalResult(payload, result);
		}
		return def.innerType._zod.run(payload, ctx);
	};
});
const $ZodExactOptional = /*@__PURE__*/ $constructor("$ZodExactOptional", (inst, def) => {
	$ZodOptional.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	defineLazyInternal(inst, "pattern", (zod) => zod.def.innerType._zod.pattern);
	inst._zod.parse = (payload, ctx) => {
		return def.innerType._zod.run(payload, ctx);
	};
});
const $ZodNullable = /*@__PURE__*/ $constructor("$ZodNullable", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
	defineLazyInternal(inst, "pattern", (zod) => {
		const pattern = zod.def.innerType._zod.pattern;
		return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : void 0;
	});
	defineLazyInternal(inst, "values", (zod) => {
		return zod.def.innerType._zod.values ? /* @__PURE__ */ new Set([...zod.def.innerType._zod.values, null]) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		if (payload.value === null) return payload;
		return def.innerType._zod.run(payload, ctx);
	};
});
const $ZodDefault = /*@__PURE__*/ $constructor("$ZodDefault", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "defaulted";
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		if (payload.value === void 0) {
			payload.value = def.defaultValue;
			/**
			* $ZodDefault returns the default value immediately in forward direction.
			* It doesn't pass the default value into the validator ("prefault"). There's no reason to pass the default value through validation. The validity of the default is enforced by TypeScript statically. Otherwise, it's the responsibility of the user to ensure the default is valid. In the case of pipes with divergent in/out types, you can specify the default on the `in` schema of your ZodPipe to set a "prefault" for the pipe.   */
			return payload;
		}
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then((result) => handleDefaultResult(result, def));
		return handleDefaultResult(result, def);
	};
});
function handleDefaultResult(payload, def) {
	if (payload.value === void 0) payload.value = def.defaultValue;
	return payload;
}
const $ZodPrefault = /*@__PURE__*/ $constructor("$ZodPrefault", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "defaulted";
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		if (payload.value === void 0) payload.value = def.defaultValue;
		return def.innerType._zod.run(payload, ctx);
	};
});
const $ZodNonOptional = /*@__PURE__*/ $constructor("$ZodNonOptional", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => {
		const v = zod.def.innerType._zod.values;
		return v ? new Set([...v].filter((x) => x !== void 0)) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then((result) => handleNonOptionalResult(result, inst));
		return handleNonOptionalResult(result, inst);
	};
});
function handleNonOptionalResult(payload, inst) {
	if (!payload.issues.length && payload.value === void 0) payload.issues.push({
		code: "invalid_type",
		expected: "nonoptional",
		input: payload.value,
		inst
	});
	return payload;
}
function handleCatchResult(payload, result, def, ctx) {
	if (!result.issues.length) {
		payload.value = result.value;
		if (result.memo) payload.memo = true;
		return payload;
	}
	payload.value = def.catchValue({
		...result,
		value: payload.value,
		error: { issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config())) },
		input: payload.value
	});
	return payload;
}
const $ZodCatch = /*@__PURE__*/ $constructor("$ZodCatch", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		const result = def.innerType._zod.run({
			value: payload.value,
			issues: []
		}, ctx);
		if (result instanceof Promise) return result.then((result) => handleCatchResult(payload, result, def, ctx));
		return handleCatchResult(payload, result, def, ctx);
	};
});
const $ZodPipe = /*@__PURE__*/ $constructor("$ZodPipe", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => zod.def.in._zod.values);
	defineLazyInternal(inst, "optin", (zod) => zod.def.in._zod.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.out._zod.optout);
	defineLazyInternal(inst, "propValues", (zod) => zod.def.in._zod.propValues);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") {
			const right = def.out._zod.run(payload, ctx);
			if (right instanceof Promise) return right.then((right) => handlePipeResult(right, def.in, ctx));
			return handlePipeResult(right, def.in, ctx);
		}
		const left = def.in._zod.run(payload, ctx);
		if (left instanceof Promise) return left.then((left) => handlePipeResult(left, def.out, ctx));
		return handlePipeResult(left, def.out, ctx);
	};
});
function handlePipeResult(left, next, ctx) {
	if (left.issues.some((iss) => iss.code !== "unrecognized_keys")) {
		left.aborted = true;
		return left;
	}
	return next._zod.run({
		value: left.value,
		issues: left.issues
	}, ctx);
}
const $ZodReadonly = /*@__PURE__*/ $constructor("$ZodReadonly", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "propValues", (zod) => zod.def.innerType._zod.propValues);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType?._zod?.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType?._zod?.optout);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then(handleReadonlyResult);
		return handleReadonlyResult(result);
	};
});
function handleReadonlyResult(payload) {
	if (!payload.memo) payload.value = Object.freeze(payload.value);
	return payload;
}
const $ZodCustom = /*@__PURE__*/ $constructor("$ZodCustom", (inst, def) => {
	$ZodCheck.init(inst, def);
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, _) => {
		return payload;
	};
	inst._zod.check = (payload) => {
		const input = payload.value;
		const r = def.fn(input);
		if (r instanceof Promise) return r.then((r) => handleRefineResult(r, payload, input, inst));
		handleRefineResult(r, payload, input, inst);
	};
});
function handleRefineResult(result, payload, input, inst) {
	if (!result) {
		const _iss = {
			code: "custom",
			input,
			inst,
			path: [...inst._zod.def.path ?? []],
			continue: !inst._zod.def.abort
		};
		if (inst._zod.def.params) _iss.params = inst._zod.def.params;
		payload.issues.push(issue(_iss));
	}
}
//#endregion
//#region node_modules/zod/v4/core/memoizer.js
var $ZodCyclicError = class extends Error {
	constructor() {
		super(`Cannot parse a reference cycle that closes through a transform`);
		this.name = "ZodCyclicError";
	}
};
/** Keyed off the context object every schema in one parse call already shares. */
const STATE = "~memo";
const NO_ISSUES = [];
function isRef(value) {
	return value !== null && typeof value === "object";
}
function cloneIssues(issues) {
	return issues.map((iss) => iss.path ? {
		...iss,
		path: iss.path.slice()
	} : { ...iss });
}
const recursive = /*@__PURE__*/ new WeakMap();
/** What the walk established, in order of certainty: ordered so the strongest answer among children wins. */
const NONE = 0;
const ASSUMED = 1;
const PROVEN = 2;
/** Whether this schema's subtree contains a cycle, so one parse can re-enter it. */
function isRecursive(inst, stack, resolve) {
	const cached = recursive.get(inst);
	if (cached !== void 0) return cached ? PROVEN : NONE;
	if (stack.has(inst)) return PROVEN;
	stack.add(inst);
	let result = NONE;
	const check = (child) => {
		if (result !== PROVEN && child?._zod) {
			const answer = isRecursive(child, stack, resolve);
			if (answer > result) result = answer;
		}
	};
	const shape = (sh, spread) => {
		let answer = NONE;
		for (const key of Reflect.ownKeys(sh)) {
			const desc = Object.getOwnPropertyDescriptor(sh, key);
			if (spread && !desc.enumerable) continue;
			const child = desc.get ? ASSUMED : desc.value?._zod ? isRecursive(desc.value, stack, resolve) : NONE;
			if (child > answer) answer = child;
		}
		return answer;
	};
	const merge = (answer) => {
		if (answer > result) result = answer;
	};
	const def = inst._zod.def;
	switch (def.type) {
		case "object": {
			const raw = rawShape(def);
			merge(raw ? shape(raw, true) : ASSUMED);
			check(def.catchall);
			break;
		}
		case "array":
			check(def.element);
			break;
		case "tuple":
			for (const el of def.items) check(el);
			check(def.rest);
			break;
		case "record":
		case "map":
			check(def.keyType);
			check(def.valueType);
			break;
		case "set":
			check(def.valueType);
			break;
		case "union":
			for (const el of def.options) check(el);
			break;
		case "intersection":
			check(def.left);
			check(def.right);
			break;
		case "optional":
		case "nullable":
		case "default":
		case "prefault":
		case "catch":
		case "readonly":
		case "nonoptional":
		case "promise":
		case "success":
			check(def.innerType);
			break;
		case "pipe":
			check(def.in);
			check(def.out);
			break;
		case "function":
			check(def.input);
			check(def.output);
			break;
		case "lazy": {
			const inner = def._cachedInner ?? (resolve ? inst._zod.innerType : void 0);
			merge(inner ? isRecursive(inner, stack, false) : ASSUMED);
			break;
		}
		case "template_literal":
		case "string":
		case "number":
		case "int":
		case "boolean":
		case "bigint":
		case "symbol":
		case "undefined":
		case "null":
		case "void":
		case "never":
		case "any":
		case "unknown":
		case "date":
		case "nan":
		case "enum":
		case "literal":
		case "file":
		case "transform":
		case "custom": break;
		default: for (const key in def) {
			const desc = Object.getOwnPropertyDescriptor(def, key);
			if (!desc || desc.get) continue;
			const value = desc.value;
			if (!value || typeof value !== "object") continue;
			if (value._zod) check(value);
			else if (Array.isArray(value)) for (const el of value) check(el);
		}
	}
	stack.delete(inst);
	return settle(inst, result);
}
/** An assumed answer must not outlive the resolution that settles it, so only a certain one is cached. */
function settle(inst, answer) {
	if (answer !== ASSUMED) recursive.set(inst, answer === PROVEN);
	return answer;
}
function bucketFor(state, inst) {
	let bucket = state.buckets.get(inst);
	if (!bucket) {
		bucket = /* @__PURE__ */ new WeakMap();
		state.buckets.set(inst, bucket);
	}
	return bucket;
}
let handoff;
const open = [];
const memo = {
	alloc(_inst, payload, empty) {
		const bucket = handoff;
		if (!bucket) return empty;
		handoff = void 0;
		const entry = {
			value: empty,
			issues: null
		};
		bucket.set(payload.value, entry);
		open.push(entry);
		return empty;
	},
	guard(inst) {
		var _a;
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred.push(() => {
			const base = inst._zod.parse;
			const wrapped = (payload, ctx) => {
				if (ctx.direction !== "backward" && isBackEdge(ctx, payload.value)) throw new $ZodCyclicError();
				return base(payload, ctx);
			};
			inst._zod.parse = wrapped;
			if (inst._zod.run === base) inst._zod.run = wrapped;
		});
	},
	attach(inst) {
		var _a;
		let isRecursiveInst;
		let rechecked = false;
		let lastCtx;
		let lastBucket;
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred.push(() => {
			const base = inst._zod.parse;
			const wrapped = (payload, ctx) => {
				if (isRecursiveInst === void 0) {
					const walked = isRecursive(inst, /* @__PURE__ */ new Set(), false);
					if (walked === NONE) {
						inst._zod.parse = base;
						if (inst._zod.run === wrapped) inst._zod.run = base;
						return base(payload, ctx);
					}
					if (walked === PROVEN || rechecked) isRecursiveInst = true;
					else rechecked = true;
				}
				const input = payload.value;
				if (!isRef(input)) return base(payload, ctx);
				let state = ctx[STATE];
				if (!state) {
					state = {
						buckets: /* @__PURE__ */ new WeakMap(),
						backEdges: void 0
					};
					ctx[STATE] = state;
				}
				let bucket;
				if (lastCtx === ctx) bucket = lastBucket;
				else {
					bucket = bucketFor(state, inst);
					lastCtx = ctx;
					lastBucket = bucket;
				}
				const hit = bucket.get(input);
				if (hit) {
					payload.value = hit.value;
					if (hit.issues) {
						if (hit.issues.length) payload.issues.push(...cloneIssues(hit.issues));
					} else {
						payload.memo = true;
						state.backEdges ?? (state.backEdges = /* @__PURE__ */ new WeakSet());
						state.backEdges.add(hit.value);
					}
					return payload;
				}
				handoff = bucket;
				const depth = open.length;
				const result = base(payload, ctx);
				handoff = void 0;
				const entry = open.length > depth ? open.pop() : void 0;
				if (result instanceof Promise) return result.then((r) => {
					if (entry) entry.issues = r.issues.length ? cloneIssues(r.issues) : NO_ISSUES;
					return r;
				});
				if (entry) entry.issues = result.issues.length ? cloneIssues(result.issues) : NO_ISSUES;
				return result;
			};
			inst._zod.parse = wrapped;
			if (inst._zod.run === base) inst._zod.run = wrapped;
		});
	}
};
/** The memoizer that gives containers cycle support. `zod` installs it by default; `zod/mini` opts in with `config({ memoizer: memoizer() })`. */
function memoizer() {
	return memo;
}
/** Whether this value is a node a back-edge resolved to before it finished. */
function isBackEdge(ctx, value) {
	const backEdges = ctx[STATE]?.backEdges;
	return backEdges !== void 0 && isRef(value) && backEdges.has(value);
}
//#endregion
//#region node_modules/zod/v4/locales/en.js
const error = () => {
	const Sizable = {
		string: {
			unit: "characters",
			verb: "to have"
		},
		file: {
			unit: "bytes",
			verb: "to have"
		},
		array: {
			unit: "items",
			verb: "to have"
		},
		set: {
			unit: "items",
			verb: "to have"
		},
		map: {
			unit: "entries",
			verb: "to have"
		}
	};
	function getSizing(origin) {
		return Sizable[origin] ?? null;
	}
	const FormatDictionary = {
		regex: "input",
		email: "email address",
		url: "URL",
		emoji: "emoji",
		uuid: "UUID",
		uuidv4: "UUIDv4",
		uuidv6: "UUIDv6",
		nanoid: "nanoid",
		guid: "GUID",
		cuid: "cuid",
		cuid2: "cuid2",
		ulid: "ULID",
		xid: "XID",
		ksuid: "KSUID",
		datetime: "ISO datetime",
		date: "ISO date",
		time: "ISO time",
		duration: "ISO duration",
		ipv4: "IPv4 address",
		ipv6: "IPv6 address",
		mac: "MAC address",
		cidrv4: "IPv4 range",
		cidrv6: "IPv6 range",
		base64: "base64-encoded string",
		base64url: "base64url-encoded string",
		json_string: "JSON string",
		e164: "E.164 number",
		currency_code: "currency code",
		credit_card: "credit card number",
		iban: "IBAN",
		jwt: "JWT",
		template_literal: "input"
	};
	const TypeDictionary = { nan: "NaN" };
	function getTypeName(type, input) {
		if (type === "number" && typeof input === "number" && !Number.isFinite(input)) return String(input);
		return TypeDictionary[type] ?? type;
	}
	return (issue) => {
		switch (issue.code) {
			case "invalid_type": return `Invalid input: expected ${getTypeName(issue.expected)}, received ${getTypeName(parsedType(issue.input), issue.input)}`;
			case "invalid_value":
				if (issue.values.length === 1) return `Invalid input: expected ${stringifyPrimitive(issue.values[0])}`;
				return `Invalid option: expected one of ${joinValues(issue.values, "|")}`;
			case "too_big": {
				const adj = issue.exact ? "exactly " : issue.inclusive ? "<=" : "<";
				const sizing = getSizing(issue.origin);
				if (sizing) return `Too big: expected ${issue.origin ?? "value"} to have ${adj}${issue.maximum.toString()} ${sizing.unit ?? "elements"}`;
				return `Too big: expected ${issue.origin ?? "value"} to be ${adj}${issue.maximum.toString()}`;
			}
			case "too_small": {
				const adj = issue.exact ? "exactly " : issue.inclusive ? ">=" : ">";
				const sizing = getSizing(issue.origin);
				if (sizing) return `Too small: expected ${issue.origin} to have ${adj}${issue.minimum.toString()} ${sizing.unit}`;
				return `Too small: expected ${issue.origin} to be ${adj}${issue.minimum.toString()}`;
			}
			case "invalid_format": {
				const _issue = issue;
				if (_issue.format === "starts_with") return `Invalid string: must start with "${_issue.prefix}"`;
				if (_issue.format === "ends_with") return `Invalid string: must end with "${_issue.suffix}"`;
				if (_issue.format === "includes") return `Invalid string: must include "${_issue.includes}"`;
				if (_issue.format === "regex") return `Invalid string: must match pattern ${_issue.pattern}`;
				return `Invalid ${FormatDictionary[_issue.format] ?? issue.format}`;
			}
			case "not_multiple_of": return `Invalid number: must be a multiple of ${issue.divisor}`;
			case "unrecognized_keys": return `Unrecognized key${issue.keys.length > 1 ? "s" : ""}: ${joinValues(issue.keys, ", ")}`;
			case "invalid_key": return `Invalid key in ${issue.origin}`;
			case "invalid_union":
				if (issue.options && Array.isArray(issue.options) && issue.options.length > 0) return `Invalid discriminator value. Expected ${issue.options.map((o) => `'${o}'`).join(" | ")}`;
				if (issue.inclusive === false) return "Invalid input: more than one option matched";
				return "Invalid input";
			case "invalid_element": return `Invalid value in ${issue.origin}`;
			default: return `Invalid input`;
		}
	};
};
function en_default() {
	return { localeError: error() };
}
//#endregion
//#region node_modules/zod/v4/core/registries.js
var _a;
var $ZodRegistry = class {
	constructor() {
		this._map = /* @__PURE__ */ new WeakMap();
		this._idmap = /* @__PURE__ */ new Map();
	}
	add(schema, ..._meta) {
		const meta = _meta[0];
		this._map.set(schema, meta);
		if (meta && typeof meta === "object" && "id" in meta) this._idmap.set(meta.id, schema);
		return this;
	}
	clear() {
		this._map = /* @__PURE__ */ new WeakMap();
		this._idmap = /* @__PURE__ */ new Map();
		return this;
	}
	remove(schema) {
		const meta = this._map.get(schema);
		if (meta && typeof meta === "object" && "id" in meta) this._idmap.delete(meta.id);
		this._map.delete(schema);
		return this;
	}
	get(schema) {
		const p = schema._zod.parent;
		if (p) {
			const pm = { ...this.get(p) ?? {} };
			delete pm.id;
			const f = {
				...pm,
				...this._map.get(schema)
			};
			return Object.keys(f).length ? f : void 0;
		}
		return this._map.get(schema);
	}
	has(schema) {
		return this._map.has(schema);
	}
};
function registry() {
	return new $ZodRegistry();
}
(_a = globalThis).__zod_globalRegistry ?? (_a.__zod_globalRegistry = registry());
const globalRegistry = globalThis.__zod_globalRegistry;
//#endregion
//#region node_modules/zod/v4/core/api.js
function snapshotChecks(def) {
	if (def.checks) def.checks = [...def.checks];
	return def;
}
// @__NO_SIDE_EFFECTS__
function _string(Class, params) {
	return new Class(snapshotChecks({
		type: "string",
		...normalizeParams(params)
	}));
}
// @__NO_SIDE_EFFECTS__
function _email(Class, params) {
	return new Class({
		type: "string",
		format: "email",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _guid(Class, params) {
	return new Class({
		type: "string",
		format: "guid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuid(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv4(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v4",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv6(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v6",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv7(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v7",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _url(Class, params) {
	return new Class({
		type: "string",
		format: "url",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _emoji(Class, params) {
	return new Class({
		type: "string",
		format: "emoji",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _nanoid(Class, params) {
	return new Class({
		type: "string",
		format: "nanoid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link _cuid2} instead.
* See https://github.com/paralleldrive/cuid.
*/
// @__NO_SIDE_EFFECTS__
function _cuid(Class, params) {
	return new Class({
		type: "string",
		format: "cuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cuid2(Class, params) {
	return new Class({
		type: "string",
		format: "cuid2",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ulid(Class, params) {
	return new Class({
		type: "string",
		format: "ulid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _xid(Class, params) {
	return new Class({
		type: "string",
		format: "xid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ksuid(Class, params) {
	return new Class({
		type: "string",
		format: "ksuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ipv4(Class, params) {
	return new Class({
		type: "string",
		format: "ipv4",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ipv6(Class, params) {
	return new Class({
		type: "string",
		format: "ipv6",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cidrv4(Class, params) {
	return new Class({
		type: "string",
		format: "cidrv4",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cidrv6(Class, params) {
	return new Class({
		type: "string",
		format: "cidrv6",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _base64(Class, params) {
	return new Class({
		type: "string",
		format: "base64",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _base64url(Class, params) {
	return new Class({
		type: "string",
		format: "base64url",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _e164(Class, params) {
	return new Class({
		type: "string",
		format: "e164",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _jwt(Class, params) {
	return new Class({
		type: "string",
		format: "jwt",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDateTime(Class, params) {
	return new Class({
		type: "string",
		format: "datetime",
		check: "string_format",
		offset: false,
		local: false,
		precision: null,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDate(Class, params) {
	return new Class({
		type: "string",
		format: "date",
		check: "string_format",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoTime(Class, params) {
	return new Class({
		type: "string",
		format: "time",
		check: "string_format",
		precision: null,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDuration(Class, params) {
	return new Class({
		type: "string",
		format: "duration",
		check: "string_format",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _number(Class, params) {
	return new Class(snapshotChecks({
		type: "number",
		checks: [],
		...normalizeParams(params)
	}));
}
// @__NO_SIDE_EFFECTS__
function _int(Class, params) {
	return new Class({
		type: "number",
		check: "number_format",
		abort: false,
		format: "safeint",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _boolean(Class, params) {
	return new Class({
		type: "boolean",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _unknown(Class) {
	return new Class({ type: "unknown" });
}
// @__NO_SIDE_EFFECTS__
function _never(Class, params) {
	return new Class({
		type: "never",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _lt(value, params) {
	return new $ZodCheckLessThan({
		check: "less_than",
		...normalizeParams(params),
		value,
		inclusive: false
	});
}
// @__NO_SIDE_EFFECTS__
function _lte(value, params) {
	return new $ZodCheckLessThan({
		check: "less_than",
		...normalizeParams(params),
		value,
		inclusive: true
	});
}
// @__NO_SIDE_EFFECTS__
function _gt(value, params) {
	return new $ZodCheckGreaterThan({
		check: "greater_than",
		...normalizeParams(params),
		value,
		inclusive: false
	});
}
// @__NO_SIDE_EFFECTS__
function _gte(value, params) {
	return new $ZodCheckGreaterThan({
		check: "greater_than",
		...normalizeParams(params),
		value,
		inclusive: true
	});
}
// @__NO_SIDE_EFFECTS__
function _multipleOf(value, params) {
	return new $ZodCheckMultipleOf({
		check: "multiple_of",
		...normalizeParams(params),
		value
	});
}
// @__NO_SIDE_EFFECTS__
function _maxLength(maximum, params) {
	return new $ZodCheckMaxLength({
		check: "max_length",
		...normalizeParams(params),
		maximum
	});
}
// @__NO_SIDE_EFFECTS__
function _minLength(minimum, params) {
	return new $ZodCheckMinLength({
		check: "min_length",
		...normalizeParams(params),
		minimum
	});
}
// @__NO_SIDE_EFFECTS__
function _length(length, params) {
	return new $ZodCheckLengthEquals({
		check: "length_equals",
		...normalizeParams(params),
		length
	});
}
// @__NO_SIDE_EFFECTS__
function _regex(pattern, params) {
	return new $ZodCheckRegex({
		check: "string_format",
		format: "regex",
		...normalizeParams(params),
		pattern
	});
}
// @__NO_SIDE_EFFECTS__
function _lowercase(params) {
	return new $ZodCheckLowerCase({
		check: "string_format",
		format: "lowercase",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uppercase(params) {
	return new $ZodCheckUpperCase({
		check: "string_format",
		format: "uppercase",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _includes(includes, params) {
	return new $ZodCheckIncludes({
		check: "string_format",
		format: "includes",
		...normalizeParams(params),
		includes
	});
}
// @__NO_SIDE_EFFECTS__
function _startsWith(prefix, params) {
	return new $ZodCheckStartsWith({
		check: "string_format",
		format: "starts_with",
		...normalizeParams(params),
		prefix
	});
}
// @__NO_SIDE_EFFECTS__
function _endsWith(suffix, params) {
	return new $ZodCheckEndsWith({
		check: "string_format",
		format: "ends_with",
		...normalizeParams(params),
		suffix
	});
}
// @__NO_SIDE_EFFECTS__
function _overwrite(tx) {
	return new $ZodCheckOverwrite({
		check: "overwrite",
		tx
	});
}
// @__NO_SIDE_EFFECTS__
function _normalize(form) {
	return /* @__PURE__ */ _overwrite((input) => input.normalize(form));
}
// @__NO_SIDE_EFFECTS__
function _trim() {
	return /* @__PURE__ */ _overwrite((input) => input.trim());
}
// @__NO_SIDE_EFFECTS__
function _toLowerCase() {
	return /* @__PURE__ */ _overwrite((input) => input.toLowerCase());
}
// @__NO_SIDE_EFFECTS__
function _toUpperCase() {
	return /* @__PURE__ */ _overwrite((input) => input.toUpperCase());
}
// @__NO_SIDE_EFFECTS__
function _slugify() {
	return /* @__PURE__ */ _overwrite((input) => slugify(input));
}
// @__NO_SIDE_EFFECTS__
function _array(Class, element, params) {
	return new Class({
		type: "array",
		element,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _refine(Class, fn, _params) {
	return new Class({
		type: "custom",
		check: "custom",
		fn,
		...normalizeParams(_params)
	});
}
// @__NO_SIDE_EFFECTS__
function _superRefine(fn, params) {
	const ch = /* @__PURE__ */ _check((payload) => {
		payload.addIssue = (issue$2) => {
			if (typeof issue$2 === "string") payload.issues.push(issue(issue$2, payload.value, ch._zod.def));
			else {
				const _issue = issue$2;
				if (_issue.fatal) _issue.continue = false;
				_issue.code ?? (_issue.code = "custom");
				if (!("input" in _issue)) _issue.input = payload.value;
				_issue.inst ?? (_issue.inst = ch);
				_issue.continue ?? (_issue.continue = !ch._zod.def.abort);
				payload.issues.push(issue(_issue));
			}
		};
		return fn(payload.value, payload);
	}, params);
	return ch;
}
// @__NO_SIDE_EFFECTS__
function _check(fn, params) {
	const ch = new $ZodCheck({
		check: "custom",
		...normalizeParams(params)
	});
	ch._zod.check = fn;
	return ch;
}
//#endregion
//#region node_modules/zod/v4/core/to-json-schema.js
function assignProps(target, ...sources) {
	for (const source of sources) for (const key of Reflect.ownKeys(source)) if (Object.prototype.propertyIsEnumerable.call(source, key)) assignProp(target, key, source[key]);
	return target;
}
function initializeContext(params) {
	let target = params?.target ?? "draft-2020-12";
	if (target === "draft-4") target = "draft-04";
	if (target === "draft-7") target = "draft-07";
	return {
		processors: params.processors ?? {},
		metadataRegistry: params?.metadata ?? globalRegistry,
		target,
		unrepresentable: params?.unrepresentable ?? "throw",
		override: params?.override ?? (() => {}),
		io: params?.io ?? "output",
		counter: 0,
		seen: /* @__PURE__ */ new Map(),
		sharedDefsExtractedFor: void 0,
		sharedEmitDoneFor: void 0,
		cycles: params?.cycles ?? "ref",
		reused: params?.reused ?? "inline",
		intersections: [],
		deferred: [],
		external: params?.external ?? void 0
	};
}
/**
* Applies the `unrepresentable` setting at a site that has no JSON Schema equivalent. Throws
* `message` unless the setting (or the handler's return value) says otherwise. Returns `true` if a
* custom JSON Schema was written into `json`, in which case the caller must not write its own.
*/
function handleUnrepresentable(schema, ctx, json, params, message) {
	const result = typeof ctx.unrepresentable === "function" ? ctx.unrepresentable({
		zodSchema: schema,
		path: params.path,
		message
	}) : ctx.unrepresentable;
	if (result === "any") return false;
	if (result === void 0 || result === "throw") throw new Error(message);
	Object.assign(json, result);
	return true;
}
function processSchema(schema, ctx, _params = {
	path: [],
	schemaPath: []
}) {
	var _a;
	const def = schema._zod.def;
	const seen = ctx.seen.get(schema);
	if (seen) {
		seen.count++;
		if (_params.schemaPath.includes(schema)) seen.cycle = _params.path;
		return seen.schema;
	}
	const result = {
		schema: {},
		count: 1,
		cycle: void 0,
		path: _params.path
	};
	ctx.seen.set(schema, result);
	ctx.sharedDefsExtractedFor = void 0;
	ctx.sharedEmitDoneFor = void 0;
	const overrideSchema = schema._zod.toJSONSchema?.();
	if (overrideSchema) result.schema = overrideSchema;
	else {
		const params = {
			..._params,
			schemaPath: [..._params.schemaPath, schema],
			path: _params.path
		};
		if (schema._zod.processJSONSchema) schema._zod.processJSONSchema(ctx, result.schema, params);
		else {
			const _json = result.schema;
			const processor = ctx.processors[def.type];
			if (!processor) throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
			processor(schema, ctx, _json, params);
		}
		const parent = schema._zod.parent;
		if (parent) {
			if (!result.ref) result.ref = parent;
			processSchema(parent, ctx, params);
			ctx.seen.get(parent).isParent = true;
		}
	}
	const meta = ctx.metadataRegistry.get(schema);
	if (meta) assignProps(result.schema, meta);
	if (ctx.io === "input" && isTransforming(schema)) {
		delete result.schema.examples;
		delete result.schema.default;
	}
	if (ctx.io === "input" && "_prefault" in result.schema) (_a = result.schema).default ?? (_a.default = result.schema._prefault);
	delete result.schema._prefault;
	return ctx.seen.get(schema).schema;
}
function encodeJSONPointerSegment(segment) {
	return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}
function extractDefs(ctx, schema) {
	const root = ctx.seen.get(schema);
	if (!root) throw new Error("Unprocessed schema. This is a bug in Zod.");
	if (ctx.external && ctx.sharedDefsExtractedFor === ctx.external) return;
	const idToSchema = /* @__PURE__ */ new Map();
	for (const entry of ctx.seen.entries()) {
		const id = ctx.metadataRegistry.get(entry[0])?.id;
		if (id) {
			const existing = idToSchema.get(id);
			if (existing && existing !== entry[0]) throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
			idToSchema.set(id, entry[0]);
		}
	}
	const makeURI = (entry) => {
		const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
		if (ctx.external) {
			const externalId = ctx.external.registry.get(entry[0])?.id;
			const uriGenerator = ctx.external.uri ?? ((id) => id);
			if (externalId) return { ref: uriGenerator(externalId) };
			const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
			entry[1].defId = id;
			return {
				defId: id,
				ref: `${uriGenerator("__shared")}#/${defsSegment}/${encodeJSONPointerSegment(id)}`
			};
		}
		const uriPrefix = `#`;
		const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
		if (entry[1] === root && !entry[1].schema.id) return { ref: uriPrefix };
		const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
		return {
			defId,
			ref: defUriPrefix + encodeJSONPointerSegment(defId)
		};
	};
	const extractToDef = (entry) => {
		if (entry[1].schema.$ref) return;
		const seen = entry[1];
		const { ref, defId } = makeURI(entry);
		seen.def = { ...seen.schema };
		if (defId) seen.defId = defId;
		const schema = seen.schema;
		for (const key in schema) delete schema[key];
		schema.$ref = ref;
	};
	if (ctx.cycles === "throw") for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (seen.cycle) throw new Error(`Cycle detected: #/${seen.cycle?.join("/")}/<root>

Set the \`cycles\` parameter to \`"ref"\` to resolve cyclical schemas with defs.`);
	}
	for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (schema === entry[0]) {
			extractToDef(entry);
			continue;
		}
		if (ctx.external) {
			const ext = ctx.external.registry.get(entry[0])?.id;
			if (schema !== entry[0] && ext) {
				extractToDef(entry);
				continue;
			}
		}
		if (ctx.metadataRegistry.get(entry[0])?.id) {
			extractToDef(entry);
			continue;
		}
		if (seen.cycle) {
			extractToDef(entry);
			continue;
		}
		if (seen.count > 1) {
			if (ctx.reused === "ref") extractToDef(entry);
		}
	}
	if (ctx.external) ctx.sharedDefsExtractedFor = ctx.external;
}
/** Rewrites `anyOf: [{type: "a"}, {type: "b"}]` to `type: ["a", "b"]`, which every JSON Schema draft treats as equivalent and most consumers render far better for the nullable case. Only branches that are a bare type assertion qualify — anything carrying a constraint, `$ref`, `const` or metadata is left alone. Runs after `flattenRef`, so a branch an override decorated or `$defs` extraction turned into a `$ref` is no longer bare and correctly stays in `anyOf`. `oneOf` is excluded: `integer` and `number` overlap, so "exactly one" and "at least one" are not the same there. OpenAPI 3.0 is excluded: its `type` must be a single string. */
function compactTypeUnion(schema) {
	const options = schema.anyOf;
	if (!Array.isArray(options) || options.length === 0 || schema.type !== void 0) return;
	const types = [];
	for (const option of options) {
		if (!option || typeof option !== "object") return;
		compactTypeUnion(option);
		const keys = Object.keys(option);
		if (keys.length !== 1 || keys[0] !== "type") return;
		const type = option.type;
		for (const member of Array.isArray(type) ? type : [type]) {
			if (typeof member !== "string") return;
			if (!types.includes(member)) types.push(member);
		}
	}
	delete schema.anyOf;
	schema.type = types.length === 1 ? types[0] : types;
}
/** Keywords `foldIntersection` knows how to combine. Anything else — `$ref`, `patternProperties`,
* an annotation like `description` — makes a member unfoldable, so a constraint this does not
* understand leaves the `allOf` alone instead of being silently dropped or misattributed. */
const FOLDABLE_KEYS = /* @__PURE__ */ new Set([
	"type",
	"properties",
	"required",
	"additionalProperties"
]);
const UNION_KEYS = ["oneOf", "anyOf"];
/** A member's constraint on a key it does not declare itself. A `catchall` states one; `false`, an absent `additionalProperties`, and the empty schema a loose object emits state nothing. */
function undeclaredConstraint(member) {
	const extra = member.additionalProperties;
	if (extra === void 0 || extra === false || typeof extra !== "object" || extra === null) return null;
	return Object.keys(extra).length ? extra : null;
}
/** Combines object members into the single object they describe together, or returns `null` if any of them carries a keyword outside {@link FOLDABLE_KEYS}. */
function foldObjects(members) {
	const objects = [];
	for (const member of members) {
		if (typeof member !== "object" || member.type !== "object") return null;
		for (const key in member) if (!FOLDABLE_KEYS.has(key)) return null;
		objects.push(member);
	}
	const properties = {};
	const required = /* @__PURE__ */ new Set();
	for (const object of objects) {
		for (const key in object.properties) {
			if (Object.prototype.hasOwnProperty.call(properties, key)) continue;
			const parts = [];
			for (const other of objects) {
				const part = other.properties?.[key] ?? undeclaredConstraint(other);
				if (part === null || part === void 0) continue;
				if (!parts.some((seen) => JSON.stringify(seen) === JSON.stringify(part))) parts.push(part);
			}
			assignProp(properties, key, parts.length === 1 ? parts[0] : foldObjects(parts) ?? { allOf: parts });
		}
		for (const key of object.required ?? []) required.add(key);
	}
	const folded = {
		type: "object",
		properties
	};
	if (required.size) folded.required = [...required];
	if (objects.every((object) => object.additionalProperties === false)) folded.additionalProperties = false;
	else {
		const constraints = [];
		for (const object of objects) {
			const constraint = undeclaredConstraint(object);
			if (constraint && !constraints.some((seen) => JSON.stringify(seen) === JSON.stringify(constraint))) constraints.push(constraint);
		}
		if (constraints.length === 1) folded.additionalProperties = constraints[0];
		else if (constraints.length > 1) folded.additionalProperties = { allOf: constraints };
	}
	return folded;
}
/** `additionalProperties` in an `allOf` member sees only that member's own `properties`, so two
* closed object members reject each other's keys and the schema validates nothing. Zod's parser
* pools the key sets instead — `handleIntersectionResults` reports a key as unrecognized only when
* *every* side rejects it — so the emitted schema has to pool them too, and folding the members
* into one object is the encoding that says so on every target.
*
* This runs from `finalize`, after `extractDefs`, which is what keeps it clear of the `$ref`
* machinery: a member extracted into `$defs` is already a `$ref` by now and declines to fold, so it
* keeps its reference and its own closedness rather than being inlined as a stale copy. */
function foldIntersection(json) {
	const allOf = json.allOf;
	if (!Array.isArray(allOf) || allOf.length < 2) return;
	for (const key of FOLDABLE_KEYS) if (key in json) return;
	const unions = allOf.filter((m) => UNION_KEYS.some((k) => Array.isArray(m[k])));
	let folded = null;
	if (!unions.length) folded = foldObjects(allOf);
	else {
		const union = unions[0];
		const keyword = UNION_KEYS.find((k) => Array.isArray(union[k]));
		if (Object.keys(union).length !== 1) return;
		const rest = allOf.filter((m) => m !== union);
		const branches = union[keyword].map((branch) => foldObjects([...rest, branch]));
		if (branches.some((b) => !b)) return;
		folded = { [keyword]: branches };
	}
	if (!folded) return;
	delete json.allOf;
	assignProps(json, folded);
}
function finalize(ctx, schema) {
	const root = ctx.seen.get(schema);
	if (!root) throw new Error("Unprocessed schema. This is a bug in Zod.");
	const flattenRef = (zodSchema) => {
		const seen = ctx.seen.get(zodSchema);
		if (seen.ref === null) return;
		const schema = seen.def ?? seen.schema;
		const _cached = { ...schema };
		const ref = seen.ref;
		seen.ref = null;
		if (ref) {
			flattenRef(ref);
			const refSeen = ctx.seen.get(ref);
			const refSchema = refSeen.schema;
			if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
				schema.allOf = schema.allOf ?? [];
				schema.allOf.push(refSchema);
			} else assignProps(schema, refSchema);
			assignProps(schema, _cached);
			if (zodSchema._zod.parent === ref) for (const key in schema) {
				if (key === "$ref" || key === "allOf") continue;
				if (!(key in _cached)) delete schema[key];
			}
			if (refSchema.$ref && refSeen.def) for (const key in schema) {
				if (key === "$ref" || key === "allOf") continue;
				if (key in refSeen.def && JSON.stringify(schema[key]) === JSON.stringify(refSeen.def[key])) delete schema[key];
			}
		}
		const parent = zodSchema._zod.parent;
		if (parent && parent !== ref) {
			flattenRef(parent);
			const parentSeen = ctx.seen.get(parent);
			if (parentSeen?.schema.$ref) {
				schema.$ref = parentSeen.schema.$ref;
				if (parentSeen.def) for (const key in schema) {
					if (key === "$ref" || key === "allOf") continue;
					if (key in parentSeen.def && JSON.stringify(schema[key]) === JSON.stringify(parentSeen.def[key])) delete schema[key];
				}
			}
		}
		ctx.override({
			zodSchema,
			jsonSchema: schema,
			path: seen.path ?? []
		});
	};
	if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
		for (const entry of [...ctx.seen.entries()].reverse()) flattenRef(entry[0]);
		if (ctx.target !== "openapi-3.0") for (const entry of ctx.seen.entries()) compactTypeUnion(entry[1].def ?? entry[1].schema);
		for (const rewrite of ctx.deferred) rewrite();
		if (ctx.intersections.length) {
			const carriers = /* @__PURE__ */ new Map();
			for (const seen of ctx.seen.values()) for (const json of [seen.schema, seen.def]) {
				const allOf = json?.allOf;
				if (!Array.isArray(allOf)) continue;
				const existing = carriers.get(allOf);
				if (existing) existing.push(json);
				else carriers.set(allOf, [json]);
			}
			for (const allOf of ctx.intersections) for (const json of carriers.get(allOf) ?? []) foldIntersection(json);
		}
	}
	const result = {};
	if (ctx.target === "draft-2020-12") result.$schema = "https://json-schema.org/draft/2020-12/schema";
	else if (ctx.target === "draft-07") result.$schema = "http://json-schema.org/draft-07/schema#";
	else if (ctx.target === "draft-04") result.$schema = "http://json-schema.org/draft-04/schema#";
	else if (ctx.target === "openapi-3.0") {}
	if (ctx.external?.uri) {
		const id = ctx.external.registry.get(schema)?.id;
		if (!id) throw new Error("Schema is missing an `id` property");
		result.$id = ctx.external.uri(id);
	}
	assignProps(result, root.defId ? root.schema : root.def ?? root.schema);
	const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
	if (rootMetaId !== void 0 && result.id === rootMetaId) delete result.id;
	const defs = ctx.external?.defs ?? {};
	if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (seen.def && seen.defId) {
			if (seen.def.id === seen.defId) delete seen.def.id;
			assignProp(defs, seen.defId, seen.def);
		}
	}
	if (ctx.external) ctx.sharedEmitDoneFor = ctx.external;
	if (ctx.external) {} else if (Object.keys(defs).length > 0) {
		if (ctx.target === "draft-2020-12") result.$defs = defs;
		else result.definitions = defs;
	}
	try {
		const finalized = JSON.parse(JSON.stringify(result));
		Object.defineProperty(finalized, "~standard", {
			value: {
				...schema["~standard"],
				jsonSchema: {
					input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
					output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
				}
			},
			enumerable: false,
			writable: false
		});
		return finalized;
	} catch (_err) {
		throw new Error("Error converting schema to JSON.");
	}
}
function isTransforming(_schema, _ctx) {
	const ctx = _ctx ?? { seen: /* @__PURE__ */ new Set() };
	if (ctx.seen.has(_schema)) return false;
	ctx.seen.add(_schema);
	const def = _schema._zod.def;
	if (def.type === "transform") return true;
	if (def.type === "array") return isTransforming(def.element, ctx);
	if (def.type === "set") return isTransforming(def.valueType, ctx);
	if (def.type === "lazy") return isTransforming(def.getter(), ctx);
	if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault" || def.type === "catch") return isTransforming(def.innerType, ctx);
	if (def.type === "intersection") return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
	if (def.type === "record" || def.type === "map") return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
	if (def.type === "pipe") {
		if (_schema._zod.traits.has("$ZodCodec")) return true;
		return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
	}
	if (def.type === "object") {
		for (const key in def.shape) if (isTransforming(def.shape[key], ctx)) return true;
		return false;
	}
	if (def.type === "union") {
		for (const option of def.options) if (isTransforming(option, ctx)) return true;
		return false;
	}
	if (def.type === "tuple") {
		for (const item of def.items) if (isTransforming(item, ctx)) return true;
		if (def.rest && isTransforming(def.rest, ctx)) return true;
		return false;
	}
	return false;
}
/**
* Creates a toJSONSchema method for a schema instance.
* This encapsulates the logic of initializing context, processing, extracting defs, and finalizing.
*/
const createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
	const ctx = initializeContext({
		...params,
		processors
	});
	processSchema(schema, ctx);
	extractDefs(ctx, schema);
	return finalize(ctx, schema);
};
const createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
	const { libraryOptions, target } = params ?? {};
	const ctx = initializeContext({
		...libraryOptions ?? {},
		target,
		io,
		processors
	});
	processSchema(schema, ctx);
	extractDefs(ctx, schema);
	return finalize(ctx, schema);
};
//#endregion
//#region node_modules/zod/v4/core/json-schema-processors.js
const narrowMin = (agg, key, value) => {
	if (agg[key] === void 0 || value > agg[key]) agg[key] = value;
};
const narrowMax = (agg, key, value) => {
	if (agg[key] === void 0 || value < agg[key]) agg[key] = value;
};
const narrowBoth = (agg, value) => {
	narrowMin(agg, "minimum", value);
	narrowMax(agg, "maximum", value);
};
const addDivisor = (agg, value) => {
	agg.multipleOf ?? (agg.multipleOf = []);
	if (!agg.multipleOf.includes(value)) agg.multipleOf.push(value);
};
const addPattern = (agg, pattern) => {
	agg.patterns ?? (agg.patterns = /* @__PURE__ */ new Set());
	agg.patterns.add(pattern);
};
const intersectMime = (agg, mime) => {
	agg.mime = agg.mime ? agg.mime.filter((m) => mime.includes(m)) : [...mime];
};
const setFormat = (agg, format) => {
	agg.format = format;
	if (format.includes("int")) agg.isInt = true;
};
const minContributor = (agg, def) => narrowMin(agg, "minimum", def.minimum);
const maxContributor = (agg, def) => narrowMax(agg, "maximum", def.maximum);
const formatContributor = (ranges) => (agg, def) => {
	setFormat(agg, def.format);
	const [minimum, maximum] = ranges[def.format];
	narrowMin(agg, "minimum", minimum);
	narrowMax(agg, "maximum", maximum);
};
const contributors = {
	greater_than: (agg, def) => narrowMin(agg, def.inclusive ? "minimum" : "exclusiveMinimum", def.value),
	less_than: (agg, def) => narrowMax(agg, def.inclusive ? "maximum" : "exclusiveMaximum", def.value),
	multiple_of: (agg, def) => addDivisor(agg, def.value),
	number_format: formatContributor(NUMBER_FORMAT_RANGES),
	bigint_format: formatContributor(BIGINT_FORMAT_RANGES),
	min_length: minContributor,
	max_length: maxContributor,
	length_equals: (agg, def) => narrowBoth(agg, def.length),
	min_size: minContributor,
	max_size: maxContributor,
	size_equals: (agg, def) => narrowBoth(agg, def.size),
	string_format: (agg, def) => {
		setFormat(agg, def.format);
		if (def.pattern) addPattern(agg, def.pattern);
		if (def.format === "base64" || def.format === "base64url") agg.contentEncoding = def.format;
		if (def.local || def.precision === -1) agg.laxFormat = true;
	},
	mime_type: (agg, def) => intersectMime(agg, def.mime)
};
function aggregateChecks(schema) {
	const agg = {};
	const def = schema._zod.def;
	const list = schema._zod.traits.has("$ZodCheck") ? [schema, ...def.checks ?? []] : def.checks ?? [];
	for (const ch of list) contributors[ch._zod.def.check]?.(agg, ch._zod.def);
	const bag = schema._zod.bag;
	if (bag.minimum !== void 0) narrowMin(agg, "minimum", bag.minimum);
	if (bag.exclusiveMinimum !== void 0) narrowMin(agg, "exclusiveMinimum", bag.exclusiveMinimum);
	if (bag.maximum !== void 0) narrowMax(agg, "maximum", bag.maximum);
	if (bag.exclusiveMaximum !== void 0) narrowMax(agg, "exclusiveMaximum", bag.exclusiveMaximum);
	if (bag.multipleOf !== void 0) addDivisor(agg, bag.multipleOf);
	if (bag.format !== void 0) {
		agg.format ?? (agg.format = bag.format);
		if (bag.format.includes("int")) agg.isInt = true;
	}
	if (bag.mime) intersectMime(agg, bag.mime);
	for (const pattern of bag.patterns ?? []) addPattern(agg, pattern);
	return agg;
}
const formatMap = {
	guid: "uuid",
	url: "uri",
	datetime: "date-time",
	json_string: "json-string",
	regex: ""
};
const exactPatterns = /* @__PURE__ */ new Map([[base64Charset, base64], [base64urlCharset, base64url]]);
const exactPattern = (p) => exactPatterns.get(p) ?? p;
const stringProcessor = (schema, ctx, _json, _params) => {
	const json = _json;
	json.type = "string";
	const { minimum, maximum, format, patterns, contentEncoding, laxFormat } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minLength = minimum;
	if (typeof maximum === "number") json.maxLength = maximum;
	if (format) {
		json.format = formatMap[format] ?? format;
		if (json.format === "") delete json.format;
		if (format === "time" || laxFormat) delete json.format;
	}
	if (contentEncoding) json.contentEncoding = contentEncoding;
	if (patterns && patterns.size > 0) {
		const patternList = [...patterns].map(exactPattern);
		if (patternList.length === 1) json.pattern = patternList[0].source;
		else if (patternList.length > 1) json.allOf = [...patternList.map((regex) => ({
			...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
			pattern: regex.source
		}))];
	}
};
const numberProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const { minimum, maximum, multipleOf, exclusiveMaximum, exclusiveMinimum, isInt } = aggregateChecks(schema);
	json.type = isInt ? "integer" : "number";
	const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
	const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
	const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
	if (exMin) {
		if (legacy) {
			json.minimum = exclusiveMinimum;
			json.exclusiveMinimum = true;
		} else json.exclusiveMinimum = exclusiveMinimum;
	} else if (typeof minimum === "number") json.minimum = minimum;
	if (exMax) {
		if (legacy) {
			json.maximum = exclusiveMaximum;
			json.exclusiveMaximum = true;
		} else json.exclusiveMaximum = exclusiveMaximum;
	} else if (typeof maximum === "number") json.maximum = maximum;
	if (multipleOf) {
		const divisors = /* @__PURE__ */ new Set();
		for (const divisor of multipleOf) if (Number.isFinite(divisor) && divisor !== 0) divisors.add(Math.abs(divisor));
		else handleUnrepresentable(schema, ctx, json, params, `A multipleOf divisor of ${divisor} cannot be represented in JSON Schema`);
		const [first, ...rest] = divisors;
		if (first !== void 0) json.multipleOf = first;
		if (rest.length) json.allOf = [...json.allOf ?? [], ...rest.map((m) => ({ multipleOf: m }))];
	}
};
const booleanProcessor = (_schema, _ctx, json, _params) => {
	json.type = "boolean";
};
const neverProcessor = (_schema, _ctx, json, _params) => {
	json.not = {};
};
const enumProcessor = (schema, _ctx, json, _params) => {
	const def = schema._zod.def;
	const values = getEnumValues(def.entries);
	if (values.length === 0) {
		json.not = {};
		return;
	}
	if (values.every((v) => typeof v === "number")) json.type = "number";
	if (values.every((v) => typeof v === "string")) json.type = "string";
	json.enum = values;
};
const customProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Custom types cannot be represented in JSON Schema");
};
const transformProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Transforms cannot be represented in JSON Schema");
};
const arrayProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	const { minimum, maximum } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minItems = minimum;
	if (typeof maximum === "number") json.maxItems = maximum;
	json.type = "array";
	json.items = processSchema(def.element, ctx, {
		...params,
		path: [...params.path, "items"]
	});
};
function inputOptin(schema) {
	const def = schema._zod.def;
	if (def.type === "pipe" && def.in._zod.traits.has("$ZodTransform")) return inputOptin(def.out);
	if (def.type === "catch") return inputOptin(def.innerType);
	return schema._zod.optin;
}
const objectProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	const shape = def.shape;
	if (Object.getOwnPropertySymbols(shape).length && handleUnrepresentable(schema, ctx, json, params, "Symbol keys cannot be represented in JSON Schema")) return;
	json.type = "object";
	json.properties = {};
	for (const key in shape) assignProp(json.properties, key, processSchema(shape[key], ctx, {
		...params,
		path: [
			...params.path,
			"properties",
			key
		]
	}));
	const requiredKeys = [];
	for (const key of Object.keys(shape)) {
		const field = def.shape[key];
		if (ctx.io === "input" ? inputOptin(field) === void 0 : field._zod.optout === void 0) requiredKeys.push(key);
	}
	if (requiredKeys.length > 0) json.required = requiredKeys;
	if (def.catchall?._zod.def.type === "never") json.additionalProperties = false;
	else if (!def.catchall) {
		if (ctx.io === "output") json.additionalProperties = false;
	} else if (def.catchall) json.additionalProperties = processSchema(def.catchall, ctx, {
		...params,
		path: [...params.path, "additionalProperties"]
	});
};
const unionProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const isExclusive = def.inclusive === false;
	const options = def.options.map((x, i) => processSchema(x, ctx, {
		...params,
		path: [
			...params.path,
			isExclusive ? "oneOf" : "anyOf",
			i
		]
	}));
	if (isExclusive) json.oneOf = options;
	else json.anyOf = options;
};
const intersectionProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const a = processSchema(def.left, ctx, {
		...params,
		path: [
			...params.path,
			"allOf",
			0
		]
	});
	const b = processSchema(def.right, ctx, {
		...params,
		path: [
			...params.path,
			"allOf",
			1
		]
	});
	const isSimpleIntersection = (val) => "allOf" in val && Object.keys(val).length === 1;
	const allOf = [...isSimpleIntersection(a) ? a.allOf : [a], ...isSimpleIntersection(b) ? b.allOf : [b]];
	json.allOf = allOf;
	ctx.intersections.push(allOf);
};
const nullableProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const inner = processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	if (ctx.target === "openapi-3.0") {
		seen.ref = def.innerType;
		json.nullable = true;
	} else json.anyOf = [inner, { type: "null" }];
};
const nonoptionalProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
/** Round-trips a default value through JSON so the emitted schema is guaranteed to be valid JSON.
* A BigInt has no reliable encoding, so it goes through `unrepresentable` like any other
* unrepresentable value. Returns a sentinel when the caller must not write a default of its own. */
const UNREPRESENTABLE_DEFAULT = Symbol();
function serializeDefaultValue(value, schema, ctx, json, params) {
	let unrepresentable = false;
	const serialized = JSON.stringify(value, (_, val) => {
		if (typeof val !== "bigint") return val;
		unrepresentable = true;
		return null;
	});
	if (!unrepresentable) return JSON.parse(serialized);
	handleUnrepresentable(schema, ctx, json, params, "BigInt defaults cannot be represented in JSON Schema");
	return UNREPRESENTABLE_DEFAULT;
}
const defaultProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
	if (value !== UNREPRESENTABLE_DEFAULT) json.default = value;
};
const prefaultProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	if (ctx.io !== "input") return;
	const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
	if (value !== UNREPRESENTABLE_DEFAULT) json._prefault = value;
};
const catchProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	let catchValue;
	try {
		catchValue = def.catchValue(void 0);
	} catch {
		handleUnrepresentable(schema, ctx, json, params, "Dynamic catch values are not supported in JSON Schema");
		return;
	}
	json.default = catchValue;
};
const pipeProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	const inIsTransform = def.in._zod.traits.has("$ZodTransform");
	const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
	processSchema(innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = innerType;
};
const readonlyProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	json.readOnly = true;
};
const optionalProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
//#endregion
//#region node_modules/zod/v4/classic/errors.js
const _installedErrorProtos = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
function _lazyMethod(proto, key, make) {
	Object.defineProperty(proto, key, {
		configurable: true,
		enumerable: false,
		get() {
			const value = make(this);
			Object.defineProperty(this, key, {
				value,
				configurable: true,
				writable: true
			});
			return value;
		},
		set(value) {
			Object.defineProperty(this, key, {
				value,
				configurable: true,
				writable: true
			});
		}
	});
}
const initializer = (inst, issues) => {
	$ZodError.init(inst, issues);
	inst.name = "ZodError";
	const proto = Object.getPrototypeOf(inst);
	if (_installedErrorProtos.has(proto)) return;
	_installedErrorProtos.add(proto);
	_lazyMethod(proto, "format", (self) => (mapper) => formatError(self, mapper));
	_lazyMethod(proto, "flatten", (self) => (mapper) => flattenError(self, mapper));
	_lazyMethod(proto, "addIssue", (self) => (issue) => {
		self.issues.push(issue);
		self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
	});
	_lazyMethod(proto, "addIssues", (self) => (issues) => {
		self.issues.push(...issues);
		self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
	});
	Object.defineProperty(proto, "isEmpty", {
		configurable: true,
		enumerable: false,
		get() {
			return this.issues.length === 0;
		}
	});
};
const ZodRealError = /*@__PURE__*/ $constructor("ZodError", initializer, void 0, { Parent: Error });
//#endregion
//#region node_modules/zod/v4/classic/parse.js
const parse = /* @__PURE__ */ _parse(ZodRealError);
const parseAsync = /* @__PURE__ */ _parseAsync(ZodRealError);
const safeParse = /* @__PURE__ */ _safeParse(ZodRealError);
const safeParseAsync = /* @__PURE__ */ _safeParseAsync(ZodRealError);
const encode = /* @__PURE__ */ _encode(ZodRealError);
const decode = /* @__PURE__ */ _decode(ZodRealError);
const encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
const decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
const safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
const safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
const safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
const safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);
//#endregion
//#region node_modules/zod/v4/classic/schemas.js
function _ensureDefaultLocale() {
	if (!globalConfig.localeError) config(en_default());
}
function _ensureDefaultMemoizer() {
	if (!globalConfig.memoizer) config({ memoizer: memoizer() });
}
const ZodType = /*@__PURE__*/ $constructor("ZodType", (inst, def) => {
	_ensureDefaultLocale();
	$ZodType.init(inst, def);
	inst.def = def;
	inst.type = def.type;
	return inst;
}, {
	check(...chks) {
		const def = this.def;
		return this.clone(mergeDefs(def, { checks: [...def.checks ?? [], ...chks.map((ch) => typeof ch === "function" ? { _zod: {
			check: ch,
			def: { check: "custom" },
			onattach: []
		} } : ch)] }), { parent: true });
	},
	with(...chks) {
		return this.check(...chks);
	},
	clone(def, params) {
		return clone(this, def, params);
	},
	brand() {
		return this;
	},
	register(reg, meta) {
		reg.add(this, meta);
		return this;
	},
	refine(check, params) {
		return this.check(refine(check, params));
	},
	superRefine(refinement, params) {
		return this.check(superRefine(refinement, params));
	},
	overwrite(fn) {
		return this.check(/* @__PURE__ */ _overwrite(fn));
	},
	optional() {
		return optional(this);
	},
	exactOptional() {
		return exactOptional(this);
	},
	nullable() {
		return nullable(this);
	},
	nullish() {
		return optional(nullable(this));
	},
	nonoptional(params) {
		return nonoptional(this, params);
	},
	array() {
		return array(this);
	},
	or(arg) {
		return union([this, arg]);
	},
	and(arg) {
		return intersection(this, arg);
	},
	transform(tx) {
		return pipe(this, transform(tx));
	},
	default(d) {
		return _default(this, d);
	},
	prefault(d) {
		return prefault(this, d);
	},
	catch(params) {
		return _catch(this, params);
	},
	pipe(target) {
		return pipe(this, target);
	},
	readonly() {
		return readonly(this);
	},
	describe(description) {
		const cl = this.clone();
		globalRegistry.add(cl, { description });
		return cl;
	},
	meta(...args) {
		if (args.length === 0) return globalRegistry.get(this);
		const cl = this.clone();
		globalRegistry.add(cl, args[0]);
		return cl;
	},
	isOptional() {
		return this.safeParse(void 0).success;
	},
	isNullable() {
		return this.safeParse(null).success;
	},
	apply(fn, ...args) {
		return args.length === 0 ? fn(this) : fn(this, ...args);
	},
	get "~standard"() {
		return hide(this, "~standard", {
			...standardProps(this),
			jsonSchema: {
				input: createStandardJSONSchemaMethod(this, "input"),
				output: createStandardJSONSchemaMethod(this, "output")
			}
		});
	},
	set "~standard"(value) {
		own(this, "~standard", value);
	},
	parse: function _parse(data, params) {
		return parse(this, data, params, { callee: _parse });
	},
	parseAsync: async function _parseAsync(data, params) {
		return await parseAsync(this, data, params, { callee: _parseAsync });
	},
	safeParse(data, params) {
		return safeParse(this, data, params);
	},
	async safeParseAsync(data, params) {
		return safeParseAsync(this, data, params);
	},
	get spa() {
		return this?.safeParseAsync;
	},
	set spa(value) {
		own(this, "spa", value);
	},
	validate(data, params) {
		return validate(this, data, params);
	},
	validateAsync(data, params) {
		return validateAsync$1(this, data, params);
	},
	encode: function _encode(data, params) {
		return encode(this, data, params, { callee: _encode });
	},
	decode: function _decode(data, params) {
		return decode(this, data, params, { callee: _decode });
	},
	encodeAsync: async function _encodeAsync(data, params) {
		return await encodeAsync(this, data, params, { callee: _encodeAsync });
	},
	decodeAsync: async function _decodeAsync(data, params) {
		return await decodeAsync(this, data, params, { callee: _decodeAsync });
	},
	safeEncode(data, params) {
		return safeEncode(this, data, params);
	},
	safeDecode(data, params) {
		return safeDecode(this, data, params);
	},
	async safeEncodeAsync(data, params) {
		return safeEncodeAsync(this, data, params);
	},
	async safeDecodeAsync(data, params) {
		return safeDecodeAsync(this, data, params);
	},
	toJSONSchema(params) {
		return createToJSONSchemaMethod(this, {})(params);
	},
	get description() {
		return globalRegistry.get(this)?.description;
	},
	get _def() {
		return this._zod.def;
	}
});
/** @internal */
const _ZodString = /*@__PURE__*/ $constructor("_ZodString", (inst, def) => {
	$ZodString.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => stringProcessor(inst, ctx, json, params);
}, /*@__PURE__*/ derived({
	format: (inst) => aggregateChecks(inst).format ?? null,
	minLength: (inst) => aggregateChecks(inst).minimum ?? null,
	maxLength: (inst) => aggregateChecks(inst).maximum ?? null
}, {
	regex(...args) {
		return this.check(/* @__PURE__ */ _regex(...args));
	},
	includes(...args) {
		return this.check(/* @__PURE__ */ _includes(...args));
	},
	startsWith(...args) {
		return this.check(/* @__PURE__ */ _startsWith(...args));
	},
	endsWith(...args) {
		return this.check(/* @__PURE__ */ _endsWith(...args));
	},
	min(...args) {
		return this.check(/* @__PURE__ */ _minLength(...args));
	},
	max(...args) {
		return this.check(/* @__PURE__ */ _maxLength(...args));
	},
	length(...args) {
		return this.check(/* @__PURE__ */ _length(...args));
	},
	nonempty(...args) {
		return this.check(/* @__PURE__ */ _minLength(1, ...args));
	},
	lowercase(params) {
		return this.check(/* @__PURE__ */ _lowercase(params));
	},
	uppercase(params) {
		return this.check(/* @__PURE__ */ _uppercase(params));
	},
	trim() {
		return this.check(/* @__PURE__ */ _trim());
	},
	normalize(...args) {
		return this.check(/* @__PURE__ */ _normalize(...args));
	},
	toLowerCase() {
		return this.check(/* @__PURE__ */ _toLowerCase());
	},
	toUpperCase() {
		return this.check(/* @__PURE__ */ _toUpperCase());
	},
	slugify() {
		return this.check(/* @__PURE__ */ _slugify());
	}
}));
const ZodString = /*@__PURE__*/ $constructor("ZodString", (inst, def) => {
	$ZodString.init(inst, def);
	_ZodString.init(inst, def);
}, {
	email(params) {
		return this.check(/* @__PURE__ */ _email(ZodEmail, params));
	},
	url(params) {
		return this.check(/* @__PURE__ */ _url(ZodURL, params));
	},
	jwt(params) {
		return this.check(/* @__PURE__ */ _jwt(ZodJWT, params));
	},
	emoji(params) {
		return this.check(/* @__PURE__ */ _emoji(ZodEmoji, params));
	},
	guid(params) {
		return this.check(/* @__PURE__ */ _guid(ZodGUID, params));
	},
	uuid(params) {
		return this.check(/* @__PURE__ */ _uuid(ZodUUID, params));
	},
	uuidv4(params) {
		return this.check(/* @__PURE__ */ _uuidv4(ZodUUID, params));
	},
	uuidv6(params) {
		return this.check(/* @__PURE__ */ _uuidv6(ZodUUID, params));
	},
	uuidv7(params) {
		return this.check(/* @__PURE__ */ _uuidv7(ZodUUID, params));
	},
	nanoid(params) {
		return this.check(/* @__PURE__ */ _nanoid(ZodNanoID, params));
	},
	cuid(params) {
		return this.check(/* @__PURE__ */ _cuid(ZodCUID, params));
	},
	cuid2(params) {
		return this.check(/* @__PURE__ */ _cuid2(ZodCUID2, params));
	},
	ulid(params) {
		return this.check(/* @__PURE__ */ _ulid(ZodULID, params));
	},
	base64(params) {
		return this.check(/* @__PURE__ */ _base64(ZodBase64, params));
	},
	base64url(params) {
		return this.check(/* @__PURE__ */ _base64url(ZodBase64URL, params));
	},
	xid(params) {
		return this.check(/* @__PURE__ */ _xid(ZodXID, params));
	},
	ksuid(params) {
		return this.check(/* @__PURE__ */ _ksuid(ZodKSUID, params));
	},
	ipv4(params) {
		return this.check(/* @__PURE__ */ _ipv4(ZodIPv4, params));
	},
	ipv6(params) {
		return this.check(/* @__PURE__ */ _ipv6(ZodIPv6, params));
	},
	cidrv4(params) {
		return this.check(/* @__PURE__ */ _cidrv4(ZodCIDRv4, params));
	},
	cidrv6(params) {
		return this.check(/* @__PURE__ */ _cidrv6(ZodCIDRv6, params));
	},
	e164(params) {
		return this.check(/* @__PURE__ */ _e164(ZodE164, params));
	},
	datetime(params) {
		return this.check(/* @__PURE__ */ _isoDateTime(ZodISODateTime, params));
	},
	date(params) {
		return this.check(/* @__PURE__ */ _isoDate(ZodISODate, params));
	},
	time(params) {
		return this.check(/* @__PURE__ */ _isoTime(ZodISOTime, params));
	},
	duration(params) {
		return this.check(/* @__PURE__ */ _isoDuration(ZodISODuration, params));
	}
});
function string(params) {
	return /* @__PURE__ */ _string(ZodString, params);
}
const ZodStringFormat = /*@__PURE__*/ $constructor("ZodStringFormat", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	_ZodString.init(inst, def);
});
const ZodISODateTime = /*@__PURE__*/ $constructor("ZodISODateTime", (inst, def) => {
	$ZodISODateTime.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodISODate = /*@__PURE__*/ $constructor("ZodISODate", (inst, def) => {
	$ZodISODate.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodISOTime = /*@__PURE__*/ $constructor("ZodISOTime", (inst, def) => {
	$ZodISOTime.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodISODuration = /*@__PURE__*/ $constructor("ZodISODuration", (inst, def) => {
	$ZodISODuration.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodEmail = /*@__PURE__*/ $constructor("ZodEmail", (inst, def) => {
	$ZodEmail.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodGUID = /*@__PURE__*/ $constructor("ZodGUID", (inst, def) => {
	$ZodGUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodUUID = /*@__PURE__*/ $constructor("ZodUUID", (inst, def) => {
	$ZodUUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodURL = /*@__PURE__*/ $constructor("ZodURL", (inst, def) => {
	$ZodURL.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodEmoji = /*@__PURE__*/ $constructor("ZodEmoji", (inst, def) => {
	$ZodEmoji.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodNanoID = /*@__PURE__*/ $constructor("ZodNanoID", (inst, def) => {
	$ZodNanoID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link ZodCUID2} instead.
* See https://github.com/paralleldrive/cuid.
*/
const ZodCUID = /*@__PURE__*/ $constructor("ZodCUID", (inst, def) => {
	$ZodCUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodCUID2 = /*@__PURE__*/ $constructor("ZodCUID2", (inst, def) => {
	$ZodCUID2.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodULID = /*@__PURE__*/ $constructor("ZodULID", (inst, def) => {
	$ZodULID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodXID = /*@__PURE__*/ $constructor("ZodXID", (inst, def) => {
	$ZodXID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodKSUID = /*@__PURE__*/ $constructor("ZodKSUID", (inst, def) => {
	$ZodKSUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodIPv4 = /*@__PURE__*/ $constructor("ZodIPv4", (inst, def) => {
	$ZodIPv4.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodIPv6 = /*@__PURE__*/ $constructor("ZodIPv6", (inst, def) => {
	$ZodIPv6.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodCIDRv4 = /*@__PURE__*/ $constructor("ZodCIDRv4", (inst, def) => {
	$ZodCIDRv4.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodCIDRv6 = /*@__PURE__*/ $constructor("ZodCIDRv6", (inst, def) => {
	$ZodCIDRv6.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodBase64 = /*@__PURE__*/ $constructor("ZodBase64", (inst, def) => {
	$ZodBase64.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodBase64URL = /*@__PURE__*/ $constructor("ZodBase64URL", (inst, def) => {
	$ZodBase64URL.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodE164 = /*@__PURE__*/ $constructor("ZodE164", (inst, def) => {
	$ZodE164.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodJWT = /*@__PURE__*/ $constructor("ZodJWT", (inst, def) => {
	$ZodJWT.init(inst, def);
	ZodStringFormat.init(inst, def);
});
const ZodNumber = /*@__PURE__*/ $constructor("ZodNumber", (inst, def) => {
	$ZodNumber.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => numberProcessor(inst, ctx, json, params);
	inst.isFinite = true;
}, /*@__PURE__*/ derived({
	minValue: (inst) => {
		const { minimum, exclusiveMinimum } = aggregateChecks(inst);
		return Math.max(minimum ?? Number.NEGATIVE_INFINITY, exclusiveMinimum ?? Number.NEGATIVE_INFINITY);
	},
	maxValue: (inst) => {
		const { maximum, exclusiveMaximum } = aggregateChecks(inst);
		return Math.min(maximum ?? Number.POSITIVE_INFINITY, exclusiveMaximum ?? Number.POSITIVE_INFINITY);
	},
	isInt: (inst) => {
		const { isInt, multipleOf } = aggregateChecks(inst);
		return !!isInt || !!multipleOf?.some(Number.isSafeInteger);
	},
	format: (inst) => aggregateChecks(inst).format ?? null
}, {
	gt(value, params) {
		return this.check(/* @__PURE__ */ _gt(value, params));
	},
	gte(value, params) {
		return this.check(/* @__PURE__ */ _gte(value, params));
	},
	min(value, params) {
		return this.check(/* @__PURE__ */ _gte(value, params));
	},
	lt(value, params) {
		return this.check(/* @__PURE__ */ _lt(value, params));
	},
	lte(value, params) {
		return this.check(/* @__PURE__ */ _lte(value, params));
	},
	max(value, params) {
		return this.check(/* @__PURE__ */ _lte(value, params));
	},
	int(params) {
		return this.check(int(params));
	},
	safe(params) {
		return this.check(int(params));
	},
	positive(params) {
		return this.check(/* @__PURE__ */ _gt(0, params));
	},
	nonnegative(params) {
		return this.check(/* @__PURE__ */ _gte(0, params));
	},
	negative(params) {
		return this.check(/* @__PURE__ */ _lt(0, params));
	},
	nonpositive(params) {
		return this.check(/* @__PURE__ */ _lte(0, params));
	},
	multipleOf(value, params) {
		return this.check(/* @__PURE__ */ _multipleOf(value, params));
	},
	step(value, params) {
		return this.check(/* @__PURE__ */ _multipleOf(value, params));
	},
	finite() {
		return this;
	}
}));
function number(params) {
	return /* @__PURE__ */ _number(ZodNumber, params);
}
const ZodNumberFormat = /*@__PURE__*/ $constructor("ZodNumberFormat", (inst, def) => {
	$ZodNumberFormat.init(inst, def);
	ZodNumber.init(inst, def);
});
function int(params) {
	return /* @__PURE__ */ _int(ZodNumberFormat, params);
}
const ZodBoolean = /*@__PURE__*/ $constructor("ZodBoolean", (inst, def) => {
	$ZodBoolean.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => booleanProcessor(inst, ctx, json, params);
});
function boolean(params) {
	return /* @__PURE__ */ _boolean(ZodBoolean, params);
}
const ZodUnknown = /*@__PURE__*/ $constructor("ZodUnknown", (inst, def) => {
	$ZodUnknown.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => void 0;
});
function unknown() {
	return /* @__PURE__ */ _unknown(ZodUnknown);
}
const ZodNever = /*@__PURE__*/ $constructor("ZodNever", (inst, def) => {
	$ZodNever.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => neverProcessor(inst, ctx, json, params);
});
function never(params) {
	return /* @__PURE__ */ _never(ZodNever, params);
}
const ZodArray = /*@__PURE__*/ $constructor("ZodArray", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodArray.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
	inst.element = def.element;
}, {
	min(n, params) {
		return this.check(/* @__PURE__ */ _minLength(n, params));
	},
	nonempty(params) {
		return this.check(/* @__PURE__ */ _minLength(1, params));
	},
	max(n, params) {
		return this.check(/* @__PURE__ */ _maxLength(n, params));
	},
	length(n, params) {
		return this.check(/* @__PURE__ */ _length(n, params));
	},
	unwrap() {
		return this.element;
	}
});
function array(element, params) {
	return /* @__PURE__ */ _array(ZodArray, element, params);
}
const ZodObject = /*@__PURE__*/ $constructor("ZodObject", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodObjectJIT.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => objectProcessor(inst, ctx, json, params);
	installLazyProp(inst, "shape", (self) => self._zod.def.shape, false);
}, {
	keyof() {
		return _enum(Object.keys(this._zod.def.shape));
	},
	catchall(catchall) {
		return this.clone(mergeDefs(this._zod.def, { catchall }));
	},
	passthrough() {
		return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
	},
	loose() {
		return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
	},
	strict() {
		return this.clone(mergeDefs(this._zod.def, { catchall: never() }));
	},
	strip() {
		return this.clone(mergeDefs(this._zod.def, { catchall: void 0 }));
	},
	extend(incoming) {
		return extend(this, incoming);
	},
	safeExtend(incoming) {
		return safeExtend(this, incoming);
	},
	merge(other) {
		return merge(this, other);
	},
	pick(mask) {
		return pick(this, mask);
	},
	omit(mask) {
		return omit(this, mask);
	},
	partial(...args) {
		return partial(ZodOptional, this, args[0]);
	},
	exactPartial(...args) {
		return partial(ZodExactOptional, this, args[0], "exactPartial");
	},
	required(...args) {
		return required(ZodNonOptional, this, args[0]);
	}
});
function object(shape, params) {
	const def = {
		type: "object",
		shape: shape ?? {},
		...normalizeParams(params)
	};
	return new ZodObject(def);
}
const ZodUnion = /*@__PURE__*/ $constructor("ZodUnion", (inst, def) => {
	$ZodUnion.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
	inst.options = def.options;
});
function union(options, params) {
	return new ZodUnion({
		type: "union",
		options,
		...normalizeParams(params)
	});
}
const ZodIntersection = /*@__PURE__*/ $constructor("ZodIntersection", (inst, def) => {
	$ZodIntersection.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
	return new ZodIntersection({
		type: "intersection",
		left,
		right
	});
}
const ZodEnum = /*@__PURE__*/ $constructor("ZodEnum", (inst, def) => {
	$ZodEnum.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json, params);
	inst.enum = def.entries;
	inst.options = [...inst._zod.values];
	const keys = new Set(Object.keys(def.entries));
	inst.extract = (values, params) => {
		const newEntries = {};
		for (const value of values) if (keys.has(value)) newEntries[value] = def.entries[value];
		else throw new Error(`Key ${value} not found in enum`);
		return new ZodEnum({
			...def,
			checks: [],
			...normalizeParams(params),
			entries: newEntries
		});
	};
	inst.exclude = (values, params) => {
		const newEntries = { ...def.entries };
		for (const value of values) if (keys.has(value)) delete newEntries[value];
		else throw new Error(`Key ${value} not found in enum`);
		return new ZodEnum({
			...def,
			checks: [],
			...normalizeParams(params),
			entries: newEntries
		});
	};
});
function _enum(values, params) {
	const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
	return new ZodEnum({
		type: "enum",
		entries,
		...normalizeParams(params)
	});
}
const ZodTransform = /*@__PURE__*/ $constructor("ZodTransform", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodTransform.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx, json, params);
	inst._zod.parse = (payload, _ctx) => {
		if (_ctx.direction === "backward") throw new $ZodEncodeError(inst.constructor.name);
		payload.addIssue = (issue$1) => {
			if (typeof issue$1 === "string") payload.issues.push(issue(issue$1, payload.value, def));
			else {
				const _issue = issue$1;
				if (_issue.fatal) _issue.continue = false;
				_issue.code ?? (_issue.code = "custom");
				if (!("input" in _issue)) _issue.input = payload.value;
				_issue.inst ?? (_issue.inst = inst);
				payload.issues.push(issue(_issue));
			}
		};
		const output = def.transform(payload.value, payload);
		if (output instanceof Promise) return output.then((output) => {
			payload.value = output;
			return payload;
		});
		payload.value = output;
		return payload;
	};
});
function transform(fn) {
	return new ZodTransform({
		type: "transform",
		transform: fn
	});
}
const ZodOptional = /*@__PURE__*/ $constructor("ZodOptional", (inst, def) => {
	$ZodOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
	return new ZodOptional({
		type: "optional",
		innerType
	});
}
const ZodExactOptional = /*@__PURE__*/ $constructor("ZodExactOptional", (inst, def) => {
	$ZodExactOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
	return new ZodExactOptional({
		type: "optional",
		innerType
	});
}
const ZodNullable = /*@__PURE__*/ $constructor("ZodNullable", (inst, def) => {
	$ZodNullable.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
	return new ZodNullable({
		type: "nullable",
		innerType
	});
}
const ZodDefault = /*@__PURE__*/ $constructor("ZodDefault", (inst, def) => {
	$ZodDefault.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
	inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
	return new ZodDefault({
		type: "default",
		innerType,
		get defaultValue() {
			return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
		}
	});
}
const ZodPrefault = /*@__PURE__*/ $constructor("ZodPrefault", (inst, def) => {
	$ZodPrefault.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
	return new ZodPrefault({
		type: "prefault",
		innerType,
		get defaultValue() {
			return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
		}
	});
}
const ZodNonOptional = /*@__PURE__*/ $constructor("ZodNonOptional", (inst, def) => {
	$ZodNonOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
	return new ZodNonOptional({
		type: "nonoptional",
		innerType,
		...normalizeParams(params)
	});
}
const ZodCatch = /*@__PURE__*/ $constructor("ZodCatch", (inst, def) => {
	$ZodCatch.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
	inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
	return new ZodCatch({
		type: "catch",
		innerType,
		catchValue: typeof catchValue === "function" ? catchValue : constantCatch(catchValue)
	});
}
const ZodPipe = /*@__PURE__*/ $constructor("ZodPipe", (inst, def) => {
	$ZodPipe.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
	inst.in = def.in;
	inst.out = def.out;
});
function pipe(in_, out) {
	return new ZodPipe({
		type: "pipe",
		in: in_,
		out
	});
}
const ZodReadonly = /*@__PURE__*/ $constructor("ZodReadonly", (inst, def) => {
	$ZodReadonly.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
	return new ZodReadonly({
		type: "readonly",
		innerType
	});
}
const ZodCustom = /*@__PURE__*/ $constructor("ZodCustom", (inst, def) => {
	$ZodCustom.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx, json, params);
});
function refine(fn, _params = {}) {
	return /* @__PURE__ */ _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
	return /* @__PURE__ */ _superRefine(fn, params);
}
/** The projection key this plugin owns. */
const NOTIFY_KEY = "notify";
Object.freeze({
	turn: 0,
	reason: "",
	body: "",
	pending: Object.freeze([]),
	updatedAt: 0
});
/**
* Bound one reply to the body budget, ellipsizing on overflow.
* @param text - the accumulated reply text.
* @param maxChars - the character budget.
* @returns the bounded text.
*/
function boundText(text, maxChars) {
	if (text.length <= maxChars) return text;
	return text.slice(0, Math.max(0, maxChars - 1)) + "…";
}
/** Rebuild the cached view for a changed fold. */
function withView(base) {
	return {
		...base,
		view: {
			turn: base.last?.turn ?? 0,
			reason: base.last?.reason ?? "",
			body: base.last?.body ?? "",
			pending: base.pending,
			updatedAt: base.updatedAt
		}
	};
}
/** The initial fold; `inheritedEventCount` comes from the session's fork cut. */
function initialState(inheritedEventCount) {
	return withView({
		inheritedEventCount,
		timedQuestions: false,
		open: null,
		last: null,
		pending: [],
		updatedAt: 0
	});
}
/** Remove one pending interaction by id; returns the same array when absent. */
function withoutPending(pending, requestId) {
	const at = pending.findIndex((entry) => entry.requestId === requestId);
	if (at === -1) return pending;
	return [...pending.slice(0, at), ...pending.slice(at + 1)];
}
/** Append one pending interaction, replacing an equal-id entry in place. */
function withPending(pending, entry) {
	if (pending.some((current) => current.requestId === entry.requestId)) return pending;
	return [...pending, entry];
}
/** Read a string field off an unknown record. */
function str(source, key) {
	if (typeof source !== "object" || source === null) return void 0;
	const value = source[key];
	return typeof value === "string" ? value : void 0;
}
/** Read an object field off an unknown record. */
function obj(source, key) {
	if (typeof source !== "object" || source === null) return void 0;
	const value = source[key];
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
/**
* Read the blocking question out of an `ask_user_question` call's arguments.
*
* Two shapes reach this function: a plain `tool/call` carries the arguments as
* a JSON string, while a `tool/ptc-dispatch-start` (programmatic tool calling)
* carries them already parsed. Measured in the session log of 0.2.0-rc.2.
* @param args - the raw argument string or the parsed argument object.
* @returns the kind, summary, or undefined when this is not a question call.
*/
function questionOf(args) {
	let parsed = args;
	if (typeof args === "string") try {
		parsed = JSON.parse(args);
	} catch {
		return {
			kind: "question",
			summary: ""
		};
	}
	if (typeof parsed !== "object" || parsed === null) return void 0;
	const list = parsed?.["questions"];
	if (!Array.isArray(list)) return {
		kind: "question",
		summary: ""
	};
	const first = list[0];
	if (first === void 0) return {
		kind: "question",
		summary: ""
	};
	const intentKind = str(obj(first, "intent"), "kind");
	const summary = str(first, "header") ?? str(first, "question") ?? str(first, "id") ?? "";
	return {
		kind: questionKind(intentKind),
		summary
	};
}
/** A timed tool can return control to the agent while the user can still reply. */
function isPendingResult(content) {
	if (!Array.isArray(content)) return false;
	const text = str(content.find((block) => str(block, "type") === "text"), "text");
	if (text === void 0) return false;
	try {
		return JSON.parse(text)?.["pending"] === true;
	} catch {
		return false;
	}
}
/**
* Whether a tool result carries the user's answers (as opposed to a "still
* waiting" outcome). The answer batch travels as JSON text inside the tool
* result's content blocks.
* @param content - the tool result content.
* @returns true when at least one content block parses to an answers batch.
*/
function carriesAnswers(content) {
	if (!Array.isArray(content)) return false;
	for (const block of content) {
		const text = str(block, "text");
		if (text === void 0) continue;
		try {
			const parsed = JSON.parse(text);
			if (typeof parsed === "object" && parsed !== null && Array.isArray(parsed["answers"])) return true;
		} catch {}
	}
	return false;
}
/** Text contributed by one assistant message. */
function assistantText(message) {
	const content = message?.["content"];
	if (!Array.isArray(content)) return "";
	let text = "";
	for (const block of content) if (str(block, "type") === "text") text += str(block, "text") ?? "";
	return text;
}
/**
* Apply one committed event to the fold.
* @param state - the state covering all prior events.
* @param event - the next committed event.
* @param maxChars - the reply-text budget.
* @returns the next state, or the same reference when nothing changed.
*/
function applyNotifyEvent(state, event, maxChars = 400) {
	if (typeof event.seq === "number" && event.seq < state.inheritedEventCount) return state;
	const data = event.data;
	switch (event.type) {
		case "request/header": {
			const tools = obj(data, "header")?.["tools"];
			const timedQuestions = Array.isArray(tools) && tools.some((tool) => {
				if (str(tool, "name") !== "ask_user_question") return false;
				const properties = obj(obj(tool, "parameters"), "properties");
				return properties !== void 0 && "timeout" in properties;
			});
			return timedQuestions === state.timedQuestions ? state : {
				...state,
				timedQuestions
			};
		}
		case "turn/start": {
			const turn = Number(data["turn"]);
			return withView({
				...state,
				open: {
					turn,
					text: ""
				},
				updatedAt: event.time ?? state.updatedAt
			});
		}
		case "assistant/message": {
			const open = state.open;
			if (open === null || Number(data["turn"]) !== open.turn) return state;
			const appended = assistantText(data["message"]);
			if (appended === "") return state;
			return withView({
				...state,
				open: {
					turn: open.turn,
					text: boundText(open.text + appended, maxChars)
				},
				updatedAt: event.time ?? state.updatedAt
			});
		}
		case "turn/end": {
			const open = state.open;
			if (open === null || Number(data["turn"]) !== open.turn) return state;
			const reason = str(obj(data, "reason"), "kind") ?? "";
			return withView({
				...state,
				open: null,
				last: {
					turn: open.turn,
					reason,
					body: open.text.trim()
				},
				updatedAt: event.time ?? state.updatedAt
			});
		}
		case "approval/asked": {
			const requestId = str(data, "id");
			if (requestId === void 0) return state;
			const summary = str(data, "reason")?.trim() || str(data, "toolName") || "";
			const next = withPending(state.pending, {
				kind: "approval",
				requestId,
				summary
			});
			if (next === state.pending) return state;
			return withView({
				...state,
				pending: next,
				updatedAt: event.time ?? state.updatedAt
			});
		}
		case "approval/decided": {
			const requestId = str(data, "id");
			if (requestId === void 0) return state;
			const next = withoutPending(state.pending, requestId);
			if (next === state.pending) return state;
			return withView({
				...state,
				pending: next,
				updatedAt: event.time ?? state.updatedAt
			});
		}
		case "tool/call": {
			if (str(data, "name") !== "ask_user_question") return state;
			const callId = str(data, "callId");
			if (callId === void 0) return state;
			const question = questionOf(str(data, "arguments") ?? "");
			if (question === void 0) return state;
			const next = withPending(state.pending, {
				kind: question.kind,
				requestId: callId,
				summary: question.summary
			});
			if (next === state.pending) return state;
			return withView({
				...state,
				pending: next,
				updatedAt: event.time ?? state.updatedAt
			});
		}
		case "tool/ptc-dispatch-start": {
			if (str(data, "name") !== "ask_user_question") return state;
			const subCallId = str(data, "subCallId");
			if (subCallId === void 0) return state;
			const question = questionOf(data["arguments"]);
			if (question === void 0) return state;
			const next = withPending(state.pending, {
				kind: question.kind,
				requestId: subCallId,
				summary: question.summary
			});
			if (next === state.pending) return state;
			return withView({
				...state,
				pending: next,
				updatedAt: event.time ?? state.updatedAt
			});
		}
		case "tool/ptc-dispatch": {
			if (str(data, "name") !== "ask_user_question") return state;
			const subCallId = str(data, "subCallId");
			if (subCallId === void 0) return state;
			if (!carriesAnswers(data["content"]) && data["isError"] !== true) return state;
			const next = withoutPending(state.pending, subCallId);
			if (next === state.pending) return state;
			return withView({
				...state,
				pending: next,
				updatedAt: event.time ?? state.updatedAt
			});
		}
		case "tool/result": {
			const message = obj(data, "message");
			const callId = str(message, "toolCallId");
			if (callId === void 0) return state;
			const next = withoutPending(state.pending, callId);
			if (next === state.pending) return state;
			if (isPendingResult(message?.["content"])) return state;
			if (state.timedQuestions && str(data["error"], "code") === "TOOL_OUTCOME_UNKNOWN") return state;
			return withView({
				...state,
				pending: next,
				updatedAt: event.time ?? state.updatedAt
			});
		}
		case "user/message": {
			const source = obj(obj(data, "message") ?? data, "source");
			if (str(source, "kind") !== "user-question-reply") return state;
			const callId = str(source, "callId");
			if (callId === void 0) return state;
			const next = withoutPending(state.pending, callId);
			if (next === state.pending) return state;
			return withView({
				...state,
				pending: next,
				updatedAt: event.time ?? state.updatedAt
			});
		}
		default: return state;
	}
}
const pendingSchema = object({
	kind: _enum([
		"approval",
		"question",
		"plan-review"
	]),
	requestId: string(),
	summary: string()
}).strict();
const viewSchema = object({
	turn: number().int().nonnegative(),
	reason: string(),
	body: string(),
	pending: array(pendingSchema),
	updatedAt: number()
}).strict();
/** The persisted fold state; the registry validates checkpoint rows with it. */
const stateSchema = object({
	inheritedEventCount: number().int().nonnegative(),
	timedQuestions: boolean(),
	open: object({
		turn: number(),
		text: string()
	}).strict().nullable(),
	last: object({
		turn: number(),
		reason: string(),
		body: string()
	}).strict().nullable(),
	pending: array(pendingSchema),
	updatedAt: number(),
	view: viewSchema
}).strict();
/**
* Build the `notify` projection unit.
* @param maxChars - the reply-text budget folded host-side.
* @returns the projection definition registered on the projection seam.
*/
function notifyProjection(maxChars = 400) {
	return {
		key: NOTIFY_KEY,
		stateSchema,
		stateVersion: 2,
		init: (_header, inheritedEventCount) => initialState(inheritedEventCount),
		apply: (state, event) => applyNotifyEvent(state, event, maxChars),
		wire: {
			viewSchema,
			view: (state) => state.view
		}
	};
}
//#endregion
//#region src/activation.ts
function shouldRegisterActivation(env, enabled) {
	return enabled && env["DSH_NOTIFY_ACTIVATION"] !== "off" && shouldRegisterIdentity(env["DSH_NOTIFY_AUMID"]);
}
const registrationErrors = {
	1: "helper-error",
	2: "invalid-arguments",
	10: "parent-unavailable",
	11: "session-mismatch",
	12: "image-query-failed",
	13: "image-mismatch",
	14: "process-time-invalid",
	15: "parent-access-denied",
	16: "invalid-desktop",
	20: "protocol-conflict",
	21: "registry-verification-failed",
	22: "association-mismatch",
	23: "registry-write-failed",
	24: "registry-access-denied"
};
/** The host writes only fixed, plugin-owned values. No registry command comes
* from URI input, child output or a shell. Verify the effective handler last. */
async function registerActivation(signal, desktop = process.execPath, run = execFile, report = () => {}) {
	if (signal.aborted) return "disabled";
	if (basename(desktop).toLowerCase() !== "deepseek harness.exe") {
		report("unexpected-host");
		return "disabled";
	}
	const helper = fileURLToPath(new URL("./dsh-notify-activate.exe", import.meta.url));
	const pid = String(process.ppid);
	const key = "HKCU\\Software\\Classes\\dsh-notify-desktop";
	const execute = (file, args) => new Promise((resolve, reject) => {
		signal.throwIfAborted();
		run(file, args, {
			windowsHide: true,
			timeout: 4e3,
			signal
		}, (error, output) => {
			if (error) reject(error);
			else resolve(String(output).trim());
		});
	});
	let writing = false;
	try {
		const plan = await execute(helper, [
			"--prepare",
			desktop,
			pid
		]);
		const parsed = /^(install|refresh|current) ([1-9][0-9]{0,18})$/.exec(plan);
		if (!parsed) {
			report("invalid-registration-plan");
			return "fallback";
		}
		const [, mode, started] = parsed;
		const put = (name, value, type = "REG_SZ", path = key) => execute(REG_EXE, [
			"add",
			path,
			...name ? ["/v", name] : ["/ve"],
			"/t",
			type,
			"/d",
			value,
			"/f"
		]);
		writing = true;
		if (mode === "install") {
			await put("Owner", "paleech0.dsh-notify-desktop/v1");
			await put("Handler", helper);
		}
		if (mode !== "current") {
			await put("Parent", pid, "REG_DWORD");
			await put("Started", started, "REG_QWORD");
		}
		if (mode === "install") {
			await put("Desktop", desktop);
			await put("", "URL:DSH Notify Desktop");
			await put("", "\"" + helper + "\" --activate \"%1\"", "REG_SZ", key + "\\shell\\open\\command");
			await put("URL Protocol", "");
		}
		writing = false;
		await execute(helper, [
			"--verify",
			desktop,
			pid
		]);
		return signal.aborted ? "fallback" : "ready";
	} catch (error) {
		if (!signal.aborted) {
			const failure = error;
			const reason = typeof failure.code === "number" ? registrationErrors[failure.code] : void 0;
			report(writing ? "registry-write-failed" : reason ?? (failure.killed ? "helper-timeout" : "helper-launch-failed"));
		}
		return "fallback";
	}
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
/**
* Linear playback gain for a stored volume percentage.
* @param volume - the clamped percentage.
* @returns 0 at 0%, 1 at the default 50%, and 2 at 100%.
*/
function soundVolumeGain(volume) {
	return clampSoundVolume(volume) / 50;
}
//#endregion
//#region src/wav-gain.ts
/**
* Scale the PCM samples of a WAV file in place (on a copy) by one linear
* gain. The settings page defines 100% as twice the historical level, so a
* gain above 1 is normal. Above a 0.9 full-scale knee the extra level is
* compressed smoothly instead of hard-clipping, which keeps loud sources
* (the shipped author sounds peak around 0.7) from crackling at 200%.
*
* Only natively playable encodings are accepted: PCM 8/16/24/32-bit and
* IEEE float 32/64-bit, including WAVE_FORMAT_EXTENSIBLE containers.
*/
const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_IEEE_FLOAT = 3;
const WAVE_FORMAT_EXTENSIBLE = 65534;
const SOFT_KNEE = .9;
/** Shape one normalized sample after applying the linear gain. */
function shape(sample, gain) {
	let value = sample * gain;
	if (gain > 1) {
		const magnitude = Math.abs(value);
		if (magnitude > SOFT_KNEE) {
			const limited = SOFT_KNEE + .09999999999999998 * Math.tanh((magnitude - SOFT_KNEE) / .09999999999999998);
			value = Math.sign(value) * limited;
		}
	}
	return Math.max(-1, Math.min(1, value));
}
/**
* Apply a gain to one WAV buffer.
* @param bytes - the complete WAV file bytes.
* @param gain - linear gain (0 silences, 1 is unchanged, 2 doubles).
* @returns a new WAV buffer, or null for malformed/unsupported input.
*/
function gainWav(bytes, gain) {
	if (!Number.isFinite(gain) || gain < 0) return null;
	if (bytes.length < 12 || bytes[0] !== 82 || bytes[1] !== 73 || bytes[2] !== 70 || bytes[3] !== 70 || bytes[8] !== 87 || bytes[9] !== 65 || bytes[10] !== 86 || bytes[11] !== 69) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let format = 0;
	let bits = 0;
	let dataOffset = -1;
	let dataSize = 0;
	let offset = 12;
	while (offset + 8 <= bytes.length) {
		const id = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
		const size = view.getUint32(offset + 4, true);
		const body = offset + 8;
		if (body + size > bytes.length) {
			if (id === "data") {
				dataOffset = body;
				dataSize = bytes.length - body;
			}
			break;
		}
		if (id === "fmt " && size >= 16) {
			format = view.getUint16(body, true);
			bits = view.getUint16(body + 14, true);
			if (format === WAVE_FORMAT_EXTENSIBLE && size >= 40) format = view.getUint16(body + 24, true);
		} else if (id === "data") {
			dataOffset = body;
			dataSize = size;
			if (format !== 0) break;
		}
		offset = body + size + (size & 1);
	}
	if (format === 0 || dataOffset < 0 || dataSize <= 0) return null;
	const bytesPerSample = Math.ceil(bits / 8);
	if (!(bytesPerSample > 0 && (format === WAVE_FORMAT_PCM && (bits === 8 || bits === 16 || bits === 24 || bits === 32) || format === WAVE_FORMAT_IEEE_FLOAT && (bits === 32 || bits === 64)))) return null;
	const out = new Uint8Array(bytes);
	if (gain === 1) return out;
	const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
	const end = dataOffset + dataSize;
	for (let sampleOffset = dataOffset; sampleOffset + bytesPerSample <= end; sampleOffset += bytesPerSample) if (format === WAVE_FORMAT_PCM && bits === 8) {
		const sample = (bytes[sampleOffset] - 128) / 128;
		const scaled = Math.round(shape(sample, gain) * 127 + 128);
		out[sampleOffset] = Math.max(0, Math.min(255, scaled));
	} else if (format === WAVE_FORMAT_PCM && bits === 16) {
		const sample = view.getInt16(sampleOffset, true) / 32768;
		const scaled = Math.round(shape(sample, gain) * 32768);
		outView.setInt16(sampleOffset, Math.max(-32768, Math.min(32767, scaled)), true);
	} else if (format === WAVE_FORMAT_PCM && bits === 24) {
		let raw = bytes[sampleOffset] | bytes[sampleOffset + 1] << 8 | bytes[sampleOffset + 2] << 16;
		if ((raw & 8388608) !== 0) raw -= 16777216;
		const scaled = Math.round(shape(raw / 8388608, gain) * 8388608);
		const clamped = Math.max(-8388608, Math.min(8388607, scaled));
		out[sampleOffset] = clamped & 255;
		out[sampleOffset + 1] = clamped >> 8 & 255;
		out[sampleOffset + 2] = clamped >> 16 & 255;
	} else if (format === WAVE_FORMAT_PCM && bits === 32) {
		const sample = view.getInt32(sampleOffset, true) / 2147483648;
		const scaled = Math.round(shape(sample, gain) * 2147483648);
		outView.setInt32(sampleOffset, Math.max(-2147483648, Math.min(2147483647, scaled)), true);
	} else if (format === WAVE_FORMAT_IEEE_FLOAT && bits === 32) {
		const sample = view.getFloat32(sampleOffset, true);
		outView.setFloat32(sampleOffset, shape(sample, gain), true);
	} else if (format === WAVE_FORMAT_IEEE_FLOAT && bits === 64) {
		const sample = view.getFloat64(sampleOffset, true);
		outView.setFloat64(sampleOffset, shape(sample, gain), true);
	}
	return out;
}
//#endregion
//#region src/index.ts
/**
* dsh-notify-desktop host half.
*
* Owns the notify projection, question observer and same-origin routes.
* Windows handles native clicks via a verified per-user protocol, falling
* back to dsh://open. Only the renderer fallback calls the focus route.
*/
/** Cordis plugin name (the Loader entry and the client bundle id). */
const name = "dsh-notify-desktop";
/** Services required before load: the projection registry. */
const inject = ["sessionProjections"];
/**
* Raise the DSH window. The desktop shell owns the window, and its second
* instance path (`dsh://open` -> single-instance -> restore/show/focus) is the
* only supported way to bring it back from the tray; the renderer cannot.
*/
function focusDesktopWindow() {
	try {
		const child = spawn("cmd.exe", [
			"/c",
			"start",
			"",
			"dsh://open"
		], {
			windowsHide: true,
			detached: true,
			stdio: "ignore"
		});
		child.on("error", () => {});
		child.unref();
	} catch {}
}
/**
* Answer the focus route: POST only, same-origin header required.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleFocus(req, res) {
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	focusDesktopWindow();
	res.writeHead(204);
	res.end();
}
/** The diagnostics route (GET) used while bringing the projection seam up. */
const DEBUG_ROUTE = "/dsh-notify/debug";
/** Sanitized host and client events, oldest first. */
const clientReports = [];
/**
* Every question this host observed, oldest first, bounded. The client polls
* this list because no projection carries a service-level ask.
*/
const questionRecords = [];
/** How many question records the host keeps for the client to poll. */
const QUESTION_LIMIT = 20;
/** Serial number of the newest question record (0 = none yet). */
let questionSeq = 0;
/** One log line for the diagnostics ring. */
function note(line) {
	clientReports.push((/* @__PURE__ */ new Date()).toISOString().slice(11, 19) + " " + line);
	while (clientReports.length > 40) clientReports.shift();
}
/**
* How long a file sound may play.
*
* A toast lives about five seconds; a sound used to run to the end of its file,
* so a long custom sound kept playing with nothing on screen. Killing the
* player child is the one reliable stop this machine offers (`PlaySync` ends
* with the process), and it works for wav too, without ffmpeg.
*/
const SOUND_CAP_MS = 8e3;
/**
* Children currently playing a notification sound.
*
* A file sound is played by a child PowerShell process, which outlives the
* switch that asked for it; this registry is what `/dsh-notify/silence` kills
* so that turning the sound off stops it immediately.
*/
const soundPlayers = /* @__PURE__ */ new Set();
/** Cached "is our window the foreground window?" answer and its timestamp. */
let foregroundAnswer;
/**
* How long one foreground answer is reused.
*
* The client polls every two seconds, so a TTL below that makes every poll
* spawn a PowerShell child that compiles its C# helper on the spot. 2.5s lets
* two consecutive polls share one answer; the staleness that buys is bounded by
* the TTL and only matters while the document reports no focus. A caller that
* knows the answer just changed (the window lost focus) asks for a fresh read
* instead of the cache.
*/
const FOREGROUND_TTL_MS = 2500;
/**
* Whether this application's own window is the OS foreground window.
*
* The renderer's `document.hasFocus()` is not enough: measured, it reported
* false while the user was looking straight at the window — the question view
* takes document focus — and produced toasts the user was already staring at.
* The OS answer is authoritative; it costs one short PowerShell child per
* uncached call, and failures fall back to "not focused" so the renderer's own
* signal keeps deciding.
* @returns true when the foreground window belongs to this application.
*/
function appWindowFocused(fresh = false) {
	const cached = foregroundAnswer;
	if (!fresh && cached !== void 0 && Date.now() - cached.at < FOREGROUND_TTL_MS) return Promise.resolve(cached.focused);
	const script = [
		`Add-Type -Namespace DshNotify -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);' | Out-Null`,
		"$handle = [DshNotify.Win]::GetForegroundWindow()",
		"$owner = 0",
		"[DshNotify.Win]::GetWindowThreadProcessId($handle, [ref]$owner) | Out-Null",
		"(Get-Process -Id $owner -ErrorAction SilentlyContinue).ProcessName"
	].join("; ");
	return new Promise((resolve) => {
		let out = "";
		try {
			const child = spawn(POWERSHELL, [
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				script
			], { windowsHide: true });
			child.stdout?.on("data", (chunk) => {
				out += String(chunk);
			});
			child.stderr?.resume();
			child.on("error", () => {
				resolve(false);
			});
			child.on("close", () => {
				const name = out.trim();
				const focused = name !== "" && name === basename(process.execPath, ".exe");
				foregroundAnswer = {
					at: Date.now(),
					focused
				};
				resolve(focused);
			});
		} catch {
			resolve(false);
		}
	});
}
/**
* Answer the foreground route with the OS-level focus answer.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleForeground(req, res) {
	if (req.method !== "GET" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	appWindowFocused((req.url ?? "").includes("fresh=1")).then((focused) => {
		res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({ focused }));
	}, () => {
		res.writeHead(500);
		res.end();
	});
}
/**
* Answer the silence route: stop every notification sound playing right now.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleSilence(req, res) {
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	let stopped = 0;
	for (const child of [...soundPlayers]) try {
		child.kill();
		stopped += 1;
	} catch {}
	soundPlayers.clear();
	if (stopped > 0) note("silence: stopped " + String(stopped) + " sound(s)");
	res.writeHead(204);
	res.end();
}
/**
* Answer the file-picker route by asking Windows for a wav path.
*
* The picker runs in its own PowerShell child (WinForms needs a single-threaded
* apartment); the chosen path comes back over stdout as UTF-8.
* @param req - the raw request.
* @param res - the raw response.
*/
function handlePickFile(req, res) {
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	const script = [
		"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
		"Add-Type -AssemblyName System.Windows.Forms | Out-Null",
		"$dialog = New-Object System.Windows.Forms.OpenFileDialog",
		"$dialog.Filter = 'Sound files|*.wav;*.mp3;*.m4a;*.aac;*.wma|Wave (*.wav)|*.wav|All files|*.*'",
		"$dialog.Title = '选择一个 .wav 音效文件'",
		"if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.FileName) }"
	].join("; ");
	let picked = "";
	try {
		const child = spawn(POWERSHELL, [
			"-NoProfile",
			"-NonInteractive",
			"-STA",
			"-Command",
			script
		], { windowsHide: true });
		child.stdout?.on("data", (chunk) => {
			picked += String(chunk);
		});
		child.stderr?.resume();
		child.on("error", () => {
			note("file picker failed");
		});
		child.on("close", () => {
			const path = picked.trim();
			note(path === "" ? "file picker cancelled" : "file picked");
			res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ path }));
		});
	} catch {
		note("file picker threw");
		res.writeHead(500);
		res.end();
	}
}
/**
* Answer the question-poll route with everything the client has not seen yet.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleQuestions(req, res) {
	if (req.method !== "GET") {
		res.writeHead(405);
		res.end();
		return;
	}
	res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
	res.end(JSON.stringify({
		seq: questionSeq,
		items: questionRecords
	}));
}
/**
* Observe one forwarded ask and hand it to the client through the poll route.
*
* Registered as a `{ global: true }` waterfall listener: the ask itself is
* dispatched in the asking agent's scope, and only a global listener sees it.
* The chain must stay untouched — this never returns a value and never throws.
* @param request - the forwarded request.
* @param next - the waterfall continuation.
* @returns whatever the rest of the chain returns.
*/
function observeQuestion(request, next) {
	let record;
	try {
		questionSeq += 1;
		record = questionRecordOf(request, questionSeq, Date.now());
		if (record !== void 0) {
			questionRecords.push(record);
			trimQuestions(questionRecords, QUESTION_LIMIT);
			note("question observed");
		} else questionSeq -= 1;
	} catch {
		note("question observe failed");
	}
	const downstream = next();
	if (record === void 0) return downstream;
	const tracked = record;
	const settle = () => {
		tracked.open = false;
	};
	return Promise.resolve(downstream).then((value) => {
		settle();
		return value;
	}, (error) => {
		settle();
		throw error;
	});
}
/**
* The sound catalog, mirroring `SOUND_CHOICES` in `src/types.ts`.
*
* The two halves ship as separate bundles and cannot share a value import, so
* the list is duplicated deliberately. The client sends an id only — never a
* path — so a compromised renderer cannot make the host play an arbitrary file:
* the file name always comes from this table.
*/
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
/** The default event, used for an unknown id. */
const DEFAULT_EVENT = "ms-winsoundevent:Notification.Default";
/** The ffmpeg found on PATH; undefined until the first lookup. */
let ffmpegPath;
/**
* Find ffmpeg on PATH.
*
* A hit is remembered for the life of the host. A miss is not: the user may
* install ffmpeg while DSH runs, and the settings page should start working the
* moment they come back to it instead of demanding a restart.
* @returns the absolute executable path, or '' when there is none.
*/
function findFfmpeg() {
	if (ffmpegPath !== void 0 && ffmpegPath !== "") return ffmpegPath;
	ffmpegPath = "";
	for (const entry of (process.env["PATH"] ?? "").split(";")) {
		const directory = entry.trim();
		if (directory === "") continue;
		const candidate = join(directory, "ffmpeg.exe");
		if (existsSync(candidate)) {
			ffmpegPath = candidate;
			break;
		}
	}
	return ffmpegPath;
}
/** Shared folder for transcoded and volume-adjusted WAVs. */
function soundCacheDir() {
	const root = process.env["LOCALAPPDATA"] ?? process.env["TEMP"] ?? ".";
	return join(root, "dsh-notify", "sounds");
}
/** The stable path key shared by both kinds of cache. */
function soundCacheKey(source) {
	return createHash("sha1").update(source).digest("hex").slice(0, 16);
}
function wavCachePath(source) {
	return join(soundCacheDir(), soundCacheKey(source) + ".wav");
}
const cacheWriters = /* @__PURE__ */ new Map();
function trackCacheWriter(child, target) {
	if (!target) return;
	cacheWriters.set(child, target);
	child.once("close", () => cacheWriters.delete(child));
}
function discardPartial(partial) {
	try {
		unlinkSync(partial);
	} catch {}
}
/**
* Cache file name for a volume-scaled playback copy.
* @param source - the source sound path.
* @param volume - the volume percentage (clamped).
* @returns a file name distinct from the baseline transcode entry.
*/
function scaledCacheName(source, volume) {
	return soundCacheKey(source) + "-gain" + String(clampSoundVolume(volume)) + ".wav";
}
/** Where volume-scaled copies live: one per source path and volume percentage. */
function scaledCachePath(source, volume) {
	return join(soundCacheDir(), scaledCacheName(source, volume));
}
/**
* Transcode one non-wav source into the existing transcode cache so a
* volume-scaled copy can be built from the baseline wav.
* @param source - the original media file.
* @param target - the cache path the baseline wav lives at.
* @param ffmpeg - the resolved ffmpeg executable.
* @returns the cached wav path, or null when ffmpeg is missing or fails.
*/
function transcodeToWav(source, target, ffmpeg) {
	if (existsSync(target)) return Promise.resolve(target);
	return new Promise((resolve) => {
		let settled = false;
		let timer;
		const finish = (value) => {
			if (settled) return;
			settled = true;
			if (timer !== void 0) clearTimeout(timer);
			resolve(value);
		};
		const partial = target + ".part";
		try {
			mkdirSync(dirname(target), { recursive: true });
			const child = spawn(ffmpeg, [
				"-y",
				"-loglevel",
				"error",
				"-i",
				source,
				"-ac",
				"2",
				"-ar",
				"44100",
				"-acodec",
				"pcm_s16le",
				"-f",
				"wav",
				partial
			], {
				windowsHide: true,
				stdio: "ignore"
			});
			trackCacheWriter(child, target);
			timer = setTimeout(() => {
				try {
					child.kill();
				} catch {}
				finish(null);
			}, 15e3);
			child.on("error", () => {
				discardPartial(partial);
				finish(null);
			});
			child.on("close", (code) => {
				if (code === 0 && existsSync(partial)) try {
					renameSync(partial, target);
					finish(target);
				} catch {
					discardPartial(partial);
					finish(null);
				}
				else {
					discardPartial(partial);
					finish(null);
				}
			});
		} catch {
			finish(null);
		}
	});
}
/**
* Build a cached gain-adjusted playback copy of one sound, reusing the
* existing file on later plays the same way the transcode cache is reused.
* @param source - the wav (or media file transcoded first) to scale.
* @param volume - the volume percentage; 50 and 0 are handled by callers.
* @returns the cached wav path, or null when it cannot be produced.
*/
async function prepareScaledWav(source, volume) {
	const volumePercent = clampSoundVolume(volume);
	const gain = soundVolumeGain(volumePercent);
	if (gain <= 0 || gain === 1) return null;
	const target = scaledCachePath(source, volumePercent);
	if (existsSync(target)) return target;
	let baseline = source;
	if (!source.toLowerCase().endsWith(".wav")) {
		const ffmpeg = findFfmpeg();
		if (ffmpeg === "") return null;
		const transcoded = await transcodeToWav(source, wavCachePath(source), ffmpeg);
		if (transcoded === null) return null;
		baseline = transcoded;
	}
	let scaled;
	try {
		scaled = gainWav(readFileSync(baseline), gain);
	} catch {
		return null;
	}
	if (scaled === null) return null;
	const partial = target + ".part";
	try {
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(partial, scaled);
		try {
			renameSync(partial, target);
		} catch {
			if (!existsSync(target)) throw new Error("cache rename failed");
			discardPartial(partial);
		}
		return target;
	} catch {
		discardPartial(partial);
		return null;
	}
}
/** A sound file name must be a plain name: no separators, no traversal. */
const SAFE_SOUND_NAME = /^[^\\/:*?"<>|]+$/;
function isSoundFileName(file) {
	return SAFE_SOUND_NAME.test(file) && CUSTOM_EXTENSIONS.includes(extname(file).toLowerCase());
}
function isLibraryFile(directory, file) {
	try {
		return lstatSync(directory).isDirectory() && readdirSync(directory).includes(file) && lstatSync(join(directory, file)).isFile();
	} catch {
		return false;
	}
}
/** The characters Windows refuses in a file name, plus control codes. */
const UNSAFE_FILE_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;
/**
* Turn a display name into a file-name stem.
*
* Only the characters Windows refuses are replaced: a Chinese name stays
* Chinese, which matters because the sounds are the user's own files.
* @param raw - the name to clean.
* @returns the stem, or '' when nothing usable is left.
*/
function soundNameStem(raw) {
	const cleaned = raw.replace(UNSAFE_FILE_CHARS, "_").replaceAll(/\s+/g, " ").trim().slice(0, 60);
	if (cleaned === "." || cleaned === ".." || /^[\s_]*$/.test(cleaned)) return "";
	return cleaned;
}
/** Where the user's imported sounds live: one playable file per sound. */
function customSoundDir() {
	const root = process.env["LOCALAPPDATA"] ?? process.env["TEMP"] ?? ".";
	return join(root, "dsh-notify", "custom");
}
/** The sounds shipped with the plugin, beside the built bundle. */
function authorSoundDir() {
	return join(dirname(fileURLToPath(import.meta.url)), "..", "sounds");
}
/**
* List one sound folder.
* @param dir - the folder to read.
* @param prefix - the id prefix for its sounds ('custom' | 'author').
* @returns the playable files it holds, sorted by name.
*/
function listSoundFolder(dir, prefix) {
	let names = [];
	try {
		if (!lstatSync(dir).isDirectory()) return [];
		names = readdirSync(dir);
	} catch {
		return [];
	}
	const items = [];
	for (const file of names) {
		if (!isSoundFileName(file)) continue;
		try {
			const entry = lstatSync(join(dir, file));
			if (!entry.isFile()) continue;
			items.push({
				id: prefix + ":" + file,
				name: file.replace(/\.[^.]+$/, ""),
				file,
				bytes: entry.size
			});
		} catch {}
	}
	return items.sort((left, right) => left.name.localeCompare(right.name));
}
/**
* Copy one picked file into the user's custom-sound folder.
* @param source - the absolute path the picker returned.
* @returns the imported file's name, or an error string.
*/
function importSound(source) {
	if (!isAbsolute(source) || !existsSync(source)) return { error: "file not found" };
	if (!CUSTOM_EXTENSIONS.includes(extname(source).toLowerCase())) return { error: "unsupported format" };
	const extension = extname(source);
	const base = soundNameStem(basename(source, extension)) || "sound";
	const dir = customSoundDir();
	try {
		mkdirSync(dir, { recursive: true });
		if (!lstatSync(dir).isDirectory()) return { error: "invalid directory" };
		let name = base + extension;
		for (let index = 2; existsSync(join(dir, name)); index += 1) name = base + " " + String(index) + extension;
		const target = join(dir, name);
		if (!invalidateSoundCaches(target)) return { error: "cache busy" };
		copyFileSync(source, target, constants.COPYFILE_EXCL);
		return { name };
	} catch {
		return { error: "import failed" };
	}
}
/**
* Delete one imported custom sound.
* @param id - the 'custom:<file>' id.
* @returns true when the file is gone afterwards.
*/
function deleteSound(id) {
	if (typeof id !== "string" || !id.startsWith("custom:")) return false;
	const file = id.slice(7);
	if (!isSoundFileName(file)) return false;
	const directory = customSoundDir();
	const source = join(directory, file);
	try {
		if (existsSync(source) && !isLibraryFile(directory, file)) return false;
		if (!invalidateSoundCaches(source)) return false;
		rmSync(source, { force: true });
		return true;
	} catch {
		return false;
	}
}
/**
* Rename one imported custom sound, keeping its extension.
* @param id - the 'custom:<file>' id to rename.
* @param raw - the new display name the user typed.
* @returns the file's new name, or a problem code.
*/
function renameSound(id, raw) {
	if (typeof id !== "string" || !id.startsWith("custom:")) return { problem: "unknown sound" };
	const file = id.slice(7);
	if (!isSoundFileName(file)) return { problem: "unknown sound" };
	const directory = customSoundDir();
	const source = join(directory, file);
	if (!isLibraryFile(directory, file)) return { problem: "missing" };
	if (typeof raw !== "string") return { problem: "bad name" };
	const extension = extname(file);
	const base = soundNameStem(raw.toLowerCase().endsWith(extension.toLowerCase()) ? raw.slice(0, -extension.length) : raw);
	if (base === "") return { problem: "bad name" };
	let name = base + extension;
	if (name !== file) for (let index = 2; existsSync(join(directory, name)); index += 1) name = base + " " + String(index) + extension;
	if (name === file) return { name: file };
	try {
		const target = join(directory, name);
		if (!invalidateSoundCaches(source, target)) return { problem: "cache busy" };
		renameSync(source, target);
	} catch {
		return { problem: "rename failed" };
	}
	return { name };
}
/**
* The hard cap on one request body (bytes of UTF-8 text).
*
* The route bodies are small by design; 256 KiB is far beyond any legitimate
* use while still small enough that a hostile or buggy caller cannot make the
* host buffer an unbounded body. The limit is enforced while streaming, not by
* trusting `Content-Length`.
*/
const MAX_BODY_BYTES = 262144;
/**
* Read a request body as UTF-8 text, bounded while streaming.
*
* Once the body exceeds {@link MAX_BODY_BYTES} the request is abandoned: the
* remaining chunks are discarded rather than buffered, and the caller's `done`
* receives `{ ok: false, problem: 'too-large' }` so it can answer a 413. The
* connection is not destroyed here — the caller still owns the response — but no
* more data is accumulated. A stream that errors before it ends reports
* `'stream-error'`.
* @param req - the raw request.
* @param done - called once with the read outcome.
*/
function readBody(req, done) {
	let body = "";
	let overflow = false;
	req.setEncoding("utf8");
	req.on("data", (chunk) => {
		if (overflow) return;
		body += String(chunk);
		if (Buffer.byteLength(body, "utf8") > 262144) {
			overflow = true;
			body = "";
		}
	});
	req.on("end", () => {
		done(overflow ? {
			ok: false,
			problem: "too-large"
		} : {
			ok: true,
			body
		});
	});
	req.on("error", () => {
		done({
			ok: false,
			problem: "stream-error"
		});
	});
}
/**
* Parse a request body's JSON, or answer the refusal and return the failure.
*
* On any failure this writes exactly one response (413 for an oversized body,
* 400 for malformed JSON or a stream error) and returns `{ ok: false }`, so the
* caller must stop immediately — the parser owns the response now. On success it
* returns `{ ok: true, value }` with `value` being whatever JSON held, `null`
* included, and writes nothing; the caller owns the response from there.
* @param outcome - the read outcome from {@link readBody}.
* @param res - the response to answer a refusal on.
* @returns the parse result.
*/
function parseJsonBody(outcome, res) {
	if (!outcome.ok) {
		res.writeHead(outcome.problem === "too-large" ? 413 : 400, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({
			ok: false,
			problem: outcome.problem
		}));
		return {
			ok: false,
			problem: outcome.problem
		};
	}
	try {
		return {
			ok: true,
			value: JSON.parse(outcome.body)
		};
	} catch {
		res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({
			ok: false,
			problem: "malformed-json"
		}));
		return {
			ok: false,
			problem: "malformed-json"
		};
	}
}
/** Whether a value is a plain non-array object (the only JSON shape a route body may be). */
function isObject(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}
/**
* Answer the sound-library route: what the plugin ships and what the user added.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleSoundLibrary(req, res) {
	if (req.method !== "GET") {
		res.writeHead(405);
		res.end();
		return;
	}
	res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
	res.end(JSON.stringify({
		author: listSoundFolder(authorSoundDir(), "author"),
		custom: listSoundFolder(customSoundDir(), "custom"),
		ffmpeg: findFfmpeg() !== ""
	}));
}
/**
* Answer the import route: copy one picked file into the custom folder.
*
* The body must be an object carrying a string `file`; any other JSON value
* (null, an array, a string, a number) is not a usable request and is answered
* with a single 400 before any filesystem work happens.
* @param req - the raw request (JSON body: { file }).
* @param res - the raw response.
*/
function handleImportSound(req, res) {
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	readBody(req, (outcome) => {
		const parsed = parseJsonBody(outcome, res);
		if (!parsed.ok) return;
		if (!isObject(parsed.value) || typeof parsed.value.file !== "string") {
			res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({
				ok: false,
				problem: "invalid-body"
			}));
			return;
		}
		const result = importSound(parsed.value.file);
		note("name" in result ? "sound imported" : "sound import failed");
		res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify(result));
	});
}
/**
* Answer the delete route: drop one imported custom sound.
*
* The body must be an object carrying a string `id`; any other JSON value is a
* single 400 before any filesystem work happens.
* @param req - the raw request (JSON body: { id }).
* @param res - the raw response.
*/
function handleDeleteSound(req, res) {
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	readBody(req, (outcome) => {
		const parsed = parseJsonBody(outcome, res);
		if (!parsed.ok) return;
		if (!isObject(parsed.value) || typeof parsed.value.id !== "string") {
			res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({
				ok: false,
				problem: "invalid-body"
			}));
			return;
		}
		const ok = deleteSound(parsed.value.id);
		note(ok ? "sound deleted" : "sound delete failed");
		res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({ ok }));
	});
}
/**
* Answer the rename route: give one imported custom sound a new display name.
*
* The body must be an object carrying string `id` and `name`; any other JSON
* value is a single 400 before any filesystem work happens.
* @param req - the raw request (JSON body: { id, name }).
* @param res - the raw response.
*/
function handleRenameSound(req, res) {
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	readBody(req, (outcome) => {
		const parsed = parseJsonBody(outcome, res);
		if (!parsed.ok) return;
		if (!isObject(parsed.value) || typeof parsed.value.id !== "string" || typeof parsed.value.name !== "string") {
			res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({
				ok: false,
				problem: "invalid-body"
			}));
			return;
		}
		const result = renameSound(parsed.value.id, parsed.value.name);
		const ok = "name" in result;
		note(ok ? "sound renamed" : "sound rename failed");
		res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify(ok ? {
			ok: true,
			name: result.name
		} : {
			ok: false,
			problem: result.problem
		}));
	});
}
const CACHE_NAMES = {
	transcode: /^[0-9a-f]{16}\.wav(?:\.part)?$/,
	volume: /^[0-9a-f]{16}-gain(?!50\.)(?:[1-9][0-9]?|100)\.wav(?:\.part)?$/
};
/** Only remove this sound's regular, recognized WAVs and unfinished copies. */
function invalidateSoundCaches(...sources) {
	const directory = soundCacheDir();
	const keys = new Set(sources.map(soundCacheKey));
	for (const target of cacheWriters.values()) if (keys.has(basename(target, ".wav"))) return false;
	let names;
	try {
		if (!lstatSync(directory).isDirectory()) return false;
		names = readdirSync(directory);
	} catch (error) {
		return error.code === "ENOENT";
	}
	for (const name of names) {
		if (!keys.has(name.slice(0, 16))) continue;
		if (!CACHE_NAMES.transcode.test(name) && !CACHE_NAMES.volume.test(name)) continue;
		const path = join(directory, name);
		try {
			if (!lstatSync(path).isFile()) return false;
			unlinkSync(path);
		} catch (error) {
			if (error.code !== "ENOENT") return false;
		}
	}
	return true;
}
function handleSoundCache(kind, req, res) {
	const clear = req.method === "POST";
	if (req.method !== "GET" && (!clear || req.headers["x-dsh-notify"] === void 0)) {
		res.writeHead(405);
		res.end();
		return;
	}
	const directory = soundCacheDir();
	let files = 0;
	let bytes = 0;
	try {
		if (!lstatSync(directory).isDirectory()) throw new Error("Invalid cache directory");
		for (const name of readdirSync(directory)) {
			if (!CACHE_NAMES[kind].test(name)) continue;
			const path = join(directory, name);
			try {
				const entry = lstatSync(path);
				if (!entry.isFile()) continue;
				if (clear) unlinkSync(path);
				files += 1;
				bytes += entry.size;
			} catch {}
		}
	} catch (error) {
		if (error.code !== "ENOENT") {
			res.writeHead(500);
			res.end();
			return;
		}
	}
	if (clear) note(kind + " cache cleared: " + String(files) + " file(s), " + String(bytes) + " bytes");
	res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
	res.end(JSON.stringify(clear ? {
		kind,
		removed: files,
		bytes
	} : {
		kind,
		files,
		bytes
	}));
}
/** The app-data root every persisted file lives under (`%LOCALAPPDATA%`). */
function appDataRoot() {
	return process.env["LOCALAPPDATA"] ?? process.env["TEMP"] ?? ".";
}
/**
* Answer the text-template route: GET returns every situation's library, POST
* saves or deletes one entry and answers with the whole library.
*
* The body is validated and bounded here, next to the folder listing rules: the
* renderer can only store templates the host accepted, and the per-situation
* limit holds even if the renderer is out of date.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleTextTemplates(req, res) {
	const root = appDataRoot();
	if (req.method === "GET") {
		res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({ library: readTextLibrary(root) }));
		return;
	}
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	readBody(req, (outcome) => {
		const parsed = parseJsonBody(outcome, res);
		if (!parsed.ok) return;
		if (!isObject(parsed.value)) {
			res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({
				ok: false,
				problem: "malformed-json"
			}));
			return;
		}
		if (parsed.value.action === "delete") {
			const result = deleteTextTemplate(root, parsed.value.scenario, parsed.value.id);
			note(result.ok ? "text deleted" : "text delete failed");
			res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify(result.ok ? {
				ok: true,
				library: result.library
			} : {
				ok: false,
				problem: result.problem
			}));
			return;
		}
		const result = saveTextTemplate(root, parsed.value.scenario, parsed.value.template, parsed.value.id);
		note(result.ok ? "text saved" : "text save failed");
		res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify(result.ok ? {
			ok: true,
			library: result.library,
			template: result.template
		} : {
			ok: false,
			problem: result.problem
		}));
	});
}
/** A media file name may only be a plain wav name, whatever the table says. */
const SAFE_WAV = /^[A-Za-z0-9 ._-]+\.wav$/;
/**
* Extensions a custom sound may use.
*
* Everything except wav is transcoded to wav first (see {@link ffmpegPath}):
* this machine's WinRT/WPF/WMP media stacks never open a file from a spawned
* child (measured: MediaPlayer stays at state=None/open=False even in an STA
* Windows PowerShell with a dispatcher pump), while `SoundPlayer` always works.
*/
const CUSTOM_EXTENSIONS = [
	".wav",
	".mp3",
	".m4a",
	".aac",
	".wma",
	".flac",
	".ogg",
	".opus"
];
/**
* Resolve a client sound id into the toast event and the file to play.
* @param sound - the id the client sent (a legacy boolean is still accepted).
* @returns the event for the XML and the wav to play afterwards, if any.
*/
function hostSoundOf(sound, customFile) {
	if (sound === false || sound === "silent") return {
		event: "",
		wav: void 0
	};
	if (typeof sound === "string" && (sound.startsWith("custom:") || sound.startsWith("author:"))) {
		const author = sound.startsWith("author:");
		const file = sound.slice(7);
		if (!isSoundFileName(file)) return {
			event: DEFAULT_EVENT,
			wav: void 0
		};
		const directory = author ? authorSoundDir() : customSoundDir();
		const path = join(directory, file);
		if (!isLibraryFile(directory, file)) {
			note("sound missing");
			return {
				event: DEFAULT_EVENT,
				wav: void 0
			};
		}
		return {
			event: "",
			wav: path
		};
	}
	if (sound === "custom") {
		const file = typeof customFile === "string" ? customFile.trim() : "";
		const lower = file.toLowerCase();
		if (file === "" || !isAbsolute(file) || !CUSTOM_EXTENSIONS.some((extension) => lower.endsWith(extension))) return {
			event: DEFAULT_EVENT,
			wav: void 0
		};
		if (!existsSync(file)) {
			note("custom sound missing");
			return {
				event: DEFAULT_EVENT,
				wav: void 0
			};
		}
		return {
			event: "",
			wav: file
		};
	}
	if (sound === true || sound === void 0) return {
		event: DEFAULT_EVENT,
		wav: void 0
	};
	const choice = typeof sound === "string" ? SOUND_CHOICES.find((entry) => entry.id === sound) : void 0;
	if (choice === void 0) return {
		event: DEFAULT_EVENT,
		wav: void 0
	};
	if (choice.file !== void 0 && SAFE_WAV.test(choice.file)) {
		const root = process.env["SystemRoot"] ?? "C:\\Windows";
		return {
			event: "",
			wav: join(root, "Media", choice.file)
		};
	}
	return {
		event: choice.event ?? DEFAULT_EVENT,
		wav: void 0
	};
}
/**
* Decide how to play one sound at one volume.
*
* At the default 50% the existing toast path is kept byte for byte. A
* different volume moves the sound to the host player, which needs the
* scheme wav for `system:*` events because Windows toast audio has no volume.
* @param chosen - the sound resolved by {@link hostSoundOf}.
* @param volume - the requested percentage; clamped, defaulting to 50.
* @returns the playback plan.
*/
function planToastAudio(chosen, volume) {
	const clamped = clampSoundVolume(volume);
	if (clamped <= 0) return {
		event: "",
		wav: void 0,
		gain: 0,
		resolveEvent: false
	};
	const gain = soundVolumeGain(clamped);
	if (gain === 1) return {
		event: chosen.event,
		wav: chosen.wav,
		gain: 1,
		resolveEvent: false
	};
	if (chosen.wav !== void 0) return {
		event: "",
		wav: chosen.wav,
		gain,
		resolveEvent: false
	};
	if (chosen.event !== "") return {
		event: "",
		wav: void 0,
		gain,
		resolveEvent: true
	};
	return {
		event: "",
		wav: void 0,
		gain,
		resolveEvent: false
	};
}
/** The Windows PowerShell 5.1 host this machine has (pwsh may be absent). */
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
/** Escape one string for the toast XML. */
function xmlEscape(text) {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;").replaceAll("'", "&apos;");
}
/**
* Convert a renderer toast tag into a short, Windows-safe Tag value.
*
* Windows identifies an Action Center entry by AppUserModelID + Tag + Group;
* reusing the same tag replaces the old entry and can swallow the new banner.
* Hashing keeps the resulting tag within Windows' 64-character limit and also
* avoids persisting raw session/request ids in the Action Center database.
* @param tag - the renderer's tag, when it sent one.
* @returns a deterministic `dsh-notify-<32 hex>` tag, or '' when there was no tag.
*/
function hostToastTag(tag) {
	if (typeof tag !== "string") return "";
	const trimmed = tag.trim();
	if (trimmed === "") return "";
	return "dsh-notify-" + createHash("sha256").update(trimmed).digest("hex").slice(0, 32);
}
/**
* The identity half of the child script: pick the first candidate Windows can
* actually resolve to a name and icon, or fall back safely.
*
* Tier 1 reads the registry entry the host itself registered (or an official
* one): a key is only accepted when it carries a non-empty DisplayName and an
* IconUri whose file exists. Tier 2 falls back to CreateToastNotifier().Setting
* for shortcut-registered ids. Setting is coarse — DSH 0.3.0-rc.2 reports
* Enabled for both its shortcut ids even when only one resolves — so the
* plugin-owned id is skipped here until its registry entry passed tier 1;
* that keeps the current legacy shortcut as the safe fallback while the
* registration is absent, failed or still in flight. If neither tier matches,
* the last candidate is used anyway because the sound can still play.
*
* The candidates arrive through the environment (never in the command text),
* and the winner is printed so the host can put it in the diagnostics ring.
*/
const AUMID_RESOLVE_LINES = [
	"$rawIds = [string]$env:DSH_NOTIFY_AUMIDS",
	"$candidates = @($rawIds -split \";\" | Where-Object { $_ -ne \"\" })",
	"$aumid = $null",
	"foreach ($candidate in $candidates) {",
	"  foreach ($hive in @(\"HKCU:\", \"HKLM:\")) {",
	"    try {",
	"      $key = $hive + \"\\SOFTWARE\\Classes\\AppUserModelId\\\" + $candidate",
	"      if (Test-Path -LiteralPath $key) {",
	"        $name = (Get-ItemProperty -LiteralPath $key -Name DisplayName -ErrorAction SilentlyContinue).DisplayName",
	"        $icon = (Get-ItemProperty -LiteralPath $key -Name IconUri -ErrorAction SilentlyContinue).IconUri",
	"        if (-not [string]::IsNullOrWhiteSpace($name) -and -not [string]::IsNullOrWhiteSpace($icon) -and (Test-Path -LiteralPath ([string]$icon))) { $aumid = $candidate; break }",
	"      }",
	"    } catch { }",
	"  }",
	"  if ($null -ne $aumid) { break }",
	"}",
	"if ($null -eq $aumid) {",
	"  foreach ($candidate in $candidates) {",
	"    if ($candidate -eq $env:DSH_NOTIFY_REGISTERED_ID) { continue }",
	"    try {",
	"      $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($candidate)",
	"      if ($null -ne $notifier -and $null -ne $notifier.Setting) { $aumid = $candidate; break }",
	"    } catch { }",
	"  }",
	"}",
	"if ($null -eq $aumid) { $aumid = @($candidates)[-1] }",
	"[Console]::Out.WriteLine(\"DSH_NOTIFY_AUMID=\" + $aumid)"
];
/**
* The toast half of the child script: resolve the identity, build the XML from
* the environment variable, show it through that identity.
*/
const TOAST_SCRIPT_LINES = [
	"[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null",
	"[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null",
	...AUMID_RESOLVE_LINES,
	"$xml = New-Object Windows.Data.Xml.Dom.XmlDocument",
	"$xml.LoadXml($env:DSH_NOTIFY_XML)",
	"$toast = New-Object Windows.UI.Notifications.ToastNotification $xml",
	"if ($env:DSH_NOTIFY_TAG) { $toast.Tag = $env:DSH_NOTIFY_TAG }",
	"[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid).Show($toast)"
];
/**
* The media half of the child script: the toast is muted and the host plays the
* sound itself, in this same child, always through .NET's SoundPlayer — the
* only player that works here (the WinRT/WPF/WMP stacks never open a file from
* a spawned child; measured with a dispatcher pump too). A non-wav source is
* transcoded to a cached wav first, so the audio path never touches the media
* stack. PlaySync keeps the process alive until the sound ends, and every path
* arrives through an environment variable, never in the command.
*
* Exported so the sound-only spawn's encoded copy can be pinned to it by a test.
*/
const MEDIA_SCRIPT_LINES = [
	"if ($env:DSH_NOTIFY_MEDIA) {",
	"  try {",
	"    $media = $env:DSH_NOTIFY_MEDIA",
	"    if (-not $media.ToLower().EndsWith(\".wav\")) {",
	"      $cached = $env:DSH_NOTIFY_WAVCACHE",
	"      if ($cached -and -not (Test-Path -LiteralPath $cached) -and $env:DSH_NOTIFY_FFMPEG) {",
	"        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $cached) | Out-Null",
	"        $partial = $cached + \".part\"",
	"        & $env:DSH_NOTIFY_FFMPEG -y -loglevel error -i $media -ac 2 -ar 44100 -acodec pcm_s16le -f wav $partial | Out-Null",
	"        if ((Test-Path -LiteralPath $partial) -and -not (Test-Path -LiteralPath $cached)) { Move-Item -LiteralPath $partial -Destination $cached -Force }",
	"      }",
	"      if ($cached -and (Test-Path -LiteralPath $cached)) { $media = $cached }",
	"    }",
	"    if ($media.ToLower().EndsWith(\".wav\") -and (Test-Path -LiteralPath $media)) {",
	"      (New-Object System.Media.SoundPlayer $media).PlaySync()",
	"    }",
	"  } catch { }",
	"}"
];
/**
* Track one child that is playing a notification sound so "sound off" and the
* window regaining focus can stop it mid-file, and cap it so a long file never
* outlives its toast.
*/
function trackSoundPlayer(child) {
	soundPlayers.add(child);
	const cap = setTimeout(() => {
		try {
			child.kill();
		} catch {}
	}, SOUND_CAP_MS);
	const forget = () => {
		clearTimeout(cap);
		soundPlayers.delete(child);
	};
	child.on("close", forget);
	child.on("error", forget);
}
/**
* Build the toast XML for one notification.
*
* Split out from the spawn so the sticky shape (and its load-bearing dismiss
* button) can be asserted without starting PowerShell.
* @param title - toast headline.
* @param body - toast body, already reduced to one line.
* @param audio - the `<audio>` element chosen for this toast.
* @param sticky - the dismiss-button label when the toast must stay on screen.
* @param enhanced - true only after the plugin protocol was verified.
* @returns the complete toast XML.
*/
function buildToastXml(title, body, audio, sticky, enhanced = false) {
	const head = "<toast" + (sticky ? " scenario=\"reminder\"" : "") + " activationType=\"protocol\" launch=\"" + (enhanced ? "dsh-notify-desktop://activate" : "dsh://open") + "\">";
	const actions = sticky === void 0 ? "" : "<actions><action content=\"" + xmlEscape(sticky.dismissLabel.slice(0, 40)) + "\" activationType=\"system\" arguments=\"dismiss\"/></actions>";
	return head + "<visual><binding template=\"ToastGeneric\"><text>" + xmlEscape(title.slice(0, 120)) + "</text><text>" + xmlEscape(body.replaceAll(/\s+/g, " ").slice(0, 300)) + "</text></binding></visual>" + audio + actions + "</toast>";
}
/** What this boot's toast identity pass did, for the diagnostics route. */
let identityState;
let activationStatus = "disabled";
/**
* Raise a Windows toast from the host process.
*
* The shell routes clicks to the verified helper or the original dsh://open
* protocol. The XML travels in an environment variable so no quoting
* ever reaches PowerShell's parser.
* @param title - toast headline.
* @param body - toast body (single line).
* @param sound - the sound id the client chose, or a legacy boolean.
* @param volume - sound volume percentage (default 50 = historical level).
*/
async function showHostToast(title, body, sound, customFile, sticky, tag = "", volume) {
	const chosen = hostSoundOf(sound, customFile);
	const plan = planToastAudio(chosen, volume);
	let event = plan.event;
	let source = plan.wav;
	if (plan.resolveEvent) {
		const resolved = await resolveEventWav(chosen.event);
		if (resolved === "") {
			event = chosen.event;
			source = void 0;
			note("sound event unresolved for volume");
		} else source = resolved;
	}
	let media = source;
	if (media !== void 0 && plan.gain !== 1 && plan.gain > 0) {
		const scaled = await prepareScaledWav(media, volume);
		if (scaled !== null) media = scaled;
		else note("volume scale unavailable, playing original");
	}
	const audio = event === "" ? "<audio silent=\"true\"/>" : "<audio src=\"" + event + "\"/>";
	const ffmpeg = media === void 0 ? "" : findFfmpeg();
	const wavCache = media === void 0 || media.toLowerCase().endsWith(".wav") ? "" : wavCachePath(media);
	const xml = buildToastXml(title, body, audio, sticky, activationStatus === "ready");
	const candidates = aumidCandidates(process.env[AUMID_OVERRIDE_ENV]);
	const script = [...TOAST_SCRIPT_LINES, ...MEDIA_SCRIPT_LINES].join("; ");
	try {
		const child = spawn(POWERSHELL, [
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			script
		], {
			windowsHide: true,
			env: {
				...process.env,
				DSH_NOTIFY_XML: xml,
				DSH_NOTIFY_MEDIA: media ?? "",
				DSH_NOTIFY_WAVCACHE: wavCache,
				DSH_NOTIFY_FFMPEG: ffmpeg,
				DSH_NOTIFY_AUMIDS: candidates.join(";"),
				DSH_NOTIFY_REGISTERED_ID: REGISTERED_IDENTITY_ID,
				DSH_NOTIFY_TAG: tag
			}
		});
		let output = "";
		child.stdout?.on("data", (chunk) => {
			output = (output + chunk.toString()).slice(-4096);
		});
		child.stderr?.resume();
		child.on("close", (code, signal) => {
			const used = parseAumidLine(output);
			note("host-toast aumid=" + (used === void 0 ? "unknown" : AUMID_CANDIDATES.includes(used) ? used : "other"));
			if (signal === null && typeof code === "number" && code !== 0) note("host-toast failed exit=" + String(code));
		});
		child.on("error", () => {
			note("host-toast spawn failed");
		});
		trackCacheWriter(child, wavCache);
		if (media !== void 0) trackSoundPlayer(child);
		child.unref();
	} catch {
		note("host-toast threw");
	}
}
/**
* Answer the host-toast route: read one JSON toast request and raise it.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleHostToast(req, res) {
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	let body = "";
	req.setEncoding("utf8");
	req.on("data", (chunk) => {
		if (body.length >= 8192) return;
		body += String(chunk);
		if (body.length > 8192) body = body.slice(0, 8192);
	});
	req.on("end", () => {
		try {
			const parsed = JSON.parse(body);
			const title = typeof parsed.title === "string" ? parsed.title : "DeepSeek Harness";
			const text = typeof parsed.body === "string" ? parsed.body : "";
			const sticky = parsed.sticky === true ? { dismissLabel: typeof parsed.dismissLabel === "string" && parsed.dismissLabel !== "" ? parsed.dismissLabel : "OK" } : void 0;
			showHostToast(title, text, parsed.sound, parsed.file, sticky, hostToastTag(parsed.tag), parsed.volume).catch(() => {
				note("host-toast failed");
			});
			res.writeHead(204);
			res.end();
		} catch {
			res.writeHead(400);
			res.end();
		}
	});
}
/** Resolved wav per event name (e.g. 'Notification.IM'), present only when a wav exists. */
const eventWavs = /* @__PURE__ */ new Map();
/** Whether the sound scheme has been read successfully this process. */
let eventWavsRead = false;
/**
* The sound scheme's wav per notification event.
*
* A sound-only notification has no toast to carry the `<audio>` element, so the
* scheme's own wav files are what the SoundPlayer plays (spike S3: all five
* notification events resolve and exist). The whole branch is read in one go
* with a fixed executable and a fully static argument list — no part of the
* command is ever built from data; the parsing happens here — so the scheme
* costs one `reg.exe` child per process, not one per play. A read that yields
* no notification events is not cached, so a machine that fixes its scheme
* recovers on the next play without an app restart.
* @returns the event-name → wav map (empty when the query never succeeded).
*/
function eventWavMap() {
	if (eventWavsRead) return Promise.resolve(eventWavs);
	return new Promise((resolve) => {
		let out = "";
		try {
			const child = spawn(REG_EXE, [
				"query",
				"HKCU\\AppEvents\\Schemes\\Apps\\.Default",
				"/s",
				"/ve"
			], { windowsHide: true });
			child.stdout?.on("data", (chunk) => {
				out += String(chunk);
			});
			child.stderr?.resume();
			child.on("error", () => resolve(eventWavs));
			child.on("close", () => {
				for (const hit of parseEventWavs(out, existsSync)) eventWavs.set(hit.event, hit.wav);
				if (eventWavs.size > 0) eventWavsRead = true;
				resolve(eventWavs);
			});
		} catch {
			resolve(eventWavs);
		}
	});
}
/**
* The wav the sound scheme maps one toast event to, for the sound-only route.
* @param event - the full event value, e.g. `ms-winsoundevent:Notification.IM`.
* @returns the absolute wav path, or '' when it cannot be resolved.
*/
function resolveEventWav(event) {
	return eventWavMap().then((map) => map.get(event.replace("ms-winsoundevent:", "")) ?? "");
}
/**
* Play one resolved sound in its own child, without raising anything: the
* sound-only path (notification mode `sound`, and the audition in that mode).
* The exact media half of the toast child — same script, same env-var rule,
* same transcode-then-PlaySync pipeline — tracked and capped the same way.
* Non-default playback reuses a cached WAV per source and volume.
* @param chosen - the sound the host catalog resolved; a sound without a wav
* is a no-op here.
* @param volume - the requested percentage; clamped, defaulting to 50.
*/
async function playHostSound(chosen, volume) {
	if (chosen.wav === void 0) return;
	const gain = soundVolumeGain(volume);
	if (gain <= 0) return;
	let media = chosen.wav;
	if (gain !== 1) {
		const scaled = await prepareScaledWav(media, volume);
		if (scaled !== null) media = scaled;
		else note("volume scale unavailable, playing original");
	}
	const ffmpeg = media.toLowerCase().endsWith(".wav") ? "" : findFfmpeg();
	const wavCache = media.toLowerCase().endsWith(".wav") ? "" : wavCachePath(media);
	const script = MEDIA_SCRIPT_LINES.join("; ");
	try {
		const child = spawn(POWERSHELL, [
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			script
		], {
			windowsHide: true,
			env: {
				...process.env,
				DSH_NOTIFY_MEDIA: media,
				DSH_NOTIFY_WAVCACHE: wavCache,
				DSH_NOTIFY_FFMPEG: ffmpeg
			}
		});
		child.stdout?.resume();
		child.stderr?.resume();
		child.on("error", () => {
			note("sound spawn failed");
		});
		trackCacheWriter(child, wavCache);
		trackSoundPlayer(child);
		child.unref();
	} catch {
		note("sound spawn threw");
	}
}
/**
* Answer the sound-only route: play one catalog sound without raising a toast.
*
* The id resolves exactly as it does for a toast — catalog id only, never a
* path — so a compromised renderer can name nothing outside the catalog. A
* `system:*` event has no wav of its own; the sound scheme resolves it (and a
* failure stays silent, visible in the debug route).
* @param req - the raw request.
* @param res - the raw response.
*/
function handleSound(req, res) {
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	readBody(req, (outcome) => {
		const parsed = parseJsonBody(outcome, res);
		if (!parsed.ok) return;
		if (!isObject(parsed.value)) {
			res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({
				ok: false,
				problem: "invalid-body"
			}));
			return;
		}
		const sound = parsed.value.sound;
		const volume = parsed.value.volume;
		if (clampSoundVolume(volume) <= 0) {
			note("sound-only: volume is 0, staying silent");
			res.writeHead(204);
			res.end();
			return;
		}
		const chosen = hostSoundOf(sound);
		if (chosen.wav !== void 0) {
			playHostSound(chosen, volume).catch(() => {
				note("sound failed");
			}).finally(() => {
				res.writeHead(204);
				res.end();
			});
			return;
		}
		if (chosen.event === "") {
			note("sound-only: silent, nothing to play");
			res.writeHead(204);
			res.end();
			return;
		}
		resolveEventWav(chosen.event).then((wav) => {
			if (wav === "") {
				note("sound-only: event unresolved, staying silent");
				res.writeHead(204);
				res.end();
				return;
			}
			playHostSound({
				event: "",
				wav
			}, volume).catch(() => {
				note("sound failed");
			}).finally(() => {
				res.writeHead(204);
				res.end();
			});
		});
	});
}
/**
* Answer the diagnostics-report route: the client posts one plain-text line per
* decision or platform answer, and the debug route serves the tail. Nothing is
* persisted and nothing leaves the machine.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleReport(req, res) {
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	let body = "";
	req.setEncoding("utf8");
	req.on("data", (chunk) => {
		if (body.length <= 128) body += chunk.slice(0, 129 - body.length);
	});
	req.on("end", () => {
		if (isClientEvent(body)) note(body);
		res.writeHead(204);
		res.end();
	});
}
/**
* Answer the diagnostics route: is the `notify` unit registered in the very
* registry the session controller reads, and is title state available?
* @param ctx - host cordis context.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleDebug(handle, ctx, req, res) {
	if (req.method !== "GET") {
		res.writeHead(405);
		res.end();
		return;
	}
	const report = {};
	try {
		const registry = ctx.get("sessionProjections");
		report["registryPresent"] = registry !== void 0;
		const sessions = ctx.get("sessions")?.list?.() ?? [];
		report["sessionCount"] = sessions.length;
		const rows = [];
		for (const session of sessions.slice(0, 3)) {
			const row = {};
			try {
				row["notifyState"] = handle?.stateOf(session) === void 0 ? "absent" : "present";
			} catch {
				row["notifyState"] = "error";
			}
			try {
				const values = registry?.snapshot?.(session)?.values ?? {};
				row["titleState"] = Object.hasOwn(values, "title") ? "present" : "absent";
			} catch {
				row["titleState"] = "error";
			}
			rows.push(row);
		}
		report["sessions"] = rows;
		report["client"] = [...clientReports];
		report["identity"] = identityState ?? null;
		report["activation"] = activationStatus;
		report["media"] = {
			ffmpeg: findFfmpeg() !== "",
			soundPlayers: soundPlayers.size
		};
	} catch {
		report["error"] = "diagnostics unavailable";
	}
	res.writeHead(200, {
		"content-type": "application/json",
		"cache-control": "no-store"
	});
	res.end(JSON.stringify(report));
}
/**
* Register the projection and the routes.
*
* Async on purpose: 0.2.2 returns an awaitable registration handle, and awaiting
* it is the documented replacement for the deprecated `stateOf(session, key)`
* read. The owning fiber still releases the registration on unload.
* @param ctx - host cordis context.
* @param options - host-only switches; tests disable the real registry pass.
* The default also skips it under NODE_ENV=test so a future apply() test cannot
* accidentally touch the developer's HKCU registry.
*/
async function apply(ctx, options = {}) {
	const handle = await ctx.sessionProjections.register(notifyProjection());
	identityState = void 0;
	const registerIdentity = options.registerIdentity ?? process.env["NODE_ENV"] !== "test";
	activationStatus = "disabled";
	if (process.platform === "win32" && shouldRegisterActivation(process.env, registerIdentity)) ctx.effect(() => {
		const controller = new AbortController();
		activationStatus = "pending";
		let reason = "";
		console.info("[dsh-notify] activation pending");
		registerActivation(controller.signal, process.execPath, void 0, (detail) => {
			reason = detail;
		}).then((status) => {
			if (controller.signal.aborted) return;
			activationStatus = status;
			const message = "activation " + status + (reason ? " " + reason : "");
			note(message);
			console.info("[dsh-notify] " + message);
		});
		return () => {
			controller.abort();
		};
	}, "dsh-notify-desktop: click activation");
	else if (registerIdentity) console.info("[dsh-notify] activation disabled");
	if (registerIdentity && shouldRegisterIdentity(process.env["DSH_NOTIFY_AUMID"])) ctx.effect(() => {
		const controller = new AbortController();
		ensureToastIdentity({
			identityId: REGISTERED_IDENTITY_ID,
			iconPath: installedIdentityIcon(),
			note,
			onState: (state) => {
				identityState = state;
			},
			spawn,
			signal: controller.signal
		}).catch(() => {});
		return () => {
			controller.abort();
		};
	}, "dsh-notify-desktop: toast identity registration");
	const onGlobal = ctx.on.bind(ctx);
	ctx.effect(() => onGlobal("user-questions/request", observeQuestion, { global: true }), "dsh-notify-desktop: question observer");
	ctx.inject(["webServer"], (scoped) => {
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: FOCUS_ROUTE,
			handler: handleFocus
		}), "dsh-notify-desktop: focus route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: HOST_TOAST_ROUTE,
			handler: handleHostToast
		}), "dsh-notify-desktop: host toast route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: REPORT_ROUTE,
			handler: handleReport
		}), "dsh-notify-desktop: client report route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: QUESTIONS_ROUTE,
			handler: handleQuestions
		}), "dsh-notify-desktop: question poll route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: FOREGROUND_ROUTE,
			handler: handleForeground
		}), "dsh-notify-desktop: foreground route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: SILENCE_ROUTE,
			handler: handleSilence
		}), "dsh-notify-desktop: silence route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: SOUND_ROUTE,
			handler: handleSound
		}), "dsh-notify-desktop: sound-only route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: PICK_FILE_ROUTE,
			handler: handlePickFile
		}), "dsh-notify-desktop: file picker route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: SOUND_LIBRARY_ROUTE,
			handler: handleSoundLibrary
		}), "dsh-notify-desktop: sound library route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: IMPORT_SOUND_ROUTE,
			handler: handleImportSound
		}), "dsh-notify-desktop: sound import route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: DELETE_SOUND_ROUTE,
			handler: handleDeleteSound
		}), "dsh-notify-desktop: sound delete route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: RENAME_SOUND_ROUTE,
			handler: handleRenameSound
		}), "dsh-notify-desktop: sound rename route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: SOUND_CACHE_ROUTE,
			handler: (req, res) => handleSoundCache("transcode", req, res)
		}), "dsh-notify-desktop: transcode cache route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: VOLUME_CACHE_ROUTE,
			handler: (req, res) => handleSoundCache("volume", req, res)
		}), "dsh-notify-desktop: volume cache route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: TEXT_TEMPLATES_ROUTE,
			handler: handleTextTemplates
		}), "dsh-notify-desktop: text template route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: DEBUG_ROUTE,
			handler: (req, res) => {
				handleDebug(handle, ctx, req, res);
			}
		}), "dsh-notify-desktop: diagnostics route");
	});
}
//#endregion
export { AUMID_RESOLVE_LINES, DEBUG_ROUTE, FOCUS_HEADER, FOCUS_ROUTE, MAX_BODY_BYTES, MEDIA_SCRIPT_LINES, TOAST_SCRIPT_LINES, apply, buildToastXml, focusDesktopWindow, hostToastTag, inject, name, parseJsonBody, planToastAudio, renameSound, scaledCacheName };

//# sourceMappingURL=index.js.map