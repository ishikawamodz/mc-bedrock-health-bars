import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ACTIVE_LIGHTS_PROPERTY,
  LIGHT_LEVELS,
  LightRegistry,
  MAX_PERSISTED_COORDS,
  PERSIST_INTERVAL_TICKS,
  POLL_INTERVAL_TICKS,
  SELF_HEAL_INTERVAL_TICKS,
  clampYToRange,
  deserializeLightCoords,
  getItemLightLevel,
  isLightBlockTypeId,
  isSpectatorMode,
  isValidEquippableItemId,
  lightBlockIdForLevel,
  resolveHeldLightLevel,
  serializeLightCoords,
} from "../../packs/torch-offhand/bp/scripts/core/torchLightLogic.js";

describe("torch-offhand torchLightLogic", () => {
  it("exports locked constants and all 39 verified Bedrock 26.70 light item IDs", () => {
    assert.equal(POLL_INTERVAL_TICKS, 2);
    assert.equal(SELF_HEAL_INTERVAL_TICKS, 40);
    assert.equal(PERSIST_INTERVAL_TICKS, 20);
    assert.equal(MAX_PERSISTED_COORDS, 256);
    assert.equal(ACTIVE_LIGHTS_PROPERTY, "ishito:active_lights");

    assert.equal(Object.keys(LIGHT_LEVELS).length, 39);

    // Fixed IDs present
    assert.equal(getItemLightLevel("minecraft:pearlescent_froglight"), 15);
    assert.equal(getItemLightLevel("minecraft:lit_pumpkin"), 15);

    // Dead IDs absent
    assert.equal(getItemLightLevel("minecraft:pear_froglight"), 0);
    assert.equal(getItemLightLevel("minecraft:jack_o_lantern"), 0);

    // All 8 Bedrock 26.70 Copper Lanterns present at level 15
    for (const id of [
      "minecraft:copper_lantern",
      "minecraft:exposed_copper_lantern",
      "minecraft:weathered_copper_lantern",
      "minecraft:oxidized_copper_lantern",
      "minecraft:waxed_copper_lantern",
      "minecraft:waxed_exposed_copper_lantern",
      "minecraft:waxed_weathered_copper_lantern",
      "minecraft:waxed_oxidized_copper_lantern",
    ]) {
      assert.equal(getItemLightLevel(id), 15, `${id} must be level 15`);
    }

    // Prototype keys never leak
    assert.equal(getItemLightLevel("toString"), 0);
    assert.equal(getItemLightLevel(undefined), 0);
  });

  it("validates equippable light item IDs and maps light levels to flattened light_block IDs", () => {
    assert.equal(isValidEquippableItemId("minecraft:torch"), true);
    assert.equal(isValidEquippableItemId("minecraft:waxed_copper_lantern"), true);
    assert.equal(isValidEquippableItemId("minecraft:diamond_sword"), false);
    assert.equal(isValidEquippableItemId("minecraft:torch 1; say hi"), false);
    assert.equal(isValidEquippableItemId(""), false);

    assert.equal(lightBlockIdForLevel(1), "minecraft:light_block_1");
    assert.equal(lightBlockIdForLevel(14), "minecraft:light_block_14");
    assert.equal(lightBlockIdForLevel(15), "minecraft:light_block_15");
    assert.equal(lightBlockIdForLevel(0), "minecraft:light_block_1");
    assert.equal(lightBlockIdForLevel(99), "minecraft:light_block_15");
  });

  it("recognizes flattened 1.21.20+ light_block_0..15 and legacy light_block while rejecting others", () => {
    assert.equal(isLightBlockTypeId("minecraft:light_block"), true);
    for (let lvl = 0; lvl <= 15; lvl++) {
      assert.equal(isLightBlockTypeId(`minecraft:light_block_${lvl}`), true);
    }
    for (const nonLight of [
      "minecraft:light_block_16",
      "minecraft:light_block_-1",
      "minecraft:air",
      "minecraft:water",
      "minecraft:torch",
      "",
      null,
    ]) {
      assert.equal(isLightBlockTypeId(nonLight), false);
    }
  });

  it("resolves held light level (brighter hand wins; Spectator and dead return 0) and clamps Y", () => {
    assert.equal(isSpectatorMode("Spectator"), true);
    assert.equal(isSpectatorMode("spectator"), true);
    assert.equal(isSpectatorMode("Survival"), false);

    assert.equal(
      resolveHeldLightLevel({
        mainhandTypeId: "minecraft:redstone_torch",
        offhandTypeId: "minecraft:torch",
        isSpectator: false,
        isAlive: true,
      }),
      14,
    );
    assert.equal(
      resolveHeldLightLevel({
        mainhandTypeId: "minecraft:lantern",
        offhandTypeId: "minecraft:soul_torch",
        isSpectator: false,
        isAlive: true,
      }),
      15,
    );
    assert.equal(
      resolveHeldLightLevel({
        mainhandTypeId: "minecraft:lantern",
        offhandTypeId: undefined,
        isSpectator: true,
        isAlive: true,
      }),
      0,
    );
    assert.equal(
      resolveHeldLightLevel({
        mainhandTypeId: "minecraft:lantern",
        offhandTypeId: undefined,
        isSpectator: false,
        isAlive: false,
      }),
      0,
    );

    assert.equal(clampYToRange(-100.2, -64, 319), -64);
    assert.equal(clampYToRange(400.9, -64, 319), 319);
    assert.equal(clampYToRange(64.8, -64, 319), 64);
  });

  it("tracks single-player move, same-cell level change, and removal cleanly in LightRegistry", () => {
    const reg = new LightRegistry();
    const posA = { dimId: "minecraft:overworld", x: 10, y: 64, z: -5 };
    const posB = { dimId: "minecraft:overworld", x: 11, y: 64, z: -5 };

    assert.equal(reg.hasHolder("p1"), false);
    assert.equal(reg.getHolder("p1"), null);

    // Initial placement
    assert.deepEqual(reg.setHolderLight("p1", posA, 14), {
      oldOp: null,
      newOp: { action: "place", coord: posA, level: 14 },
    });
    assert.equal(reg.hasHolder("p1"), true);

    // Stationary unchanged -> no-op
    assert.deepEqual(reg.setHolderLight("p1", posA, 14), { oldOp: null, newOp: null });

    // Same cell brightness change -> place with new level, no oldOp
    assert.deepEqual(reg.setHolderLight("p1", posA, 15), {
      oldOp: null,
      newOp: { action: "place", coord: posA, level: 15 },
    });

    // Move to posB -> clear posA + place posB
    assert.deepEqual(reg.setHolderLight("p1", posB, 15), {
      oldOp: { action: "clear", coord: posA },
      newOp: { action: "place", coord: posB, level: 15 },
    });

    // Remove -> clear posB
    assert.deepEqual(reg.removeHolder("p1"), { action: "clear", coord: posB });
    assert.equal(reg.hasHolder("p1"), false);
    assert.equal(reg.removeHolder("p1"), null);
    assert.deepEqual(reg.getAllActiveCoords(), []);
  });

  it("handles multiplayer overlap in LightRegistry without brightness downgrades or premature clears", () => {
    const reg = new LightRegistry();
    const shared = { dimId: "minecraft:overworld", x: 0, y: 70, z: 0 };
    const other = { dimId: "minecraft:overworld", x: 1, y: 70, z: 0 };

    // Brighter holder (p1 = 14) enters shared cell
    assert.deepEqual(reg.setHolderLight("p1", shared, 14), {
      oldOp: null,
      newOp: { action: "place", coord: shared, level: 14 },
    });

    // Dimmer holder (p2 = 10) joins same cell -> newOp MUST be null (no downgrade / redundant write)
    assert.deepEqual(reg.setHolderLight("p2", shared, 10), {
      oldOp: null,
      newOp: null,
    });
    assert.equal(reg.getAllActiveCoords().length, 1);

    // Brightest holder (p3 = 15) joins same cell -> upgrades cell to 15
    assert.deepEqual(reg.setHolderLight("p3", shared, 15), {
      oldOp: null,
      newOp: { action: "place", coord: shared, level: 15 },
    });

    // Brightest holder (p3) leaves -> updates shared cell down to 14 (p1)
    assert.deepEqual(reg.removeHolder("p3"), {
      action: "update",
      coord: shared,
      level: 14,
    });

    // p1 moves away to other -> updates shared cell down to 10 (p2) and places at other (14)
    assert.deepEqual(reg.setHolderLight("p1", other, 14), {
      oldOp: { action: "update", coord: shared, level: 10 },
      newOp: { action: "place", coord: other, level: 14 },
    });

    // Last holder (p2) leaves shared -> clears shared cell
    assert.deepEqual(reg.removeHolder("p2"), { action: "clear", coord: shared });
    assert.deepEqual(reg.getAllActiveCoords(), [other]);
  });

  it("deduplicates, caps at MAX_PERSISTED_COORDS, and safely round-trips light coords", () => {
    const a = { dimId: "minecraft:overworld", x: 1, y: 64, z: 2 };
    const b = { dimId: "minecraft:nether", x: -3, y: 40, z: 8 };

    const encoded = serializeLightCoords([a, a, b, { bad: true }]);
    assert.deepEqual(deserializeLightCoords(encoded), [a, b]);

    // Malformed payloads safely return []
    assert.deepEqual(deserializeLightCoords("not-json"), []);
    assert.deepEqual(deserializeLightCoords("{}"), []);
    assert.deepEqual(deserializeLightCoords(undefined), []);

    // Cap at MAX_PERSISTED_COORDS (256)
    const many = Array.from({ length: 300 }, (_, i) => ({
      dimId: "minecraft:overworld",
      x: i,
      y: 64,
      z: 0,
    }));
    const capped = deserializeLightCoords(serializeLightCoords(many));
    assert.equal(capped.length, MAX_PERSISTED_COORDS);
  });
});
