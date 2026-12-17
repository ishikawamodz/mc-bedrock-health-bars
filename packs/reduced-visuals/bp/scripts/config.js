// @ts-check

/**
 * Legacy world dynamic properties written by Reduced Visuals 1.2.x.
 * Restored/cleared once on worldLoad so upgrading worlds cleanly return to
 * their original randomTickSpeed with zero leftover state.
 */
export const LEGACY_PRESET_PROPERTY = "rvperf:preset";
export const LEGACY_BASE_RTS_PROPERTY = "rvperf:base_rts";

/**
 * @typedef {{
 *   calmIntervalTicks: number,
 *   busyIntervalTicks: number,
 *   busyThreshold: number,
 *   minItems: number,
 *   scanRadius: number,
 *   cellSize: number,
 *   playerSafeRadius: number,
 *   sliceSize: number,
 *   maxBucket: number,
 * }} ItemPackConfig
 */

/**
 * @typedef {{
 *   calmIntervalTicks: number,
 *   busyIntervalTicks: number,
 *   busyThreshold: number,
 *   minOrbs: number,
 *   scanRadius: number,
 *   cellSize: number,
 *   playerSafeRadius: number,
 *   minClumpDistance: number,
 *   maxClumpDistance: number,
 *   maxMovedPerPass: number,
 *   cooldownTicks: number,
 *   sliceSize: number,
 *   maxBucket: number,
 * }} XpClumpConfig
 */

/** @type {Readonly<ItemPackConfig>} */
export const ITEM_PACK_CONFIG = Object.freeze({
  calmIntervalTicks: 120,
  busyIntervalTicks: 40,
  busyThreshold: 48,
  minItems: 16,
  scanRadius: 48,
  cellSize: 4,
  playerSafeRadius: 4,
  sliceSize: 24,
  maxBucket: 64,
});

/** @type {Readonly<XpClumpConfig>} */
export const XP_CLUMP_CONFIG = Object.freeze({
  calmIntervalTicks: 80,
  busyIntervalTicks: 30,
  busyThreshold: 32,
  minOrbs: 12,
  scanRadius: 32,
  cellSize: 3,
  playerSafeRadius: 8,
  minClumpDistance: 0.5,
  maxClumpDistance: 4,
  maxMovedPerPass: 24,
  cooldownTicks: 40,
  sliceSize: 24,
  maxBucket: 48,
});
