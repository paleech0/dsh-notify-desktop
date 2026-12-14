import { spawn } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { connect } from "node:net";
import { connect as connect$1 } from "node:tls";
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
/**
* The external-push channels: GET lists every configured channel, POST saves or
* deletes one and answers with the whole list. The channels (and their tokens)
* live host-side, so the renderer only ever sends/receives field values.
*/
const CHANNELS_ROUTE = "/dsh-notify/channels";
/**
* Deliver one notification to every enabled external channel (Bark, Telegram,
* 钉钉, 飞书, generic webhook, …). The host makes the outbound HTTPS requests
* because the renderer cannot (CORS); it answers with a per-channel receipt.
*/
const PUSH_ROUTE = "/dsh-notify/push";
/** Send a fixed test message to one channel (by id) or to every enabled one. */
const TEST_PUSH_ROUTE = "/dsh-notify/test-push";
//#endregion
//#region src/questions.ts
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
function questionKey(items) {
	const ids = items.map((item) => text(item.id, 60)).filter((id) => id !== "");
	if (ids.length === 0) return "q:" + text(items[0]?.question, 80);
	return "q:" + ids.join("|").slice(0, 160);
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
	return {
		seq,
		key: callId !== "" ? callId : questionKey(items),
		sessionId: text(request?.agent?.id, 120),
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
* Windows attributes a toast to an AppUserModelID, and shows the application's
* display name and icon only for an identity it can resolve to the app (a
* registered shortcut). Upgraded installs resolve the historical id
* (`electron.app.DeepSeek Harness`); installs that only registered the
* manifest's `dshDesktopAppId` (`com.deepseek.dsh`) resolve the newer one.
* The toast child probes the candidates, prefers the historical id because it
* carries the proper display name, and falls back to the manifest id, so
* toasts keep working across the identity change without a per-machine
* setting.
*/
/** Candidate identities: the named legacy id first, the manifest id fallback. */
const AUMID_CANDIDATES = Object.freeze(["electron.app.DeepSeek Harness", "com.deepseek.dsh"]);
/**
* Environment variable that overrides the candidate list.
*
* Semicolon-separated ids, tried in the written order. Empty or missing means
* {@link AUMID_CANDIDATES}; it exists so a future identity can be adopted (or a
* machine diagnosis forced) without rebuilding the plugin.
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
* Read the identity the toast child printed.
*
* The child writes one `DSH_NOTIFY_AUMID=<id>` line before showing the toast;
* the host mirrors it into the diagnostics ring, which is the only way to see
* which identity an installed app actually used.
* @param stdout - everything the toast child wrote to stdout.
* @returns the chosen id, or undefined when the line is absent or empty.
*/
function parseAumidLine(stdout) {
	const value = /^DSH_NOTIFY_AUMID=(.+)$/m.exec(stdout)?.[1]?.trim();
	return value === void 0 || value === "" ? void 0 : value;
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
const MNEMON_IDLE_REVIEW_SESSION = /^mnemon-review-v1-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const MNEMON_IDLE_REVIEW_PROMPT = "[dsh-mnemon:delegated review]\n";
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
			...base.last?.mnemonIdleReview === true ? { mnemonIdleReview: true } : {},
			pending: base.pending,
			updatedAt: base.updatedAt
		}
	};
}
/** The initial fold; `inheritedEventCount` comes from the session's fork cut. */
function initialState(inheritedEventCount, sessionId) {
	return withView({
		inheritedEventCount,
		open: null,
		last: null,
		pending: [],
		updatedAt: 0,
		...inheritedEventCount === 0 && sessionId !== void 0 && MNEMON_IDLE_REVIEW_SESSION.test(sessionId) ? { mnemonReviewSession: true } : {}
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
		kind: intentKind === "plan-review" ? "plan-review" : "question",
		summary
	};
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
					body: open.text.trim(),
					...reason === "completed" && open.reviewInput === "automatic" ? { mnemonIdleReview: true } : {}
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
			const callId = str(data["message"], "toolCallId");
			if (callId === void 0) return state;
			const next = withoutPending(state.pending, callId);
			if (next === state.pending) return state;
			return withView({
				...state,
				pending: next,
				updatedAt: event.time ?? state.updatedAt
			});
		}
		case "user/message": {
			const message = obj(data, "message") ?? data;
			const source = obj(message, "source");
			const open = state.open;
			if (state.mnemonReviewSession === true && open?.turn === 1 && str(source, "kind") === "user") {
				if (open.reviewInput === "other") return state;
				const content = message["content"];
				const first = Array.isArray(content) ? content[0] : void 0;
				const automatic = open.reviewInput === void 0 && str(first, "type") === "text" && str(first, "text")?.startsWith(MNEMON_IDLE_REVIEW_PROMPT) === true;
				return {
					...state,
					open: {
						...open,
						reviewInput: automatic ? "automatic" : "other"
					}
				};
			}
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
	mnemonIdleReview: boolean().optional(),
	pending: array(pendingSchema),
	updatedAt: number()
}).strict();
/** The persisted fold state; the registry validates checkpoint rows with it. */
const stateSchema = object({
	inheritedEventCount: number().int().nonnegative(),
	mnemonReviewSession: boolean().optional(),
	open: object({
		turn: number(),
		text: string(),
		reviewInput: _enum(["automatic", "other"]).optional()
	}).strict().nullable(),
	last: object({
		turn: number(),
		reason: string(),
		body: string(),
		mnemonIdleReview: boolean().optional()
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
		stateVersion: 1,
		init: (header, inheritedEventCount) => initialState(inheritedEventCount, header.id),
		apply: (state, event) => applyNotifyEvent(state, event, maxChars),
		wire: {
			viewSchema,
			view: (state) => state.view
		}
	};
}
//#endregion
//#region src/channels.ts
/**
* The external-push channel catalogue, shared by both halves.
*
* DSH's own notification surface (a Windows toast) only reaches the desktop;
* these channels carry the same signals out to a phone / chat app / mailbox the
* way 青龙 / MAA / 三月七小助手 do. The data model is deliberately plain: every
* channel is a `{ id, type, enabled, label, fields }` record, and each type
* declares which string fields its form shows. The host validates and stores
* them; the settings UI renders the form from {@link CHANNEL_FIELDS}.
*
* The secrets live only in the host-side file (`%LOCALAPPDATA%\dsh-notify\
* channels.json`), never in the browser's localStorage.
*/
/** Every channel kind this build can deliver to, in catalogue order. */
const CHANNEL_TYPES = Object.freeze([
	"auto",
	"webhook",
	"bark",
	"serverchan",
	"pushplus",
	"wecom",
	"dingtalk",
	"feishu",
	"telegram",
	"ntfy",
	"gotify",
	"slack",
	"discord",
	"wxpusher",
	"pushdeer",
	"qmsg",
	"meow",
	"kook",
	"onebot",
	"matrix",
	"pushover",
	"smtp"
]);
/** Whether a value names a known channel type. */
function isChannelType(value) {
	return typeof value === "string" && CHANNEL_TYPES.includes(value);
}
/**
* The form schema per channel type: which string fields the channel carries,
* in display order. The host validates the same keys, so a field the UI never
* shows can never sneak into the store.
*/
/** Freeze a field list while typing each entry as a {@link ChannelField}. */
function fields(list) {
	return Object.freeze(list);
}
const CHANNEL_FIELDS = Object.freeze({
	auto: fields([{
		key: "value",
		labelKey: "settings.push.field.value",
		required: true,
		secret: true,
		placeholder: "粘贴 URL / key / token"
	}]),
	webhook: fields([
		{
			key: "url",
			labelKey: "settings.push.field.url",
			required: true,
			secret: true,
			placeholder: "https://example.com/hook"
		},
		{
			key: "headers",
			labelKey: "settings.push.field.headers",
			required: false,
			secret: true,
			placeholder: "{\"Authorization\":\"Bearer ...\"}"
		},
		{
			key: "jsonBody",
			labelKey: "settings.push.field.jsonBody",
			required: false,
			placeholder: "{\"text\":\"{title}\\n{body}\"}"
		}
	]),
	bark: fields([
		{
			key: "deviceKey",
			labelKey: "settings.push.field.barkKey",
			required: true,
			secret: true,
			kind: "password"
		},
		{
			key: "server",
			labelKey: "settings.push.field.server",
			required: false,
			secret: true,
			placeholder: "https://api.day.app"
		},
		{
			key: "sound",
			labelKey: "settings.push.field.barkSound",
			required: false
		},
		{
			key: "group",
			labelKey: "settings.push.field.barkGroup",
			required: false
		}
	]),
	serverchan: fields([{
		key: "sendKey",
		labelKey: "settings.push.field.sendKey",
		required: true,
		secret: true,
		kind: "password",
		placeholder: "SCT… 或 sctp…"
	}]),
	pushplus: fields([{
		key: "token",
		labelKey: "settings.push.field.token",
		required: true,
		secret: true,
		kind: "password"
	}, {
		key: "topic",
		labelKey: "settings.push.field.topic",
		required: false
	}]),
	wecom: fields([{
		key: "key",
		labelKey: "settings.push.field.wecomKey",
		required: true,
		secret: true,
		kind: "password"
	}]),
	dingtalk: fields([{
		key: "url",
		labelKey: "settings.push.field.url",
		required: true,
		secret: true,
		placeholder: "https://oapi.dingtalk.com/robot/send?access_token=..."
	}, {
		key: "secret",
		labelKey: "settings.push.field.secret",
		required: false,
		secret: true,
		kind: "password"
	}]),
	feishu: fields([{
		key: "url",
		labelKey: "settings.push.field.url",
		required: true,
		secret: true,
		placeholder: "https://open.feishu.cn/open-apis/bot/v2/hook/..."
	}, {
		key: "secret",
		labelKey: "settings.push.field.secret",
		required: false,
		secret: true,
		kind: "password"
	}]),
	telegram: fields([
		{
			key: "botToken",
			labelKey: "settings.push.field.botToken",
			required: true,
			secret: true,
			kind: "password"
		},
		{
			key: "chatId",
			labelKey: "settings.push.field.chatId",
			required: true
		},
		{
			key: "apiBase",
			labelKey: "settings.push.field.apiBase",
			required: false,
			secret: true,
			placeholder: "https://api.telegram.org"
		}
	]),
	ntfy: fields([
		{
			key: "topic",
			labelKey: "settings.push.field.topic",
			required: true
		},
		{
			key: "server",
			labelKey: "settings.push.field.server",
			required: false,
			secret: true,
			placeholder: "https://ntfy.sh"
		},
		{
			key: "token",
			labelKey: "settings.push.field.token",
			required: false,
			secret: true,
			kind: "password"
		}
	]),
	gotify: fields([
		{
			key: "server",
			labelKey: "settings.push.field.server",
			required: true,
			secret: true,
			placeholder: "https://gotify.example.com"
		},
		{
			key: "token",
			labelKey: "settings.push.field.token",
			required: true,
			secret: true,
			kind: "password"
		},
		{
			key: "priority",
			labelKey: "settings.push.field.priority",
			required: false,
			kind: "number",
			placeholder: "5"
		}
	]),
	slack: fields([{
		key: "url",
		labelKey: "settings.push.field.url",
		required: true,
		secret: true,
		placeholder: "https://hooks.slack.com/services/..."
	}]),
	discord: fields([{
		key: "url",
		labelKey: "settings.push.field.url",
		required: true,
		secret: true,
		placeholder: "https://discord.com/api/webhooks/..."
	}]),
	wxpusher: fields([
		{
			key: "appToken",
			labelKey: "settings.push.field.appToken",
			required: true,
			secret: true,
			kind: "password",
			placeholder: "AT_..."
		},
		{
			key: "uid",
			labelKey: "settings.push.field.uid",
			required: false,
			placeholder: "UID_..."
		},
		{
			key: "topicIds",
			labelKey: "settings.push.field.topicIds",
			required: false,
			placeholder: "123,456"
		}
	]),
	pushdeer: fields([{
		key: "pushKey",
		labelKey: "settings.push.field.pushKey",
		required: true,
		secret: true,
		kind: "password"
	}, {
		key: "server",
		labelKey: "settings.push.field.server",
		required: false,
		secret: true,
		placeholder: "https://api2.pushdeer.com"
	}]),
	qmsg: fields([{
		key: "key",
		labelKey: "settings.push.field.qmsgKey",
		required: true,
		secret: true,
		kind: "password"
	}, {
		key: "qq",
		labelKey: "settings.push.field.qq",
		required: false,
		placeholder: "收件 QQ（可选）"
	}]),
	meow: fields([{
		key: "nickname",
		labelKey: "settings.push.field.nickname",
		required: true
	}, {
		key: "server",
		labelKey: "settings.push.field.server",
		required: false,
		secret: true,
		placeholder: "https://api.chuckfang.com"
	}]),
	kook: fields([{
		key: "token",
		labelKey: "settings.push.field.token",
		required: true,
		secret: true,
		kind: "password"
	}, {
		key: "targetId",
		labelKey: "settings.push.field.targetId",
		required: true,
		placeholder: "频道/用户 id"
	}]),
	onebot: fields([
		{
			key: "server",
			labelKey: "settings.push.field.server",
			required: true,
			secret: true,
			placeholder: "http://127.0.0.1:5700"
		},
		{
			key: "messageType",
			labelKey: "settings.push.field.messageType",
			required: false,
			kind: "select",
			options: ["private", "group"]
		},
		{
			key: "target",
			labelKey: "settings.push.field.target",
			required: true,
			placeholder: "QQ 号 / 群号"
		}
	]),
	matrix: fields([
		{
			key: "server",
			labelKey: "settings.push.field.server",
			required: true,
			secret: true,
			placeholder: "https://matrix.example.com"
		},
		{
			key: "roomId",
			labelKey: "settings.push.field.roomId",
			required: true,
			placeholder: "!abc:example.com"
		},
		{
			key: "token",
			labelKey: "settings.push.field.token",
			required: true,
			secret: true,
			kind: "password"
		}
	]),
	pushover: fields([{
		key: "token",
		labelKey: "settings.push.field.token",
		required: true,
		secret: true,
		kind: "password"
	}, {
		key: "user",
		labelKey: "settings.push.field.userKey",
		required: true,
		secret: true,
		kind: "password"
	}]),
	smtp: fields([
		{
			key: "host",
			labelKey: "settings.push.field.smtpHost",
			required: true,
			placeholder: "smtp.example.com"
		},
		{
			key: "port",
			labelKey: "settings.push.field.smtpPort",
			required: true,
			kind: "number",
			placeholder: "465"
		},
		{
			key: "secure",
			labelKey: "settings.push.field.smtpSecure",
			required: false,
			kind: "select",
			options: [
				"ssl",
				"starttls",
				"none"
			]
		},
		{
			key: "user",
			labelKey: "settings.push.field.smtpUser",
			required: false
		},
		{
			key: "pass",
			labelKey: "settings.push.field.smtpPass",
			required: false,
			secret: true,
			kind: "password"
		},
		{
			key: "from",
			labelKey: "settings.push.field.smtpFrom",
			required: true,
			placeholder: "dsh@example.com"
		},
		{
			key: "to",
			labelKey: "settings.push.field.smtpTo",
			required: true,
			placeholder: "me@example.com, other@example.com"
		}
	])
});
/** The locale key for one channel type's display name. */
function channelTypeKey(type) {
	return "settings.push.type." + type;
}
/** The field keys of one channel type that hold a secret (a token/password). */
function secretFieldKeys(type) {
	const out = [];
	for (const field of CHANNEL_FIELDS[type]) if (field.secret === true) out.push(field.key);
	return out;
}
/** Build the public view of one channel, replacing secret values with markers. */
function publicChannel(channel) {
	const fields = {};
	const secretConfigured = {};
	for (const [key, value] of Object.entries(channel.fields)) if (secretFieldKeys(channel.type).includes(key)) secretConfigured[key] = value !== "";
	else fields[key] = value;
	return {
		id: channel.id,
		type: channel.type,
		enabled: channel.enabled,
		label: channel.label,
		fields,
		secretConfigured,
		scenarios: [...channel.scenarios],
		titleTemplate: channel.titleTemplate,
		bodyTemplate: channel.bodyTemplate,
		markdown: channel.markdown
	};
}
/**
* Re-apply host-side secrets to a channel being edited.
*
* The renderer never sends a secret value back. When the posted `fields` leave a
* secret key empty but the existing stored channel has a value, the stored value
* is preserved (so editing the label does not erase the token). To *clear* a
* secret the renderer names the key in `clearKeys`, which forces the empty
* value through instead of preserving.
* @param channel - the normalized channel from the renderer.
* @param existing - the currently stored channel, when this is an edit.
* @param clearKeys - secret keys the renderer explicitly asked to clear.
* @returns the channel with preserved (or cleared) secrets.
*/
function withPreservedSecrets(channel, existing, clearKeys = []) {
	if (existing === void 0) return channel;
	const secretKeys = secretFieldKeys(channel.type);
	if (secretKeys.length === 0) return channel;
	const fields = { ...channel.fields };
	for (const key of secretKeys) if (fields[key] === "" && (existing.fields[key] ?? "") !== "" && !clearKeys.includes(key)) fields[key] = existing.fields[key] ?? "";
	return {
		...channel,
		fields
	};
}
/** Whether a value is a well-formed channel id. */
function isChannelId(value) {
	return typeof value === "string" && /^ch_[a-z0-9]{6,}$/.test(value);
}
/** The trimmed string value of one field ('' when absent). */
function fieldValue(channel, key) {
	const value = channel.fields[key];
	return typeof value === "string" ? value.trim() : "";
}
/**
* Which required fields a channel is still missing, by key.
* @param channel - the candidate channel.
* @returns the keys whose required field is blank (empty when complete).
*/
function missingRequiredFields(channel) {
	const missing = [];
	for (const field of CHANNEL_FIELDS[channel.type]) if (field.required && fieldValue(channel, field.key) === "") missing.push(field.key);
	return missing;
}
/** Keep only the known scenario ids, de-duplicated, in the stored order. */
function knownScenarios(value) {
	if (!Array.isArray(value)) return [];
	const out = [];
	for (const entry of value) if (typeof entry === "string" && SCENARIO_IDS.includes(entry) && !out.includes(entry)) out.push(entry);
	return out;
}
/**
* Validate and normalize one channel value (from disk or the renderer). Unknown
* fields are dropped, non-string fields become '', and a structurally invalid
* record reads as null. Required fields are NOT enforced here — the store's
* save path enforces them so an in-progress draft can round-trip.
* @param value - whatever was stored or posted.
* @returns the clean channel, or null when it is not usable.
*/
function normalizeChannel(value) {
	if (value === null || typeof value !== "object") return null;
	const record = value;
	if (!isChannelId(record["id"])) return null;
	if (!isChannelType(record["type"])) return null;
	const type = record["type"];
	const enabled = record["enabled"] === true;
	const label = (typeof record["label"] === "string" ? record["label"].trim() : "").slice(0, 60);
	const rawFields = record["fields"];
	const source = rawFields !== null && typeof rawFields === "object" ? rawFields : {};
	const fields = {};
	for (const field of CHANNEL_FIELDS[type]) {
		const raw = source[field.key];
		fields[field.key] = typeof raw === "string" ? raw.trim().slice(0, 4096) : "";
	}
	return {
		id: record["id"],
		type,
		enabled,
		label,
		fields,
		scenarios: knownScenarios(record["scenarios"]),
		titleTemplate: typeof record["titleTemplate"] === "string" ? record["titleTemplate"].slice(0, 400) : "",
		bodyTemplate: typeof record["bodyTemplate"] === "string" ? record["bodyTemplate"].slice(0, 1e3) : "",
		markdown: record["markdown"] === true
	};
}
/** Build a detection, computing which required fields are still blank. */
function detected(type, fields) {
	const missing = [];
	for (const field of CHANNEL_FIELDS[type]) if (field.required && (fields[field.key] ?? "").trim() === "") missing.push(field.key);
	return {
		type,
		fields,
		missing
	};
}
/** Decode one URL path segment, falling back to the raw text. */
function segment(value) {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}
/**
* Guess which channel a pasted value belongs to.
*
* The "auto" channel lets the user paste one string — a group-bot webhook, a
* Server酱 key, a Bark device key, an ntfy topic URL, or any https URL — and
* this decides the concrete channel. URLs are matched by host; bare values only
* by an unmistakable prefix (`SCT…` / `sctp…` / `AT_…` / a Telegram bot token).
* A non-empty `missing` means the type was recognized but the paste cannot
* supply every required field (for example a Telegram bot token with no chat
* id). The console URLs (`sct.ftqq.com`, `sc3.ft07.com`) are not endpoints and
* read as unrecognized.
* @param raw - whatever the user pasted.
* @returns the detection, or null when nothing matches.
*/
function detectChannelValue(raw) {
	const value = raw.trim();
	if (value === "") return null;
	let url = null;
	try {
		url = new URL(value);
	} catch {
		url = null;
	}
	if (url !== null) {
		const host = url.hostname.toLowerCase();
		const path = url.pathname;
		if (host === "sct.ftqq.com" || host === "sc3.ft07.com") return null;
		if (host === "qyapi.weixin.qq.com" && url.searchParams.get("key") !== null) return detected("wecom", { key: url.searchParams.get("key") ?? "" });
		if (host === "oapi.dingtalk.com" && path.includes("/robot/send")) return detected("dingtalk", { url: value });
		if ((host === "open.feishu.cn" || host === "open.larksuite.com" || host.endsWith(".feishu.cn") || host.endsWith(".larksuite.com")) && path.includes("/bot/v2/hook")) return detected("feishu", { url: value });
		if (host === "hooks.slack.com") return detected("slack", { url: value });
		if ((host === "discord.com" || host === "discordapp.com") && path.includes("/api/webhooks/")) return detected("discord", { url: value });
		if (host === "sctapi.ftqq.com") {
			const match = /^\/(.+)\.send$/.exec(path);
			if (match !== null) return detected("serverchan", { sendKey: segment(match[1] ?? "") });
			return detected("serverchan", {});
		}
		if (host.endsWith(".push.ft07.com") && path.startsWith("/send/")) {
			const match = /^\/send\/(.+)\.send$/.exec(path);
			if (match !== null) return detected("serverchan", { sendKey: segment(match[1] ?? "") });
			return detected("serverchan", {});
		}
		if (host === "api.day.app") {
			const first = path.replace(/^\/+/, "").split("/")[0] ?? "";
			if (first !== "") return detected("bark", { deviceKey: segment(first) });
			return detected("bark", {});
		}
		if (host === "ntfy.sh") {
			const topic = path.replace(/^\/+/, "").split("/")[0] ?? "";
			if (topic !== "") return detected("ntfy", {
				topic: segment(topic),
				server: "https://ntfy.sh"
			});
			return detected("ntfy", {});
		}
		if (host === "qmsg.zendee.cn") {
			const match = /^\/send\/(.+)$/.exec(path);
			if (match !== null) return detected("qmsg", { key: segment(match[1] ?? "") });
			return detected("qmsg", {});
		}
		if (path.includes("/message") && url.searchParams.get("token") !== null) return detected("gotify", {
			server: url.origin,
			token: url.searchParams.get("token") ?? ""
		});
		return detected("webhook", { url: value });
	}
	if (/^SCT/i.test(value) || /^sctp\d+t/i.test(value)) return detected("serverchan", { sendKey: value });
	if (/^AT_[A-Za-z0-9]+$/.test(value)) return detected("wxpusher", { appToken: value });
	if (/^\d{6,}:[A-Za-z0-9_-]{30,}$/.test(value)) return detected("telegram", { botToken: value });
	return null;
}
//#endregion
//#region src/channels-store.ts
/**
* The host-side store for the external-push channels.
*
* One JSON file under `%LOCALAPPDATA%\dsh-notify\channels.json` holds every
* configured channel, secrets included. It lives on the host — never in the
* renderer's localStorage — so a token is not readable by page script and the
* renderer only ever learns the fields it needs. Writes go through a temp file
* plus a rename, so a crash mid-write never leaves a half-written file.
*
* Everything takes `root` explicitly: the tests point it at a temp folder, the
* routes pass `LOCALAPPDATA`.
*/
/** The folder the channels file lives in. */
function channelsDir(root) {
	return join(root, "dsh-notify");
}
/** The channels file itself. */
function channelsFile(root) {
	return join(channelsDir(root), "channels.json");
}
/**
* Read every channel. A missing, unreadable or malformed file reads as an empty
* list rather than an error: the caller always has something usable. Each entry
* is normalized by {@link normalizeChannel}, which keeps a half-filled draft
* (it only drops an entry that is structurally unusable, never one that is
* merely missing a required field).
* @param root - the app-data root.
* @returns the configured channels, capped and validated.
*/
function readChannels(root) {
	let raw = "";
	try {
		raw = readFileSync(channelsFile(root), "utf8");
	} catch {
		return [];
	}
	raw = raw.replace(/^\uFEFF/, "");
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return [];
	}
	const channels = parsed?.channels;
	if (!Array.isArray(channels)) return [];
	const kept = [];
	for (const entry of channels) {
		const channel = normalizeChannel(entry);
		if (channel === null) continue;
		kept.push(channel);
		if (kept.length >= 50) break;
	}
	return kept;
}
/**
* Write every channel back, atomically.
* @param root - the app-data root.
* @param channels - the complete list to store.
* @returns true when the file was replaced.
*/
function writeChannels(root, channels) {
	const directory = channelsDir(root);
	const target = channelsFile(root);
	const temporary = target + "." + randomUUID().slice(0, 8) + ".tmp";
	const payload = {
		version: 1,
		channels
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
/** Build a normalized candidate (generating an id for a new channel). */
function candidateOf(raw, existing = void 0) {
	if (raw === null || typeof raw !== "object") return { problem: "type" };
	const record = raw;
	if (!isChannelType(record["type"])) return { problem: "type" };
	const id = isChannelId(record["id"]) ? record["id"] : "ch_" + randomUUID().replace(/-/g, "").slice(0, 12);
	let channel = normalizeChannel({
		...record,
		id
	});
	if (channel === null) return { problem: "type" };
	const clearKeys = typeof record["clearKeys"] === "object" && record["clearKeys"] !== null && !Array.isArray(record["clearKeys"]) ? record["clearKeys"] : void 0;
	const secretKeys = secretFieldKeys(channel.type);
	const clear = clearKeys === void 0 ? [] : Object.keys(clearKeys).filter((key) => clearKeys[key] === true && secretKeys.includes(key));
	if (existing !== void 0) channel = withPreservedSecrets(channel, existing, clear);
	const missing = missingRequiredFields(channel).filter((key) => !clear.includes(key));
	if (missing.length > 0) return {
		problem: "fields",
		missing
	};
	return channel;
}
/**
* Save one channel: replace an existing entry by id, or add a new one while the
* list still has room. Required fields are enforced here, at the host, so an
* out-of-date renderer cannot store an unusable channel. A required *secret*
* field that an edit left blank is satisfied by the stored value, so renaming a
* channel never fails just because the renderer does not know the token.
* @param root - the app-data root.
* @param raw - the channel the renderer posted.
* @returns the new list, or the reason it was refused.
*/
function saveChannel(root, raw) {
	const channels = readChannels(root);
	const existingId = raw !== null && typeof raw === "object" ? raw["id"] : void 0;
	const candidate = candidateOf(raw, typeof existingId === "string" ? channels.find((entry) => entry.id === existingId) : void 0);
	if ("problem" in candidate) return candidate.missing === void 0 ? {
		ok: false,
		problem: candidate.problem
	} : {
		ok: false,
		problem: candidate.problem,
		missing: candidate.missing
	};
	const channel = candidate;
	const index = channels.findIndex((entry) => entry.id === channel.id);
	let next;
	let saved;
	if (index >= 0) {
		next = [...channels];
		next[index] = channel;
		saved = channel;
	} else {
		if (channels.length >= 50) return {
			ok: false,
			problem: "limit"
		};
		next = [...channels, channel];
		saved = channel;
	}
	if (!writeChannels(root, next)) return {
		ok: false,
		problem: "io"
	};
	return {
		ok: true,
		channels: next,
		channel: saved
	};
}
/**
* Delete one channel.
* @param root - the app-data root.
* @param id - the channel id.
* @returns the new list, or the reason it was refused.
*/
function deleteChannel(root, id) {
	if (!isChannelId(id)) return {
		ok: false,
		problem: "missing"
	};
	const channels = readChannels(root);
	if (!channels.some((entry) => entry.id === id)) return {
		ok: false,
		problem: "missing"
	};
	const next = channels.filter((entry) => entry.id !== id);
	if (!writeChannels(root, next)) return {
		ok: false,
		problem: "io"
	};
	return {
		ok: true,
		channels: next
	};
}
//#endregion
//#region src/channel-send.ts
/**
* The host-side channel dispatcher: turns one {@link PushMessage} into a request
* per configured channel and delivers them concurrently.
*
* This runs in the host, not the renderer, because the renderer cannot POST to
* Bark / Telegram / DingTalk — those endpoints send no CORS headers, so a page
* `fetch` fails at the preflight. The host has plain Node networking and no
* CORS, so it is the only place these deliveries can happen.
*
* The module is pure where it can be: {@link buildHttpCall} and
* {@link buildSmtpPlan} compute the request without touching the network, so
* every channel's shape is unit-tested; {@link sendToChannel} performs the I/O
* with an injected `fetchImpl` / `smtpDeliver`, so the tests never hit a real
* endpoint. One channel failing never affects the others.
*/
/** A channel that could not even be built into a request (bad config). */
var ChannelBuildError = class extends Error {};
const enc = encodeURIComponent;
/** A userinfo credential embedded in a URL (`https://user:pass@host/…`). */
const USERINFO_RE = /^[^@\s/]+@/;
/**
* Map an error to the message a receipt may carry.
*
* A `fetch` rejection for a URL that embeds `user:password@` userinfo puts the
* whole URL in the error message (`Request cannot be constructed from a URL
* that includes credentials: …`). Returning that raw message to the renderer
* would expose the username, the password and any query token the user placed
* in the endpoint — exactly the boundary the secret URL fields exist to keep.
* Every other failure this send path can produce (timeout, HTTP status,
* business code, config) is already a stable non-sensitive string, so only the
* credential-bearing parts of any URL in the message are redacted; the rest of
* the message (what went wrong) passes through unchanged.
*/
function safeSendError(error) {
	return (error instanceof Error ? error.message : String(error)).replace(/(https?:\/\/)[^@\s/]+@/g, "$1[redacted]@").replace(/([?&](?:token|access[_-]?token|key|secret|password|api[_-]?key|apikey)=)[^&\s"']+/gi, "$1[redacted]");
}
/**
* Reject a URL that embeds `user:password@` userinfo before it reaches a
* request. The transport cannot use userinfo (Node's `fetch` refuses such a
* URL), so silently dropping the credentials would break the channel; instead
* the config is refused with a clear, non-sensitive message that names the
* real fix — use the provider's token/secret field.
*/
function assertNoUserinfo(url) {
	const authority = /^https?:\/\/([^@\s/]+@)/.exec(url);
	if (authority !== null && USERINFO_RE.test(authority[1] ?? "")) throw new ChannelBuildError("endpoint URL must not embed userinfo credentials; use the token/secret field instead");
}
/**
* Append an endpoint path to a base URL, preserving the base's query.
*
* String concatenation (`base + '/send_msg'`) corrupts a base carrying query
* credentials: `http://127.0.0.1:5700?access_token=abc` becomes
* `…?access_token=abc/send_msg` and the path lands inside the token value.
* The WHATWG `URL` API appends to `pathname` and keeps `search`, so the path
* stays a path and the query stays a query.
* @param baseUrl - the configured server/endpoint (may carry a path prefix and
*   query credentials).
* @param path - the endpoint path, starting with `/`.
* @param query - extra query pairs to set (added to, never replacing, existing
*   ones).
* @returns the joined URL string.
*/
function withPath(baseUrl, path, query) {
	const url = new URL(baseUrl);
	url.pathname = url.pathname.replace(/\/+$/, "") + path;
	if (query !== void 0) for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
	return url.toString();
}
/** Resolve the configured server with its default, and refuse userinfo. */
function serverUrl(server, fallback) {
	const resolved = server.trim() === "" ? fallback : server.trim();
	assertNoUserinfo(resolved);
	return resolved;
}
/** Parse an optional JSON object of string header values. */
function parseHeaderMap(raw) {
	if (raw.trim() === "") return {};
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new ChannelBuildError("headers is not valid JSON");
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new ChannelBuildError("headers must be a JSON object");
	const out = {};
	for (const [key, value] of Object.entries(parsed)) if (typeof value === "string") out[key] = value;
	return out;
}
/** The `\n`-joined body every plain-text channel shows. */
function joinedText(message) {
	return message.body.trim() === "" ? message.title : message.title + "\n" + message.body;
}
/** Escape a value for safe substitution inside a JSON string literal. */
function jsonEscape(value) {
	return JSON.stringify(value).slice(1, -1);
}
/**
* Fill a template's `{token}` placeholders. An unknown token is left untouched.
* @param template - the template text.
* @param vars - token → value.
* @param escape - JSON-escape each value (for the webhook jsonBody template).
* @returns the rendered text.
*/
function renderTemplate(template, vars, escape = false) {
	return template.replace(/\{([^{}]+)\}/g, (whole, key) => {
		const value = vars[key];
		if (value === void 0) return whole;
		return escape ? jsonEscape(value) : value;
	});
}
/** Build the placeholder values one message exposes to a channel template. */
function renderVars(message, title, body) {
	const vars = message.vars;
	return {
		...vars,
		title,
		body,
		level: message.level,
		scenario: message.scenario,
		source: message.source,
		timestamp: new Date(message.timestamp).toISOString(),
		workspace: vars["工作区"] ?? message.source,
		status: vars["状态"] ?? "",
		content: vars["内容"] ?? body,
		minutes: vars["分钟"] ?? ""
	};
}
/**
* Apply a channel's own title/body templates over the situation's text.
* @param channel - the channel whose overrides apply.
* @param message - the base message.
* @returns the message with its title/body re-rendered (or the same object when
*          the channel sets no override).
*/
function effectiveMessage(channel, message) {
	const titleTpl = channel.titleTemplate;
	const bodyTpl = channel.bodyTemplate;
	if (titleTpl === "" && bodyTpl === "") return message;
	const vars = renderVars(message, message.title, message.body);
	return {
		...message,
		title: titleTpl === "" ? message.title : renderTemplate(titleTpl, vars),
		body: bodyTpl === "" ? message.body : renderTemplate(bodyTpl, vars)
	};
}
/** Gotify priority number for a level. */
function gotifyPriority(level, raw) {
	const custom = Number(raw);
	if (raw.trim() !== "" && Number.isFinite(custom)) return Math.max(0, Math.min(10, Math.round(custom)));
	return level === "error" ? 8 : level === "warning" ? 5 : 3;
}
/** ntfy priority word for a level. */
function ntfyPriority(level) {
	return level === "error" ? "urgent" : level === "warning" ? "high" : "default";
}
/** base64 HMAC-SHA256 over `text` with `key`. */
function hmacBase64(key, text) {
	return createHmac("sha256", key).update(text, "utf8").digest("base64");
}
/** Require a field or fail the build with a readable reason. */
function need(channel, key, human) {
	const value = fieldValue(channel, key);
	if (value === "") throw new ChannelBuildError("missing " + human);
	return value;
}
/**
* Resolve a Server酱 SendKey into its API URL.
*
* The web console `https://sct.ftqq.com` is where you copy the key from — it is
* not a key and cannot be used here. Server酱Turbo keys start with `SCT` and
* post to `sctapi.ftqq.com`; Server酱³ keys start with `sctp<uid>t…` and post to
* `<uid>.push.ft07.com`, which is why the prefix decides the endpoint.
* @param sendKey - the SendKey the user pasted.
* @returns the API URL to POST to.
* @throws {ChannelBuildError} when an sctp key does not carry a uid.
*/
function serverchanUrl(sendKey) {
	if (sendKey.toLowerCase().startsWith("sctp")) {
		const match = /^sctp(\d+)t/i.exec(sendKey);
		if (match === null) throw new ChannelBuildError("Server酱³ SendKey should look like sctp<uid>t…");
		return "https://" + match[1] + ".push.ft07.com/send/" + enc(sendKey) + ".send";
	}
	return "https://sctapi.ftqq.com/" + enc(sendKey) + ".send";
}
/**
* Build the HTTP request for one channel.
* @param channel - the configured channel.
* @param message - the message to deliver.
* @param now - the clock (ms) used for HMAC timestamps.
* @returns the request to send.
* @throws {ChannelBuildError} when the config is unusable.
*/
function buildHttpCall(channel, message, now) {
	const f = (key) => fieldValue(channel, key);
	const text = joinedText(message);
	switch (channel.type) {
		case "auto": {
			const detected = detectChannelValue(need(channel, "value", "content"));
			if (detected === null) throw new ChannelBuildError("无法识别：请粘贴群机器人 URL、Server酱 key、Bark key、ntfy 主题，或任意 https 链接");
			if (detected.missing.length > 0) throw new ChannelBuildError("识别为 " + detected.type + "，但缺少：" + detected.missing.join(", "));
			return buildHttpCall({
				...channel,
				type: detected.type,
				fields: detected.fields
			}, message, now);
		}
		case "webhook": {
			const url = need(channel, "url", "url");
			assertNoUserinfo(url);
			const headers = {
				"content-type": "application/json; charset=utf-8",
				...parseHeaderMap(f("headers"))
			};
			const jsonBody = f("jsonBody");
			let body;
			if (jsonBody === "") body = JSON.stringify({
				title: message.title,
				message: message.body,
				level: message.level,
				scenario: message.scenario,
				source: message.source,
				timestamp: new Date(message.timestamp).toISOString()
			});
			else {
				body = renderTemplate(jsonBody, renderVars(message, message.title, message.body), true);
				try {
					JSON.parse(body);
				} catch {
					throw new ChannelBuildError("webhook jsonBody does not render to valid JSON");
				}
			}
			return {
				url,
				method: "POST",
				headers,
				body,
				check: statusOk
			};
		}
		case "bark": {
			const deviceKey = need(channel, "deviceKey", "device key");
			const server = serverUrl(f("server"), "https://api.day.app");
			const payload = {
				title: message.title,
				body: joinedText(message)
			};
			if (f("sound") !== "") payload["sound"] = f("sound");
			if (f("group") !== "") payload["group"] = f("group");
			return {
				url: withPath(server, "/" + enc(deviceKey)),
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify(payload),
				check: (status, json) => checkCode(status, json, "code", 200)
			};
		}
		case "serverchan": return {
			url: serverchanUrl(need(channel, "sendKey", "SendKey")),
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
			body: "title=" + enc(message.title) + "&desp=" + enc(joinedText(message)),
			check: (status, json) => checkCode(status, json, "code", 0)
		};
		case "pushplus": {
			const payload = {
				token: need(channel, "token", "token"),
				title: message.title,
				content: joinedText(message),
				template: "txt"
			};
			if (f("topic") !== "") payload["topic"] = f("topic");
			return {
				url: "https://www.pushplus.plus/send",
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify(payload),
				check: (status, json) => checkCode(status, json, "code", 200)
			};
		}
		case "wecom": {
			const key = need(channel, "key", "webhook key");
			const payload = channel.markdown ? {
				msgtype: "markdown",
				markdown: { content: text }
			} : {
				msgtype: "text",
				text: { content: text }
			};
			return {
				url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=" + enc(key),
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify(payload),
				check: (status, json) => checkCode(status, json, "errcode", 0)
			};
		}
		case "dingtalk": {
			let url = need(channel, "url", "webhook url");
			assertNoUserinfo(url);
			const secret = f("secret");
			if (secret !== "") {
				const timestamp = String(now);
				const sign = enc(hmacBase64(secret, timestamp + "\n" + secret));
				url += (url.includes("?") ? "&" : "?") + "timestamp=" + timestamp + "&sign=" + sign;
			}
			return {
				url,
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify(channel.markdown ? {
					msgtype: "markdown",
					markdown: {
						title: message.title,
						text
					}
				} : {
					msgtype: "text",
					text: { content: text }
				}),
				check: (status, json) => checkCode(status, json, "errcode", 0)
			};
		}
		case "feishu": {
			const url = need(channel, "url", "webhook url");
			assertNoUserinfo(url);
			const secret = f("secret");
			const payload = channel.markdown ? {
				msg_type: "interactive",
				card: {
					header: { title: {
						tag: "plain_text",
						content: message.title
					} },
					elements: [{
						tag: "markdown",
						content: text
					}]
				}
			} : {
				msg_type: "text",
				content: { text }
			};
			if (secret !== "") {
				const timestamp = String(Math.floor(now / 1e3));
				payload["timestamp"] = timestamp;
				payload["sign"] = hmacBase64(timestamp + "\n" + secret, "");
			}
			return {
				url,
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify(payload),
				check: (status, json) => {
					const code = readCode(json, "code");
					if (code !== void 0) return {
						ok: code === 0,
						...code === 0 ? {} : { error: "code=" + String(code) }
					};
					const legacy = readCode(json, "StatusCode");
					if (legacy !== void 0) return {
						ok: legacy === 0,
						...legacy === 0 ? {} : { error: "StatusCode=" + String(legacy) }
					};
					return statusOk(status);
				}
			};
		}
		case "telegram": {
			const botToken = need(channel, "botToken", "bot token");
			const chatId = need(channel, "chatId", "chat id");
			return {
				url: withPath(serverUrl(f("apiBase"), "https://api.telegram.org"), "/bot" + botToken + "/sendMessage"),
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify({
					chat_id: chatId,
					text,
					disable_web_page_preview: true
				}),
				check: (status, json) => {
					const ok = readField(json, "ok");
					if (ok === true) return { ok: true };
					if (ok === false) return {
						ok: false,
						error: readDescription(json)
					};
					return statusOk(status);
				}
			};
		}
		case "ntfy": {
			const topic = need(channel, "topic", "topic");
			const server = serverUrl(f("server"), "https://ntfy.sh");
			const headers = {
				"content-type": "text/plain; charset=utf-8",
				Priority: ntfyPriority(message.level)
			};
			if (/^[\x20-\x7E]*$/.test(message.title)) headers["Title"] = message.title;
			const token = f("token");
			if (token !== "") headers["Authorization"] = "Bearer " + token;
			return {
				url: withPath(server, "/" + enc(topic)),
				method: "POST",
				headers,
				body: text,
				check: statusOk
			};
		}
		case "gotify": return {
			url: withPath(serverUrl(need(channel, "server", "server"), ""), "/message", { token: need(channel, "token", "token") }),
			method: "POST",
			headers: { "content-type": "application/json; charset=utf-8" },
			body: JSON.stringify({
				title: message.title,
				message: joinedText(message),
				priority: gotifyPriority(message.level, f("priority"))
			}),
			check: statusOk
		};
		case "slack": {
			const url = need(channel, "url", "webhook url");
			assertNoUserinfo(url);
			return {
				url,
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify({ text: "*" + message.title + "*\n" + message.body }),
				check: statusOk
			};
		}
		case "discord": {
			const url = need(channel, "url", "webhook url");
			assertNoUserinfo(url);
			return {
				url,
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify({ content: "**" + message.title + "**\n" + message.body }),
				check: statusOk
			};
		}
		case "wxpusher": {
			const appToken = need(channel, "appToken", "appToken");
			const uid = f("uid");
			const topicIds = f("topicIds").split(",").map((part) => Number(part.trim())).filter((value) => Number.isFinite(value) && value > 0);
			const payload = {
				appToken,
				content: joinedText(message),
				summary: message.title.slice(0, 100),
				contentType: 1,
				uids: uid === "" ? [] : [uid],
				topicIds
			};
			return {
				url: "https://wxpusher.zjiecode.com/api/send/message",
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify(payload),
				check: (status, json) => checkCode(status, json, "code", 1e3)
			};
		}
		case "pushdeer": {
			const pushKey = need(channel, "pushKey", "push key");
			return {
				url: withPath(serverUrl(f("server"), "https://api2.pushdeer.com"), "/message/push"),
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
				body: "pushkey=" + enc(pushKey) + "&text=" + enc(message.title) + "&desp=" + enc(joinedText(message)) + "&type=text",
				check: (status, json) => checkCode(status, json, "code", 0)
			};
		}
		case "qmsg": {
			const key = need(channel, "key", "Qmsg key");
			let body = "msg=" + enc(joinedText(message));
			if (f("qq") !== "") body += "&qq=" + enc(f("qq"));
			return {
				url: "https://qmsg.zendee.cn/send/" + enc(key),
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
				body,
				check: (status, json) => checkCode(status, json, "code", 0)
			};
		}
		case "meow": {
			const nickname = need(channel, "nickname", "nickname");
			return {
				url: withPath(serverUrl(f("server"), "https://api.chuckfang.com"), "/" + enc(nickname)),
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify({
					title: message.title,
					msg: joinedText(message)
				}),
				check: statusOk
			};
		}
		case "kook": {
			const token = need(channel, "token", "bot token");
			const targetId = need(channel, "targetId", "target id");
			return {
				url: "https://www.kookapp.cn/api/v3/message/create",
				method: "POST",
				headers: {
					"content-type": "application/json; charset=utf-8",
					Authorization: "Bot " + token
				},
				body: JSON.stringify({
					target_id: targetId,
					content: text
				}),
				check: (status, json) => checkCode(status, json, "code", 0)
			};
		}
		case "onebot": {
			const server = serverUrl(need(channel, "server", "server"), "");
			const messageType = f("messageType") === "group" ? "group" : "private";
			const target = need(channel, "target", "target id");
			const numeric = Number(target);
			const idValue = Number.isFinite(numeric) ? numeric : target;
			const payload = {
				message_type: messageType,
				message: text,
				auto_escape: true
			};
			payload[messageType === "group" ? "group_id" : "user_id"] = idValue;
			return {
				url: withPath(server, "/send_msg"),
				method: "POST",
				headers: { "content-type": "application/json; charset=utf-8" },
				body: JSON.stringify(payload),
				check: (status, json) => checkCode(status, json, "retcode", 0)
			};
		}
		case "matrix": {
			const server = serverUrl(need(channel, "server", "server"), "");
			const roomId = need(channel, "roomId", "room id");
			const token = need(channel, "token", "access token");
			const txnId = "dsh" + String(now) + String(Math.floor(Math.random() * 1e6));
			return {
				url: withPath(server, "/_matrix/client/v3/rooms/" + enc(roomId) + "/send/m.room.message/" + txnId),
				method: "PUT",
				headers: {
					"content-type": "application/json; charset=utf-8",
					Authorization: "Bearer " + token
				},
				body: JSON.stringify({
					msgtype: "m.text",
					body: text
				}),
				check: statusOk
			};
		}
		case "pushover": {
			const token = need(channel, "token", "application token");
			const user = need(channel, "user", "user key");
			return {
				url: "https://api.pushover.net/1/messages.json",
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
				body: "token=" + enc(token) + "&user=" + enc(user) + "&title=" + enc(message.title) + "&message=" + enc(joinedText(message)),
				check: (status, json) => checkCode(status, json, "status", 1)
			};
		}
		case "smtp": throw new ChannelBuildError("smtp is delivered without an HTTP call");
	}
}
/** Accept any 2xx as success. */
function statusOk(status) {
	return status >= 200 && status < 300 ? { ok: true } : {
		ok: false,
		error: "HTTP " + String(status)
	};
}
/** Read a numeric field off a parsed JSON object (undefined when absent). */
function readCode(json, key) {
	if (json === null || typeof json !== "object") return void 0;
	const value = json[key];
	return typeof value === "number" ? value : void 0;
}
/** Read any field off a parsed JSON object. */
function readField(json, key) {
	return json !== null && typeof json === "object" ? json[key] : void 0;
}
/** A telegram-style `description` string. */
function readDescription(json) {
	const value = readField(json, "description");
	return typeof value === "string" ? value : "telegram refused the message";
}
/** Success when the JSON `key` equals `expected`. */
function checkCode(status, json, key, expected) {
	const code = readCode(json, key);
	if (code === void 0) return statusOk(status);
	if (code === expected) return { ok: true };
	const msg = readField(json, "message") ?? readField(json, "msg") ?? readField(json, "errmsg");
	return {
		ok: false,
		error: key + "=" + String(code) + (typeof msg === "string" ? " (" + msg + ")" : "")
	};
}
/**
* Reject a mailbox value that could inject an SMTP command or an RFC822 header,
* and split its RFC822 header representation from its SMTP envelope address.
*
* `from` and `to` are interpolated into three places that must stay one line
* each: the RFC822 `From:` / `To:` headers, the SMTP `MAIL FROM:<...>` command,
* and every `RCPT TO:<...>` command. A CR or LF lets a malicious configuration
* forge an extra SMTP command (e.g. `\r\nRCPT TO:<victim>`) or an extra header
* (e.g. `\r\nBcc: <victim>`). NUL and other C0 controls are rejected for the
* same reason, plus the address must look like an actual mailbox so an angle
* bracket or a stray space cannot break out of `<...>`.
*
* A display-name mailbox (`DSH <dsh@example.com>`) keeps its display form in
* the RFC822 header but only the bare address rides the SMTP envelope — the
* command must never contain the display name. A display name is preserved
* verbatim (UTF-8 included); only the address part is validated as a mailbox.
* @param value - the address to validate.
* @returns the header form and the envelope address.
* @throws {ChannelBuildError} when the value is not a single safe mailbox.
*/
function safeMailbox(value) {
	const mailbox = value.trim();
	if (mailbox === "") throw new ChannelBuildError("empty mailbox");
	if (/[\r\n\0-\x1f\x7f]/.test(mailbox)) throw new ChannelBuildError("mailbox contains a control character or line break");
	const angle = /^([^<>]*)<([^<>]+)>$/.exec(mailbox);
	const core = angle === null ? mailbox : angle[2] ?? "";
	if (core === "" || core.includes("<") || core.includes(">")) throw new ChannelBuildError("mailbox has a malformed address part");
	const firstAt = core.indexOf("@");
	const lastAt = core.lastIndexOf("@");
	if (firstAt !== lastAt) throw new ChannelBuildError("mailbox address part has multiple @ symbols");
	if (lastAt <= 0 || lastAt >= core.length - 1) throw new ChannelBuildError("mailbox is not an email address");
	if (/[\s,;]/.test(core)) throw new ChannelBuildError("mailbox address part contains whitespace or a separator");
	if (angle !== null && /["\\\r\n]/.test(angle[1] ?? "")) throw new ChannelBuildError("mailbox display name is malformed");
	const display = (angle?.[1] ?? "").trimEnd();
	return {
		header: display === "" ? core : display + " <" + core + ">",
		envelope: core
	};
}
/** Split a recipient list into validated individual mailboxes. */
function safeRecipients(value) {
	const parts = value.split(/[,;]/).map((part) => part.trim());
	if (parts.length === 0 || parts.some((part) => part === "")) throw new ChannelBuildError("no recipient");
	return parts.map(safeMailbox);
}
/** base64 one UTF-8 string, wrapped at 76 chars for the body. */
function wrapBase64(text) {
	return Buffer.from(text, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
}
/**
* Build the SMTP connection plan and the raw RFC822 message.
* @param channel - the configured smtp channel.
* @param message - the message to send.
* @returns everything {@link defaultSmtpDeliver} needs.
* @throws {ChannelBuildError} when the config is unusable.
*/
function buildSmtpPlan(channel, message) {
	const f = (key) => fieldValue(channel, key);
	const host = need(channel, "host", "smtp host");
	const port = Number(need(channel, "port", "smtp port"));
	if (!Number.isFinite(port) || port < 1 || port > 65535) throw new ChannelBuildError("bad smtp port");
	const secure = f("secure") === "starttls" ? "starttls" : f("secure") === "none" ? "none" : "ssl";
	const from = safeMailbox(need(channel, "from", "from address"));
	const to = safeRecipients(need(channel, "to", "to address"));
	const user = f("user");
	const pass = f("pass");
	const headers = [
		"From: " + from.header,
		"To: " + to.map((entry) => entry.header).join(", "),
		"Subject: =?UTF-8?B?" + Buffer.from(message.title, "utf8").toString("base64") + "?=",
		"Date: " + new Date(message.timestamp).toUTCString(),
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: base64"
	];
	const body = wrapBase64(joinedText(message));
	const data = headers.join("\r\n") + "\r\n\r\n" + body + "\r\n";
	return {
		host,
		port,
		secure,
		user,
		pass,
		from: from.header,
		fromEnvelope: from.envelope,
		to: to.map((entry) => entry.envelope),
		data
	};
}
/**
* A line-oriented SMTP session whose socket can be upgraded to TLS mid-talk.
*
* STARTTLS (port 587) and implicit TLS (port 465) differ only in when the
* socket becomes encrypted: 465 starts encrypted, 587 starts plain then the
* STARTTLS command upgrades the *same* connection. This class owns the reply
* buffer so the upgrade can swap the socket without losing a queued reply.
*/
var SmtpSession = class {
	socket;
	buffer = "";
	replies = [];
	waiter = null;
	failure = null;
	closed = false;
	constructor(socket) {
		this.socket = socket;
		this.attach(socket);
	}
	attach(socket) {
		socket.on("data", this.onData);
		socket.on("error", this.onError);
		socket.on("close", this.onClose);
	}
	detach(socket) {
		socket.removeListener("data", this.onData);
		socket.removeListener("error", this.onError);
		socket.removeListener("close", this.onClose);
	}
	onData = (chunk) => {
		this.buffer += chunk.toString("utf8");
		let index = this.buffer.indexOf("\n");
		while (index >= 0) {
			const line = this.buffer.slice(0, index + 1);
			this.buffer = this.buffer.slice(index + 1);
			if (/^\d{3} /.test(line) || /^\d{3}\r?\n$/.test(line)) this.pushReply(line.replace(/\r?\n$/, ""));
			index = this.buffer.indexOf("\n");
		}
	};
	pushReply(reply) {
		if (this.waiter !== null) {
			const waiter = this.waiter;
			this.waiter = null;
			waiter.resolve(reply);
		} else this.replies.push(reply);
	}
	onError = (error) => {
		this.fail(error);
	};
	onClose = () => {
		this.closed = true;
		this.fail(/* @__PURE__ */ new Error("connection closed by server"));
	};
	fail(error) {
		if (this.failure !== null) return;
		this.failure = error;
		if (this.waiter !== null) {
			const waiter = this.waiter;
			this.waiter = null;
			waiter.reject(error);
		}
	}
	readReply() {
		if (this.failure !== null) return Promise.reject(this.failure);
		const queued = this.replies.shift();
		if (queued !== void 0) return Promise.resolve(queued);
		return new Promise((resolve, reject) => {
			this.waiter = {
				resolve,
				reject
			};
		});
	}
	write(line) {
		this.socket.write(line + "\r\n");
	}
	async command(line, expect) {
		this.write(line);
		const reply = await this.readReply();
		if (!reply.startsWith(expect)) throw new Error("smtp: expected " + expect + ", got " + reply);
	}
	/**
	* Upgrade the plain connection to TLS (the STARTTLS handshake).
	*
	* On any failure the *new* secure socket is destroyed and the plain one is
	* closed too, so neither half of the connection survives detached and the
	* caller's timeout cannot leave an orphaned socket holding the server open.
	* A close during the handshake (the cancellation path) also rejects, so the
	* awaiting caller never hangs on a destroyed socket that emits no error.
	* @param host - the SMTP host (used as the TLS servername).
	* @param tlsFactory - the socket factory for the secure socket (default
	* `node:tls`); a test injects a socket that stalls or fails the handshake.
	*/
	async upgradeTls(host, tlsFactory) {
		const plain = this.socket;
		this.detach(plain);
		const secure = (tlsFactory ?? ((opts) => connect$1(opts)))({
			socket: plain,
			host,
			servername: host
		});
		this.socket = secure;
		try {
			await new Promise((resolve, reject) => {
				secure.once("secureConnect", () => resolve());
				secure.once("error", (error) => reject(error));
				secure.once("close", () => reject(/* @__PURE__ */ new Error("smtp: TLS handshake aborted")));
			});
		} catch (error) {
			secure.destroy();
			plain.destroy();
			throw error;
		}
		this.attach(secure);
	}
	end() {
		this.socket.end();
	}
	/**
	* Tear the connection down hard (the timeout path). Destroys the socket so the
	* underlying handle closes even while the server is mid-reply, and rejects any
	* waiter so the awaiting command returns immediately.
	*/
	destroy() {
		if (this.closed) return;
		this.closed = true;
		this.socket.destroy();
		this.fail(/* @__PURE__ */ new Error("smtp: cancelled by timeout"));
	}
};
/** Connect and deliver one SMTP message. */
async function deliverSmtp(plan, onCancel, socketFactory, tlsFactory) {
	const socket = socketFactory !== void 0 ? socketFactory(plan) : plan.secure === "ssl" ? connect$1({
		host: plan.host,
		port: plan.port
	}) : connect({
		host: plan.host,
		port: plan.port
	});
	let session = null;
	let settled = false;
	onCancel?.(() => {
		if (session !== null) session.destroy();
		else socket.destroy();
	});
	try {
		await new Promise((resolve, reject) => {
			socket.once(plan.secure === "ssl" ? "secureConnect" : "connect", () => {
				if (socket.destroyed) {
					reject(/* @__PURE__ */ new Error("smtp: cancelled"));
					return;
				}
				settled = true;
				resolve();
			});
			socket.once("error", (error) => reject(error));
			socket.once("close", () => {
				if (!settled) reject(/* @__PURE__ */ new Error("smtp: cancelled by timeout"));
			});
		});
		session = new SmtpSession(socket);
		const greeting = await session.readReply();
		if (!greeting.startsWith("220")) throw new Error("smtp: bad greeting " + greeting);
		await session.command("EHLO dsh-notify-desktop", "250");
		if (plan.secure === "starttls") {
			await session.command("STARTTLS", "220");
			await session.upgradeTls(plan.host, tlsFactory);
			await session.command("EHLO dsh-notify-desktop", "250");
		}
		if (plan.user !== "") {
			await session.command("AUTH LOGIN", "334");
			await session.command(Buffer.from(plan.user, "utf8").toString("base64"), "334");
			await session.command(Buffer.from(plan.pass, "utf8").toString("base64"), "235");
		}
		await session.command("MAIL FROM:<" + plan.fromEnvelope + ">", "250");
		for (const recipient of plan.to) await session.command("RCPT TO:<" + recipient + ">", "250");
		await session.command("DATA", "354");
		session.write(plan.data.replace(/\r\n\./g, "\r\n..") + ".");
		const done = await session.readReply();
		if (!done.startsWith("250")) throw new Error("smtp: DATA refused " + done);
		session.write("QUIT");
	} finally {
		session?.end();
	}
}
/** The default SMTP delivery (overridable by `options.smtpDeliver`). */
async function defaultSmtpDeliver(channel, message, onCancel, socketFactory, tlsFactory) {
	await deliverSmtp(buildSmtpPlan(channel, message), onCancel, socketFactory, tlsFactory);
}
/** Parse a response body as JSON (null when it is not JSON). */
async function readJson(response, signal) {
	try {
		const text = await response.text();
		if (signal?.aborted === true) throw new Error("aborted");
		if (text.trim() === "") return null;
		return JSON.parse(text);
	} catch {
		return null;
	}
}
/** Race a promise against a timeout, tearing the operation down on expiry. */
function withTimeout(promise, ms, cancel) {
	let timer;
	return new Promise((resolve, reject) => {
		timer = setTimeout(() => {
			cancel?.();
			reject(/* @__PURE__ */ new Error("timeout after " + String(ms) + "ms"));
		}, ms);
		promise.then((value) => {
			clearTimeout(timer);
			resolve(value);
		}, (error) => {
			clearTimeout(timer);
			reject(error instanceof Error ? error : new Error(String(error)));
		});
	});
}
/** The label a receipt carries (the user label, or the bare type). */
function receiptLabel(channel) {
	return channel.label !== "" ? channel.label : channelTypeKey(channel.type);
}
/**
* Deliver one message to one channel, never throwing.
* @param channel - the channel to use.
* @param message - the message to deliver.
* @param options - fetch/timeout/clock/smtp seams.
* @returns the per-channel receipt.
*/
async function sendToChannel(channel, message, options = {}) {
	const id = channel.id;
	const type = channel.type;
	const label = receiptLabel(channel);
	const timeoutMs = options.timeoutMs ?? 15e3;
	try {
		const effective = effectiveMessage(channel, message);
		if (channel.type === "smtp") {
			const deliver = options.smtpDeliver ?? defaultSmtpDeliver;
			let cancel;
			await withTimeout(deliver(channel, effective, (hook) => {
				cancel = hook;
			}, options.smtpSocketFactory, options.tlsSocketFactory), timeoutMs, () => cancel?.());
			return {
				id,
				type,
				label,
				ok: true
			};
		}
		const call = buildHttpCall(channel, effective, options.now ?? Date.now());
		const controller = new AbortController();
		const init = {
			method: call.method,
			headers: { ...call.headers }
		};
		if (call.body !== void 0) init.body = call.body;
		const doFetch = options.fetchWithSignal ?? ((url, fetchInit) => {
			if (options.fetchImpl !== void 0) return options.fetchImpl(url, {
				method: fetchInit.method,
				headers: fetchInit.headers,
				...fetchInit.body === void 0 ? {} : { body: fetchInit.body }
			});
			const fetchImpl = globalThis.fetch;
			if (fetchImpl === void 0) throw new Error("no fetch available");
			return fetchImpl(url, fetchInit);
		});
		const verdict = await withTimeout((async () => {
			const response = await doFetch(call.url, {
				...init,
				signal: controller.signal
			});
			const json = call.check === void 0 ? void 0 : await readJson(response, controller.signal);
			const checked = call.check === void 0 ? statusOk(response.status) : call.check(response.status, json);
			return {
				ok: checked.ok,
				status: response.status,
				...checked.error === void 0 ? {} : { error: checked.error }
			};
		})(), timeoutMs, () => controller.abort());
		return {
			id,
			type,
			label,
			ok: verdict.ok,
			status: verdict.status,
			...verdict.error === void 0 ? {} : { error: verdict.error }
		};
	} catch (error) {
		return {
			id,
			type,
			label,
			ok: false,
			error: safeSendError(error)
		};
	}
}
/**
* Deliver one message to every channel, concurrently, isolating failures.
* @param channels - the channels to use (disabled ones are skipped).
* @param message - the message to deliver.
* @param options - fetch/timeout/clock/smtp seams.
* @returns one receipt per enabled channel.
*/
async function dispatchChannels(channels, message, options = {}) {
	const enabled = channels.filter((channel) => channel.enabled && (channel.scenarios.length === 0 || channel.scenarios.includes(message.scenario)));
	return Promise.all(enabled.map((channel) => sendToChannel(channel, message, options)));
}
/**
* Deliver the fixed test message to every enabled channel, bypassing the
* production scenario filter.
*
* "Test all enabled channels" must reach a channel that is configured only for
* `error` / `approval` / another specific scenario — the test message's
* `scenario: 'test'` is not an ordinary notification scenario, so routing it
* through {@link dispatchChannels} would skip such a channel. Test dispatch and
* production dispatch are intentionally separate semantics: production keeps
* its scenario whitelist, the test run selects on `enabled` alone.
* @param channels - the channel list.
* @param message - the fixed test message.
* @param options - fetch/timeout/clock/smtp seams.
* @returns one receipt per attempted channel.
*/
async function testAllChannels(channels, message, options = {}) {
	const enabled = channels.filter((channel) => channel.enabled);
	return Promise.all(enabled.map((channel) => sendToChannel(channel, message, options)));
}
//#endregion
//#region src/index.ts
/**
* dsh-notify-desktop host half.
*
* Two effects, both additive:
*  1. the `notify` session projection (the seam delivers it to every browser
*     client for every session — no harness change);
*  2. one tiny same-origin route the client calls when the user clicks a toast:
*     it re-focuses the DSH window through the app's own `dsh://open` protocol
*     handler (the renderer has no API to raise its own window).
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
/** Client report lines this process has received, oldest first. */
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
		child.on("error", (error) => {
			note("file picker failed: " + String(error));
		});
		child.on("close", () => {
			const path = picked.trim();
			note("file picker returned " + (path === "" ? "(cancelled)" : path));
			res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ path }));
		});
	} catch (error) {
		note("file picker threw: " + String(error));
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
			note("question observed " + record.kind + " session=" + record.sessionId.slice(0, 12));
		} else questionSeq -= 1;
	} catch (error) {
		note("question observe failed: " + String(error));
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
/** The folder holding transcoded wavs, one per source path. */
function soundCacheDir() {
	const root = process.env["LOCALAPPDATA"] ?? process.env["TEMP"] ?? ".";
	return join(root, "dsh-notify", "sounds");
}
/** Where transcoded wavs live: one per source path, reused on every later play. */
function wavCachePath(source) {
	const key = createHash("sha1").update(source).digest("hex").slice(0, 16);
	return join(soundCacheDir(), key + ".wav");
}
/** A sound file name must be a plain name: no separators, no traversal. */
const SAFE_SOUND_NAME = /^[^\\/:*?"<>|]+$/;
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
		names = readdirSync(dir);
	} catch {
		return [];
	}
	const items = [];
	for (const file of names) {
		if (!SAFE_SOUND_NAME.test(file)) continue;
		if (!CUSTOM_EXTENSIONS.some((extension) => file.toLowerCase().endsWith(extension))) continue;
		try {
			items.push({
				id: prefix + ":" + file,
				name: file.replace(/\.[^.]+$/, ""),
				file,
				bytes: statSync(join(dir, file)).size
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
	const lower = source.toLowerCase();
	if (!CUSTOM_EXTENSIONS.some((extension) => lower.endsWith(extension))) return { error: "unsupported format" };
	const extension = extname(source);
	const base = soundNameStem(basename(source, extension)) || "sound";
	const dir = customSoundDir();
	mkdirSync(dir, { recursive: true });
	let name = base + extension;
	for (let index = 2; existsSync(join(dir, name)); index += 1) name = base + " " + String(index) + extension;
	copyFileSync(source, join(dir, name));
	return { name };
}
/**
* Delete one imported custom sound.
* @param id - the 'custom:<file>' id.
* @returns true when the file is gone afterwards.
*/
function deleteSound(id) {
	if (typeof id !== "string" || !id.startsWith("custom:")) return false;
	const file = id.slice(7);
	if (!SAFE_SOUND_NAME.test(file)) return false;
	try {
		rmSync(join(customSoundDir(), file), { force: true });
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
	if (!SAFE_SOUND_NAME.test(file)) return { problem: "unknown sound" };
	const directory = customSoundDir();
	const source = join(directory, file);
	if (!existsSync(source)) return { problem: "missing" };
	if (typeof raw !== "string") return { problem: "bad name" };
	const extension = extname(file);
	const base = soundNameStem(raw.toLowerCase().endsWith(extension.toLowerCase()) ? raw.slice(0, -extension.length) : raw);
	if (base === "") return { problem: "bad name" };
	let name = base + extension;
	if (name !== file) for (let index = 2; existsSync(join(directory, name)); index += 1) name = base + " " + String(index) + extension;
	if (name === file) return { name: file };
	try {
		renameSync(source, join(directory, name));
	} catch {
		return { problem: "rename failed" };
	}
	return { name };
}
/**
* The hard cap on one request body (bytes of UTF-8 text).
*
* The push route's message and the channel save route's channel record are both
* small by design; 256 KiB is far beyond any legitimate use while still small
* enough that a hostile or buggy caller cannot make the host buffer an
* unbounded body. The limit is enforced while streaming, not by trusting
* `Content-Length`.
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
		note("import sound: " + ("name" in result ? result.name : result.error));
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
		note("delete sound: " + parsed.value.id + " -> " + String(ok));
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
		note("rename sound: " + parsed.value.id + " -> " + parsed.value.name + " = " + String(ok));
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
/**
* Answer the sound-cache route: GET reports what the cache costs, POST empties
* it. These files are the plugin's own transcoding output, rebuildable on the
* next play of the same file.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleSoundCache(req, res) {
	const directory = soundCacheDir();
	let files = [];
	try {
		files = readdirSync(directory).filter((name) => name.endsWith(".wav"));
	} catch {}
	let bytes = 0;
	for (const name of files) try {
		bytes += statSync(join(directory, name)).size;
	} catch {}
	if (req.method === "GET") {
		res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({
			files: files.length,
			bytes
		}));
		return;
	}
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	let partials = [];
	try {
		partials = readdirSync(directory).filter((name) => name.endsWith(".wav.part"));
	} catch {}
	let removed = 0;
	for (const name of [...files, ...partials]) try {
		rmSync(join(directory, name), { force: true });
		removed += 1;
	} catch {}
	note("sound cache cleared: " + String(removed) + " file(s), " + String(bytes) + " bytes");
	res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
	res.end(JSON.stringify({
		removed,
		bytes
	}));
}
/** The app-data root every persisted file lives under (`%LOCALAPPDATA%`). */
function appDataRoot() {
	return process.env["LOCALAPPDATA"] ?? process.env["TEMP"] ?? ".";
}
/** The fixed message the "test channel" button pushes. */
function testPushMessage() {
	return {
		title: "DSH 外部推送测试",
		body: "看到这条说明这个外部推送渠道配置正常。",
		level: "info",
		scenario: "test",
		source: "",
		timestamp: Date.now(),
		vars: {
			"工作区": "示例工作区",
			"状态": "测试",
			"内容": "这是一条测试通知",
			"分钟": ""
		}
	};
}
/**
* Coerce a parsed JSON body into a PushMessage, or null when it is not a usable
* message.
*
* The push route must not deliver a notification for a structurally invalid
* request: a malformed body previously degraded to an empty title/body that
* still dispatched to every channel. Field types are checked strictly and field
* lengths are bounded to what a toast could plausibly carry.
* @param parsed - the parsed request body.
* @returns the message, or null when the body is invalid.
*/
function pushMessageOf(parsed) {
	if (!isObject(parsed)) return null;
	const title = typeof parsed["title"] === "string" ? parsed["title"] : "";
	const body = typeof parsed["body"] === "string" ? parsed["body"] : "";
	if (title === "" && body === "") return null;
	const bounded = (value, limit) => value.slice(0, limit);
	const level = parsed["level"] === "error" ? "error" : parsed["level"] === "warning" ? "warning" : "info";
	const rawVars = parsed["vars"];
	const vars = {};
	if (isObject(rawVars)) {
		for (const [key, value] of Object.entries(rawVars)) if (typeof value === "string" && vars[key] === void 0) vars[key] = bounded(value, 1024);
	}
	const scenario = typeof parsed["scenario"] === "string" ? parsed["scenario"] : "";
	const source = typeof parsed["source"] === "string" ? parsed["source"] : "";
	const timestamp = typeof parsed["timestamp"] === "number" && Number.isFinite(parsed["timestamp"]) ? parsed["timestamp"] : Date.now();
	return {
		title: bounded(title, 2048),
		body: bounded(body, 4096),
		level,
		scenario: bounded(scenario, 64),
		source: bounded(source, 2048),
		timestamp,
		vars
	};
}
/**
* The external-push channel route: GET lists every channel, POST saves or
* deletes one and answers with the whole list.
*
* Secret fields never reach the renderer: the response carries each channel's
* public view (secrets replaced by a `secretConfigured` marker), so a page
* script cannot read a stored token out of the DOM or state. The host keeps the
* real values in `channels.json` and re-applies them when an edit leaves a
* secret field blank.
* @param req - the raw request.
* @param res - the raw response.
*/
function handleChannels(req, res) {
	const root = appDataRoot();
	if (req.method === "GET") {
		res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify({ channels: readChannels(root).map(publicChannel) }));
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
			const result = deleteChannel(root, parsed.value.id);
			note("delete channel: " + String(parsed.value.id) + " -> " + String(result.ok));
			res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify(result.ok ? {
				ok: true,
				channels: result.channels.map(publicChannel)
			} : {
				ok: false,
				problem: result.problem
			}));
			return;
		}
		const channelData = parsed.value.clearKeys === void 0 || !isObject(parsed.value.channel) ? parsed.value.channel : {
			...parsed.value.channel,
			clearKeys: parsed.value.clearKeys
		};
		const result = saveChannel(root, channelData);
		note("save channel: " + (result.ok ? result.channel.id : result.problem));
		res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
		res.end(JSON.stringify(result.ok ? {
			ok: true,
			channels: result.channels.map(publicChannel),
			channel: publicChannel(result.channel)
		} : {
			ok: false,
			problem: result.problem,
			...result.missing === void 0 ? {} : { missing: result.missing }
		}));
	});
}
/**
* The push route: deliver one notification to every enabled channel.
* @param req - the raw request (JSON body: { title, body, level, scenario, source, timestamp }).
* @param res - the raw response ({ receipts }).
*/
function handlePush(req, res) {
	if (req.method !== "POST" || req.headers["x-dsh-notify"] === void 0) {
		res.writeHead(405);
		res.end();
		return;
	}
	readBody(req, (outcome) => {
		const parsed = parseJsonBody(outcome, res);
		if (!parsed.ok) return;
		const message = pushMessageOf(parsed.value);
		if (message === null) {
			res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({
				ok: false,
				problem: "invalid-message",
				receipts: []
			}));
			return;
		}
		dispatchChannels(readChannels(appDataRoot()), message).then((receipts) => {
			note("push: " + String(receipts.filter((entry) => entry.ok).length) + "/" + String(receipts.length) + " ok");
			res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ receipts }));
		}, (error) => {
			note("push failed: " + String(error));
			res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ receipts: [] }));
		});
	});
}
/**
* The test route: deliver a fixed message to one channel (by id) or all enabled.
* @param req - the raw request (JSON body: { id? }).
* @param res - the raw response ({ receipts }).
*/
function handleTestPush(req, res) {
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
				problem: "invalid-body",
				receipts: []
			}));
			return;
		}
		if (parsed.value.id !== void 0 && typeof parsed.value.id !== "string") {
			res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({
				ok: false,
				problem: "invalid-body",
				receipts: []
			}));
			return;
		}
		const id = typeof parsed.value.id === "string" ? parsed.value.id : "";
		const message = testPushMessage();
		const channels = readChannels(appDataRoot());
		(id === "" ? testAllChannels(channels, message) : (() => {
			const target = channels.find((channel) => channel.id === id);
			return target === void 0 ? Promise.resolve([]) : Promise.all([sendToChannel(target, message)]);
		})()).then((receipts) => {
			note("test push: " + String(receipts.filter((entry) => entry.ok).length) + "/" + String(receipts.length) + " ok");
			res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ receipts }));
		}, () => {
			res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
			res.end(JSON.stringify({ receipts: [] }));
		});
	});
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
			note("delete text: " + String(parsed.value.scenario) + " " + String(parsed.value.id) + " -> " + String(result.ok));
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
		note("save text: " + String(parsed.value.scenario) + " -> " + (result.ok ? result.template.id : result.problem));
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
		const file = sound.slice(author ? 7 : 7);
		if (!SAFE_SOUND_NAME.test(file)) return {
			event: DEFAULT_EVENT,
			wav: void 0
		};
		const path = join(author ? authorSoundDir() : customSoundDir(), file);
		if (!existsSync(path)) {
			note("sound missing: " + sound);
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
			note("custom sound missing: " + file);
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
/** The Windows PowerShell 5.1 host this machine has (pwsh may be absent). */
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
/** The registry query tool, fixed the same way {@link POWERSHELL} is. */
const REG_EXE = "C:\\Windows\\System32\\reg.exe";
/** Escape one string for the toast XML. */
function xmlEscape(text) {
	return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;").replaceAll("'", "&apos;");
}
/**
* The identity half of the child script: pick the first candidate the OS
* actually knows.
*
* `CreateToastNotifier` answers for any string, but only a registered identity
* reports a `Setting` value; an unregistered one reports null. The candidates
* arrive newest-first through the environment (never in the command text), and
* the winner is printed so the host can put it in the diagnostics ring. When
* none is registered the last candidate (the legacy identity) is used anyway:
* failing explicitly buys nothing here, and the sound still plays.
*/
const AUMID_RESOLVE_LINES = [
	"$rawIds = [string]$env:DSH_NOTIFY_AUMIDS",
	"$candidates = @($rawIds -split \";\" | Where-Object { $_ -ne \"\" })",
	"$aumid = $null",
	"foreach ($candidate in $candidates) {",
	"  try {",
	"    $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($candidate)",
	"    if ($null -ne $notifier -and $null -ne $notifier.Setting) { $aumid = $candidate; break }",
	"  } catch { }",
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
* @returns the complete toast XML.
*/
function buildToastXml(title, body, audio, sticky) {
	const head = sticky === void 0 ? "<toast activationType=\"protocol\" launch=\"dsh://open\">" : "<toast scenario=\"reminder\" activationType=\"protocol\" launch=\"dsh://open\">";
	const actions = sticky === void 0 ? "" : "<actions><action content=\"" + xmlEscape(sticky.dismissLabel.slice(0, 40)) + "\" activationType=\"system\" arguments=\"dismiss\"/></actions>";
	return head + "<visual><binding template=\"ToastGeneric\"><text>" + xmlEscape(title.slice(0, 120)) + "</text><text>" + xmlEscape(body.replaceAll(/\s+/g, " ").slice(0, 300)) + "</text></binding></visual>" + audio + actions + "</toast>";
}
/**
* Raise a Windows toast from the host process.
*
* The shell hands the click back through the app's own protocol handler
* (`dsh://open`), which restores and focuses the window — the same path the
* tray icon uses. The XML travels in an environment variable so no quoting
* ever reaches PowerShell's parser.
* @param title - toast headline.
* @param body - toast body (single line).
* @param sound - the sound id the client chose, or a legacy boolean.
*/
function showHostToast(title, body, sound, customFile, sticky) {
	const chosen = hostSoundOf(sound, customFile);
	const audio = chosen.event === "" ? "<audio silent=\"true\"/>" : "<audio src=\"" + chosen.event + "\"/>";
	const ffmpeg = chosen.wav === void 0 ? "" : findFfmpeg();
	const wavCache = chosen.wav === void 0 || chosen.wav.toLowerCase().endsWith(".wav") ? "" : wavCachePath(chosen.wav);
	const xml = buildToastXml(title, body, audio, sticky);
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
				DSH_NOTIFY_MEDIA: chosen.wav ?? "",
				DSH_NOTIFY_WAVCACHE: wavCache,
				DSH_NOTIFY_FFMPEG: ffmpeg,
				DSH_NOTIFY_AUMIDS: candidates.join(";")
			}
		});
		let output = "";
		let errors = "";
		child.stdout?.on("data", (chunk) => {
			output = (output + chunk.toString()).slice(-4096);
		});
		child.stderr?.on("data", (chunk) => {
			errors = (errors + chunk.toString()).slice(-2048);
		});
		child.stderr?.resume();
		child.on("close", (code, signal) => {
			note("host-toast aumid=" + (parseAumidLine(output) ?? "unknown") + " candidates=" + candidates.join("|"));
			if (signal === null && typeof code === "number" && code !== 0) note("host-toast failed exit=" + String(code) + " " + errors.replaceAll(/\s+/g, " ").trim().slice(0, 240));
		});
		child.on("error", (error) => {
			clientReports.push((/* @__PURE__ */ new Date()).toISOString().slice(11, 19) + " host-toast spawn failed: " + String(error));
			while (clientReports.length > 40) clientReports.shift();
		});
		if (chosen.wav !== void 0) trackSoundPlayer(child);
		child.unref();
	} catch (error) {
		clientReports.push((/* @__PURE__ */ new Date()).toISOString().slice(11, 19) + " host-toast threw: " + String(error));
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
			showHostToast(title, text, parsed.sound, parsed.file, sticky);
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
* @param chosen - the sound the host catalog resolved; a sound without a wav
* is a no-op here.
*/
function playHostSound(chosen) {
	if (chosen.wav === void 0) return;
	const ffmpeg = chosen.wav === void 0 ? "" : findFfmpeg();
	const wavCache = chosen.wav.toLowerCase().endsWith(".wav") ? "" : wavCachePath(chosen.wav);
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
				DSH_NOTIFY_MEDIA: chosen.wav ?? "",
				DSH_NOTIFY_WAVCACHE: wavCache,
				DSH_NOTIFY_FFMPEG: ffmpeg
			}
		});
		child.stdout?.resume();
		child.stderr?.resume();
		child.on("error", (error) => {
			note("sound spawn failed: " + String(error));
		});
		trackSoundPlayer(child);
		child.unref();
	} catch (error) {
		note("sound spawn threw: " + String(error));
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
		const chosen = hostSoundOf(sound);
		if (chosen.wav !== void 0) {
			playHostSound(chosen);
			res.writeHead(204);
			res.end();
			return;
		}
		if (chosen.event === "") {
			note("sound-only: silent, nothing to play");
			res.writeHead(204);
			res.end();
			return;
		}
		resolveEventWav(chosen.event).then((wav) => {
			if (wav === "") note("sound-only: event unresolved, staying silent: " + chosen.event);
			else playHostSound({
				event: "",
				wav
			});
			res.writeHead(204);
			res.end();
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
		if (body.length >= 2048) return;
		body += String(chunk);
		if (body.length > 2048) body = body.slice(0, 2048);
	});
	req.on("end", () => {
		const stamp = (/* @__PURE__ */ new Date()).toISOString().slice(11, 19);
		clientReports.push(stamp + " " + body.slice(0, 300));
		while (clientReports.length > 40) clientReports.shift();
		res.writeHead(204);
		res.end();
	});
}
/**
* Answer the diagnostics route: is the `notify` unit registered in the very
* registry the session controller reads, and what keys does that registry
* publish for the newest sessions?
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
			const row = { id: String(session.id) };
			try {
				row["notifyState"] = handle?.stateOf(session) === void 0 ? "absent" : "present";
			} catch (error) {
				row["notifyState"] = "error: " + String(error);
			}
			try {
				const keys = Object.keys(registry?.snapshot?.(session)?.values ?? {});
				row["snapshotKeys"] = keys;
				row["titleState"] = keys.includes("title") ? "present" : "absent";
			} catch (error) {
				row["snapshotKeys"] = "error: " + String(error);
			}
			rows.push(row);
		}
		report["sessions"] = rows;
		report["client"] = [...clientReports];
		report["media"] = {
			ffmpeg: findFfmpeg() === "" ? null : findFfmpeg(),
			soundPlayers: soundPlayers.size
		};
	} catch (error) {
		report["error"] = String(error);
	}
	res.writeHead(200, { "content-type": "application/json" });
	res.end(JSON.stringify(report));
}
/**
* Register the projection and the routes.
*
* Async on purpose: 0.2.2 returns an awaitable registration handle, and awaiting
* it is the documented replacement for the deprecated `stateOf(session, key)`
* read. The owning fiber still releases the registration on unload.
* @param ctx - host cordis context.
*/
async function apply(ctx) {
	const handle = await ctx.sessionProjections.register(notifyProjection());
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
			handler: handleSoundCache
		}), "dsh-notify-desktop: sound cache route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: TEXT_TEMPLATES_ROUTE,
			handler: handleTextTemplates
		}), "dsh-notify-desktop: text template route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: CHANNELS_ROUTE,
			handler: handleChannels
		}), "dsh-notify-desktop: channels route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: PUSH_ROUTE,
			handler: handlePush
		}), "dsh-notify-desktop: push route");
		scoped.effect(() => scoped.webServer.register({
			kind: "exact",
			path: TEST_PUSH_ROUTE,
			handler: handleTestPush
		}), "dsh-notify-desktop: test push route");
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
export { AUMID_RESOLVE_LINES, DEBUG_ROUTE, FOCUS_HEADER, FOCUS_ROUTE, MAX_BODY_BYTES, MEDIA_SCRIPT_LINES, TOAST_SCRIPT_LINES, apply, buildToastXml, focusDesktopWindow, inject, name, parseJsonBody, pushMessageOf, renameSound };

//# sourceMappingURL=index.js.map