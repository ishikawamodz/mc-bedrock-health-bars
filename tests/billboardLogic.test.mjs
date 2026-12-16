import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BILLBOARD_ENTITY_ID,
  BOSS_HEIGHT_OFFSETS,
  CACHE_REFRESH_INTERVAL_TICKS,
  CLOSE_SYNC_DISTANCE,
  CLOSE_SYNC_DIST_SQ,
  HEARTBEAT_INTERVAL_TICKS,
  MAX_ACTIVE_BILLBOARDS,
  MAX_BILLBOARD_HP,
  RANGE_SCAN_INTERVAL_TICKS,
  TELEPORT_EPSILON_SQ,
  clampBillboardHealth,
  computeAnchorFromHeightOffset,
  computeBillboardAnchor,
  hasMovedEnough,
  nextHeartbeatEvent,
  packBillboardGlyphSlots,
  resolveMobHeightOffset,
  selectBillboardsWithinCap,
  shouldDemoteDamagedBillboard,
  shouldEvictBillboard,
  shouldMobHaveBillboard,
  shouldSyncBillboardOnTick,
} from "../packs/heartbar/bp/scripts/core/billboardLogic.js";

describe("billboardLogic", () => {
  it("exports expected billboard constants and boss height offsets", () => {
    assert.equal(BILLBOARD_ENTITY_ID, "ishihb:health_billboard");
    assert.equal(MAX_BILLBOARD_HP, 9999);
    assert.equal(MAX_ACTIVE_BILLBOARDS, 32);
    assert.equal(HEARTBEAT_INTERVAL_TICKS, 20);
    assert.equal(RANGE_SCAN_INTERVAL_TICKS, 20);
    assert.equal(TELEPORT_EPSILON_SQ, 0.0004);
    assert.equal(CLOSE_SYNC_DISTANCE, 24);
    assert.equal(CLOSE_SYNC_DIST_SQ, 576);
    assert.equal(CACHE_REFRESH_INTERVAL_TICKS, 20);
    assert.equal(BOSS_HEIGHT_OFFSETS["minecraft:ender_dragon"], 4.5);
    assert.equal(BOSS_HEIGHT_OFFSETS["minecraft:ghast"], 4.1);
    assert.equal(BOSS_HEIGHT_OFFSETS["minecraft:wither"], 3.1);
    assert.equal(BOSS_HEIGHT_OFFSETS["minecraft:warden"], 2.8);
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

  it("resolves dedicated boss height offsets and standard mob head heights accurately", () => {
    const loc = { x: 0, y: 64, z: 0 };

    // Ender Dragon always returns 4.5 even when neck-dive headLocation dips low
    assert.equal(
      resolveMobHeightOffset("minecraft:ender_dragon", loc, { x: 0, y: 64.5, z: 0 }),
      4.5,
    );
    assert.equal(resolveMobHeightOffset("minecraft:ender_dragon", loc, undefined), 4.5);

    // Ghast always returns 4.1 to clear its 4-block body cube
    assert.equal(resolveMobHeightOffset("minecraft:ghast", loc, { x: 0, y: 66, z: 0 }), 4.1);

    // Wither uses Math.max(3.1, rawHeadOffset + 0.35)
    assert.equal(resolveMobHeightOffset("minecraft:wither", loc, { x: 0, y: 66.5, z: 0 }), 3.1);
    assert.ok(
      Math.abs(resolveMobHeightOffset("minecraft:wither", loc, { x: 0, y: 67.2, z: 0 }) - 3.55) < 1e-9,
    );

    // Warden uses Math.max(2.8, rawHeadOffset + 0.15)
    assert.equal(resolveMobHeightOffset("minecraft:warden", loc, { x: 0, y: 66.5, z: 0 }), 2.8);
    assert.ok(
      Math.abs(resolveMobHeightOffset("minecraft:warden", loc, { x: 0, y: 66.9, z: 0 }) - 3.05) < 1e-9,
    );

    // Regular mobs & fallbacks
    assert.ok(Math.abs(resolveMobHeightOffset("minecraft:zombie", loc, { x: 0, y: 65.62, z: 0 }) - 1.62) < 1e-9);
    assert.equal(resolveMobHeightOffset("minecraft:pig", loc, { x: 0, y: 64.2, z: 0 }), 0.35);
    assert.equal(resolveMobHeightOffset("minecraft:cow", loc, undefined), 1.0);
  });

  it("computes dynamic billboard anchors for standard mobs, bosses, named mobs, and maxY clamping", () => {
    const pig = computeBillboardAnchor({
      typeId: "minecraft:pig",
      location: { x: 1, y: 64, z: 2 },
      headLocation: { x: 1, y: 64.6, z: 2 },
    });
    assert.equal(pig.x, 1);
    assert.equal(pig.z, 2);
    assert.ok(Math.abs(pig.y - 65.1) < 1e-9);

    const babyPig = computeBillboardAnchor({
      typeId: "minecraft:pig",
      location: { x: 0, y: 70, z: 0 },
      headLocation: { x: 0, y: 70.3, z: 0 },
    });
    assert.ok(Math.abs(babyPig.y - 70.85) < 1e-9);

    const dragon = computeBillboardAnchor({
      typeId: "minecraft:ender_dragon",
      location: { x: 0, y: 100, z: 0 },
      headLocation: { x: 0, y: 101, z: 0 },
    });
    assert.ok(Math.abs(dragon.y - 105.0) < 1e-9);

    const ghast = computeBillboardAnchor({
      typeId: "minecraft:ghast",
      location: { x: 0, y: 80, z: 0 },
      headLocation: { x: 0, y: 82, z: 0 },
    });
    assert.ok(Math.abs(ghast.y - 84.6) < 1e-9);

    const namedCow = computeBillboardAnchor({
      typeId: "minecraft:cow",
      location: { x: 0, y: 64, z: 0 },
      headLocation: { x: 0, y: 65.3, z: 0 },
      hasCustomName: true,
    });
    assert.ok(Math.abs(namedCow.y - 66.05) < 1e-9);

    const ceilingMob = computeBillboardAnchor({
      typeId: "minecraft:zombie",
      location: { x: 2, y: 319, z: -4 },
      headLocation: { x: 2, y: 320.62, z: -4 },
      maxY: 320,
    });
    assert.ok(Math.abs(ceilingMob.y - 319.9) < 1e-9);
  });

  it("throttles distant non-hovered billboards to 10 Hz while syncing close and hovered billboards at 20 Hz", () => {
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, isHoverOwned: false, currentTick: 1 }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: true, isHoverOwned: false, currentTick: 2 }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, isHoverOwned: true, currentTick: 1 }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, isHoverOwned: true, currentTick: 2 }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, isHoverOwned: false, currentTick: 0 }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, isHoverOwned: false, currentTick: 1 }), false);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, isHoverOwned: false, currentTick: 2 }), true);
    assert.equal(shouldSyncBillboardOnTick({ isClose: false, isHoverOwned: false, currentTick: 3 }), false);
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
    assert.equal(selected.has("mob_49"), true);
    assert.equal(selected.has("mob_18"), true);
    assert.equal(selected.has("mob_17"), false);
    assert.equal(selected.has("mob_00"), false);

    const tied = selectBillboardsWithinCap(
      [
        { id: "mob_c", distSq: 100 },
        { id: "mob_a", distSq: 100 },
        { id: "mob_b", distSq: 100 },
      ],
      2,
    );
    assert.deepEqual([...tied].sort(), ["mob_a", "mob_b"]);
    assert.equal(selectBillboardsWithinCap(candidates, 0).size, 0);
  });

  it("protects hover-owned billboards and transient dimension failures during eviction", () => {
    const allowedIds = new Set(["mob_keep"]);
    const scannedDimIds = new Set(["minecraft:overworld"]);
    const activePlayerDimIds = new Set(["minecraft:overworld", "minecraft:nether"]);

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

    // Active hover viewers ALWAYS protect the billboard from passive farm-cap eviction
    assert.equal(
      shouldEvictBillboard({
        mobId: "mob_hovered_in_farm",
        dimensionId: "minecraft:overworld",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
        hasHoverViewers: true,
      }),
      false,
    );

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

  it("computes billboard anchors from pre-resolved height offsets with single-source clearance and maxY clamping", () => {
    const standard = computeAnchorFromHeightOffset({
      location: { x: 1, y: 64, z: 2 },
      heightOffset: 0.6,
    });
    assert.deepEqual(standard, { x: 1, y: 65.1, z: 2 });

    // Clamps short/baby mobs to MIN_ANCHOR_HEIGHT (0.85)
    const shortMob = computeAnchorFromHeightOffset({
      location: { x: 0, y: 70, z: 0 },
      heightOffset: 0.2,
    });
    assert.ok(Math.abs(shortMob.y - 70.85) < 1e-9);

    // Adds CUSTOM_NAME_EXTRA_CLEARANCE (+0.25) when custom-named
    const namedMob = computeAnchorFromHeightOffset({
      location: { x: 0, y: 64, z: 0 },
      heightOffset: 1.3,
      hasCustomName: true,
    });
    assert.ok(Math.abs(namedMob.y - 66.05) < 1e-9);

    // Clamps cleanly below maxY - 0.1
    const ceiling = computeAnchorFromHeightOffset({
      location: { x: 2, y: 319, z: -4 },
      heightOffset: 4.5,
      maxY: 320,
    });
    assert.ok(Math.abs(ceiling.y - 319.9) < 1e-9);

    // Non-finite heightOffset falls back safely to 1.0 (+ 0.5 clearance = 1.5)
    const fallback = computeAnchorFromHeightOffset({
      location: { x: 5, y: 60, z: 5 },
      heightOffset: Number.NaN,
    });
    assert.ok(Math.abs(fallback.y - 61.5) < 1e-9);

    // Exact parity with computeBillboardAnchor
    const fromFull = computeBillboardAnchor({
      typeId: "minecraft:wither",
      location: { x: 3, y: 80, z: -2 },
      headLocation: { x: 3, y: 83.2, z: -2 },
      hasCustomName: true,
      maxY: 320,
    });
    const fromCached = computeAnchorFromHeightOffset({
      location: { x: 3, y: 80, z: -2 },
      heightOffset: resolveMobHeightOffset(
        "minecraft:wither",
        { x: 3, y: 80, z: -2 },
        { x: 3, y: 83.2, z: -2 },
      ),
      hasCustomName: true,
      maxY: 320,
    });
    assert.deepEqual(fromCached, fromFull);
  });

  it("guards transient dimension scan failures from demoting damaged+hovered billboards while demoting scanned or empty-dimension mobs cleanly", () => {
    const allowedIds = new Set(["mob_keep"]);
    const scannedDimIds = new Set(["minecraft:overworld"]);
    const activePlayerDimIds = new Set(["minecraft:overworld", "minecraft:nether"]);

    // Transient dimension scan failure in nether (active players present, scan failed) MUST NOT demote
    assert.equal(
      shouldDemoteDamagedBillboard({
        mobId: "mob_nether_transient",
        dimensionId: "minecraft:nether",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
        hasHoverViewers: true,
      }),
      false,
    );

    // Scanned dimension & out of cap (or >64 blocks) with hover viewers demotes cleanly
    assert.equal(
      shouldDemoteDamagedBillboard({
        mobId: "mob_overworld_out_of_cap",
        dimensionId: "minecraft:overworld",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
        hasHoverViewers: true,
      }),
      true,
    );

    // Empty dimension (no active players) with hover viewers demotes cleanly
    assert.equal(
      shouldDemoteDamagedBillboard({
        mobId: "mob_end_empty",
        dimensionId: "minecraft:the_end",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
        hasHoverViewers: true,
      }),
      true,
    );

    // Mob still in allowedIds is never demoted
    assert.equal(
      shouldDemoteDamagedBillboard({
        mobId: "mob_keep",
        dimensionId: "minecraft:overworld",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
        hasHoverViewers: true,
      }),
      false,
    );

    // Mob without hover viewers is handled by eviction, not demotion
    assert.equal(
      shouldDemoteDamagedBillboard({
        mobId: "mob_overworld_out_of_cap",
        dimensionId: "minecraft:overworld",
        allowedIds,
        scannedDimIds,
        activePlayerDimIds,
        hasHoverViewers: false,
      }),
      false,
    );
  });

  it("alternates heartbeat TTL group events cleanly", () => {
    assert.deepEqual(nextHeartbeatEvent("a"), { group: "b", event: "ishihb:heartbeat_b" });
    assert.deepEqual(nextHeartbeatEvent("b"), { group: "a", event: "ishihb:heartbeat_a" });
  });

  it("packs glyph slots identically to RP Molang across all 1-to-4 digit boundaries with centerX = 3.4 + len * 1.4", () => {
    const cases = [
      { hp: 1, max: 1, visible: true, len: 3, centerX: 7.6, slots: [1, 10, 1] },
      { hp: 9, max: 100, visible: true, len: 5, centerX: 10.4, slots: [9, 10, 1, 0, 0] },
      { hp: 14, max: 20, visible: true, len: 5, centerX: 10.4, slots: [1, 4, 10, 2, 0] },
      { hp: 85, max: 100, visible: true, len: 6, centerX: 11.8, slots: [8, 5, 10, 1, 0, 0] },
      { hp: 499, max: 500, visible: true, len: 7, centerX: 13.2, slots: [4, 9, 9, 10, 5, 0, 0] },
      { hp: 9, max: 9999, visible: true, len: 6, centerX: 11.8, slots: [9, 10, 9, 9, 9, 9] },
      {
        hp: 9998,
        max: 9999,
        visible: true,
        len: 9,
        centerX: 16.0,
        slots: [9, 9, 9, 8, 10, 9, 9, 9, 9],
      },
      { hp: 0, max: 20, visible: false, len: 4, centerX: 9.0, slots: [] },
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
