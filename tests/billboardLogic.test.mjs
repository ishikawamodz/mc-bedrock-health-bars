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

  it("computes dynamic billboard anchors for short, tall, named, and fallback mobs", () => {
    // Adult pig (head offset 0.60)
    const pig = computeBillboardAnchor({
      location: { x: 1, y: 64, z: 2 },
      headLocation: { x: 1, y: 64.6, z: 2 },
    });
    assert.equal(pig.x, 1);
    assert.equal(pig.z, 2);
    assert.ok(Math.abs(pig.y - 65.04) < 1e-9);

    // Baby pig (head offset 0.30 -> floored to 0.35, +0.44 = 0.79 -> clamped to location.y + 0.80)
    const babyPig = computeBillboardAnchor({
      location: { x: 0, y: 70, z: 0 },
      headLocation: { x: 0, y: 70.3, z: 0 },
    });
    assert.ok(Math.abs(babyPig.y - 70.8) < 1e-9);

    // Zombie (head offset 1.62)
    const zombie = computeBillboardAnchor({
      location: { x: 5, y: 64, z: -3 },
      headLocation: { x: 5, y: 65.62, z: -3 },
    });
    assert.ok(Math.abs(zombie.y - 66.06) < 1e-9);

    // Enderman (head offset 2.55)
    const enderman = computeBillboardAnchor({
      location: { x: 0, y: 64, z: 0 },
      headLocation: { x: 0, y: 66.55, z: 0 },
    });
    assert.ok(Math.abs(enderman.y - 66.99) < 1e-9);

    // Anvil-named mob lifts by +0.25 extra clearance
    const namedCow = computeBillboardAnchor({
      location: { x: 0, y: 64, z: 0 },
      headLocation: { x: 0, y: 65.3, z: 0 },
      hasCustomName: true,
    });
    assert.ok(Math.abs(namedCow.y - 65.99) < 1e-9);

    // Missing headLocation fallback uses 1.0 head offset + 0.44 clearance
    const fallback = computeBillboardAnchor({
      location: { x: 10, y: 64, z: 10 },
      headLocation: undefined,
    });
    assert.ok(Math.abs(fallback.y - 65.44) < 1e-9);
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

  it("alternates heartbeat TTL group events cleanly", () => {
    assert.deepEqual(nextHeartbeatEvent("a"), { group: "b", event: "ishihb:heartbeat_b" });
    assert.deepEqual(nextHeartbeatEvent("b"), { group: "a", event: "ishihb:heartbeat_a" });
  });

  it("packs glyph slots identically to RP Molang across all 1-to-4 digit boundaries", () => {
    const cases = [
      { hp: 1, max: 1, visible: true, len: 3, centerX: 5.8, slots: [1, 10, 1] },
      { hp: 9, max: 100, visible: true, len: 5, centerX: 8.0, slots: [9, 10, 1, 0, 0] },
      { hp: 14, max: 20, visible: true, len: 5, centerX: 8.0, slots: [1, 4, 10, 2, 0] },
      { hp: 85, max: 100, visible: true, len: 6, centerX: 9.1, slots: [8, 5, 10, 1, 0, 0] },
      { hp: 499, max: 500, visible: true, len: 7, centerX: 10.2, slots: [4, 9, 9, 10, 5, 0, 0] },
      { hp: 9, max: 9999, visible: true, len: 6, centerX: 9.1, slots: [9, 10, 9, 9, 9, 9] },
      {
        hp: 9998,
        max: 9999,
        visible: true,
        len: 9,
        centerX: 12.4,
        slots: [9, 9, 9, 8, 10, 9, 9, 9, 9],
      },
      { hp: 0, max: 20, visible: false, len: 4, centerX: 6.9, slots: [] },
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
