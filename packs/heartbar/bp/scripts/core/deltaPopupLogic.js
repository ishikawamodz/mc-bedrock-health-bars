import { resolveMobHeightOffset } from "./billboardLogic.js";
import { isEligibleMobType } from "./entityFilter.js";

export const DELTA_PARTICLE_ID = "ishihb:health_delta";
export const POPUP_MAX_DISTANCE = 32;
export const MAX_POPUPS_PER_TICK = 12;
export const MIN_HEALTH_DELTA = 0.5;
export const MAX_DELTA_VALUE = 9999;
export const ATLAS_WIDTH = 128;
export const ATLAS_HEIGHT = 384;
export const UV_WINDOW_WIDTH = 64;
export const ROW_HEIGHT = 16;
export const GLYPH_ADVANCE_PX = 8;

const DAMAGE_H_SPEED = 0.45;
const DAMAGE_V_SPEED = 1.45;
const DAMAGE_GRAVITY = -0.8;
const HEAL_H_SPEED = 0.18;
const HEAL_V_SPEED = 1.15;
const HEAL_GRAVITY = 0.0;

/**
 * Classifies a health transition into a discrete damage (`"damage"`) or heal (`"heal"`)
 * delta popup, filtering fractional regeneration noise and post-death respawn resets.
 *
 * @param {number} oldValue
 * @param {number} newValue
 * @returns {{ kind: "damage" | "heal", amount: number } | null}
 */
export function computeHealthDelta(oldValue, newValue) {
  if (!Number.isFinite(oldValue) || !Number.isFinite(newValue)) {
    return null;
  }

  const diff = newValue - oldValue;
  if (Math.abs(diff) < MIN_HEALTH_DELTA) {
    return null;
  }

  // Prevent bogus green "+20" popups when an entity respawns from <= 0 HP
  if (diff > 0 && oldValue <= 0) {
    return null;
  }

  const amount = Math.min(MAX_DELTA_VALUE, Math.max(1, Math.round(Math.abs(diff))));
  return {
    kind: diff < 0 ? "damage" : "heal",
    amount,
  };
}

/**
 * Maps a single delta popup character (`'0'..'9'`, `'-'`, `'+'`) to its 0..11 row offset
 * within the damage or heal palette block of `delta_popups.png`.
 *
 * @param {string} ch
 * @returns {number}
 */
function charToGlyphIndex(ch) {
  if (ch >= "0" && ch <= "9") {
    return ch.charCodeAt(0) - 48;
  }
  if (ch === "-") {
    return 10;
  }
  return 11;
}

/**
 * Builds per-character UV window descriptors for a `-X` or `+X` floating particle popup.
 * Each 5x7 Mojangles glyph in `delta_popups.png` occupies `x = 60..66`, and shifting the
 * 64px UV window via `u = 32 - offsetPx` keeps exact integer `u` in `[16, 48]` for all
 * popup lengths `2..5` with zero overlap, zero GPU shimmer, and zero multiplayer mirroring.
 *
 * @param {"damage" | "heal"} kind
 * @param {number} amount
 * @returns {Array<{ char: string, row: number, u: number, v: number }>}
 */
export function buildDeltaPopupChars(kind, amount) {
  if ((kind !== "damage" && kind !== "heal") || !Number.isFinite(amount) || amount < 1) {
    return [];
  }

  const clampedAmount = Math.min(MAX_DELTA_VALUE, Math.max(1, Math.round(amount)));
  const prefix = kind === "heal" ? "+" : "-";
  const chars = [prefix, ...String(clampedAmount)];
  const rowOffset = kind === "heal" ? 12 : 0;
  const mid = (chars.length - 1) / 2;

  return chars.map((char, index) => {
    const row = rowOffset + charToGlyphIndex(char);
    const v = row * ROW_HEIGHT;
    const offsetPx = (index - mid) * GLYPH_ADVANCE_PX;
    const u = UV_WINDOW_WIDTH / 2 - offsetPx;
    return { char, row, u, v };
  });
}

