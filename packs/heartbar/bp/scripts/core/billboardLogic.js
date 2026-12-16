import { isEligibleMobType } from "./entityFilter.js";
import { VANILLA_NAMETAG_MAX_DISTANCE, formatHealthValue } from "./healthFormat.js";

export const BILLBOARD_ENTITY_ID = "ishihb:health_billboard";
export const MAX_BILLBOARD_HP = 9999;
export const MAX_ACTIVE_BILLBOARDS = 32;
export const HEARTBEAT_INTERVAL_TICKS = 20;
export const RANGE_SCAN_INTERVAL_TICKS = 20;
export const TELEPORT_EPSILON_SQ = 0.0004;
export const CLOSE_SYNC_DISTANCE = 24;
export const CLOSE_SYNC_DIST_SQ = CLOSE_SYNC_DISTANCE * CLOSE_SYNC_DISTANCE;
export const CACHE_REFRESH_INTERVAL_TICKS = 20;

export const BOSS_HEIGHT_OFFSETS = Object.freeze({
  "minecraft:ender_dragon": 4.5,
  "minecraft:ghast": 4.1,
  "minecraft:wither": 3.1,
  "minecraft:warden": 2.8,
});

const MIN_HEAD_OFFSET = 0.35;
const FALLBACK_HEAD_OFFSET = 1.0;
const BASE_CLEARANCE = 0.5;
const CUSTOM_NAME_EXTRA_CLEARANCE = 0.25;
const MIN_ANCHOR_HEIGHT = 0.85;

/**
 * Clamps and normalizes mob health into integer billboard sync properties (`1..9999`),
 * preserving the damaged-mob display invariant (damaged mobs never show `0/max` or `max/max`).
 *
 * @param {number} current
 * @param {number} max
 * @returns {{ hp: number, maxHp: number, isDamaged: boolean }}
 */
export function clampBillboardHealth(current, max) {
  const v = formatHealthValue(current, max);
  if (v.max === 0) {
    return { hp: 0, maxHp: 1, isDamaged: false };
  }

  const maxHp = Math.min(MAX_BILLBOARD_HP, Math.max(1, v.max));
  let hp;
  if (!v.isFull && v.current > 0) {
    hp = Math.min(v.current, maxHp > 1 ? maxHp - 1 : 1);
  } else {
    hp = Math.min(v.current, maxHp);
  }

  return {
    hp,
    maxHp,
    isDamaged: v.max > 0 && hp > 0 && !v.isFull,
  };
}

/**
 * Determines whether a mob should have an active damaged-mob passive billboard.
 * Enforces mob eligibility, visibility (no invisibility effect), damaged health state,
 * and exact 64-block player proximity parity.
 *
 * @param {{
 *   typeId?: unknown,
 *   isInvisible?: boolean,
 *   currentHealth?: number,
 *   maxHealth?: number,
 *   nearestPlayerDistSq?: number,
 *   maxDistance?: number,
 * }} [state]
 * @returns {boolean}
 */
export function shouldMobHaveBillboard({
  typeId = "",
  isInvisible = false,
  currentHealth = 0,
  maxHealth = 0,
  nearestPlayerDistSq = Number.POSITIVE_INFINITY,
  maxDistance = VANILLA_NAMETAG_MAX_DISTANCE,
} = {}) {
  if (!isEligibleMobType(typeId) || isInvisible) {
    return false;
  }
  if (!Number.isFinite(maxDistance) || maxDistance < 0) {
    return false;
  }
  if (!Number.isFinite(nearestPlayerDistSq) || nearestPlayerDistSq < 0) {
    return false;
  }
  if (nearestPlayerDistSq > maxDistance * maxDistance) {
    return false;
  }
  return clampBillboardHealth(currentHealth, maxHealth).isDamaged;
}

/**
 * Resolves a mob's vertical height offset above `location.y`, using dedicated overrides
 * for tall/flying bosses so billboards and popups never dip into dragon necks or ghast cubes.
 *
 * @param {string | undefined} typeId
 * @param {{ x: number, y: number, z: number } | null | undefined} location
 * @param {{ x: number, y: number, z: number } | null | undefined} headLocation
 * @returns {number}
 */
