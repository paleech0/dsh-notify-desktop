import { describe, expect, it } from 'vitest'
import {
  AUMID_CANDIDATES,
  REGISTERED_IDENTITY_ID,
  aumidCandidates,
  parseAumidLine,
  shouldRegisterIdentity,
} from '../src/aumid.ts'

describe('toast identity candidates', () => {
  it('prefers the plugin-owned registered id, then keeps both DSH shortcut ids as fallback', () => {
    expect([...AUMID_CANDIDATES]).toEqual([
      'paleech0.dsh-notify-desktop',
      'electron.app.DeepSeek Harness',
      'com.deepseek.dsh',
    ])
    expect(REGISTERED_IDENTITY_ID).toBe(AUMID_CANDIDATES[0])
    // The legacy id stays ahead of the manifest id in the Setting fallback.
    expect(AUMID_CANDIDATES.indexOf('electron.app.DeepSeek Harness')).toBeLessThan(
      AUMID_CANDIDATES.indexOf('com.deepseek.dsh'),
    )
  })

  it('never uses DSH\'s manifest id as the plugin-owned identity', () => {
    expect(REGISTERED_IDENTITY_ID).not.toBe('com.deepseek.dsh')
    expect(REGISTERED_IDENTITY_ID).not.toBe('electron.app.DeepSeek Harness')
  })

  it('uses an override list in the order it was written', () => {
    expect(aumidCandidates('first.id;second.id')).toEqual(['first.id', 'second.id'])
  })

  it('ignores blank override entries and falls back to the built-in list', () => {
    expect(aumidCandidates(' ;  ; ')).toEqual([...AUMID_CANDIDATES])
    expect(aumidCandidates(undefined)).toEqual([...AUMID_CANDIDATES])
  })

  it('skips registration when an explicit override omits the plugin id', () => {
    expect(shouldRegisterIdentity(undefined)).toBe(true)
    expect(shouldRegisterIdentity(' ; ')).toBe(true)
    expect(shouldRegisterIdentity('electron.app.DeepSeek Harness')).toBe(false)
    expect(shouldRegisterIdentity(REGISTERED_IDENTITY_ID + ';electron.app.DeepSeek Harness')).toBe(true)
  })
})

describe('toast child output parsing', () => {
  it('reads the identity the child chose', () => {
    expect(parseAumidLine('\nDSH_NOTIFY_AUMID=com.deepseek.dsh\r\n')).toBe(
      'com.deepseek.dsh',
    )
  })

  it('returns undefined when the child printed no identity', () => {
    expect(parseAumidLine('nothing here')).toBeUndefined()
    expect(parseAumidLine('DSH_NOTIFY_AUMID=\r\n')).toBeUndefined()
  })
})