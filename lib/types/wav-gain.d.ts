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
/**
 * Apply a gain to one WAV buffer.
 * @param bytes - the complete WAV file bytes.
 * @param gain - linear gain (0 silences, 1 is unchanged, 2 doubles).
 * @returns a new WAV buffer, or null for malformed/unsupported input.
 */
export declare function gainWav(bytes: Uint8Array, gain: number): Uint8Array | null;