export function resolveMobHeightOffset(typeId, location, headLocation) {
  const rawHeadOffset =
    headLocation &&
    Number.isFinite(headLocation.y) &&
    location &&
    Number.isFinite(location.y)
      ? headLocation.y - location.y
      : Number.NaN;

  if (typeId === "minecraft:ender_dragon") {
    return BOSS_HEIGHT_OFFSETS["minecraft:ender_dragon"];
  }
  if (typeId === "minecraft:ghast") {
    return BOSS_HEIGHT_OFFSETS["minecraft:ghast"];
  }
  if (typeId === "minecraft:wither") {
    const base = BOSS_HEIGHT_OFFSETS["minecraft:wither"];
    return Number.isFinite(rawHeadOffset) ? Math.max(base, rawHeadOffset + 0.35) : base;
  }
  if (typeId === "minecraft:warden") {
    const base = BOSS_HEIGHT_OFFSETS["minecraft:warden"];
    return Number.isFinite(rawHeadOffset) ? Math.max(base, rawHeadOffset + 0.15) : base;
  }

  return Number.isFinite(rawHeadOffset)
    ? Math.max(MIN_HEAD_OFFSET, rawHeadOffset)
    : FALLBACK_HEAD_OFFSET;
}

/**
 * Computes the world-space anchor position for a mob's floating billboard from a pre-resolved
 * vertical height offset, lifting slightly higher when an anvil custom name is present and
 * clamping cleanly inside the dimension's build height.
 *
 * @param {{
 *   location: { x: number, y: number, z: number },
 *   heightOffset: number,
 *   hasCustomName?: boolean,
 *   maxY?: number,
 * }} params
 * @returns {{ x: number, y: number, z: number }}
 */
export function computeAnchorFromHeightOffset({
  location,
  heightOffset,
  hasCustomName = false,
  maxY = Number.POSITIVE_INFINITY,
}) {
  const safeOffset = Number.isFinite(heightOffset) ? heightOffset : FALLBACK_HEAD_OFFSET;
  const clearance = BASE_CLEARANCE + (hasCustomName ? CUSTOM_NAME_EXTRA_CLEARANCE : 0);
  let y = Math.max(location.y + MIN_ANCHOR_HEIGHT, location.y + safeOffset + clearance);
  if (Number.isFinite(maxY)) {
    y = Math.min(y, maxY - 0.1);
  }

  return {
    x: location.x,
    y,
    z: location.z,
  };
}

/**
 * Computes the world-space anchor position for a mob's floating billboard using its
 * resolved height offset (with boss overrides), lifting slightly higher when an anvil
 * custom name is present, and clamping cleanly inside the dimension's build height.
 *
 * @param {{
 *   typeId?: string,
 *   location: { x: number, y: number, z: number },
 *   headLocation?: { x: number, y: number, z: number } | null,
 *   hasCustomName?: boolean,
 *   maxY?: number,
 * }} params
 * @returns {{ x: number, y: number, z: number }}
 */
export function computeBillboardAnchor({
  typeId = "",
  location,
  headLocation,
  hasCustomName = false,
  maxY = Number.POSITIVE_INFINITY,
}) {
  const heightOffset = resolveMobHeightOffset(typeId, location, headLocation);
  return computeAnchorFromHeightOffset({
    location,
    heightOffset,
    hasCustomName,
    maxY,
  });
}

/**
 * Determines whether an active billboard should synchronize its position on `currentTick`.
 * Close (<=24 blocks) and hover-owned billboards update at full 20 Hz; distant passive
 * billboards (24-64 blocks) update at 10 Hz (even ticks) to halve server teleport traffic.
 *
 * @param {{ isClose?: boolean, isHoverOwned?: boolean, currentTick?: number }} [params]
 * @returns {boolean}
 */
