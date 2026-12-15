import { describe, expect, it } from 'vitest'
import { questionRecordOf, trimQuestions, type QuestionRecord } from '../src/questions.ts'

/** A plan-review intent item. */
const planReview = (over: Partial<{ id: string; header: string; question: string }> = {}) => ({
  id: over.id ?? 'plan-review',
  header: over.header ?? 'Plan review',
  question: over.question ?? 'Approve this plan?',
  intent: { kind: 'plan-review' as const },
})

/** A CUA approval intent item (exactly one per request, per DSH). */
const approval = (over: Partial<{ id: string; question: string }> = {}) => ({
  id: over.id ?? 'perm',
  question: over.question ?? 'Allow this command?',
  intent: { kind: 'approval' as const },
})

/** An ordinary question item with no intent. */
const ordinary = (over: Partial<{ id: string; header: string; question: string }> = {}) => ({
  id: over.id ?? 'q1',
  header: over.header ?? '依赖安装许可',
  question: over.question ?? '安装这些依赖吗？',
})

describe('host question records', () => {
  it('describes a plan review with its agent id', () => {
    expect(questionRecordOf({
      questions: [planReview()],
      agent: { id: 'session-1' },
    }, 7, 1000)).toEqual({
      seq: 7,
      key: 'q:7:plan-review',
      sessionId: 'session-1',
      kind: 'plan-review',
      summary: 'Plan review',
      at: 1000,
      open: true,
    })
  })

  it('keys a tool-call question by its wait call id', () => {
    const record = questionRecordOf({
      questions: [ordinary()],
      wait: { callId: 'call-9' },
      agent: { id: 'session-2' },
    }, 3, 5)
    expect(record?.key).toBe('call-9')
    expect(record?.kind).toBe('question')
    expect(record?.summary).toBe('依赖安装许可')
  })

  it('falls back from header to question to id, and leaves the session empty', () => {
    expect(questionRecordOf({ questions: [{ id: 'only', question: '只有问题' }] }, 1, 1)?.summary).toBe('只有问题')
    expect(questionRecordOf({ questions: [{ id: 'only' }] }, 1, 1)?.summary).toBe('only')
    expect(questionRecordOf({ questions: [{ id: 'only' }] }, 1, 1)?.sessionId).toBe('')
  })

  it('ignores requests it cannot describe', () => {
    expect(questionRecordOf(undefined, 1, 1)).toBeUndefined()
    expect(questionRecordOf({}, 1, 1)).toBeUndefined()
    expect(questionRecordOf({ questions: [] }, 1, 1)).toBeUndefined()
    expect(questionRecordOf({ questions: ['nope'] }, 1, 1)).toBeUndefined()
    expect(questionRecordOf({ questions: [null] }, 1, 1)).toBeUndefined()
  })

  it('keeps the queue window bounded', () => {
    const records: QuestionRecord[] = []
    for (let at = 1; at <= 25; at++) {
      const record = questionRecordOf({ questions: [{ id: 'q' + String(at) }] }, at, at)
      if (record !== undefined) records.push(record)
    }
    trimQuestions(records, 20)
    expect(records).toHaveLength(20)
    expect(records[0]?.seq).toBe(6)
    expect(records.at(-1)?.seq).toBe(25)
  })
})

describe('questionRecordOf contract — complete AskUserQuestionRequestEvent', () => {
  it('classifies a generic question as question', () => {
    const record = questionRecordOf({ questions: [ordinary()] }, 1, 1)
    expect(record?.kind).toBe('question')
  })

  it('classifies a plan-review intent as plan-review', () => {
    const record = questionRecordOf({ questions: [ordinary(), planReview()] }, 2, 2)
    expect(record?.kind).toBe('plan-review')
  })

  it('classifies a CUA approval intent as approval', () => {
    const record = questionRecordOf({ questions: [approval()] }, 3, 3)
    expect(record?.kind).toBe('approval')
  })

  it('classifies an approval even when an ordinary question shares the batch', () => {
    const record = questionRecordOf({ questions: [ordinary(), approval()] }, 4, 4)
    expect(record?.kind).toBe('approval')
  })

  it('propagates agent.id as the session id', () => {
    const record = questionRecordOf({ questions: [ordinary()], agent: { id: 'sess-a' } }, 5, 5)
    expect(record?.sessionId).toBe('sess-a')
  })

  it('also accepts the session/sessionId compatibility shapes', () => {
    expect(questionRecordOf({ questions: [ordinary()], agent: { session: { id: 'sess-b' } } }, 5, 5)?.sessionId).toBe('sess-b')
    expect(questionRecordOf({ questions: [ordinary()], agent: { session: 'sess-c' } }, 5, 5)?.sessionId).toBe('sess-c')
    expect(questionRecordOf({ questions: [ordinary()], agent: { sessionId: 'sess-d' } }, 5, 5)?.sessionId).toBe('sess-d')
  })

  it('scopes a no-callId key by seq so reused question ids stay distinct', () => {
    const a = questionRecordOf({ questions: [ordinary({ id: 'q1' }), ordinary({ id: 'q2' })] }, 6, 6)
    const b = questionRecordOf({ questions: [ordinary({ id: 'q1' }), ordinary({ id: 'q2' })] }, 7, 7)
    expect(a?.key).toBe('q:6:q1|q2')
    expect(b?.key).toBe('q:7:q1|q2')
    expect(a?.key).not.toBe(b?.key)
  })

  it('distinguishes two requests that share summary text but differ in ids', () => {
    const a = questionRecordOf({ questions: [ordinary({ id: 'a1', question: 'same' })] }, 8, 8)
    const b = questionRecordOf({ questions: [ordinary({ id: 'b1', question: 'same' })] }, 9, 9)
    expect(a?.key).not.toBe(b?.key)
  })

  it('emits one record for a multi-question request, not one per question', () => {
    const record = questionRecordOf({ questions: [ordinary({ id: 'q1' }), ordinary({ id: 'q2' }), ordinary({ id: 'q3' })] }, 10, 10)
    expect(record).not.toBeUndefined()
    expect(record?.summary).toContain('共 3 个问题')
  })

  it('recognises a plan-review item that is not the first array item', () => {
    const record = questionRecordOf({ questions: [ordinary(), ordinary(), planReview({ id: 'pr-late' })] }, 11, 11)
    expect(record?.kind).toBe('plan-review')
    expect(record?.summary).toBe('Plan review')
  })

  it('uses the plan-review summary for a mixed ordinary/plan-review batch', () => {
    const record = questionRecordOf({ questions: [ordinary(), planReview({ question: 'Approve the plan?' })] }, 12, 12)
    expect(record?.kind).toBe('plan-review')
    expect(record?.summary).toBe('Plan review')
  })

  it('keeps an approval single-record and non-timed (no invented batching)', () => {
    const record = questionRecordOf({ questions: [approval()] }, 13, 13)
    expect(record?.kind).toBe('approval')
    expect(record?.key).toBe('q:13:perm')
  })
})
