import { isEligibleMobType } from "./entityFilter.js";
import { VANILLA_NAMETAG_MAX_DISTANCE, formatHealthValue } from "./healthFormat.js";

export const BILLBOARD_ENTITY_ID = "ishihb:health_billboard";
export const MAX_BILLBOARD_HP = 9999;
export const MAX_ACTIVE_BILLBOARDS = 32;
export const HEARTBEAT_INTERVAL_TICKS = 20;
export const RANGE_SCAN_INTERVAL_TICKS = 20;
export const TELEPORT_EPSILON_SQ = 0.0004;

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
 * Computes the world-space anchor position for a damaged mob's floating billboard
 * using its real head height, lifting slightly higher when an anvil custom name is present.
 *
 * @param {{
 *   location: { x: number, y: number, z: number },
 *   headLocation?: { x: number, y: number, z: number } | null,
 *   hasCustomName?: boolean,
 *   maxY?: number,
 * }} params
 * @returns {{ x: number, y: number, z: number }}
 */
export function computeBillboardAnchor({
  location,
  headLocation,
  hasCustomName = false,
  maxY = Number.POSITIVE_INFINITY,
}) {
  const headOffset =
    headLocation && Number.isFinite(headLocation.y)
      ? Math.max(MIN_HEAD_OFFSET, headLocation.y - location.y)
      : FALLBACK_HEAD_OFFSET;

  const clearance = BASE_CLEARANCE + (hasCustomName ? CUSTOM_NAME_EXTRA_CLEARANCE : 0);
  let y = Math.max(location.y + MIN_ANCHOR_HEIGHT, location.y + headOffset + clearance);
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
 * Prevents transient eviction when a dimension scan fails while players are still present
 * in that dimension.
 *
 * @param {{
 *   mobId: string,
 *   dimensionId: string,
 *   allowedIds: Set<string>,
 *   scannedDimIds: Set<string>,
 *   activePlayerDimIds: Set<string>,
 * }} params
 * @returns {boolean}
 */
export function shouldEvictBillboard({
  mobId,
  dimensionId,
  allowedIds,
  scannedDimIds,
  activePlayerDimIds,
}) {
  return !allowedIds.has(mobId) && (scannedDimIds.has(dimensionId) || !activePlayerDimIds.has(dimensionId));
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
  const centerX = 3.6 + len * 1.6;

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
