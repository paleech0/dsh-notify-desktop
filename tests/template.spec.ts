import { describe, expect, it } from 'vitest'
import { DEFAULT_TITLE_TEMPLATE } from '../src/types.ts'
import {
  TITLE_OVERFLOW_SUFFIX,
  TITLE_WIDTH_BUDGET,
  composeDefaultTitle,
  displayWidth,
  fitField,
  renderBody,
  renderTitle,
} from '../src/client/template.ts'

/** The live values the tests render with. */
const parts = {
  session: 'pr 3',
  workspace: 'notification plugin',
  status: '任务完成',
  body: '通知重构完成，pnpm run check 全绿。',
}

const SUFFIX = TITLE_OVERFLOW_SUFFIX

describe('title width measurement and per-field truncation', () => {
  it('counts ASCII/Latin as 1 and CJK/full-width/emoji as 2', () => {
    expect(displayWidth('abc')).toBe(3)
    expect(displayWidth('子代理 · ')).toBe(9)
    expect(displayWidth('Subagent · ')).toBe(11)
    expect(displayWidth('a中，😀')).toBe(1 + 2 + 2 + 2)
    expect(displayWidth('e\u0301')).toBe(1)
  })

  it('fits fields unchanged when they are within budget', () => {
    expect(fitField('任务完成', 8)).toBe('任务完成')
    expect(fitField('  a   b  ', 10)).toBe('a b')
    expect(fitField('', 10)).toBe('')
  })

  it('replaces the over-budget tail with four dots and never exceeds maxWidth', () => {
    expect(SUFFIX).toBe('....')
    expect(fitField('abcdefghijk', 10)).toBe('abcdef....')
    expect(fitField('任务完成', 7)).toBe('任....')
    expect(fitField('abcdef', 4)).toBe('....')
    expect(displayWidth(fitField('会'.repeat(20), 18))).toBeLessThanOrEqual(18)
    expect(fitField('会'.repeat(20), 18).endsWith('....')).toBe(true)
  })
})

describe('default budgeted title', () => {
  it('includes session, workspace and status for an ordinary session', () => {
    expect(renderTitle('', parts)).toBe('pr 3 · notification plugin · 任务完成')
    expect(renderTitle(DEFAULT_TITLE_TEMPLATE, parts)).toBe('pr 3 · notification plugin · 任务完成')
  })

  it('prefixes subagent toasts with the localized subagent marker', () => {
    expect(composeDefaultTitle({ ...parts, kind: '子代理 · ' })).toBe('子代理 · pr 3 · notification plugin · 任务完成')
    expect(composeDefaultTitle({ ...parts, session: 'session name', workspace: 'dsh', status: 'done', kind: 'Subagent · ' }))
      .toBe('Subagent · session name · dsh · done')
    const longEnglish = composeDefaultTitle({ ...parts, session: 'session name', status: 'done', kind: 'Subagent · ' })
    expect(displayWidth(longEnglish)).toBeLessThanOrEqual(TITLE_WIDTH_BUDGET)
    expect(longEnglish.endsWith(' · done')).toBe(true)
  })

  it('lends a short session name or short status to the workspace without exceeding 50 units', () => {
    const title = renderTitle('', parts)
    expect(displayWidth(title)).toBeLessThanOrEqual(TITLE_WIDTH_BUDGET)
    // The whole 19-unit workspace survives because the session name is only 4 units.
    expect(title).toContain('notification plugin')
    // Chinese worst-case budget: marker 9 + session 13-ish + workspace rest + seps 6 + status 12 = 50.
    const worst = composeDefaultTitle({
      kind: '子代理 · ',
      session: '会'.repeat(20),
      workspace: 'w'.repeat(40),
      status: 'Token 达上限',
      body: '',
    })
    expect(worst).toBe('子代理 · ' + '会'.repeat(4) + SUFFIX + ' · ' + 'w'.repeat(7) + SUFFIX + ' · Token 达上限')
    expect(displayWidth(worst)).toBe(TITLE_WIDTH_BUDGET)
  })

  it('truncates both long session and long workspace ends with dots, keeping the status', () => {
    const title = composeDefaultTitle({ ...parts, session: '会'.repeat(20), workspace: 'w'.repeat(40) })
    expect(title).toBe('会'.repeat(7) + SUFFIX + ' · ' + 'w'.repeat(14) + SUFFIX + ' · 任务完成')
    expect(displayWidth(title)).toBe(TITLE_WIDTH_BUDGET)
  })

  it('caps the status field at 12 units with the same suffix', () => {
    const title = composeDefaultTitle({ ...parts, status: 'needs a plan review' })
    expect(title).toBe('pr 3 · notification plugin · needs a' + SUFFIX)
    expect(displayWidth(title)).toBeLessThanOrEqual(TITLE_WIDTH_BUDGET)
  })

  it('omits empty optional fields instead of leaving dangling separators', () => {
    expect(composeDefaultTitle({ ...parts, session: '', workspace: '' })).toBe('任务完成')
    expect(composeDefaultTitle({ ...parts, workspace: ' ' })).toBe('pr 3 · 任务完成')
  })
})

describe('custom templates and body', () => {
  it('replaces the new session and kind placeholders in both languages', () => {
    expect(renderTitle('{类型}{会话} | {工作区} | {状态}', { ...parts, kind: '子代理 · ' }))
      .toBe('子代理 · pr 3 | notification plugin | 任务完成')
    expect(renderTitle('{type}{session} @ {workspace} ({status})', { ...parts, kind: 'Subagent · ' }))
      .toBe('Subagent · pr 3 @ notification plugin (任务完成)')
    expect(renderTitle('{类型}{会话} / {工作区} / {状态}', parts)).toBe('pr 3 / notification plugin / 任务完成')
  })

  it('keeps the legacy {workspace} · {status} template and unknown placeholders working', () => {
    expect(renderTitle('{工作区} · {状态}', parts)).toBe('notification plugin · 任务完成')
    expect(renderTitle('{会话} {不存在} {状态}', parts)).toBe('pr 3 {不存在} 任务完成')
    expect(renderTitle('{工作区} · {状态}', { ...parts, workspace: ' ' })).toBe('任务完成')
    expect(renderTitle('Project · {状态}', { ...parts, workspace: '' })).toBe('Project · 任务完成')
  })

  it('clamps a custom title to the same total width with four dots', () => {
    const title = renderTitle('{工作区} · {状态}', { ...parts, workspace: 'w'.repeat(60) })
    expect(title.endsWith(SUFFIX)).toBe(true)
    expect(displayWidth(title)).toBeLessThanOrEqual(TITLE_WIDTH_BUDGET)
    expect(title).not.toContain('…')
  })

  it('fills the reminder minutes and drops the token outside reminders', () => {
    expect(renderBody('{内容}——已等 {分钟} 分钟', { ...parts, minutes: '10' }, 'fallback'))
      .toBe('通知重构完成，pnpm run check 全绿。——已等 10 分钟')
    expect(renderBody('已等 {分钟} 分钟：{内容}', parts, 'fallback'))
      .toBe('已等  分钟：通知重构完成，pnpm run check 全绿。')
  })

  it('falls back to the whole fallback line when the content is empty', () => {
    expect(renderBody('{工作区} 需要你：{内容}', { ...parts, body: '  ' }, '有一条待处理的确认。'))
      .toBe('有一条待处理的确认。')
    expect(renderBody('{内容}', { ...parts, body: '' }, 'fallback')).toBe('fallback')
  })
})