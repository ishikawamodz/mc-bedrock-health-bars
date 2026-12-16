import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BILLBOARD_ENTITY_ID,
  HEARTBEAT_INTERVAL_TICKS,
  MAX_ACTIVE_BILLBOARDS,
  MAX_BILLBOARD_HP,
  RANGE_SCAN_INTERVAL_TICKS,
  TELEPORT_EPSILON_SQ,
  clampBillboardHealth,
  computeBillboardAnchor,
  hasMovedEnough,
  nextHeartbeatEvent,
  packBillboardGlyphSlots,
  selectBillboardsWithinCap,
  shouldEvictBillboard,
  shouldMobHaveBillboard,
} from "../packs/heartbar/bp/scripts/core/billboardLogic.js";

describe("billboardLogic", () => {
  it("exports expected billboard constants", () => {
    assert.equal(BILLBOARD_ENTITY_ID, "ishihb:health_billboard");
    assert.equal(MAX_BILLBOARD_HP, 9999);
    assert.equal(MAX_ACTIVE_BILLBOARDS, 32);
    assert.equal(HEARTBEAT_INTERVAL_TICKS, 20);
    assert.equal(RANGE_SCAN_INTERVAL_TICKS, 20);
    assert.equal(TELEPORT_EPSILON_SQ, 0.0004);
  });

  it("clamps billboard health accurately across damaged, full, dead, 0.5/1, and modded boss ranges", () => {
    assert.deepEqual(clampBillboardHealth(14, 20), { hp: 14, maxHp: 20, isDamaged: true });
    assert.deepEqual(clampBillboardHealth(0.2, 20), { hp: 1, maxHp: 20, isDamaged: true });
    assert.deepEqual(clampBillboardHealth(19.6, 20), { hp: 19, maxHp: 20, isDamaged: true });
    assert.deepEqual(clampBillboardHealth(0.5, 1), { hp: 1, maxHp: 1, isDamaged: true });
    assert.deepEqual(clampBillboardHealth(15000, 20000), { hp: 9998, maxHp: 9999, isDamaged: true });
    assert.deepEqual(clampBillboardHealth(20, 20), { hp: 20, maxHp: 20, isDamaged: false });
    assert.deepEqual(clampBillboardHealth(20000, 20000), { hp: 9999, maxHp: 9999, isDamaged: false });
    assert.deepEqual(clampBillboardHealth(0, 20), { hp: 0, maxHp: 20, isDamaged: false });
    assert.deepEqual(clampBillboardHealth(-4, 20), { hp: 0, maxHp: 20, isDamaged: false });
    assert.deepEqual(clampBillboardHealth(10, 0), { hp: 0, maxHp: 1, isDamaged: false });
    assert.deepEqual(clampBillboardHealth(Number.NaN, 20), { hp: 0, maxHp: 20, isDamaged: false });
  });

  it("enforces exact 64-block proximity, invisibility, damaged-only, and mob-type gating", () => {
    // Exactly 64.0 blocks -> eligible
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:zombie",
        isInvisible: false,
        currentHealth: 15,
        maxHealth: 20,
        nearestPlayerDistSq: 64.0 * 64.0,
      }),
      true,
    );

    // 64.01 blocks -> out of range
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:zombie",
        isInvisible: false,
        currentHealth: 15,
        maxHealth: 20,
        nearestPlayerDistSq: 64.01 * 64.01,
      }),
      false,
    );

    // Invisible -> hidden
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:zombie",
        isInvisible: true,
        currentHealth: 15,
        maxHealth: 20,
        nearestPlayerDistSq: 100,
      }),
      false,
    );

    // Full HP -> hidden
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:cow",
        isInvisible: false,
        currentHealth: 10,
        maxHealth: 10,
        nearestPlayerDistSq: 25,
      }),
      false,
    );

    // Dead (0 HP) -> hidden
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:cow",
        isInvisible: false,
        currentHealth: 0,
        maxHealth: 10,
        nearestPlayerDistSq: 25,
      }),
      false,
    );

    // Excluded entity types -> hidden
    for (const typeId of [
      "minecraft:player",
      "ishihb:health_billboard",
      "minecraft:armor_stand",
      "minecraft:arrow",
      "minecraft:item",
    ]) {
      assert.equal(
        shouldMobHaveBillboard({
          typeId,
          isInvisible: false,
          currentHealth: 5,
          maxHealth: 20,
          nearestPlayerDistSq: 16,
        }),
        false,
        `expected ${typeId} to never spawn a billboard`,
      );
    }

    // Invalid distances -> hidden
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:pig",
        isInvisible: false,
        currentHealth: 5,
        maxHealth: 10,
        nearestPlayerDistSq: Number.POSITIVE_INFINITY,
      }),
      false,
    );
    assert.equal(
      shouldMobHaveBillboard({
        typeId: "minecraft:pig",
        isInvisible: false,
        currentHealth: 5,
        maxHealth: 10,
        nearestPlayerDistSq: -1,
      }),
      false,
    );
  });

  it("computes dynamic billboard anchors with 0.50 clearance, 0.85 min height, and maxY clamping", () => {
    // Adult pig (head offset 0.60 + 0.50 clearance = 1.10)
    const pig = computeBillboardAnchor({
      location: { x: 1, y: 64, z: 2 },
      headLocation: { x: 1, y: 64.6, z: 2 },
    });
    assert.equal(pig.x, 1);
    assert.equal(pig.z, 2);
    assert.ok(Math.abs(pig.y - 65.1) < 1e-9);

    // Baby pig (head offset 0.30 -> floored to 0.35, +0.50 = 0.85 -> MIN_ANCHOR_HEIGHT 0.85)
    const babyPig = computeBillboardAnchor({
      location: { x: 0, y: 70, z: 0 },
      headLocation: { x: 0, y: 70.3, z: 0 },
    });
    assert.ok(Math.abs(babyPig.y - 70.85) < 1e-9);

    // Zombie (head offset 1.62 + 0.50 = 2.12)
    const zombie = computeBillboardAnchor({
      location: { x: 5, y: 64, z: -3 },
      headLocation: { x: 5, y: 65.62, z: -3 },
    });
    assert.ok(Math.abs(zombie.y - 66.12) < 1e-9);

    // Enderman (head offset 2.55 + 0.50 = 3.05)
    const enderman = computeBillboardAnchor({
      location: { x: 0, y: 64, z: 0 },
      headLocation: { x: 0, y: 66.55, z: 0 },
    });
    assert.ok(Math.abs(enderman.y - 67.05) < 1e-9);

    // Anvil-named mob lifts by +0.25 extra clearance (1.30 + 0.50 + 0.25 = 2.05)
    const namedCow = computeBillboardAnchor({
      location: { x: 0, y: 64, z: 0 },
      headLocation: { x: 0, y: 65.3, z: 0 },
      hasCustomName: true,
    });
    assert.ok(Math.abs(namedCow.y - 66.05) < 1e-9);

    // Missing headLocation fallback uses 1.0 head offset + 0.50 clearance
    const fallback = computeBillboardAnchor({
      location: { x: 10, y: 64, z: 10 },
      headLocation: undefined,
    });
    assert.ok(Math.abs(fallback.y - 65.5) < 1e-9);

    // Build-height maxY clamping keeps anchor safely inside dimension ceiling
    const ceilingMob = computeBillboardAnchor({
      location: { x: 2, y: 319, z: -4 },
      headLocation: { x: 2, y: 320.62, z: -4 },
      maxY: 320,
    });
    assert.ok(Math.abs(ceilingMob.y - 319.9) < 1e-9);

    // Below maxY remains unclamped
    const belowCeiling = computeBillboardAnchor({
      location: { x: 2, y: 100, z: -4 },
      headLocation: { x: 2, y: 101.62, z: -4 },
      maxY: 320,
    });
    assert.ok(Math.abs(belowCeiling.y - 102.12) < 1e-9);
  });

  it("gates teleport updates using squared movement epsilon", () => {
    assert.equal(hasMovedEnough(null, { x: 0, y: 0, z: 0 }), true);
    assert.equal(hasMovedEnough({ x: 1, y: 2, z: 3 }, { x: 1, y: 2, z: 3 }), false);
    assert.equal(hasMovedEnough({ x: 1, y: 2, z: 3 }, { x: 1.01, y: 2, z: 3 }), false);
    assert.equal(hasMovedEnough({ x: 1, y: 2, z: 3 }, { x: 1.02, y: 2, z: 3 }), true);
    assert.equal(hasMovedEnough({ x: 0, y: 0, z: 0 }, { x: 0.015, y: 0.015, z: 0 }), true);
  });

  it("caps active billboards to the 32 nearest mobs with deterministic tie-breaking", () => {
    const candidates = [];
    for (let i = 0; i < 50; i++) {
      candidates.push({ id: `mob_${String(i).padStart(2, "0")}`, distSq: (50 - i) * 10 });
    }
    const selected = selectBillboardsWithinCap(candidates);
    assert.equal(selected.size, 32);
    // Nearest 32 are mob_49 (distSq 10) down to mob_18 (distSq 320)
    assert.equal(selected.has("mob_49"), true);
    assert.equal(selected.has("mob_18"), true);
    assert.equal(selected.has("mob_17"), false);
    assert.equal(selected.has("mob_00"), false);

    // Tie-break deterministically by lexicographic ID
    const tied = selectBillboardsWithinCap(
      [
        { id: "mob_c", distSq: 100 },
        { id: "mob_a", distSq: 100 },
        { id: "mob_b", distSq: 100 },
      ],
      2,
    );
    assert.deepEqual([...tied].sort(), ["mob_a", "mob_b"]);

    // Non-positive cap returns empty set
    assert.equal(selectBillboardsWithinCap(candidates, 0).size, 0);
  });

  it("evicts billboards safely without dropping active billboards on transient dimension scan failure", () => {
    const allowedIds = new Set(["mob_keep"]);
    const scannedDimIds = new Set(["minecraft:overworld"]);
    const activePlayerDimIds = new Set(["minecraft:overworld", "minecraft:nether"]);

    // Allowed mob -> never evict
    assert.equal(
      shouldEvictBillboard({
        mobId: "mob_keep",
        dimensionId: "minecraft:overworld",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
      }),
      false,
    );

    // Not allowed in scanned dimension -> evict
    assert.equal(
      shouldEvictBillboard({
        mobId: "mob_far",
        dimensionId: "minecraft:overworld",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
      }),
      true,
    );

    // Not allowed in active dimension whose scan threw transiently -> do NOT evict
    assert.equal(
      shouldEvictBillboard({
        mobId: "mob_nether_transient",
        dimensionId: "minecraft:nether",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
      }),
      false,
    );

    // Not allowed in dimension with zero active players -> evict
    assert.equal(
      shouldEvictBillboard({
        mobId: "mob_end_empty",
        dimensionId: "minecraft:the_end",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
      }),
      true,
    );
  });

  it("alternates heartbeat TTL group events cleanly", () => {
    assert.deepEqual(nextHeartbeatEvent("a"), { group: "b", event: "ishihb:heartbeat_b" });
    assert.deepEqual(nextHeartbeatEvent("b"), { group: "a", event: "ishihb:heartbeat_a" });
  });

  it("packs glyph slots identically to RP Molang across all 1-to-4 digit boundaries with centerX = 3.6 + len * 1.6", () => {
    const cases = [
      { hp: 1, max: 1, visible: true, len: 3, centerX: 8.4, slots: [1, 10, 1] },
      { hp: 9, max: 100, visible: true, len: 5, centerX: 11.6, slots: [9, 10, 1, 0, 0] },
      { hp: 14, max: 20, visible: true, len: 5, centerX: 11.6, slots: [1, 4, 10, 2, 0] },
      { hp: 85, max: 100, visible: true, len: 6, centerX: 13.2, slots: [8, 5, 10, 1, 0, 0] },
      { hp: 499, max: 500, visible: true, len: 7, centerX: 14.8, slots: [4, 9, 9, 10, 5, 0, 0] },
      { hp: 9, max: 9999, visible: true, len: 6, centerX: 13.2, slots: [9, 10, 9, 9, 9, 9] },
      {
        hp: 9998,
        max: 9999,
        visible: true,
        len: 9,
        centerX: 18.0,
        slots: [9, 9, 9, 8, 10, 9, 9, 9, 9],
      },
      { hp: 0, max: 20, visible: false, len: 4, centerX: 10.0, slots: [] },
    ];

    for (const tc of cases) {
      const actual = packBillboardGlyphSlots(tc.hp, tc.max);
      assert.equal(actual.visible, tc.visible, `${tc.hp}/${tc.max} visible`);
      assert.equal(actual.len, tc.len, `${tc.hp}/${tc.max} len`);
      assert.ok(
        Math.abs(actual.centerX - tc.centerX) < 1e-9,
        `${tc.hp}/${tc.max} centerX expected ${tc.centerX} got ${actual.centerX}`,
      );
      assert.deepEqual(actual.slots, tc.slots, `${tc.hp}/${tc.max} slots`);
    }
  });
});
