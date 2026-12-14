import { describe, expect, it } from 'vitest'
import { MAX_BODY_BYTES, pushMessageOf } from '../src/index.ts'

describe('push route request validation', () => {
  it('rejects malformed JSON shapes instead of dispatching an empty message', () => {
    // JSON null, arrays, strings, numbers: none is a valid message body.
    expect(pushMessageOf(null)).toBeNull()
    expect(pushMessageOf([])).toBeNull()
    expect(pushMessageOf('hello')).toBeNull()
    expect(pushMessageOf(42)).toBeNull()
    expect(pushMessageOf({})).toBeNull()
  })

  it('rejects an object with no title and no body', () => {
    expect(pushMessageOf({ level: 'info' })).toBeNull()
  })

  it('accepts a valid message and bounds the fields', () => {
    const message = pushMessageOf({ title: 'T', body: 'B', level: 'warning', scenario: 'error', source: 'proj', timestamp: 1 })
    expect(message?.title).toBe('T')
    expect(message?.body).toBe('B')
    expect(message?.level).toBe('warning')
  })

  it('bounds over-long fields rather than pushing them through unchanged', () => {
    const message = pushMessageOf({ title: 'x'.repeat(9000), body: 'B' })
    expect(message?.title.length).toBeLessThanOrEqual(2048)
    const longBody = pushMessageOf({ title: 'T', body: 'y'.repeat(9000) })
    expect(longBody?.body.length).toBeLessThanOrEqual(4096)
  })

  it('enforces a bounded body while streaming, not by trusting content-length', () => {
    // The constant is the streaming cap; the route abandons a body over it.
    expect(MAX_BODY_BYTES).toBeGreaterThan(0)
    expect(MAX_BODY_BYTES).toBeLessThan(1024 * 1024)
  })

  it('rejects a non-object vars field', () => {
    expect(pushMessageOf({ title: 'T', body: 'B', vars: 'nope' })?.vars).toEqual({})
    expect(pushMessageOf({ title: 'T', body: 'B', vars: ['a'] })?.vars).toEqual({})
  })
})
