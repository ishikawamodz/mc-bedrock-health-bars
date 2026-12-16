/**
 * Pure Torch Offhand + Dynamic Light core logic, light item table,
 * reference-counted multiplayer LightRegistry, and crash-recovery codec.
 * Zero @minecraft/server runtime imports so all rules are unit-testable in Node.
 */

export const POLL_INTERVAL_TICKS = 2;
export const SELF_HEAL_INTERVAL_TICKS = 40;
export const PERSIST_INTERVAL_TICKS = 20;
export const MAX_PERSISTED_COORDS = 256;
export const ACTIVE_LIGHTS_PROPERTY = "ishito:active_lights";

const VALID_ITEM_ID_REGEX = /^minecraft:[a-z0-9_]+$/;
const LIGHT_BLOCK_TYPE_REGEX = /^minecraft:light_block(?:_(?:[0-9]|1[0-5]))?$/;

/**
 * Verified Bedrock 26.70 light-emitting item IDs (39 total).
 */
export const LIGHT_LEVELS = Object.freeze({
  "minecraft:torch": 14,
  "minecraft:soul_torch": 10,
  "minecraft:redstone_torch": 7,
  "minecraft:copper_torch": 14,
  "minecraft:lantern": 15,
  "minecraft:soul_lantern": 10,
  "minecraft:copper_lantern": 15,
  "minecraft:exposed_copper_lantern": 15,
  "minecraft:weathered_copper_lantern": 15,
  "minecraft:oxidized_copper_lantern": 15,
  "minecraft:waxed_copper_lantern": 15,
  "minecraft:waxed_exposed_copper_lantern": 15,
  "minecraft:waxed_weathered_copper_lantern": 15,
  "minecraft:waxed_oxidized_copper_lantern": 15,
  "minecraft:lit_pumpkin": 15,
  "minecraft:glowstone": 15,
  "minecraft:sea_lantern": 15,
  "minecraft:shroomlight": 15,
  "minecraft:ochre_froglight": 15,
  "minecraft:pearlescent_froglight": 15,
  "minecraft:verdant_froglight": 15,
  "minecraft:campfire": 15,
  "minecraft:beacon": 15,
  "minecraft:conduit": 15,
  "minecraft:soul_campfire": 10,
  "minecraft:crying_obsidian": 10,
  "minecraft:end_rod": 14,
  "minecraft:glow_lichen": 7,
  "minecraft:magma": 3,
  "minecraft:sea_pickle": 6,
  "minecraft:small_amethyst_bud": 1,
  "minecraft:medium_amethyst_bud": 2,
  "minecraft:large_amethyst_bud": 4,
  "minecraft:amethyst_cluster": 5,
  "minecraft:ender_chest": 7,
  "minecraft:sculk_catalyst": 6,
  "minecraft:torchflower": 6,
  "minecraft:lava_bucket": 15,
  "minecraft:glow_berries": 10,
});

/**
 * Returns the light level (1..15) for a glowing item typeId, or 0 if not light-emitting.
 *
 * @param {unknown} typeId
 * @returns {number}
 */
export function getItemLightLevel(typeId) {
  if (typeof typeId !== "string" || !Object.hasOwn(LIGHT_LEVELS, typeId)) {
    return 0;
  }
  return LIGHT_LEVELS[typeId];
}

/**
 * Validates that an item typeId is a safe vanilla minecraft identifier AND emits light.
 *
 * @param {unknown} typeId
 * @returns {boolean}
 */
export function isValidEquippableItemId(typeId) {
  return typeof typeId === "string" && VALID_ITEM_ID_REGEX.test(typeId) && getItemLightLevel(typeId) > 0;
}

/**
 * Resolves the flattened Bedrock 1.21.20+ light block identifier for a light level (1..15).
 *
 * @param {number} level
 * @returns {string}
 */
export function lightBlockIdForLevel(level) {
  const numeric = typeof level === "number" && Number.isFinite(level) ? Math.round(level) : 1;
  const clamped = Math.min(15, Math.max(1, numeric));
  return `minecraft:light_block_${clamped}`;
}

/**
 * Returns true for both flattened 1.21.20+ light_block_0..15 AND legacy v1.0.0 light_block.
 *
 * @param {unknown} typeId
 * @returns {boolean}
 */
export function isLightBlockTypeId(typeId) {
  return typeof typeId === "string" && LIGHT_BLOCK_TYPE_REGEX.test(typeId);
}

/**
 * Case-insensitive check for Spectator game mode.
 *
 * @param {unknown} gameMode
 * @returns {boolean}
 */