export function shouldSyncBillboardOnTick({
  isClose = true,
  isHoverOwned = false,
  currentTick = 0,
} = {}) {
  return Boolean(isClose || isHoverOwned || (currentTick & 1) === 0);
}

/**
 * Returns true if the billboard anchor has moved by at least `sqrt(epsilonSq)` blocks,
 * preventing redundant per-tick teleport packets on stationary mobs.
 *
 * @param {{ x: number, y: number, z: number } | null | undefined} prevPos
 * @param {{ x: number, y: number, z: number } | null | undefined} nextPos
 * @param {number} [epsilonSq=TELEPORT_EPSILON_SQ]
 * @returns {boolean}
 */
export function hasMovedEnough(prevPos, nextPos, epsilonSq = TELEPORT_EPSILON_SQ) {
  if (!prevPos || !nextPos) {
    return true;
  }
  const dx = nextPos.x - prevPos.x;
  const dy = nextPos.y - prevPos.y;
  const dz = nextPos.z - prevPos.z;
  return dx * dx + dy * dy + dz * dz >= epsilonSq;
}

/**
 * Deterministically selects up to `maxCount` nearest candidate IDs sorted ascending
 * by squared distance with lexicographic ID tie-breaking.
 *
 * @param {Array<{ id: string, distSq: number }>} candidates
 * @param {number} [maxCount=MAX_ACTIVE_BILLBOARDS]
 * @returns {Set<string>}
 */
