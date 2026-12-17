import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  NO_BLOCK_GRIEF_TYPES,
  shouldPreventBlockDamage,
  shouldSuppressExplosionBlocks,
} from "../../packs/no-grief-creeper/bp/scripts/core/explosionFilter.js";

describe("no-grief-creeper explosionFilter", () => {
  it("blocks terrain damage for minecraft:creeper (normal and charged)", () => {
    assert.ok(NO_BLOCK_GRIEF_TYPES.has("minecraft:creeper"));
    assert.equal(shouldPreventBlockDamage("minecraft:creeper"), true);
  });

  it("does not block TNT, ghast, wither, end crystal, or other explosion sources", () => {
    for (const typeId of [
      "minecraft:tnt",
      "minecraft:tnt_minecart",
      "minecraft:fireball",
      "minecraft:ghast",
      "minecraft:wither",
      "minecraft:wither_skull",
      "minecraft:wither_skull_dangerous",
      "minecraft:ender_crystal",
      "minecraft:wind_charge_projectile",
    ]) {
      assert.equal(shouldPreventBlockDamage(typeId), false, `${typeId} should not be blocked`);
    }
  });

  it("safely returns false for invalid or missing inputs", () => {
    for (const bad of [null, undefined, "", "creeper", 123, {}, []]) {
      assert.equal(shouldPreventBlockDamage(bad), false);
    }
  });

  it("suppresses creeper explosion blocks even when source.isValid is false", () => {
    assert.equal(
      shouldSuppressExplosionBlocks({ typeId: "minecraft:creeper", isValid: false }),
      true,
    );
    assert.equal(
      shouldSuppressExplosionBlocks({ typeId: "minecraft:creeper", isValid: true }),
      true,
    );
    assert.equal(
      shouldSuppressExplosionBlocks({ typeId: "minecraft:creeper" }),
      true,
    );
  });

  it("returns false for null, undefined, non-creeper sources, and throwing typeId getters", () => {
    assert.equal(shouldSuppressExplosionBlocks(null), false);
    assert.equal(shouldSuppressExplosionBlocks(undefined), false);
    assert.equal(
      shouldSuppressExplosionBlocks({ typeId: "minecraft:tnt", isValid: true }),
      false,
    );
    assert.equal(
      shouldSuppressExplosionBlocks({ typeId: "minecraft:tnt", isValid: false }),
      false,
    );
    const throwingSource = {
      get typeId() {
        throw new Error("Entity removed from memory");
      },
    };
    assert.equal(shouldSuppressExplosionBlocks(throwingSource), false);
  });
});
