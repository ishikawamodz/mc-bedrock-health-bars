// @ts-check

/** @typedef {{ x: number, y: number, z: number }} Vec3 */

/**
 * Squared distance between two points.
 * @param {Vec3} a
 * @param {Vec3} b
 */
export function distSq(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Runs `fn` and returns its result, or `fallback` if it throws. Entities can become
 * invalid between (and even within) ticks, so nearly every entity access goes through here.
 * @template T, [F=undefined]
 * @param {() => T} fn
 * @param {F} [fallback]
 * @returns {T | F}
 */
export function attempt(fn, fallback) {
  try {
    return fn();
  } catch {
    return /** @type {F} */ (fallback);
  }
}

/**
 * "minecraft:chicken" -> "chicken"
 * @param {string} typeId
 */
export function shortId(typeId) {
  return typeId.startsWith("minecraft:") ? typeId.slice("minecraft:".length) : typeId;
}

/**
 * Measures time actually spent working inside a generator job, excluding the ticks
 * it sleeps between slices.
 * @param {() => number} clock
 */
export function createSliceTimer(clock) {
  let active = 0;
  let mark = clock();
  let running = true;
  return {
    pause() {
      if (running) {
        active += clock() - mark;
        running = false;
      }
    },
    resume() {
      mark = clock();
      running = true;
    },
    /** @returns {number} total active milliseconds */
    stop() {
      this.pause();
      return active;
    },
  };
}
