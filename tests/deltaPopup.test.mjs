import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ATLAS_HEIGHT,
  ATLAS_WIDTH,
  DELTA_PARTICLE_ID,
  GLYPH_ADVANCE_PX,
  MAX_DELTA_VALUE,
  MAX_POPUPS_PER_TICK,
  MIN_HEALTH_DELTA,
  POPUP_MAX_DISTANCE,
  ROW_HEIGHT,
  UV_WINDOW_WIDTH,
  buildDeltaPopupChars,
  computeHealthDelta,
  computePopupMotion,
  computePopupOrigin,
  shouldEmitDeltaPopup,
} from "../packs/heartbar/bp/scripts/core/deltaPopupLogic.js";

describe("deltaPopupLogic", () => {
  it("exports expected delta popup constants", () => {
    assert.equal(DELTA_PARTICLE_ID, "ishihb:health_delta");
    assert.equal(POPUP_MAX_DISTANCE, 32);
    assert.equal(MAX_POPUPS_PER_TICK, 12);
    assert.equal(MIN_HEALTH_DELTA, 0.5);
    assert.equal(MAX_DELTA_VALUE, 9999);
    assert.equal(ATLAS_WIDTH, 128);
    assert.equal(ATLAS_HEIGHT, 384);
    assert.equal(UV_WINDOW_WIDTH, 64);
    assert.equal(ROW_HEIGHT, 16);
    assert.equal(GLYPH_ADVANCE_PX, 8);
  });

  it("classifies damage and heal transitions while filtering noise, respawn resets, and clamping >9999", () => {
    assert.deepEqual(computeHealthDelta(20, 19), { kind: "damage", amount: 1 });
    assert.deepEqual(computeHealthDelta(20, 8), { kind: "damage", amount: 12 });
    assert.deepEqual(computeHealthDelta(4, 0), { kind: "damage", amount: 4 });
    assert.deepEqual(computeHealthDelta(10, 11), { kind: "heal", amount: 1 });
    assert.deepEqual(computeHealthDelta(10, 14), { kind: "heal", amount: 4 });

    // Exact 0.5 boundary passes
    assert.deepEqual(computeHealthDelta(10, 9.5), { kind: "damage", amount: 1 });
    assert.deepEqual(computeHealthDelta(10, 10.5), { kind: "heal", amount: 1 });

    // Sub-0.5 fractional regen/dot jitter filtered out
    assert.equal(computeHealthDelta(10, 10.49), null);
    assert.equal(computeHealthDelta(10, 9.51), null);
    assert.equal(computeHealthDelta(10, 10), null);

    // Respawn from <= 0 HP must NOT emit a bogus green +20 popup
    assert.equal(computeHealthDelta(0, 20), null);
    assert.equal(computeHealthDelta(-2, 20), null);

    // Clamping > 9999
    assert.deepEqual(computeHealthDelta(25000, 100), { kind: "damage", amount: 9999 });
    assert.deepEqual(computeHealthDelta(1, 25000), { kind: "heal", amount: 9999 });

    // Non-finite values rejected
    assert.equal(computeHealthDelta(Number.NaN, 10), null);
    assert.equal(computeHealthDelta(10, Number.POSITIVE_INFINITY), null);
  });

  it("builds non-overlapping, centered UV slots strictly inside the 128x384 atlas", () => {
    const cases = [
      { kind: "damage", amount: 1, expectedChars: ["-", "1"], expectedRows: [10, 1] },
      { kind: "damage", amount: 12, expectedChars: ["-", "1", "2"], expectedRows: [10, 1, 2] },
      { kind: "heal", amount: 4, expectedChars: ["+", "4"], expectedRows: [23, 16] },
      {
        kind: "damage",
        amount: 9999,
        expectedChars: ["-", "9", "9", "9", "9"],
        expectedRows: [10, 9, 9, 9, 9],
      },
      {
        kind: "heal",
        amount: 1050,
        expectedChars: ["+", "1", "0", "5", "0"],
        expectedRows: [23, 13, 12, 17, 12],
      },
    ];

    for (const tc of cases) {
      const slots = buildDeltaPopupChars(tc.kind, tc.amount);
      assert.deepEqual(
        slots.map((s) => s.char),
        tc.expectedChars,
      );
      assert.deepEqual(
        slots.map((s) => s.row),
        tc.expectedRows,
      );

      let prevScreenEnd = Number.NEGATIVE_INFINITY;
      for (const slot of slots) {
        assert.ok(slot.u >= 0 && slot.u + UV_WINDOW_WIDTH <= ATLAS_WIDTH, `u out of bounds: ${slot.u}`);
        assert.ok(slot.v >= 0 && slot.v + ROW_HEIGHT <= ATLAS_HEIGHT, `v out of bounds: ${slot.v}`);
        assert.equal(slot.v, slot.row * ROW_HEIGHT);

        // Opaque glyph occupies atlas x = [60, 68), so screen x = [60 - u, 68 - u)
        const screenStart = 60 - slot.u;
        const screenEnd = 68 - slot.u;
        assert.ok(screenStart >= 12 && screenEnd <= 52, `screen span [${screenStart}, ${screenEnd}) out of [12, 52]`);
        assert.ok(
          screenStart >= prevScreenEnd,
          `overlapping glyph columns: prev end ${prevScreenEnd} > next start ${screenStart}`,
        );
        prevScreenEnd = screenEnd;
      }

      // First + last opaque spans must be symmetric around screen midpoint 32.0
      const firstStart = 60 - slots[0].u;
      const lastEnd = 68 - slots[slots.length - 1].u;
      assert.equal((firstStart + lastEnd) / 2, 32);
    }

    // Invalid inputs return empty array
    assert.deepEqual(buildDeltaPopupChars("damage", 0), []);
    assert.deepEqual(buildDeltaPopupChars("heal", Number.NaN), []);
  });

  it("computes deterministic motion vectors and player vs mob horizontal offsets", () => {
    const dmgMob = computePopupMotion("damage", 0, false);
    const dmgPlayer = computePopupMotion("damage", 0, true);
    const healMob = computePopupMotion("heal", 0.25, false);
    const healPlayer = computePopupMotion("heal", 0.25, true);

    assert.equal(dmgMob.ay, -4.2);
    assert.equal(healMob.ay, -0.6);

    assert.ok(Math.abs(Math.hypot(dmgMob.vx, dmgMob.vy, dmgMob.vz) - 1.7) < 1e-9);
    assert.ok(Math.abs(Math.hypot(healMob.vx, healMob.vy, healMob.vz) - 1.0) < 1e-9);

    // Player horizontal radius is 0.42; mob is 0.28 (damage) / 0.22 (heal)
    assert.ok(Math.abs(Math.hypot(dmgMob.ox, dmgMob.oz) - 0.28) < 1e-9);
    assert.ok(Math.abs(Math.hypot(dmgPlayer.ox, dmgPlayer.oz) - 0.42) < 1e-9);
    assert.ok(Math.abs(Math.hypot(healMob.ox, healMob.oz) - 0.22) < 1e-9);
    assert.ok(Math.abs(Math.hypot(healPlayer.ox, healPlayer.oz) - 0.42) < 1e-9);

    // Deterministic for identical seeds
    assert.deepEqual(computePopupMotion("damage", 0.37, false), computePopupMotion("damage", 0.37, false));
  });

  it("computes popup origin at chest height on players, upper body on mobs, and clamps to maxY", () => {
    // Standing player (headOffset 1.62 * 0.62 = 1.0044)
    const playerOrigin = computePopupOrigin({
      location: { x: 10, y: 64, z: -5 },
      headLocation: { x: 10, y: 65.62, z: -5 },
      ox: 0.42,
      oz: -0.1,
      isPlayer: true,
    });
    assert.ok(Math.abs(playerOrigin.x - 10.42) < 1e-9);
    assert.ok(Math.abs(playerOrigin.z - -5.1) < 1e-9);
    assert.ok(Math.abs(playerOrigin.y - (64 + 1.62 * 0.62)) < 1e-9);

    // Mob (headOffset 1.62 * 0.72 = 1.1664)
    const mobOrigin = computePopupOrigin({
      location: { x: 0, y: 70, z: 0 },
      headLocation: { x: 0, y: 71.62, z: 0 },
      isPlayer: false,
    });
    assert.ok(Math.abs(mobOrigin.y - (70 + 1.62 * 0.72)) < 1e-9);

    // Short baby mob clamps headOffset floor to 0.4
    const babyOrigin = computePopupOrigin({
      location: { x: 0, y: 70, z: 0 },
      headLocation: { x: 0, y: 70.2, z: 0 },
      isPlayer: false,
    });
    assert.ok(Math.abs(babyOrigin.y - (70 + 0.4 * 0.72)) < 1e-9);

    // Missing headLocation falls back to headOffset 1.0
    const fallbackOrigin = computePopupOrigin({
      location: { x: 0, y: 70, z: 0 },
      headLocation: undefined,
      isPlayer: false,
    });
    assert.ok(Math.abs(fallbackOrigin.y - 70.72) < 1e-9);

    // maxY clamping
    const ceilingOrigin = computePopupOrigin({
      location: { x: 0, y: 319.5, z: 0 },
      headLocation: { x: 0, y: 321.12, z: 0 },
      isPlayer: false,
      maxY: 320,
    });
    assert.ok(Math.abs(ceilingOrigin.y - 319.9) < 1e-9);
  });

  it("strictly suppresses popups on crouching players, invisible entities, spectators, excluded types, and >32 blocks", () => {
    // Crouching player -> ALWAYS false
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: true,
        isInvisible: false,
        isSpectator: false,
        nearestPlayerDistSq: 0,
      }),
      false,
    );

    // Invisible player -> ALWAYS false
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: false,
        isInvisible: true,
        isSpectator: false,
        nearestPlayerDistSq: 0,
      }),
      false,
    );

    // Spectator player -> ALWAYS false
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: false,
        isInvisible: false,
        isSpectator: true,
        nearestPlayerDistSq: 0,
      }),
      false,
    );

    // Standing visible player -> true within 32 blocks, false beyond
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        nearestPlayerDistSq: 0,
      }),
      true,
    );
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        nearestPlayerDistSq: 32.0 * 32.0,
      }),
      true,
    );
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:player",
        isSneaking: false,
        isInvisible: false,
        isSpectator: false,
        nearestPlayerDistSq: 32.01 * 32.01,
      }),
      false,
    );

    // Invisible mob -> ALWAYS false
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:zombie",
        isInvisible: true,
        nearestPlayerDistSq: 16,
      }),
      false,
    );

    // Visible mob at exact 32.0 -> true; at 32.01 -> false
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:zombie",
        isInvisible: false,
        nearestPlayerDistSq: 32.0 * 32.0,
      }),
      true,
    );
    assert.equal(
      shouldEmitDeltaPopup({
        typeId: "minecraft:zombie",
        isInvisible: false,
        nearestPlayerDistSq: 32.01 * 32.01,
      }),
      false,
    );

    // Excluded non-living entities -> ALWAYS false
    for (const typeId of [
      "minecraft:armor_stand",
      "minecraft:boat",
      "minecraft:minecart",
      "minecraft:item",
      "minecraft:arrow",
      "ishihb:health_billboard",
    ]) {
      assert.equal(
        shouldEmitDeltaPopup({
          typeId,
          isInvisible: false,
          nearestPlayerDistSq: 4,
        }),
        false,
        `expected ${typeId} to never emit delta popups`,
      );
    }
  });
});
