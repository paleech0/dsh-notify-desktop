import { describe, expect, it } from 'vitest'
import {
  DEFAULT_EXEMPTION_ROUNDS,
  addExemption,
  clampExemptions,
  clampRounds,
  consumeExemptionRound,
  isExempt,
  removeExemption,
} from '../src/client/exemptions.ts'
import { viewedSessionIdsOf } from '../src/client/runner.ts'

describe('exemption helpers', () => {
  it('clamps rounds into 1..99 and defaults non-numeric input', () => {
    expect(clampRounds(undefined)).toBe(DEFAULT_EXEMPTION_ROUNDS)
    expect(clampRounds('3')).toBe(DEFAULT_EXEMPTION_ROUNDS)
    expect(clampRounds(0)).toBe(1)
    expect(clampRounds(1000)).toBe(99)
    expect(clampRounds(2.6)).toBe(3)
  })

  it('rejects malformed exemptions, de-duplicates ids and drops expired entries', () => {
    expect(clampExemptions(null)).toEqual([])
    expect(clampExemptions('nope')).toEqual([])
    expect(clampExemptions([
      null,
      5,
      { sessionId: '', roundsLeft: 2 },
      { sessionId: 'a', roundsLeft: 0 },
      { sessionId: 'a', roundsLeft: -1 },
      { sessionId: 'b', roundsLeft: 3 },
      { sessionId: 'b', roundsLeft: 9 },
      { sessionId: 'c', roundsLeft: 2.4 },
    ])).toEqual([{ sessionId: 'b', roundsLeft: 3 }, { sessionId: 'c', roundsLeft: 2 }])
  })

  it('does not silently evict existing exemptions when adding more', () => {
    let list = addExemption([], 'first', 2)
    for (let i = 0; i < 60; i++) list = addExemption(list, 'x' + i, 1)
    expect(list[0]).toEqual({ sessionId: 'first', roundsLeft: 2 })
    expect(list).toHaveLength(61)
  })

  it('adds, replaces, removes and checks exemptions', () => {
    let list = addExemption([], 's1', 3)
    expect(list).toEqual([{ sessionId: 's1', roundsLeft: 3 }])
    expect(isExempt(list, 's1')).toBe(true)
    expect(isExempt(list, 's2')).toBe(false)
    expect(isExempt(list, '')).toBe(false)
    list = addExemption(list, 's1', 7)
    expect(list).toEqual([{ sessionId: 's1', roundsLeft: 7 }])
    list = addExemption(list, 's2', 1)
    expect(list.map(e => e.sessionId)).toEqual(['s1', 's2'])
    list = removeExemption(list, 's1')
    expect(list).toEqual([{ sessionId: 's2', roundsLeft: 1 }])
    // Adding an empty id is a no-op copy.
    expect(addExemption(list, '   ', 2)).toEqual(list)
  })

  it('consumes rounds, removes the entry at zero, and leaves other sessions untouched', () => {
    const list = [{ sessionId: 's1', roundsLeft: 2 }, { sessionId: 's2', roundsLeft: 1 }]
    const one = consumeExemptionRound(list, 's1')
    expect(one).toEqual([{ sessionId: 's1', roundsLeft: 1 }, { sessionId: 's2', roundsLeft: 1 }])
    expect(isExempt(one, 's1')).toBe(true)
    const two = consumeExemptionRound(one, 's1')
    expect(two).toEqual([{ sessionId: 's2', roundsLeft: 1 }])
    expect(isExempt(two, 's1')).toBe(false)
    // Not exempt: same reference, nothing changes.
    expect(consumeExemptionRound(two, 'missing')).toBe(two)
    // A larger decrement can consume the whole entry in one step.
    expect(consumeExemptionRound(list, 's1', 5)).toEqual([{ sessionId: 's2', roundsLeft: 1 }])
  })
})

describe('viewedSessionIdsOf', () => {
  it('returns exactly the rows positively retained by mainView', () => {
    const list = {
      byId: {
        a: { id: 'a', retainedBy: { mainView: 1, gateway: 2 } },
        b: { id: 'b', retainedBy: { mainView: 0, recentViews: 1 } },
        c: { retainedBy: { mainView: 2 } },
        d: { id: 'd' },
        e: null,
      },
    }
    expect([...viewedSessionIdsOf(list as never)]).toEqual(['a', 'c'])
  })

  it('returns an empty set when there is no main view retention', () => {
    expect(viewedSessionIdsOf({ byId: {} } as never).size).toBe(0)
    expect(viewedSessionIdsOf({ byId: { a: { id: 'a', retainedBy: {} } } } as never).size).toBe(0)
  })
})