export function selectBillboardsWithinCap(candidates, maxCount = MAX_ACTIVE_BILLBOARDS) {
  const selected = new Set();
  if (!Array.isArray(candidates) || maxCount <= 0) {
    return selected;
  }

  const valid = candidates.filter(
    (c) => c && typeof c.id === "string" && Number.isFinite(c.distSq) && c.distSq >= 0,
  );

  valid.sort((a, b) => {
    if (a.distSq !== b.distSq) {
      return a.distSq - b.distSq;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const limit = Math.min(maxCount, valid.length);
  for (let i = 0; i < limit; i++) {
    selected.add(valid[i].id);
  }
  return selected;
}

/**
 * Determines whether an active billboard should be evicted after a periodic range scan.
 * Never evicts billboards actively held by hover viewers (bypasses the 32-mob farm cap),
 * and prevents transient eviction when a dimension scan fails while players remain present.
 *
 * @param {{
 *   mobId: string,
 *   dimensionId: string,
 *   allowedIds: Set<string>,
 *   scannedDimIds: Set<string>,
 *   activePlayerDimIds: Set<string>,
 *   hasHoverViewers?: boolean,
 * }} params
 * @returns {boolean}
 */
export function shouldEvictBillboard({
  mobId,
  dimensionId,
  allowedIds,
  scannedDimIds,
  activePlayerDimIds,
  hasHoverViewers = false,
}) {
  if (hasHoverViewers) {
    return false;
  }
  return !allowedIds.has(mobId) && (scannedDimIds.has(dimensionId) || !activePlayerDimIds.has(dimensionId));
}

/**
 * Determines whether a damaged-owned billboard that also has active hover viewers should be
 * demoted back to private hover-only mode after a periodic range scan.
 * Prevents a transient dimension scan failure from demoting a healthy damaged billboard.
 *
 * @param {{
 *   mobId: string,
 *   dimensionId: string,
 *   allowedIds: Set<string>,
 *   scannedDimIds: Set<string>,
 *   activePlayerDimIds: Set<string>,
 *   hasHoverViewers?: boolean,
 * }} params
 * @returns {boolean}
 */
export function shouldDemoteDamagedBillboard({
  mobId,
  dimensionId,
  allowedIds,
  scannedDimIds,
  activePlayerDimIds,
  hasHoverViewers = false,
}) {
  return Boolean(
    hasHoverViewers &&
      !allowedIds.has(mobId) &&
      (scannedDimIds.has(dimensionId) || !activePlayerDimIds.has(dimensionId)),
  );
}

/**
 * Alternates between the two BP TTL timer component groups so Bedrock reliably
 * resets the 2.5s `minecraft:timer` countdown on every heartbeat.
 *
 * @param {string} lastGroup
 * @returns {{ group: "a" | "b", event: "ishihb:heartbeat_a" | "ishihb:heartbeat_b" }}
 */
export function nextHeartbeatEvent(lastGroup) {
  if (lastGroup === "a") {
    return { group: "b", event: "ishihb:heartbeat_b" };
  }
  return { group: "a", event: "ishihb:heartbeat_a" };
}

/**
 * Exact JavaScript twin of the RP client entity `pre_animation` Molang digit-packing formula.
 * Slot values `0..9` map to digits `'0'..'9'`, and `10` maps to `'/'`.
 *
 * @param {number} hp
 * @param {number} maxHp
 * @returns {{ visible: boolean, len: number, centerX: number, slots: number[] }}
 */
export function packBillboardGlyphSlots(hp, maxHp) {
  const safeHp = Number.isFinite(hp) ? Math.floor(hp) : 0;
  const safeMax = Number.isFinite(maxHp) ? Math.floor(maxHp) : 1;

  const vHp = Math.min(MAX_BILLBOARD_HP, Math.max(0, safeHp));
  const vMax = Math.min(MAX_BILLBOARD_HP, Math.max(1, safeMax));
  const visible = vHp > 0 && vMax > 0;

  const hpLen = vHp >= 1000 ? 4 : vHp >= 100 ? 3 : vHp >= 10 ? 2 : 1;
  const maxLen = vMax >= 1000 ? 4 : vMax >= 100 ? 3 : vMax >= 10 ? 2 : 1;
  const len = hpLen + 1 + maxLen;
  const centerX = 3.4 + len * 1.4;

  const hpD4 = Math.floor(vHp / 1000) % 10;
  const hpD3 = Math.floor(vHp / 100) % 10;
  const hpD2 = Math.floor(vHp / 10) % 10;
  const hpD1 = vHp % 10;

  const h1 = hpLen === 4 ? hpD4 : hpLen === 3 ? hpD3 : hpLen === 2 ? hpD2 : hpD1;
  const h2 = hpLen === 4 ? hpD3 : hpLen === 3 ? hpD2 : hpLen === 2 ? hpD1 : 0;
  const h3 = hpLen === 4 ? hpD2 : hpLen === 3 ? hpD1 : 0;
  const h4 = hpLen === 4 ? hpD1 : 0;

  const maxD4 = Math.floor(vMax / 1000) % 10;
  const maxD3 = Math.floor(vMax / 100) % 10;
  const maxD2 = Math.floor(vMax / 10) % 10;
  const maxD1 = vMax % 10;

  const m1 = maxLen === 4 ? maxD4 : maxLen === 3 ? maxD3 : maxLen === 2 ? maxD2 : maxD1;
  const m2 = maxLen === 4 ? maxD3 : maxLen === 3 ? maxD2 : maxLen === 2 ? maxD1 : 0;
  const m3 = maxLen === 4 ? maxD2 : maxLen === 3 ? maxD1 : 0;
  const m4 = maxLen === 4 ? maxD1 : 0;

  const c1 = h1;
  const c2 = hpLen === 1 ? 10 : h2;
  const c3 = hpLen === 1 ? m1 : hpLen === 2 ? 10 : h3;
  const c4 = hpLen === 1 ? m2 : hpLen === 2 ? m1 : hpLen === 3 ? 10 : h4;
  const c5 = hpLen === 1 ? m3 : hpLen === 2 ? m2 : hpLen === 3 ? m1 : 10;
  const c6 = hpLen === 1 ? m4 : hpLen === 2 ? m3 : hpLen === 3 ? m2 : m1;
  const c7 = hpLen === 2 ? m4 : hpLen === 3 ? m3 : m2;
  const c8 = hpLen === 3 ? m4 : m3;
  const c9 = m4;

  const packed = [c1, c2, c3, c4, c5, c6, c7, c8, c9];

  return {
    visible,
    len,
    centerX,
    slots: visible ? packed.slice(0, len) : [],
  };
}