export function isSpectatorMode(gameMode) {
  return String(gameMode ?? "").trim().toLowerCase() === "spectator";
}

/**
 * Resolves the effective held light level (brighter hand wins; 0 when Spectator or dead).
 *
 * @param {{
 *   mainhandTypeId?: unknown,
 *   offhandTypeId?: unknown,
 *   isSpectator: boolean,
 *   isAlive: boolean
 * }} params
 * @returns {number}
 */
export function resolveHeldLightLevel({ mainhandTypeId, offhandTypeId, isSpectator, isAlive }) {
  if (isSpectator || !isAlive) {
    return 0;
  }
  return Math.max(getItemLightLevel(mainhandTypeId), getItemLightLevel(offhandTypeId));
}

/**
 * Clamps a floored Y coordinate strictly within [minY, maxY].
 *
 * @param {number} y
 * @param {number} minY
 * @param {number} maxY
 * @returns {number}
 */
export function clampYToRange(y, minY, maxY) {
  const floored = Math.floor(y);
  return Math.min(maxY, Math.max(minY, floored));
}

/**
 * Builds a canonical lookup key for a block coordinate.
 *
 * @param {{ dimId: string, x: number, y: number, z: number }} coord
 * @returns {string}
 */
export function makeCoordKey(coord) {
  return `${coord.dimId}|${coord.x}|${coord.y}|${coord.z}`;
}

function normalizeCoord(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const { dimId, x, y, z } = raw;
  if (
    typeof dimId !== "string" ||
    dimId.length === 0 ||
    typeof x !== "number" ||
    !Number.isInteger(x) ||
    typeof y !== "number" ||
    !Number.isInteger(y) ||
    typeof z !== "number" ||
    !Number.isInteger(z)
  ) {
    return null;
  }
  return { dimId, x, y, z };
}

/**
 * Deduplicates and serializes active light coordinates, capped at MAX_PERSISTED_COORDS.
 *
 * @param {Array<{ dimId: string, x: number, y: number, z: number }>} coords
 * @returns {string}
 */
export function serializeLightCoords(coords) {
  if (!Array.isArray(coords)) {
    return "[]";
  }
  const seen = new Set();
  const list = [];
  for (const raw of coords) {
    const coord = normalizeCoord(raw);
    if (!coord) {
      continue;
    }
    const key = makeCoordKey(coord);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    list.push(coord);
    if (list.length >= MAX_PERSISTED_COORDS) {
      break;
    }
  }
  return JSON.stringify(list);
}

/**
 * Safely deserializes a persisted light coordinate JSON payload.
 *
 * @param {unknown} raw
 * @returns {Array<{ dimId: string, x: number, y: number, z: number }>}
 */
export function deserializeLightCoords(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const seen = new Set();
  const list = [];
  for (const item of parsed) {
    const coord = normalizeCoord(item);
    if (!coord) {
      continue;
    }
    const key = makeCoordKey(coord);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    list.push(coord);
    if (list.length >= MAX_PERSISTED_COORDS) {
      break;
    }
  }
  return list;
}

/**
 * Reference-counted multiplayer light cell registry.
 * Tracks multiple holders sharing a single block cell without brightness downgrades or premature clears.
 */
export class LightRegistry {
  constructor() {
    /** @type {Map<string, { dimId: string, x: number, y: number, z: number, level: number, key: string }>} */
    this.holders = new Map();
    /** @type {Map<string, { coord: { dimId: string, x: number, y: number, z: number }, holders: Map<string, number> }>} */
    this.cells = new Map();
  }

  /**
   * @param {string} holderId
   * @returns {boolean}
   */
  hasHolder(holderId) {
    return this.holders.has(holderId);
  }

  /**
   * @param {string} holderId
   * @returns {{ dimId: string, x: number, y: number, z: number, level: number } | null}
   */
  getHolder(holderId) {
    const entry = this.holders.get(holderId);
    if (!entry) {
      return null;
    }
    return {
      dimId: entry.dimId,
      x: entry.x,
      y: entry.y,
      z: entry.z,
      level: entry.level,
    };
  }

  /**
   * Returns the maximum active light level at a coordinate, or 0 if unlit.
   *
   * @param {{ dimId: string, x: number, y: number, z: number }} coord
   * @returns {number}
   */
  getCellLevel(coord) {
    return this._maxLevelAt(makeCoordKey(coord));
  }

