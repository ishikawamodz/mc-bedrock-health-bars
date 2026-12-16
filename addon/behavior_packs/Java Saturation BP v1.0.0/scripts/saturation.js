import { system, world, GameMode } from "@minecraft/server";

// ── Speed profile ──────────────────────────────────────────
const FOOD_GATE      = 18;   // hunger required for any regen
const FULL_BAR       = 19.9; // float-tolerant "== 20": 1.8's fast lane
const FAST_INTERVAL  = 10;   // ticks per heal, fast lane (0.5s)
const SLOW_INTERVAL  = 80;   // ticks per heal, hunger-only (4s)
const SAT_COST       = 1.5;  // saturation burned per HP
const FAST_FOOD_COST = 0.75; // food burned per fast heal at 0 sat (1.8: 3 exhaustion ÷ 4)
const FOOD_COST      = 1.5;  // food burned per slow heal
const PEACEFUL_EVERY = 20;   // ticks per heal in Peaceful (1s)
// ────────────────────────────────────────────────────────────

const UI_PREFIX = "!js.";
const UI_CLEAR  = "§e";

const timers = new Map(); // playerId -> { fast, slow, peace }

system.run(() => { world.gameRules.naturalRegeneration = false; });
system.runInterval(() => { world.gameRules.naturalRegeneration = false; }, 100); // watchdog

system.runInterval(() => {
    const peaceful = world.getDifficulty() === "Peaceful";

    for (const player of world.getAllPlayers()) {
        if (!player.isValid) continue;
        const id = player.id;

        if (player.getGameMode() !== GameMode.Survival) {
            timers.delete(id);
            player.onScreenDisplay.setActionBar(UI_CLEAR);
            continue;
        }

        const HEALTH = player.getComponent("minecraft:health");
        const SAT    = player.getComponent("minecraft:player.saturation");
        const FOOD   = player.getComponent("minecraft:player.hunger");
        if (!HEALTH || !SAT || !FOOD) continue;

        const sat  = SAT.currentValue;
        const food = FOOD.currentValue;
        player.onScreenDisplay.setActionBar(UI_PREFIX + sat); // RP bar

        const hp = HEALTH.currentValue;
        if (hp <= 0) { timers.delete(id); continue; }
        if (hp >= HEALTH.effectiveMax) continue;

        const state = timers.get(id) ?? { fast: 0, slow: 0, peace: 0 };

        if (peaceful) {
            SAT.setCurrentValue(5);
            if (++state.peace >= PEACEFUL_EVERY) {
                HEALTH.setCurrentValue(Math.min(hp + 1, HEALTH.effectiveMax));
                state.peace = 0;
            }
        } else if (food < FOOD_GATE) {
            timers.delete(id); // too hungry, no regen
            continue;
        } else if (sat > 0 || food >= FULL_BAR) {
            // FAST lane: saturation, or a topped-off bar (1.8 rule)
            state.slow = 0; state.peace = 0;
            if (++state.fast >= FAST_INTERVAL) {
                if (sat > 0) SAT.setCurrentValue(Math.max(sat - SAT_COST, 0));
                else         FOOD.setCurrentValue(Math.max(food - FAST_FOOD_COST, 0));
                HEALTH.setCurrentValue(Math.min(hp + 1, HEALTH.effectiveMax));
                state.fast = 0;
            }
        } else {
            // SLOW lane: bare hunger 18–19.x
            state.fast = 0; state.peace = 0;
            if (++state.slow >= SLOW_INTERVAL) {
                FOOD.setCurrentValue(Math.max(food - FOOD_COST, 0));
                HEALTH.setCurrentValue(Math.min(hp + 1, HEALTH.effectiveMax));
                state.slow = 0;
            }
        }

        timers.set(id, state);
    }
}, 1);

world.afterEvents.playerLeave.subscribe(({ playerId }) => timers.delete(playerId));