import { describe, expect, it } from 'vitest'
import { SOUND_VOLUME_DEFAULT, SOUND_VOLUME_MAX, clampSoundVolume, soundVolumeGain } from '../src/volume.ts'
import { gainWav } from '../src/wav-gain.ts'

/** Build a minimal mono PCM16 WAV from normalized samples. */
function wav16(samples: number[]): Uint8Array {
  const data = new Uint8Array(samples.length * 2)
  const dataView = new DataView(data.buffer)
  samples.forEach((sample, index) => dataView.setInt16(index * 2, Math.round(sample * 32768), true))
  const out = new Uint8Array(44 + data.length)
  const view = new DataView(out.buffer)
  out.set([0x52, 0x49, 0x46, 0x46], 0)
  view.setUint32(4, 36 + data.length, true)
  out.set([0x57, 0x41, 0x56, 0x45], 8)
  out.set([0x66, 0x6d, 0x74, 0x20], 12)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 44100, true)
  view.setUint32(28, 88200, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  out.set([0x64, 0x61, 0x74, 0x61], 36)
  view.setUint32(40, data.length, true)
  out.set(data, 44)
  return out
}

/** Read the PCM16 samples out of a WAV produced by {@link wav16}. */
function samplesOf(wav: Uint8Array): number[] {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const out: number[] = []
  for (let offset = 44; offset + 1 < wav.length; offset += 2) out.push(view.getInt16(offset, true))
  return out
}

describe('sound volume scale', () => {
  it('defaults to 50 and clamps values into 0..100', () => {
    expect(SOUND_VOLUME_DEFAULT).toBe(50)
    expect(SOUND_VOLUME_MAX).toBe(100)
    expect(clampSoundVolume(undefined)).toBe(50)
    expect(clampSoundVolume('75')).toBe(50)
    expect(clampSoundVolume(Number.NaN)).toBe(50)
    expect(clampSoundVolume(-5)).toBe(0)
    expect(clampSoundVolume(150)).toBe(100)
    expect(clampSoundVolume(37.6)).toBe(38)
    expect(clampSoundVolume(75)).toBe(75)
  })

  it('maps 50% to the existing level and 100% to twice that level', () => {
    expect(soundVolumeGain(0)).toBe(0)
    expect(soundVolumeGain(50)).toBe(1)
    expect(soundVolumeGain(100)).toBe(2)
    expect(soundVolumeGain(25)).toBe(0.5)
  })
})

describe('wav gain', () => {
  it('keeps the file untouched at gain 1', () => {
    const source = wav16([0.2, -0.4])
    const out = gainWav(source, 1)
    expect(out).not.toBeNull()
    expect([...out!]).toEqual([...source])
  })

  it('doubles quiet samples at gain 2 and softly limits loud peaks', () => {
    const out = gainWav(wav16([0.2, -0.2, 0.8, -0.8]), 2)
    expect(out).not.toBeNull()
    const [quiet, negQuiet, loud, negLoud] = samplesOf(out!)
    // 0.2 * 2 = 0.4 of full scale
    expect(quiet).toBeGreaterThan(13000)
    expect(quiet).toBeLessThan(13200)
    expect(negQuiet).toBeLessThan(-13000)
    // 0.8 * 2 would clip at 1.0; the soft knee keeps it inside full scale.
    expect(loud).toBeLessThanOrEqual(32767)
    expect(loud).toBeGreaterThan(30000)
    expect(negLoud).toBeGreaterThanOrEqual(-32768)
    expect(negLoud).toBeLessThan(-30000)
  })

  it('silences every sample at gain 0', () => {
    const out = gainWav(wav16([0.2, -0.8]), 0)
    expect(samplesOf(out!)).toEqual([0, 0])
  })

  it('rejects non-wav data and unsupported encodings', () => {
    expect(gainWav(new Uint8Array(12), 2)).toBeNull()
    const unsupported = wav16([0.2])
    const view = new DataView(unsupported.buffer)
    view.setUint16(20, 7, true)
    expect(gainWav(unsupported, 2)).toBeNull()
  })
})