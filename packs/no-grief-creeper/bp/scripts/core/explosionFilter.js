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