/**
 * Computes deterministic initial velocity `(vx, vy, vz)`, low-gravity acceleration `ay`,
 * and horizontal spawn offset `(ox, oz)` from a `[0, 1)` seed so `-X` / `+X` popups
 * rise smoothly into a readable hover and never sink into mob feet or the ground.
 *
 * @param {"damage" | "heal"} kind
 * @param {number} seed
 * @param {boolean} [isPlayer=false]
 * @returns {{ vx: number, vy: number, vz: number, ay: number, ox: number, oz: number }}
 */
export function computePopupMotion(kind, seed, isPlayer = false) {
  const normalizedSeed = Number.isFinite(seed) ? ((seed % 1) + 1) % 1 : 0;
  const theta = normalizedSeed * Math.PI * 2;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  if (kind === "heal") {
    const radius = isPlayer ? 0.5 : 0.35;
    return {
      vx: cosT * HEAL_H_SPEED,
      vy: HEAL_V_SPEED,
      vz: sinT * HEAL_H_SPEED,
      ay: HEAL_GRAVITY,
      ox: cosT * radius,
      oz: sinT * radius,
    };
  }

  const radius = isPlayer ? 0.5 : 0.4;
  return {
    vx: cosT * DAMAGE_H_SPEED,
    vy: DAMAGE_V_SPEED,
    vz: sinT * DAMAGE_H_SPEED,
    ay: DAMAGE_GRAVITY,
    ox: cosT * radius,
    oz: sinT * radius,
  };
}

/**
 * Computes the world-space spawn origin for a delta popup cleanly above mob/boss heads
 * (`+0.25`) or player head/shoulder (`+0.10`), clamped inside the dimension build height.
 *
 * @param {{
 *   typeId?: string,
 *   location: { x: number, y: number, z: number },
 *   headLocation?: { x: number, y: number, z: number } | null,
 *   ox?: number,
 *   oz?: number,
 *   isPlayer?: boolean,
 *   maxY?: number,
 * }} params
 * @returns {{ x: number, y: number, z: number }}
 */
export function computePopupOrigin({
  typeId = "",
  location,
  headLocation,
  ox = 0,
  oz = 0,
  isPlayer = false,
  maxY = Number.POSITIVE_INFINITY,
}) {
  const heightOffset = resolveMobHeightOffset(typeId, location, headLocation);
  let y = location.y + heightOffset + (isPlayer ? 0.1 : 0.25);
  if (Number.isFinite(maxY)) {
    y = Math.min(y, maxY - 0.1);
  }

  return {
    x: location.x + ox,
    y,
    z: location.z + oz,
  };
}

/**
 * Determines whether a health-change delta popup may be emitted for an entity.
 * Strictly suppresses popups for crouching players, invisible players/mobs,
 * spectator players, excluded non-living entities, and entities beyond `maxDistance`.
 *
 * @param {{
 *   typeId?: unknown,
 *   isSneaking?: boolean,
 *   isInvisible?: boolean,
 *   isSpectator?: boolean,
 *   nearestPlayerDistSq?: number,
 *   maxDistance?: number,
 * }} [state]
 * @returns {boolean}
 */
export function shouldEmitDeltaPopup({
  typeId = "",
  isSneaking = false,
  isInvisible = false,
  isSpectator = false,
  nearestPlayerDistSq = Number.POSITIVE_INFINITY,
  maxDistance = POPUP_MAX_DISTANCE,
} = {}) {
  if (isInvisible) {
    return false;
  }

  if (typeId === "minecraft:player") {
    if (isSneaking || isSpectator) {
      return false;
    }
  } else if (!isEligibleMobType(typeId)) {
    return false;
  }

  return (
    Number.isFinite(maxDistance) &&
    maxDistance >= 0 &&
    Number.isFinite(nearestPlayerDistSq) &&
    nearestPlayerDistSq >= 0 &&
    nearestPlayerDistSq <= maxDistance * maxDistance
  );
}
