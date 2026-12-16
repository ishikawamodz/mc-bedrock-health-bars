/**
 * Pure Java-style saturation HUD & regeneration state machine.
 * Zero @minecraft/server runtime imports so all rules are unit-testable in Node.
 */

export const POLL_INTERVAL_TICKS = 2;
export const UI_PREFIX = "!js.";
export const UI_CLEAR = "!js.0";
export const HUD_KEEPALIVE_TICKS = 40;
export const FULL_HP_EPSILON = 1e-4;

export const FOOD_GATE = 18;
export const FULL_BAR = 19.9;
export const FAST_INTERVAL = 10;
export const SLOW_INTERVAL = 80;
export const SAT_COST = 1.5;
export const FAST_FOOD_COST = 0.75;
export const FOOD_COST = 1.5;
export const PEACEFUL_EVERY = 20;
export const PEACEFUL_MIN_SAT = 5;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Returns true if the world difficulty string represents Peaceful mode.
 *
 * @param {unknown} difficulty
 * @returns {boolean}
 */
export function isPeacefulDifficulty(difficulty) {
  return String(difficulty ?? "").trim().toLowerCase() === "peaceful";
}

/**
 * Returns true if the player's game mode participates in Java saturation HUD & regen
 * (Survival and Adventure). Creative and Spectator return false.
 *
 * @param {unknown} gameMode
 * @returns {boolean}
 */
export function isRegenGameMode(gameMode) {
  const normalized = String(gameMode ?? "").trim().toLowerCase();
  return normalized === "survival" || normalized === "adventure";
}

/**
 * Converts a continuous saturation value into the discrete 0..20 half-drumstick step
 * matching the JSON-UI `val > $i` ($i = 0..19) visibility thresholds.
 *
 * @param {unknown} saturation
 * @returns {number}
 */
export function computeDisplayedSaturationStep(saturation) {
  if (typeof saturation !== "number" || !Number.isFinite(saturation) || saturation <= 0) {
    return 0;
  }
  return Math.min(20, Math.max(0, Math.ceil(saturation)));
}

/**
 * Determines whether a saturation HUD actionbar packet should be sent this tick.
 * Sends immediately on any step change (including >0 -> 0 clear), stays silent while
 * at 0 saturation, and refreshes positive bars before the 3.0s vanilla auto-destroy.
 *
 * @param {{
 *   step: number,
 *   lastSentStep: number | null,
 *   currentTick: number,
 *   lastSentTick: number | null,
 *   keepAliveTicks?: number
 * }} params
 * @returns {boolean}
 */
export function shouldSendSaturationHud({
  step,
  lastSentStep,
  currentTick,
  lastSentTick,
  keepAliveTicks = HUD_KEEPALIVE_TICKS,
}) {
  if (step === 0) {
    return lastSentStep !== null && lastSentStep > 0;
  }
  if (step !== lastSentStep) {
    return true;
  }
  if (typeof lastSentTick !== "number" || !Number.isFinite(lastSentTick)) {
    return true;
  }
  return currentTick - lastSentTick >= keepAliveTicks;
}

/**
 * Advances one regeneration step for a player in Survival/Adventure mode.
 * Pure, clamped, and immune to 32-bit float HP dust and stale regen timers.
 *
 * @param {{
 *   hp: number,
 *   maxHp: number,
 *   food: number,
 *   maxFood?: number,
 *   sat: number,
 *   maxSat?: number,
 *   peaceful: boolean,
 *   timer: { fast: number, slow: number, peace: number } | null | undefined,
 *   deltaTicks?: number
 * }} params
 * @returns {{
 *   nextTimer: { fast: number, slow: number, peace: number } | null,
 *   nextHp: number,
 *   nextFood: number,
 *   nextSat: number
 * }}
 */
export function stepRegeneration({
  hp,
  maxHp,
  food,
  maxFood = 20,
  sat,
  maxSat = 20,
  peaceful,
  timer,
  deltaTicks = POLL_INTERVAL_TICKS,
}) {
  const safeMaxHp = Number.isFinite(maxHp) && maxHp > 0 ? maxHp : 20;
  const safeMaxFood = Number.isFinite(maxFood) && maxFood >= 0 ? maxFood : 20;
  const safeMaxSat = Number.isFinite(maxSat) && maxSat >= 0 ? maxSat : 20;
  const step = Number.isFinite(deltaTicks) && deltaTicks > 0 ? deltaTicks : POLL_INTERVAL_TICKS;

  let nextHp = clamp(Number.isFinite(hp) ? hp : 0, 0, safeMaxHp);
  let nextFood = clamp(Number.isFinite(food) ? food : 0, 0, safeMaxFood);
  let nextSat = clamp(Number.isFinite(sat) ? sat : 0, 0, safeMaxSat);

  // Dead or full HP (within float-dust epsilon): clear any stale regeneration timer
  if (nextHp <= 0 || nextHp >= safeMaxHp - FULL_HP_EPSILON) {
    return {
      nextTimer: null,
      nextHp,
      nextFood,
      nextSat,
    };
  }

  const state = timer
    ? {
        fast: Number.isFinite(timer.fast) ? timer.fast : 0,
        slow: Number.isFinite(timer.slow) ? timer.slow : 0,
        peace: Number.isFinite(timer.peace) ? timer.peace : 0,
      }
    : { fast: 0, slow: 0, peace: 0 };

  if (peaceful) {
    const minPeaceSat = Math.min(safeMaxSat, PEACEFUL_MIN_SAT);
    if (nextSat < minPeaceSat) {
      nextSat = minPeaceSat;
    }
    state.fast = 0;
    state.slow = 0;
    state.peace += step;
    if (state.peace >= PEACEFUL_EVERY) {
      nextHp = clamp(nextHp + 1, 0, safeMaxHp);
      state.peace = 0;
    }
    return { nextTimer: state, nextHp, nextFood, nextSat };
  }

  if (nextFood < FOOD_GATE) {
    return { nextTimer: null, nextHp, nextFood, nextSat };
  }

  if (nextSat > 0 || nextFood >= FULL_BAR) {
    // Fast lane: saturation available, or topped-off hunger bar
    state.slow = 0;
    state.peace = 0;
    state.fast += step;
    if (state.fast >= FAST_INTERVAL) {
      if (nextSat > 0) {
        nextSat = clamp(nextSat - SAT_COST, 0, safeMaxSat);
      } else {
        nextFood = clamp(nextFood - FAST_FOOD_COST, 0, safeMaxFood);
      }
      nextHp = clamp(nextHp + 1, 0, safeMaxHp);
      state.fast = 0;
    }
    return { nextTimer: state, nextHp, nextFood, nextSat };
  }

  // Slow lane: hunger 18..19.8 with 0 saturation
  state.fast = 0;
  state.peace = 0;
  state.slow += step;
  if (state.slow >= SLOW_INTERVAL) {
    nextFood = clamp(nextFood - FOOD_COST, 0, safeMaxFood);
    nextHp = clamp(nextHp + 1, 0, safeMaxHp);
    state.slow = 0;
  }
  return { nextTimer: state, nextHp, nextFood, nextSat };
}
