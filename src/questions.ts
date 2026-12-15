/**
 * Host-side question observation.
 *
 * The host fires the `user-questions/request` waterfall for every question —
 * tool-call questions and service-level asks such as the plan review alike —
 * so a global listener here is the only seam that sees all of them. Detection
 * lives here; every notification decision stays in the client half, which owns
 * the focus state, the settings and the reminder bookkeeping.
 *
 * Classification follows the complete `AskUserQuestionRequestEvent` contract,
 * not just `questions[0]`: the request carries a presentation `intent` per item
 * (`plan-review` / `approval`), and both must map to their own `PendingKind`.
 */
import type { AskUserQuestionItem, AskUserQuestionRequestEvent } from '@deepseek-ai/dsh-user-questions/types'
import type { PendingKind } from './types.ts'

/** One question as the host observed it, ready for the client to poll. */
export interface QuestionRecord {
  /** Monotonic sequence, so a poller can tell new records from old ones. */
  readonly seq: number
  /** Tool call id, or a host request id scoped by sequence for repeatable service questions. */
  readonly key: string
  /** The session the question belongs to ('' when the ask named no agent). */
  readonly sessionId: string
  /** Which scenario switch governs it. */
  readonly kind: PendingKind
  /** The one-line summary the toast shows. */
  readonly summary: string
  /** When the ask started (host clock, ms). */
  readonly at: number
  /** False once the ask settled (answered, aborted or timed out). */
  open: boolean
}

/** DSH can send a permission decision through the question service. */
export function questionKind(intent: unknown): PendingKind {
  return intent === 'approval' || intent === 'plan-review' ? intent : 'question'
}

/** A one-line string, bounded to a toast-sized length. */
function text(value: unknown, limit = 200): string {
  if (typeof value !== 'string') return ''
  return value.length > limit ? value.slice(0, limit - 1) + '…' : value
}

/** The presentation intent kind of one item, when present. */
function intentKind(item: AskUserQuestionItem | undefined): string {
  return item?.intent?.kind ?? ''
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
function classify(items: readonly AskUserQuestionItem[]): PendingKind {
  let planReview = false
  for (const item of items) {
    const kind = intentKind(item)
    if (kind === 'approval') return 'approval'
    if (kind === 'plan-review') planReview = true
  }
  return planReview ? 'plan-review' : 'question'
}

/** The item the summary should be built from (the primary intent item). */
function primaryItem(items: readonly AskUserQuestionItem[]): AskUserQuestionItem | undefined {
  // The plan-review / approval item wins over a leading ordinary question; the
  // first item is the fallback when the batch is ordinary.
  for (const item of items) {
    if (item.intent !== undefined) return item
  }
  return items[0]
}

/**
 * One-line summary for the toast.
 * @param items - the full question list.
 * @param primary - the summary source item.
 */
function summarize(items: readonly AskUserQuestionItem[], primary: AskUserQuestionItem | undefined): string {
  const base = text(primary?.header) || text(primary?.question) || text(primary?.id) || '提问'
  // A batch of more than one ordinary question is one notification record, but
  // the summary must say the request carries several questions without dumping
  // the whole list into the toast. A plan-review / approval batch keeps its
  // primary item's own summary — the intent item's text is the useful line.
  const hasIntentItem = items.some(item => item.intent !== undefined)
  return items.length > 1 && !hasIntentItem ? base + `（共 ${items.length} 个问题）` : base
}

/**
 * A stable dedupe key for requests without a `wait.callId`.
 *
 * The question ids are stable per request, so keying on them distinguishes two
 * requests that happen to carry the same summary text.
 */
function questionKey(items: readonly AskUserQuestionItem[], seq: number): string {
  // Services reuse ids such as "plan-review" across unrelated asks. The host
  // sequence makes each observation unique so a newer request never inherits
  // (or is cancelled by) an older closed record with the same id.
  const ids = items.map(item => text(item.id, 60)).filter(id => id !== '')
  const tail = ids.length === 0 ? text(items[0]?.question, 80) : ids.join('|').slice(0, 160)
  return 'q:' + seq + ':' + tail
}

/**
 * Describe one forwarded ask.
 * @param input - the request the waterfall handed over.
 * @param seq - the sequence number to stamp on the record.
 * @param at - the observation time.
 * @returns the record, or undefined when the request carries no question.
 */
export function questionRecordOf(input: unknown, seq: number, at: number): QuestionRecord | undefined {
  const request = input as AskUserQuestionRequestEvent | undefined
  const list = request?.questions
  if (!Array.isArray(list) || list.length === 0) return undefined
  // One waterfall request is one notification record, whatever the batch size.
  const items = list.filter((item): item is AskUserQuestionItem => item !== null && typeof item === 'object')
  if (items.length === 0) return undefined
  const kind = classify(items)
  const primary = primaryItem(items)
  const summary = summarize(items, primary)
  // Identity: the tool-call id when the request carries one, else a stable
  // question-derived key. `agent.id` is the session identity (the contract's
  // only documented session field).
  const callId = text(request?.wait?.callId, 120)
  const key = callId !== '' ? callId : questionKey(items, seq)
  // The live Agent exposes the session id as `id`; compatibility shapes include
  // `session` (string or `{ id }`) and `sessionId` from older/newer hosts.
  const agent = request?.agent as unknown as {
    readonly id?: unknown
    readonly session?: unknown
    readonly sessionId?: unknown
  } | undefined
  const session = agent?.session
  const sessionId = (typeof session === 'string'
    ? text(session, 120)
    : text((session as { readonly id?: unknown } | undefined)?.id, 120))
    || text(agent?.id, 120) || text(agent?.sessionId, 120)
  return { seq, key, sessionId, kind, summary, at, open: true }
}

/**
 * Keep a bounded, oldest-first window of question records.
 * @param records - the live list (mutated in place).
 * @param limit - how many records to keep.
 */
export function trimQuestions(records: QuestionRecord[], limit: number): void {
  while (records.length > limit) records.shift()
}
