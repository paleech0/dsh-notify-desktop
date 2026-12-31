/**
 * Per-situation sound volume.
 *
 * Stored as a percentage where 50 is the historical playback level (gain 1)
 * and 100 is twice that level (gain 2). The host clamps whatever the client
 * sends so an old or crafted request cannot exceed that range.
 */
/** Quietest selectable volume: silence. */
export declare const SOUND_VOLUME_MIN = 0;
/** Loudest selectable volume: twice the historical level. */
export declare const SOUND_VOLUME_MAX = 100;
/** Default volume, equal to the playback level before volume control existed. */
export declare const SOUND_VOLUME_DEFAULT = 50;
/** Slider step used by the settings page. */
export declare const SOUND_VOLUME_STEP = 5;
/**
 * Clamp a stored or received volume into 0..100.
 * @param value - whatever was stored or posted.
 * @returns an integer percentage; non-numbers fall back to the default 50.
 */
export declare function clampSoundVolume(value: unknown): number;
/**
 * Linear playback gain for a stored volume percentage.
 * @param volume - the clamped percentage.
 * @returns 0 at 0%, 1 at the default 50%, and 2 at 100%.
 */
export declare function soundVolumeGain(volume: unknown): number;
