import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FAST_FOOD_COST,
  FAST_INTERVAL,
  FOOD_COST,
  FOOD_GATE,
  FULL_BAR,
  FULL_HP_EPSILON,
  HUD_KEEPALIVE_TICKS,
  PEACEFUL_EVERY,
  PEACEFUL_MIN_SAT,
  POLL_INTERVAL_TICKS,
  SAT_COST,
  SLOW_INTERVAL,
  UI_CLEAR,
  UI_PREFIX,
  computeDisplayedSaturationStep,
  isPeacefulDifficulty,
  isRegenGameMode,
  shouldSendSaturationHud,
  stepRegeneration,
} from "../../packs/java-saturation/bp/scripts/core/saturationLogic.js";

describe("java-saturation saturationLogic", () => {
  it("exports locked timing and regeneration constants", () => {
    assert.equal(POLL_INTERVAL_TICKS, 2);
    assert.equal(UI_PREFIX, "!js.");
    assert.equal(UI_CLEAR, "!js.0");
    assert.equal(HUD_KEEPALIVE_TICKS, 40);
    assert.equal(FULL_HP_EPSILON, 1e-4);
    assert.equal(FOOD_GATE, 18);
    assert.equal(FULL_BAR, 19.9);
    assert.equal(FAST_INTERVAL, 10);
    assert.equal(SLOW_INTERVAL, 80);
    assert.equal(SAT_COST, 1.5);
    assert.equal(FAST_FOOD_COST, 0.75);
    assert.equal(FOOD_COST, 1.5);
    assert.equal(PEACEFUL_EVERY, 20);
    assert.equal(PEACEFUL_MIN_SAT, 5);
  });

  it("matches Peaceful difficulty case-insensitively", () => {
    assert.equal(isPeacefulDifficulty("Peaceful"), true);
    assert.equal(isPeacefulDifficulty("peaceful"), true);
    assert.equal(isPeacefulDifficulty("  PEACEFUL "), true);
    assert.equal(isPeacefulDifficulty("Easy"), false);
    assert.equal(isPeacefulDifficulty("Normal"), false);
    assert.equal(isPeacefulDifficulty("Hard"), false);
    assert.equal(isPeacefulDifficulty(null), false);
    assert.equal(isPeacefulDifficulty(undefined), false);
  });

  it("enables regen/HUD for Survival and Adventure, and disables for Creative and Spectator", () => {
    assert.equal(isRegenGameMode("Survival"), true);
    assert.equal(isRegenGameMode("survival"), true);
    assert.equal(isRegenGameMode("Adventure"), true);
    assert.equal(isRegenGameMode("adventure"), true);
    assert.equal(isRegenGameMode("Creative"), false);
    assert.equal(isRegenGameMode("creative"), false);
    assert.equal(isRegenGameMode("Spectator"), false);
    assert.equal(isRegenGameMode("spectator"), false);
    assert.equal(isRegenGameMode(undefined), false);
  });

  it("maps continuous saturation to exact 0..20 JSON-UI steps", () => {
    assert.equal(computeDisplayedSaturationStep(0), 0);
    assert.equal(computeDisplayedSaturationStep(-2), 0);
    assert.equal(computeDisplayedSaturationStep(Number.NaN), 0);
    assert.equal(computeDisplayedSaturationStep(0.1), 1);
    assert.equal(computeDisplayedSaturationStep(1.0), 1);
    assert.equal(computeDisplayedSaturationStep(1.2), 2);
    assert.equal(computeDisplayedSaturationStep(19.1), 20);
    assert.equal(computeDisplayedSaturationStep(20), 20);
    assert.equal(computeDisplayedSaturationStep(25), 20);
  });

  it("sends HUD updates on change, stays silent at 0, and refreshes positive bars at 40-tick keep-alive", () => {
    // First-time init or value changes always send
    assert.equal(
      shouldSendSaturationHud({ step: 5, lastSentStep: null, currentTick: 0, lastSentTick: null }),
      true,
    );
    assert.equal(
      shouldSendSaturationHud({ step: 4, lastSentStep: 5, currentTick: 2, lastSentTick: 0 }),
      true,
    );
    // Joining at 0 saturation emits zero !js.0 packet
    assert.equal(
      shouldSendSaturationHud({ step: 0, lastSentStep: null, currentTick: 0, lastSentTick: null }),
      false,
    );
    // Dropping from positive saturation to 0 clears immediately
    assert.equal(
      shouldSendSaturationHud({ step: 0, lastSentStep: 4, currentTick: 10, lastSentTick: 8 }),
      true,
    );

    // 0 -> 0 stays silent even far past keep-alive window
    assert.equal(
      shouldSendSaturationHud({ step: 0, lastSentStep: 0, currentTick: 500, lastSentTick: 10 }),
      false,
    );

    // Positive unchanged bar waits until 40 ticks elapsed
    assert.equal(
      shouldSendSaturationHud({ step: 8, lastSentStep: 8, currentTick: 48, lastSentTick: 10 }),
      false,
    );
    assert.equal(
      shouldSendSaturationHud({ step: 8, lastSentStep: 8, currentTick: 50, lastSentTick: 10 }),
      true,
    );
  });

  it("resets stale timer at full HP and within 1e-4 float dust without burning saturation", () => {
    const staleTimer = { fast: 8, slow: 40, peace: 16 };
    const fullRes = stepRegeneration({
      hp: 20,
      maxHp: 20,
      food: 20,
      sat: 10,
      peaceful: false,
      timer: staleTimer,
    });
    assert.equal(fullRes.nextTimer, null);
    assert.equal(fullRes.nextHp, 20);
    assert.equal(fullRes.nextSat, 10);

    const dustRes = stepRegeneration({
      hp: 19.99995,
      maxHp: 20,
      food: 20,
      sat: 10,
      peaceful: false,
      timer: staleTimer,
    });
    assert.equal(dustRes.nextTimer, null);
    assert.equal(dustRes.nextSat, 10);
  });

  it("resets timer on dead players and below FOOD_GATE (< 18)", () => {
    const deadRes = stepRegeneration({
      hp: 0,
      maxHp: 20,
      food: 20,
      sat: 10,
      peaceful: false,
      timer: { fast: 8, slow: 0, peace: 0 },
    });
    assert.equal(deadRes.nextTimer, null);
    assert.equal(deadRes.nextHp, 0);

    const hungryRes = stepRegeneration({
      hp: 12,
      maxHp: 20,
      food: 17.9,
      sat: 0,
      peaceful: false,
      timer: { fast: 0, slow: 70, peace: 0 },
    });
    assert.equal(hungryRes.nextTimer, null);
    assert.equal(hungryRes.nextHp, 12);
  });

  it("heals on exact 10-tick fast-lane boundary with deltaTicks=2 (saturation and full-bar food cost)", () => {
    // Fast lane burning saturation
    let timer = null;
    let hp = 14;
    let sat = 5;
    let food = 20;
    for (let i = 0; i < 4; i++) {
      const r = stepRegeneration({ hp, maxHp: 20, food, sat, peaceful: false, timer, deltaTicks: 2 });
      timer = r.nextTimer;
      hp = r.nextHp;
      sat = r.nextSat;
      food = r.nextFood;
      assert.equal(hp, 14, `should not heal before 10 ticks (step ${i + 1})`);
    }
    const healSat = stepRegeneration({ hp, maxHp: 20, food, sat, peaceful: false, timer, deltaTicks: 2 });
    assert.equal(healSat.nextHp, 15);
    assert.equal(healSat.nextSat, 3.5);
    assert.equal(healSat.nextFood, 20);
    assert.equal(healSat.nextTimer.fast, 0);

    // Fast lane at 0 sat with full food bar (>= 19.9) burns FAST_FOOD_COST (0.75)
    timer = { fast: 8, slow: 0, peace: 0 };
    const healFood = stepRegeneration({
      hp: 15,
      maxHp: 20,
      food: 20,
      sat: 0,
      peaceful: false,
      timer,
      deltaTicks: 2,
    });
    assert.equal(healFood.nextHp, 16);
    assert.equal(healFood.nextSat, 0);
    assert.equal(healFood.nextFood, 19.25);
    assert.equal(healFood.nextTimer.fast, 0);
  });

  it("heals on exact 80-tick slow-lane boundary (18..19.8 food, 0 sat) with deltaTicks=2", () => {
    let timer = null;
    let hp = 10;
    let food = 19;
    for (let i = 0; i < 39; i++) {
      const r = stepRegeneration({ hp, maxHp: 20, food, sat: 0, peaceful: false, timer, deltaTicks: 2 });
      timer = r.nextTimer;
      hp = r.nextHp;
      food = r.nextFood;
      assert.equal(hp, 10, `should not heal before 80 ticks (step ${i + 1})`);
    }
    const healed = stepRegeneration({ hp, maxHp: 20, food, sat: 0, peaceful: false, timer, deltaTicks: 2 });
    assert.equal(healed.nextHp, 11);
    assert.equal(healed.nextFood, 17.5);
    assert.equal(healed.nextTimer.slow, 0);
  });

  it("handles Peaceful mode on exact 20-tick boundary without wiping sat > 5 and clamping to maxSat", () => {
    // Never wipes sat > 5 down to 5
    let timer = null;
    let hp = 12;
    let sat = 14;
    for (let i = 0; i < 9; i++) {
      const r = stepRegeneration({ hp, maxHp: 20, food: 10, sat, peaceful: true, timer, deltaTicks: 2 });
      timer = r.nextTimer;
      hp = r.nextHp;
      sat = r.nextSat;
      assert.equal(hp, 12);
      assert.equal(sat, 14);
    }
    const healed = stepRegeneration({ hp, maxHp: 20, food: 10, sat, peaceful: true, timer, deltaTicks: 2 });
    assert.equal(healed.nextHp, 13);
    assert.equal(healed.nextSat, 14);
    assert.equal(healed.nextTimer.peace, 0);

    // Raises sat < 5 up to min(maxSat, 5)
    const lowSat = stepRegeneration({
      hp: 10,
      maxHp: 20,
      food: 10,
      sat: 1,
      maxSat: 20,
      peaceful: true,
      timer: null,
      deltaTicks: 2,
    });
    assert.equal(lowSat.nextSat, 5);

    const cappedMaxSat = stepRegeneration({
      hp: 10,
      maxHp: 20,
      food: 10,
      sat: 1,
      maxSat: 3,
      peaceful: true,
      timer: null,
      deltaTicks: 2,
    });
    assert.equal(cappedMaxSat.nextSat, 3);
  });
});
