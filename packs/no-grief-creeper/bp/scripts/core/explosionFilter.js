/**
 * Pure explosion source filter for No Grief Creeper.
 * Covers both normal and charged creepers (both share "minecraft:creeper").
 */

export const NO_BLOCK_GRIEF_TYPES = new Set(["minecraft:creeper"]);

/**
 * Returns true if block destruction should be cancelled for the given explosion source typeId.
 *
 * @param {unknown} typeId
 * @returns {boolean}
 */
export function shouldPreventBlockDamage(typeId) {
  return typeof typeId === "string" && NO_BLOCK_GRIEF_TYPES.has(typeId);
}

/**
 * Safely checks whether block damage should be suppressed for an explosion event source.
 * Bedrock marks exploding creepers as invalid (isValid === false) before firing
 * world.beforeEvents.explosion while source.typeId remains readable, so we do NOT
 * gate on source.isValid and instead guard the read in try/catch.
 *
 * @param {unknown} source
 * @returns {boolean}
 */
export function shouldSuppressExplosionBlocks(source) {
  if (!source || typeof source !== "object") {
    return false;
  }
  try {
    return shouldPreventBlockDamage(/** @type {{ typeId?: unknown }} */ (source).typeId);
  } catch {
    return false;
  }
}
