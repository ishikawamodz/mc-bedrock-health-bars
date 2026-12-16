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

const DAMAGE_SPEED = 1.7;
const DAMAGE_GRAVITY = -4.2;
const HEAL_SPEED = 1.0;
const HEAL_GRAVITY = -0.6;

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
 * Each glyph in `delta_popups.png` is centered at `x = 64` (opaque span `60..67`), and
 * shifting the 64px UV window left/right via `u = 32 - offsetPx` places every character
 * cleanly side-by-side across the `rotate_xyz` billboard without overlap or mirroring.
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
 * Computes deterministic initial velocity `(vx, vy, vz)`, vertical acceleration `ay`,
 * and horizontal spawn offset `(ox, oz)` from a `[0, 1)` seed so all characters in one
 * popup move identically as a single crisp word.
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
    const rx = cosT * 0.15;
    const ry = 0.98;
    const rz = sinT * 0.15;
    const norm = Math.hypot(rx, ry, rz);
    const radius = isPlayer ? 0.42 : 0.22;
    return {
      vx: (rx / norm) * HEAL_SPEED,
      vy: (ry / norm) * HEAL_SPEED,
      vz: (rz / norm) * HEAL_SPEED,
      ay: HEAL_GRAVITY,
      ox: cosT * radius,
      oz: sinT * radius,
    };
  }

  const rx = cosT * 0.42;
  const ry = 0.88;
  const rz = sinT * 0.42;
  const norm = Math.hypot(rx, ry, rz);
  const radius = isPlayer ? 0.42 : 0.28;
  return {
    vx: (rx / norm) * DAMAGE_SPEED,
    vy: (ry / norm) * DAMAGE_SPEED,
    vz: (rz / norm) * DAMAGE_SPEED,
    ay: DAMAGE_GRAVITY,
    ox: cosT * radius,
    oz: sinT * radius,
  };
}

/**
 * Computes the world-space spawn origin for a delta popup: chest height (`0.62`) on
 * players so first-person damage never clips the camera, and upper body (`0.72`) on mobs
 * clear of the overhead health bar, clamped below dimension build height `maxY`.
 *
 * @param {{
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
  location,
  headLocation,
  ox = 0,
  oz = 0,
  isPlayer = false,
  maxY = Number.POSITIVE_INFINITY,
}) {
  const headOffset =
    headLocation && Number.isFinite(headLocation.y)
      ? Math.max(0.4, headLocation.y - location.y)
      : 1.0;

  const heightFactor = isPlayer ? 0.62 : 0.72;
  let y = location.y + headOffset * heightFactor;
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
