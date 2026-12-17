/**
 * The pure rules behind inserting a placeholder into whichever field is active:
 * where the text lands, and when that placement deserves a confirm first.
 */
import { describe, expect, it } from 'vitest'
import { SCENARIO_IDS } from '../src/scenarios.ts'
import { insertPlaceholder, placeholderConcern } from '../src/client/placeholder.ts'

describe('placeholder placement warnings', () => {
  it('warns about {分钟} outside the overdue reminder, in either field', () => {
    for (const scenario of SCENARIO_IDS) {
      for (const field of ['title', 'body'] as const) {
        const expected = scenario === 'reminder' ? null : 'minutes-outside-reminder'
        expect(placeholderConcern(scenario, field, '{分钟}')).toBe(expected)
      }
    }
  })

  it('warns about {内容} in the title only', () => {
    for (const scenario of SCENARIO_IDS) {
      expect(placeholderConcern(scenario, 'title', '{内容}')).toBe('content-in-title')
      expect(placeholderConcern(scenario, 'body', '{内容}')).toBeNull()
    }
  })

  it('treats the remaining placeholders as suitable in both fields', () => {
    for (const scenario of SCENARIO_IDS) {
      for (const token of ['{类型}', '{会话}', '{工作区}', '{状态}']) {
        expect(placeholderConcern(scenario, 'title', token)).toBeNull()
        expect(placeholderConcern(scenario, 'body', token)).toBeNull()
      }
    }
  })
})

describe('inserting a placeholder at a selection', () => {
  it('inserts at a collapsed caret and reports where the caret belongs afterwards', () => {
    expect(insertPlaceholder('前缀 后缀', 3, 3, '{状态}', 120)).toEqual({
      value: '前缀 {状态}后缀',
      caret: 3 + '{状态}'.length,
    })
    expect(insertPlaceholder('', 0, 0, '{内容}', 300)).toEqual({ value: '{内容}', caret: 4 })
  })

  it('replaces the selected range', () => {
    expect(insertPlaceholder('A【旧】B', 1, 4, '{内容}', 300)).toEqual({
      value: 'A{内容}B',
      caret: 1 + '{内容}'.length,
    })
  })

  it('clamps stale offsets to the current value', () => {
    expect(insertPlaceholder('abc', 99, 99, '{会话}', 120)).toEqual({
      value: 'abc{会话}',
      caret: 'abc{会话}'.length,
    })
    expect(insertPlaceholder('abc', -5, -1, '{会话}', 120)?.value).toBe('{会话}abc')
    expect(insertPlaceholder('abc', 2, 0, '{会话}', 120)?.value).toBe('ab{会话}c')
  })

  it('refuses an insertion that would exceed the field limit', () => {
    expect(insertPlaceholder('abcd', 2, 2, '{状态}', 4)).toBeNull()
    expect(insertPlaceholder('ab', 2, 2, '{状态}', 6)).toEqual({ value: 'ab{状态}', caret: 6 })
  })
})