  /**
   * @param {string} key
   * @returns {number}
   */
  _maxLevelAt(key) {
    const cell = this.cells.get(key);
    if (!cell || cell.holders.size === 0) {
      return 0;
    }
    let maxLvl = 0;
    for (const lvl of cell.holders.values()) {
      if (lvl > maxLvl) {
        maxLvl = lvl;
      }
    }
    return maxLvl;
  }

  /**
   * Updates or assigns a holder's light block coordinate and level.
   * Returns `{ oldOp, newOp }` describing the minimal block mutations required.
   *
   * @param {string} holderId
   * @param {{ dimId: string, x: number, y: number, z: number }} pos
   * @param {number} level
   * @returns {{
   *   oldOp: null | { action: "clear", coord: { dimId: string, x: number, y: number, z: number } } | { action: "update", coord: { dimId: string, x: number, y: number, z: number }, level: number },
   *   newOp: null | { action: "place", coord: { dimId: string, x: number, y: number, z: number }, level: number }
   * }}
   */
  setHolderLight(holderId, pos, level) {
    const coord = {
      dimId: pos.dimId,
      x: Math.floor(pos.x),
      y: Math.floor(pos.y),
      z: Math.floor(pos.z),
    };
    const newKey = makeCoordKey(coord);
    const newLevel = Math.min(15, Math.max(1, Math.round(level)));
    const prev = this.holders.get(holderId);

    // Same cell update
    if (prev && prev.key === newKey) {
      if (prev.level === newLevel) {
        return { oldOp: null, newOp: null };
      }
      const prevCellMax = this._maxLevelAt(newKey);
      const cell = this.cells.get(newKey);
      prev.level = newLevel;
      cell.holders.set(holderId, newLevel);
      const nextCellMax = this._maxLevelAt(newKey);
      if (nextCellMax === prevCellMax) {
        return { oldOp: null, newOp: null };
      }
      return {
        oldOp: null,
        newOp: { action: "place", coord: { ...cell.coord }, level: nextCellMax },
      };
    }

    // Leaving previous cell (if any)
    let oldOp = null;
    if (prev) {
      const oldCell = this.cells.get(prev.key);
      if (oldCell) {
        const prevOldMax = this._maxLevelAt(prev.key);
        oldCell.holders.delete(holderId);
        if (oldCell.holders.size === 0) {
          this.cells.delete(prev.key);
          oldOp = { action: "clear", coord: { ...oldCell.coord } };
        } else {
          const nextOldMax = this._maxLevelAt(prev.key);
          if (nextOldMax !== prevOldMax) {
            oldOp = { action: "update", coord: { ...oldCell.coord }, level: nextOldMax };
          }
        }
      }
    }

    // Entering new cell
    const prevNewMax = this._maxLevelAt(newKey);
    let newCell = this.cells.get(newKey);
    if (!newCell) {
      newCell = { coord: { ...coord }, holders: new Map() };
      this.cells.set(newKey, newCell);
    }
    newCell.holders.set(holderId, newLevel);
    this.holders.set(holderId, { ...coord, level: newLevel, key: newKey });

    const nextNewMax = this._maxLevelAt(newKey);
    const newOp =
      nextNewMax > prevNewMax
        ? { action: "place", coord: { ...newCell.coord }, level: nextNewMax }
        : null;

    return { oldOp, newOp };
  }

  /**
   * Removes a holder and returns the resulting cell clear/update operation, or null.
   *
   * @param {string} holderId
   * @returns {null | { action: "clear", coord: { dimId: string, x: number, y: number, z: number } } | { action: "update", coord: { dimId: string, x: number, y: number, z: number }, level: number }}
   */
  removeHolder(holderId) {
    const prev = this.holders.get(holderId);
    if (!prev) {
      return null;
    }
    this.holders.delete(holderId);

    const cell = this.cells.get(prev.key);
    if (!cell) {
      return null;
    }
    const prevMax = this._maxLevelAt(prev.key);
    cell.holders.delete(holderId);

    if (cell.holders.size === 0) {
      this.cells.delete(prev.key);
      return { action: "clear", coord: { ...cell.coord } };
    }

    const nextMax = this._maxLevelAt(prev.key);
    if (nextMax !== prevMax) {
      return { action: "update", coord: { ...cell.coord }, level: nextMax };
    }
    return null;
  }

  /**
   * Returns a deduplicated array of all currently lit coordinates.
   *
   * @returns {Array<{ dimId: string, x: number, y: number, z: number }>}
   */
  getAllActiveCoords() {
    const coords = [];
    for (const cell of this.cells.values()) {
      coords.push({ ...cell.coord });
    }
    return coords;
  }
}
