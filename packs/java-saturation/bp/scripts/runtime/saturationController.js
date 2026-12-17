import { system, world } from "@minecraft/server";
import {
  POLL_INTERVAL_TICKS,
  UI_CLEAR,
  UI_PREFIX,
  computeDisplayedSaturationStep,
  isPeacefulDifficulty,
  isRegenGameMode,
  shouldSendSaturationHud,
  stepRegeneration,
} from "../core/saturationLogic.js";

const NATURAL_REGEN_WATCHDOG_TICKS = 100;
const WRITE_EPSILON = 1e-6;

let started = false;

/**
 * Disables vanilla naturalRegeneration only when not already false to avoid redundant rule writes.
 */
function ensureNaturalRegenDisabled() {
  try {
    if (world.gameRules.naturalRegeneration !== false) {
      world.gameRules.naturalRegeneration = false;
    }
  } catch {
    // Ignore transient gameRule errors during world startup/shutdown
  }
}

/**
 * Applies a diff-only, bounds-clamped component value write.
 *
 * @param {any} component
 * @param {number} currentVal
 * @param {number} nextVal
 */
function applyClampedValue(component, currentVal, nextVal) {
  if (Math.abs(nextVal - currentVal) <= WRITE_EPSILON) {
    return;
  }
  const minBound = Number.isFinite(component.effectiveMin) ? component.effectiveMin : 0;
  const maxBound = Number.isFinite(component.effectiveMax) ? component.effectiveMax : nextVal;
  const clamped = Math.min(maxBound, Math.max(minBound, nextVal));
  if (Math.abs(clamped - currentVal) <= WRITE_EPSILON) {
    return;
  }
  try {
    component.setCurrentValue(clamped);
  } catch {
    // Ignore transient out-of-bounds or invalid-entity component writes
  }
}

/**
 * Starts the Java Saturation runtime controller. Safe to invoke from worldLoad.
 */
export function startSaturationController() {
  if (started) {
    return;
  }
  started = true;

  /** @type {Map<string, { timer: { fast: number, slow: number, peace: number } | null, lastSentStep: number | null, lastSentTick: number | null, wasActive: boolean }>} */
  const playerStates = new Map();

  ensureNaturalRegenDisabled();
  system.runInterval(ensureNaturalRegenDisabled, NATURAL_REGEN_WATCHDOG_TICKS);

  system.runInterval(() => {
    const tick = system.currentTick;
    let peaceful = false;
    try {
      peaceful = isPeacefulDifficulty(world.getDifficulty());
    } catch {
      peaceful = false;
    }

    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return;
    }

    for (const player of players) {
      if (!player || !player.isValid) {
        continue;
      }

      try {
        const id = player.id;
        let state = playerStates.get(id);
        if (!state) {
          state = {
            timer: null,
            lastSentStep: null,
            lastSentTick: null,
            wasActive: false,
          };
          playerStates.set(id, state);
        }

        const gameMode = player.getGameMode();
        if (!isRegenGameMode(gameMode)) {
          state.timer = null;
          if (state.wasActive === true && state.lastSentStep !== null && state.lastSentStep > 0) {
            try {
              player.onScreenDisplay.setActionBar(UI_CLEAR);
            } catch {
              // Ignore transient actionbar errors
            }
          }
          state.wasActive = false;
          state.lastSentStep = null;
          state.lastSentTick = null;
          continue;
        }

        const HEALTH = player.getComponent("minecraft:health");
        const SAT = player.getComponent("minecraft:player.saturation");
        const FOOD = player.getComponent("minecraft:player.hunger");
        if (!HEALTH || !SAT || !FOOD) {
          continue;
        }

        const hp = HEALTH.currentValue;
        const food = FOOD.currentValue;
        const sat = SAT.currentValue;

        const result = stepRegeneration({
          hp,
          maxHp: HEALTH.effectiveMax,
          food,
          maxFood: FOOD.effectiveMax,
          sat,
          maxSat: SAT.effectiveMax,
          peaceful,
          timer: state.timer,
          deltaTicks: POLL_INTERVAL_TICKS,
        });

        state.timer = result.nextTimer;

        applyClampedValue(SAT, sat, result.nextSat);
        applyClampedValue(FOOD, food, result.nextFood);
        applyClampedValue(HEALTH, hp, result.nextHp);

        const step = computeDisplayedSaturationStep(result.nextSat);
        if (
          shouldSendSaturationHud({
            step,
            lastSentStep: state.lastSentStep,
            currentTick: tick,
            lastSentTick: state.lastSentTick,
          })
        ) {
          try {
            player.onScreenDisplay.setActionBar(UI_PREFIX + step);
            state.lastSentStep = step;
            state.lastSentTick = tick;
            state.wasActive = true;
          } catch {
            // Ignore transient actionbar write failures
          }
        }
      } catch {
        // Isolate transient per-player errors (e.g. mid-tick disconnect)
      }
    }
  }, POLL_INTERVAL_TICKS);

  world.afterEvents.playerLeave.subscribe((event) => {
    playerStates.delete(event.playerId);
  });
}
