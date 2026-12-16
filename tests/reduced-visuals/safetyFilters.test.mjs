import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PROTECTED_STACKABLE_ITEMS, TIERS } from "../../packs/reduced-visuals/bp/scripts/config.js";
import { isExcludedFromCensus, isProtectedItemStack } from "../../packs/reduced-visuals/bp/scripts/lib/util.js";
import { createEntityGuard } from "../../packs/reduced-visuals/bp/scripts/modules/entityGuard.js";
import { createItemManager } from "../../packs/reduced-visuals/bp/scripts/modules/itemManager.js";
import { createMonitor } from "../../packs/reduced-visuals/bp/scripts/modules/monitor.js";
import { PROJECTILE_TYPES } from "../../packs/reduced-visuals/bp/scripts/modules/projectileCleanup.js";

describe("reduced-visuals safety filters", () => {
  it("excludes players and HeartBar ishihb:* entities from census counts", () => {
    assert.equal(isExcludedFromCensus("minecraft:player"), true);
    assert.equal(isExcludedFromCensus("ishihb:health_billboard"), true);
    assert.equal(isExcludedFromCensus("ishihb:future_helper"), true);

    assert.equal(isExcludedFromCensus("minecraft:zombie"), false);
    assert.equal(isExcludedFromCensus("minecraft:item"), false);
    assert.equal(isExcludedFromCensus("minecraft:xp_orb"), false);
    assert.equal(isExcludedFromCensus("minecraft:cow"), false);
  });

  it("protects valuable, unstackable, named, lore, enchanted, and dynamic-property items from expiry", () => {
    const plainStack = (typeId, overrides = {}) => ({
      typeId,
      maxAmount: 64,
      amount: 16,
      nameTag: undefined,
      getLore: () => [],
      getDynamicPropertyIds: () => [],
      getComponent: () => ({ getEnchantments: () => [] }),
      ...overrides,
    });

    assert.equal(isProtectedItemStack(null), true);
    assert.equal(isProtectedItemStack(undefined), true);

    // Unstackable gear (armor, tools, shulker boxes, totems, elytra, tridents, enchanted books)
    assert.equal(isProtectedItemStack(plainStack("minecraft:diamond_sword", { maxAmount: 1, amount: 1 })), true);
    assert.equal(isProtectedItemStack(plainStack("minecraft:shulker_box", { maxAmount: 1, amount: 1 })), true);
    assert.equal(isProtectedItemStack(plainStack("minecraft:totem_of_undying", { maxAmount: 1, amount: 1 })), true);
    assert.equal(isProtectedItemStack(plainStack("minecraft:elytra", { maxAmount: 1, amount: 1 })), true);

    // Named, lore, dynamic property, and enchanted items
    assert.equal(isProtectedItemStack(plainStack("minecraft:cobblestone", { nameTag: "Lucky Cobble" })), true);
    assert.equal(isProtectedItemStack(plainStack("minecraft:cobblestone", { getLore: () => ["Keepsake"] })), true);
    assert.equal(
      isProtectedItemStack(plainStack("minecraft:cobblestone", { getDynamicPropertyIds: () => ["custom:tag"] })),
      true,
    );
    assert.equal(
      isProtectedItemStack(
        plainStack("minecraft:stick", {
          getComponent: (id) => (id === "minecraft:enchantable" ? { getEnchantments: () => [{ id: "knockback" }] } : undefined),
        }),
      ),
      true,
    );

    // Every protected stackable valuable item
    for (const id of PROTECTED_STACKABLE_ITEMS) {
      assert.equal(isProtectedItemStack(plainStack(id)), true, `${id} must be protected`);
    }

    // Plain junk stacks are unprotected
    assert.equal(isProtectedItemStack(plainStack("minecraft:cobblestone")), false);
    assert.equal(isProtectedItemStack(plainStack("minecraft:dirt")), false);
    assert.equal(isProtectedItemStack(plainStack("minecraft:rotten_flesh")), false);
  });

  it("cleans up stuck arrows ONLY and never includes thrown tridents", () => {
    assert.deepEqual(PROJECTILE_TYPES, ["minecraft:arrow"]);
    assert.equal(PROJECTILE_TYPES.includes("minecraft:thrown_trident"), false);
  });
});

