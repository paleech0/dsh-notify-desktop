import { describe, expect, it } from 'vitest'
import {
  EMPTY_SESSION_CHOICES,
  buildSessionChoices,
  filterSessionChoices,
} from '../src/client/session-choices.ts'

const workspaces = {
  items: [
    { workspaceId: 'w1', title: '项目甲', path: 'E:/proj/alpha', sessionIds: ['s1', 's2'] },
    { workspaceId: 'w2', title: '项目乙', path: 'E:/proj/beta', sessionIds: ['s3'] },
    { workspaceId: 'w3', title: '空项目', path: 'E:/proj/empty', sessionIds: [] },
  ],
  archivedSessionIds: ['archived'],
}

const list = {
  byId: {
    s1: { id: 's1', displayTitle: '旧会话', updatedAt: 100, running: false },
    s2: { id: 's2', displayTitle: '正在跑', updatedAt: 50, running: true },
    s3: { id: 's3', title: '项目乙会话', updatedAt: 200, blank: false },
    loose: { id: 'loose', displayTitle: '临时聊天', updatedAt: 300 },
    blank: { id: 'blank', displayTitle: '新会话', updatedAt: 999, blank: true },
    archived: { id: 'archived', displayTitle: '归档会话', updatedAt: 999 },
    child: { id: 'child', displayTitle: '子代理甲', origin: 'subagent', parentId: 's1', updatedAt: 120 },
    grand: { id: 'grand', displayTitle: '孙代理', origin: 'subagent', parentId: 'child', updatedAt: 130 },
    orphan: { id: 'orphan', displayTitle: '孤儿代理', origin: 'subagent', updatedAt: 10 },
    side: { id: 'side', displayTitle: '旁支会话', origin: 'side', parentId: 's3', updatedAt: 110 },
  },
}

describe('session choices for temporary exemptions', () => {
  it('groups by workspace membership, follows parent chains for subagents, and drops blank/archived rows', () => {
    const data = buildSessionChoices(list, workspaces)
    const ids = data.all.map(c => c.id)
    expect(ids).not.toContain('blank')
    expect(ids).not.toContain('archived')
    expect(ids).toContain('child')
    expect(ids).toContain('grand')
    expect(ids).toContain('side')
    expect(ids).toContain('orphan')
    expect(data.ungrouped.map(c => c.id)).toEqual(expect.arrayContaining(['loose', 'orphan']))
    expect(data.workspaces.map(w => w.workspaceId)).toEqual(['w1', 'w2'])
    const w1 = data.workspaces[0]!
    const child = w1.sessions.find(c => c.id === 'child')
    expect(child).toMatchObject({ isSubagent: true, workspaceId: 'w1', workspaceTitle: '项目甲', parentId: 's1', parentTitle: '旧会话' })
    expect(w1.sessions.find(c => c.id === 'grand')).toMatchObject({ isSubagent: true, workspaceId: 'w1', parentId: 'child', parentTitle: '子代理甲' })
    expect(w1.sessions.find(c => c.id === 's1')).toMatchObject({ rootId: 's1', depth: 0 })
    expect(child).toMatchObject({ rootId: 's1', depth: 1 })
    expect(w1.sessions.find(c => c.id === 'grand')).toMatchObject({ rootId: 's1', depth: 2 })
    expect(data.ungrouped.find(c => c.id === 'orphan')).toMatchObject({ isSubagent: true, rootId: 'orphan', depth: 0 })
    expect(data.workspaces[1]!.sessions.find(c => c.id === 'side')).toMatchObject({ workspaceId: 'w2', parentId: 's3' })
  })

  it('sorts running first, then most recently active, and searches across title/parent/workspace/id', () => {
    const data = buildSessionChoices(list, workspaces)
    expect(data.all[0]?.id).toBe('s2') // running first even though updatedAt is old
    expect(filterSessionChoices(data, '').length).toBe(data.all.length)
    expect(filterSessionChoices(data, '子代理甲').map(c => c.id)).toEqual(expect.arrayContaining(['child', 'grand']))
    expect(filterSessionChoices(data, '项目甲 旧会话').map(c => c.id).sort()).toEqual(['child', 's1'])
    expect(filterSessionChoices(data, '项目乙').map(c => c.id)).toEqual(expect.arrayContaining(['s3', 'side']))
    expect(filterSessionChoices(data, '临时聊天').map(c => c.id)).toEqual(['loose'])
    expect(filterSessionChoices(data, '  不存在的词  ')).toEqual([])
  })

  it('degrades to ungrouped choices when no workspace snapshot is available', () => {
    const data = buildSessionChoices(list)
    expect(data.workspaces).toEqual([])
    expect(data.ungrouped.map(c => c.id)).toEqual(expect.arrayContaining(['s1', 'child', 'loose']))
    expect(EMPTY_SESSION_CHOICES.all).toEqual([])
  })
})
