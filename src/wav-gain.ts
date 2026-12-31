/**
 * Scale the PCM samples of a WAV file in place (on a copy) by one linear
 * gain. The settings page defines 100% as twice the historical level, so a
 * gain above 1 is normal. Above a 0.9 full-scale knee the extra level is
 * compressed smoothly instead of hard-clipping, which keeps loud sources
 * (the shipped author sounds peak around 0.7) from crackling at 200%.
 *
 * Only natively playable encodings are accepted: PCM 8/16/24/32-bit and
 * IEEE float 32/64-bit, including WAVE_FORMAT_EXTENSIBLE containers.
 */

const WAVE_FORMAT_PCM = 1
const WAVE_FORMAT_IEEE_FLOAT = 3
const WAVE_FORMAT_EXTENSIBLE = 0xfffe
const SOFT_KNEE = 0.9

/** Shape one normalized sample after applying the linear gain. */
function shape(sample: number, gain: number): number {
  let value = sample * gain
  if (gain > 1) {
    const magnitude = Math.abs(value)
    if (magnitude > SOFT_KNEE) {
      const limited = SOFT_KNEE + (1 - SOFT_KNEE) * Math.tanh((magnitude - SOFT_KNEE) / (1 - SOFT_KNEE))
      value = Math.sign(value) * limited
    }
  }
  return Math.max(-1, Math.min(1, value))
}

/**
 * Apply a gain to one WAV buffer.
 * @param bytes - the complete WAV file bytes.
 * @param gain - linear gain (0 silences, 1 is unchanged, 2 doubles).
 * @returns a new WAV buffer, or null for malformed/unsupported input.
 */
export function gainWav(bytes: Uint8Array, gain: number): Uint8Array | null {
  if (!Number.isFinite(gain) || gain < 0) return null
  if (bytes.length < 12
    || bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46
    || bytes[8] !== 0x57 || bytes[9] !== 0x41 || bytes[10] !== 0x56 || bytes[11] !== 0x45) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let format = 0
  let bits = 0
  let dataOffset = -1
  let dataSize = 0
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!)
    const size = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (body + size > bytes.length) {
      if (id === 'data') {
        dataOffset = body
        dataSize = bytes.length - body
      }
      break
    }
    if (id === 'fmt ' && size >= 16) {
      format = view.getUint16(body, true)
      bits = view.getUint16(body + 14, true)
      if (format === WAVE_FORMAT_EXTENSIBLE && size >= 40) format = view.getUint16(body + 24, true)
    } else if (id === 'data') {
      dataOffset = body
      dataSize = size
      if (format !== 0) break
    }
    offset = body + size + (size & 1)
  }
  if (format === 0 || dataOffset < 0 || dataSize <= 0) return null
  const bytesPerSample = Math.ceil(bits / 8)
  const supported = bytesPerSample > 0 && (
    (format === WAVE_FORMAT_PCM && (bits === 8 || bits === 16 || bits === 24 || bits === 32))
    || (format === WAVE_FORMAT_IEEE_FLOAT && (bits === 32 || bits === 64))
  )
  if (!supported) return null
  const out = new Uint8Array(bytes)
  if (gain === 1) return out
  const outView = new DataView(out.buffer, out.byteOffset, out.byteLength)
  const end = dataOffset + dataSize
  for (let sampleOffset = dataOffset; sampleOffset + bytesPerSample <= end; sampleOffset += bytesPerSample) {
    if (format === WAVE_FORMAT_PCM && bits === 8) {
      const sample = (bytes[sampleOffset]! - 128) / 128
      const scaled = Math.round(shape(sample, gain) * 127 + 128)
      out[sampleOffset] = Math.max(0, Math.min(255, scaled))
    } else if (format === WAVE_FORMAT_PCM && bits === 16) {
      const sample = view.getInt16(sampleOffset, true) / 32768
      const scaled = Math.round(shape(sample, gain) * 32768)
      outView.setInt16(sampleOffset, Math.max(-32768, Math.min(32767, scaled)), true)
    } else if (format === WAVE_FORMAT_PCM && bits === 24) {
      let raw = bytes[sampleOffset]! | (bytes[sampleOffset + 1]! << 8) | (bytes[sampleOffset + 2]! << 16)
      if ((raw & 0x800000) !== 0) raw -= 0x1000000
      const scaled = Math.round(shape(raw / 8388608, gain) * 8388608)
      const clamped = Math.max(-8388608, Math.min(8388607, scaled))
      out[sampleOffset] = clamped & 0xff
      out[sampleOffset + 1] = (clamped >> 8) & 0xff
      out[sampleOffset + 2] = (clamped >> 16) & 0xff
    } else if (format === WAVE_FORMAT_PCM && bits === 32) {
      const sample = view.getInt32(sampleOffset, true) / 2147483648
      const scaled = Math.round(shape(sample, gain) * 2147483648)
      outView.setInt32(sampleOffset, Math.max(-2147483648, Math.min(2147483647, scaled)), true)
    } else if (format === WAVE_FORMAT_IEEE_FLOAT && bits === 32) {
      const sample = view.getFloat32(sampleOffset, true)
      outView.setFloat32(sampleOffset, shape(sample, gain), true)
    } else if (format === WAVE_FORMAT_IEEE_FLOAT && bits === 64) {
      const sample = view.getFloat64(sampleOffset, true)
      outView.setFloat64(sampleOffset, shape(sample, gain), true)
    }
  }
  return out
}