describe("reduced-visuals monitor, itemManager & entityGuard runtime safety", () => {
  it("monitor.census and monitor.countNearby exclude players, ishihb:*, and invalid entities", () => {
    const entities = [
      { isValid: true, typeId: "minecraft:player" },
      { isValid: true, typeId: "ishihb:health_billboard" },
      { isValid: true, typeId: "ishihb:health_billboard" },
      { isValid: false, typeId: "minecraft:zombie" },
      { isValid: true, typeId: "minecraft:zombie" },
      { isValid: true, typeId: "minecraft:item" },
      { isValid: true, typeId: "minecraft:xp_orb" },
    ];
    const player = {
      isValid: true,
      location: { x: 0, y: 64, z: 0 },
      dimension: { getEntities: () => entities },
    };
    const monitor = createMonitor({ system: { currentTick: 0, runInterval: () => 1, clearRun: () => {} } });

    const c = monitor.census(player, 64);
    assert.equal(c.total, 3);
    assert.equal(c.items, 1);
    assert.equal(c.xp, 1);
    assert.equal(monitor.countNearby(player, 64), 3);
    assert.equal(monitor.countNearby({ isValid: false }, 64), 0);
  });

  it("itemManager short-circuits below minItems when expireSeconds === 0 without reading stacks or locations", () => {
    let componentReads = 0;
    let locationReads = 0;

    const itemEntities = Array.from({ length: 5 }, (_, i) => ({
      id: `item-${i}`,
      isValid: true,
      get location() {
        locationReads++;
        return { x: i, y: 64, z: 0 };
      },
      getComponent() {
        componentReads++;
        return undefined;
      },
    }));

    const player = {
      isValid: true,
      location: { x: 0, y: 64, z: 0 },
      dimension: {
        id: "minecraft:overworld",
        getEntities: () => itemEntities,
      },
    };

    const mc = {
      system: {
        currentTick: 100,
        runInterval: () => 1,
        clearRun: () => {},
        runJob(gen) {
          for (const _step of gen) {
            // drain synchronously
          }
          return 1;
        },
      },
      world: { getAllPlayers: () => [player] },
    };

    const mgr = createItemManager(mc);
    mgr.configure({ ...TIERS.lite.items, minItems: 32, expireSeconds: 0 });
    mgr.runNow();

    assert.equal(componentReads, 0);
    assert.equal(locationReads, 0);
  });

  it("itemManager aggressive expiry removes unattended junk drops while sparing diamonds and gear", () => {
    let tick = 0;
    const removedIds = [];

    function makeDrop(id, stack) {
      return {
        id,
        isValid: true,
        location: { x: 30, y: 64, z: 0 },
        getComponent(name) {
          return name === "minecraft:item" ? { itemStack: stack } : undefined;
        },
        remove() {
          this.isValid = false;
          removedIds.push(id);
        },
      };
    }

    const junk = makeDrop("junk-cobble", {
      typeId: "minecraft:cobblestone",
      maxAmount: 64,
      amount: 4,
      getLore: () => [],
      getDynamicPropertyIds: () => [],
      getComponent: () => ({ getEnchantments: () => [] }),
    });
    const diamond = makeDrop("val-diamond", {
      typeId: "minecraft:diamond",
      maxAmount: 64,
      amount: 2,
      getLore: () => [],
      getDynamicPropertyIds: () => [],
      getComponent: () => ({ getEnchantments: () => [] }),
    });
    const sword = makeDrop("val-sword", {
      typeId: "minecraft:netherite_sword",
      maxAmount: 1,
      amount: 1,
      getLore: () => [],
      getDynamicPropertyIds: () => [],
      getComponent: () => ({ getEnchantments: () => [] }),
    });

    const entities = [junk, diamond, sword];
    const player = {
      isValid: true,
      location: { x: 0, y: 64, z: 0 },
      dimension: {
        id: "minecraft:overworld",
        getEntities: () => entities.filter((e) => e.isValid),
      },
    };

    const mc = {
      system: {
        get currentTick() {
          return tick;
        },
        runInterval: () => 1,
        clearRun: () => {},
        runJob(gen) {
          for (const _step of gen) {
            // drain synchronously
          }
          return 1;
        },
      },
      world: { getAllPlayers: () => [player] },
    };

    const mgr = createItemManager(mc);
    mgr.configure({ ...TIERS.aggressive.items, minItems: 99, expireSeconds: 10, expireMinPlayerDistance: 20 });

    // First pass records firstSeen at tick 0
    mgr.runNow();
    assert.deepEqual(removedIds, []);

    // Advance past 10s (200 ticks): only junk is expired; diamond and sword survive
    tick = 220;
    mgr.runNow();
    assert.deepEqual(removedIds, ["junk-cobble"]);
    assert.equal(diamond.isValid, true);
    assert.equal(sword.isValid, true);
    assert.equal(mgr.stats.expired, 1);
  });

  it("entityGuard defaults notify to false, protects ishihb:* entities, and uses sendMessage when notify is enabled", () => {
    assert.equal(TIERS.balanced.guard.notify, false);
    assert.equal(TIERS.aggressive.guard.notify, false);

    let actionBarCalls = 0;
    const chatMessages = [];
    const removed = [];

    const billboard = {
      isValid: true,
      typeId: "ishihb:health_billboard",
      location: { x: 20, y: 64, z: 0 },
      nameTag: "",
      getTags: () => [],
      getComponent: () => undefined,
      remove() {
        removed.push("billboard");
      },
    };
    const cowNear = {
      isValid: true,
      typeId: "minecraft:cow",
      location: { x: 2, y: 64, z: 0 },
      nameTag: "",
      getTags: () => [],
      getComponent: () => undefined,
      remove() {
        this.isValid = false;
        removed.push("cowNear");
      },
    };
    const cowFar = {
      isValid: true,
      typeId: "minecraft:cow",
      location: { x: 15, y: 64, z: 0 },
      nameTag: "",
      getTags: () => [],
      getComponent: () => undefined,
      remove() {
        this.isValid = false;
        removed.push("cowFar");
      },
    };

    const player = {
      isValid: true,
      location: { x: 0, y: 64, z: 0 },
      sendMessage: (m) => chatMessages.push(m),
      onScreenDisplay: {
        setActionBar: () => {
          actionBarCalls++;
        },
      },
      dimension: {
        getEntities: ({ type }) => (type === "minecraft:cow" ? [cowNear, cowFar, billboard] : []),
      },
    };

    const mc = {
      system: {
        runInterval: () => 1,
        clearRun: () => {},
        runJob(gen) {
          for (const _step of gen) {
            // drain synchronously
          }
          return 1;
        },
      },
      world: { getAllPlayers: () => [player] },
    };

    const guard = createEntityGuard(mc);
    guard.configure({
      enabled: true,
      intervalTicks: 100,
      radius: 24,
      notify: true,
      sliceSize: 24,
      caps: { "minecraft:cow": 1 },
    });
    guard.runNow();

    // Billboard is protected even though it is farthest; cowFar + cowNear exceed cap of 1
    assert.equal(removed.includes("billboard"), false);
    assert.equal(removed.includes("cowFar"), true);
    assert.equal(actionBarCalls, 0);
    assert.equal(chatMessages.length, 1);
    assert.match(chatMessages[0], /trimmed/);
  });
});
