import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ITEM_PACK_CONFIG,
  LEGACY_BASE_RTS_PROPERTY,
  LEGACY_PRESET_PROPERTY,
  XP_CLUMP_CONFIG,
} from "../../packs/reduced-visuals/bp/scripts/config.js";
import {
  createController,
  restoreLegacySettings,
} from "../../packs/reduced-visuals/bp/scripts/controller.js";
import {
  planStackPacking,
  planXpCellClumps,
  splitAmountIntoStacks,
} from "../../packs/reduced-visuals/bp/scripts/lib/util.js";
import { createItemManager } from "../../packs/reduced-visuals/bp/scripts/modules/itemManager.js";
import { createXpClumper } from "../../packs/reduced-visuals/bp/scripts/modules/xpClumper.js";

describe("reduced-visuals pure stack-packing & XP clumping planners", () => {
  it("splitAmountIntoStacks splits any positive total cleanly into maxAmount stacks + remainder", () => {
    assert.deepEqual(splitAmountIntoStacks(120, 64), [64, 56]);
    assert.deepEqual(splitAmountIntoStacks(128, 64), [64, 64]);
    assert.deepEqual(splitAmountIntoStacks(400, 64), [64, 64, 64, 64, 64, 64, 16]);
    assert.deepEqual(splitAmountIntoStacks(17, 16), [16, 1]);
    assert.deepEqual(splitAmountIntoStacks(0, 64), []);
    assert.deepEqual(splitAmountIntoStacks(-5, 64), []);
    assert.deepEqual(splitAmountIntoStacks(10, 0), []);
  });

  it("planStackPacking enforces strict anti-churn and packs partial stacks losslessly", () => {
    // Anti-churn: [40, 40] -> total 80 -> 2 stacks -> NOT strictly fewer than 2 -> null
    assert.equal(planStackPacking([40, 40], 64), null);
    assert.equal(planStackPacking([32], 64), null);
    assert.equal(planStackPacking([1, 1], 1), null);
    assert.equal(planStackPacking([64, 10], 64), null);

    // [40, 40, 40] -> 3 entities into 2 ([64, 56])
    assert.deepEqual(planStackPacking([40, 40, 40], 64), {
      total: 120,
      targetStacks: 2,
      fullStacks: 1,
      remainder: 56,
      outputAmounts: [64, 56],
    });

    // 10 x 40 -> 400 -> 6 x 64 + 16 (7 entities < 10)
    const tenForty = Array.from({ length: 10 }, () => 40);
    assert.deepEqual(planStackPacking(tenForty, 64), {
      total: 400,
      targetStacks: 7,
      fullStacks: 6,
      remainder: 16,
      outputAmounts: [64, 64, 64, 64, 64, 64, 16],
    });

    // 16-stackable pearls: [10, 10, 10] -> [16, 14]
    assert.deepEqual(planStackPacking([10, 10, 10], 16), {
      total: 30,
      targetStacks: 2,
      fullStacks: 1,
      remainder: 14,
      outputAmounts: [16, 14],
    });
  });

  it("planXpCellClumps chooses centroid-nearest anchor and respects deadzone, maxClumpDistance, and cooldownTicks", () => {
    assert.equal(planXpCellClumps([], { nowTick: 100, cooldownTicks: 40 }), null);
    assert.equal(
      planXpCellClumps([{ id: "o1", x: 0, y: 0, z: 0 }], { nowTick: 100, cooldownTicks: 40 }),
      null,
    );

    // Symmetric set with exact centroid x = (0 + 2.0 + 4.0 + 2.3 + 1.7) / 5 = 2.0 -> anchor = "mid"
    const symmetric = [
      { id: "far-outlier", x: 0, y: 64, z: 0 },
      { id: "mid", x: 2.0, y: 64, z: 0 },
      { id: "right", x: 4.0, y: 64, z: 0 },
      { id: "deadzone", x: 2.3, y: 64, z: 0 }, // dist 0.3 <= 0.5
      { id: "cooling", x: 1.7, y: 64, z: 0, lastClumpedTick: 85 }, // 100 - 85 = 15 < 40
    ];
    const plan = planXpCellClumps(symmetric, {
      nowTick: 100,
      cooldownTicks: 40,
      minClumpDistance: 0.5,
      maxClumpDistance: 4,
    });
    assert.ok(plan);
    assert.equal(plan.anchor.id, "mid");
    assert.deepEqual(
      plan.movers.map((m) => m.id),
      ["far-outlier", "right"],
    );

    // Distance beyond maxClumpDistance is excluded
    const tooFarPlan = planXpCellClumps(
      [
        { id: "a", x: 0, y: 64, z: 0 },
        { id: "b", x: 5, y: 64, z: 0 },
      ],
      { nowTick: 100, cooldownTicks: 40, minClumpDistance: 0.5, maxClumpDistance: 4 },
    );
    assert.equal(tooFarPlan, null);

    // Ensure orbs above with all filtered out returns null cleanly
    const allDeadzone = planXpCellClumps(
      [
        { id: "a", x: 1.0, y: 64, z: 0 },
        { id: "b", x: 1.4, y: 64, z: 0 },
      ],
      { nowTick: 100, cooldownTicks: 40, minClumpDistance: 0.5, maxClumpDistance: 4 },
    );
    assert.equal(allDeadzone, null);

    // Cooldown boundary: nowTick - lastClumpedTick === cooldownTicks is eligible
    const readyPlan = planXpCellClumps(
      [
        { id: "a", x: 0, y: 64, z: 0 },
        { id: "b", x: 2.0, y: 64, z: 0, lastClumpedTick: 60 },
      ],
      { nowTick: 100, cooldownTicks: 40, minClumpDistance: 0.5, maxClumpDistance: 4 },
    );
    assert.ok(readyPlan);
    assert.equal(readyPlan.movers.length, 1);
  });
});

describe("reduced-visuals itemManager end-to-end lossless packing, rollback & lifecycle", () => {
  function createMockStack(typeId, amount, maxAmount = 64, tag = "default") {
    return {
      typeId,
      amount,
      maxAmount,
      _tag: tag,
      isStackableWith(other) {
        return this.typeId === other.typeId && this._tag === other._tag;
      },
      clone() {
        return createMockStack(this.typeId, this.amount, this.maxAmount, this._tag);
      },
    };
  }

  function createMockDrop(id, stack, loc) {
    const drop = {
      id,
      typeId: "minecraft:item",
      isValid: true,
      location: { ...loc },
      removed: false,
      getComponent(name) {
        if (name === "minecraft:item") {
          return { itemStack: stack };
        }
        return undefined;
      },
      remove() {
        if (!drop.isValid) throw new Error("already invalid");
        drop.isValid = false;
        drop.removed = true;
      },
    };
    return drop;
  }

  it("packs 3x40 stacks into [64, 56], calls clearVelocity() on every spawned stack, and leaves [40, 40] untouched", () => {
    const drops = [
      createMockDrop("d1", createMockStack("minecraft:cobblestone", 40), { x: 20, y: 64, z: 20 }),
      createMockDrop("d2", createMockStack("minecraft:cobblestone", 40), { x: 20.5, y: 64, z: 20 }),
      createMockDrop("d3", createMockStack("minecraft:cobblestone", 40), { x: 21, y: 64, z: 20 }),
      // Anti-churn pair of dirt [40, 40] must NOT be touched
      createMockDrop("dirt1", createMockStack("minecraft:dirt", 40), { x: 20, y: 64, z: 20 }),
      createMockDrop("dirt2", createMockStack("minecraft:dirt", 40), { x: 20.5, y: 64, z: 20 }),
    ];
    const spawned = [];
    const dim = {
      id: "minecraft:overworld",
      getEntities: () => drops,
      spawnItem(stack, loc) {
        const ent = {
          isValid: true,
          stack,
          location: { ...loc },
          velocityCleared: false,
          clearVelocity() {
            this.velocityCleared = true;
          },
        };
        spawned.push(ent);
        return ent;
      },
    };
    const mc = {
      system: {
        currentTick: 100,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob(gen) {
          while (!gen.next().done) {}
          return 1;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [{ isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } }],
      },
    };

    const mgr = createItemManager(mc, { ...ITEM_PACK_CONFIG, minItems: 2 });
    mgr.runNow();

    assert.equal(drops[0].removed, true);
    assert.equal(drops[1].removed, true);
    assert.equal(drops[2].removed, true);
    assert.equal(drops[3].removed, false, "anti-churn [40, 40] must not be removed");
    assert.equal(drops[4].removed, false, "anti-churn [40, 40] must not be removed");

    assert.deepEqual(
      spawned.map((s) => s.stack.amount),
      [64, 56],
    );
    assert.equal(
      spawned.every((s) => s.velocityCleared),
      true,
      "clearVelocity() must be called on every packed stack",
    );
    assert.equal(mgr.stats.merged, 3);
    assert.equal(mgr.stats.stacksCreated, 2);
  });

  it("handles mid-merge entity vanish without duplicating or losing items", () => {
    const d1 = createMockDrop("d1", createMockStack("minecraft:iron_ingot", 40), { x: 20, y: 64, z: 20 });
    const d2 = createMockDrop("d2", createMockStack("minecraft:iron_ingot", 40), { x: 20.2, y: 64, z: 20 });
    const d3 = createMockDrop("d3", createMockStack("minecraft:iron_ingot", 40), { x: 20.4, y: 64, z: 20 });
    // Simulate d2 vanishing right as d1 is removed (e.g. hopper sucked it up)
    const origRemove = d1.remove.bind(d1);
    d1.remove = () => {
      origRemove();
      d2.isValid = false;
    };

    const spawnedAmounts = [];
    const dim = {
      id: "minecraft:overworld",
      getEntities: () => [d1, d2, d3],
      spawnItem(stack) {
        spawnedAmounts.push(stack.amount);
        return { isValid: true, clearVelocity() {} };
      },
    };
    const mc = {
      system: {
        currentTick: 100,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob(gen) {
          while (!gen.next().done) {}
          return 1;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [{ isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } }],
      },
    };

    const mgr = createItemManager(mc, { ...ITEM_PACK_CONFIG, minItems: 2 });
    mgr.runNow();

    // Only d1 (40) + d3 (40) = 80 were actually removed -> spawns [64, 16] = exact 80
    assert.equal(spawnedAmounts.reduce((a, b) => a + b, 0), 80);
    assert.deepEqual(spawnedAmounts, [64, 16]);
  });

  it("rolls back strictly removedTotal - spawnedAmount when spawnItem throws mid-loop (100% dupe-proof)", () => {
    const drops = [
      createMockDrop("d1", createMockStack("minecraft:diamond", 40), { x: 20, y: 64, z: 20 }),
      createMockDrop("d2", createMockStack("minecraft:diamond", 40), { x: 20.2, y: 64, z: 20 }),
      createMockDrop("d3", createMockStack("minecraft:diamond", 40), { x: 20.4, y: 64, z: 20 }),
    ];

    let spawnAttempts = 0;
    const actuallySpawned = [];
    const dim = {
      id: "minecraft:overworld",
      getEntities: () => drops,
      spawnItem(stack) {
        spawnAttempts += 1;
        // 1st spawn (64) succeeds; 2nd spawn (56) throws; 3rd spawn (rollback 56) succeeds
        if (spawnAttempts === 2) {
          throw new Error("transient spawn failure");
        }
        actuallySpawned.push(stack.amount);
        return { isValid: true, clearVelocity() {} };
      },
    };
    const mc = {
      system: {
        currentTick: 100,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob(gen) {
          while (!gen.next().done) {}
          return 1;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [{ isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } }],
      },
    };

    const mgr = createItemManager(mc, { ...ITEM_PACK_CONFIG, minItems: 2 });
    mgr.runNow();

    // Total items in world after partial failure + rollback MUST equal exact 120 (64 + 56), NEVER 184
    assert.deepEqual(actuallySpawned, [64, 56]);
    assert.equal(actuallySpawned.reduce((a, b) => a + b, 0), 120);
  });

  it("cancels active job via system.clearJob on stop() and prevents zombie reschedules", () => {
    let scheduledTimeouts = 0;
    let clearedRuns = 0;
    const clearedJobs = [];
    let pendingGen = null;

    const mc = {
      system: {
        currentTick: 100,
        runTimeout() {
          scheduledTimeouts += 1;
          return scheduledTimeouts;
        },
        clearRun() {
          clearedRuns += 1;
        },
        runJob(gen) {
          pendingGen = gen;
          // Advance one step so generator is mid-flight
          gen.next();
          return 777;
        },
        clearJob(id) {
          clearedJobs.push(id);
        },
      },
      world: {
        getAllPlayers: () => [
          {
            isValid: true,
            dimension: {
              id: "minecraft:overworld",
              getEntities: () => [
                createMockDrop("a", createMockStack("minecraft:stone", 10), { x: 20, y: 64, z: 20 }),
                createMockDrop("b", createMockStack("minecraft:stone", 10), { x: 20, y: 64, z: 20 }),
              ],
            },
            location: { x: 0, y: 64, z: 0 },
          },
        ],
      },
    };

    const mgr = createItemManager(mc, { ...ITEM_PACK_CONFIG, minItems: 2, sliceSize: 1 });
    mgr.start();
    assert.equal(scheduledTimeouts, 1);

    mgr.runNow(); // pauses after sliceSize 1
    mgr.stop();
    assert.deepEqual(clearedJobs, [777]);
    assert.ok(clearedRuns >= 1);

    // Even if generator is manually drained after stop(), it must NOT schedule any zombie timeout
    while (!pendingGen.next().done) {}
    assert.equal(scheduledTimeouts, 1);
  });

  it("re-checks live playerSafeRadius after a yield so drops near a player are never interrupted", () => {
    const d1 = createMockDrop("d1", createMockStack("minecraft:stone", 40), { x: 20, y: 64, z: 20 });
    const d2 = createMockDrop("d2", createMockStack("minecraft:stone", 40), { x: 20.5, y: 64, z: 20 });
    const d3 = createMockDrop("d3", createMockStack("minecraft:stone", 40), { x: 21, y: 64, z: 20 });
    let yieldedCount = 0;
    const spawned = [];
    const dim = {
      id: "minecraft:overworld",
      getEntities: () => [d1, d2, d3],
      spawnItem(stack) {
        spawned.push(stack.amount);
        return { isValid: true, clearVelocity() {} };
      },
    };
    const mc = {
      system: {
        currentTick: 100,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob(gen) {
          while (!gen.next().done) {
            yieldedCount += 1;
            // Yield 3 happens at ops=6 (end of Step 2 bucketing, right before Step 3 packing)
            if (yieldedCount === 3) {
              d1.location = { x: 1, y: 64, z: 0 };
            }
          }
          return 1;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [{ isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } }],
      },
    };

    const mgr = createItemManager(mc, { ...ITEM_PACK_CONFIG, minItems: 2, sliceSize: 2 });
    mgr.runNow();

    // d1 moved inside playerSafeRadius, leaving only [40, 40] -> anti-churn skips all 3 cleanly
    assert.equal(d1.removed, false);
    assert.equal(d2.removed, false);
    assert.equal(d3.removed, false);
    assert.deepEqual(spawned, []);
  });

  it("skips system.runJob completely when server has 0 players and reschedules calmIntervalTicks", () => {
    const scheduled = [];
    let jobsCreated = 0;
    const mc = {
      system: {
        currentTick: 100,
        runTimeout(_fn, ticks) {
          scheduled.push(ticks);
          return scheduled.length;
        },
        clearRun: () => {},
        runJob() {
          jobsCreated += 1;
          return jobsCreated;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [],
      },
    };

    const mgr = createItemManager(mc, { ...ITEM_PACK_CONFIG, calmIntervalTicks: 120 });
    mgr.start();
    assert.deepEqual(scheduled, [120]);

    mgr.runNow();
    assert.equal(jobsCreated, 0, "empty server must NOT allocate a generator job");
    assert.deepEqual(scheduled, [120, 120]);
    mgr.stop();
  });

  it("aborts item packing when a player walks into playerSafeRadius during a generator yield", () => {
    const d1 = createMockDrop("d1", createMockStack("minecraft:stone", 40), { x: 20, y: 64, z: 20 });
    const d2 = createMockDrop("d2", createMockStack("minecraft:stone", 40), { x: 20.5, y: 64, z: 20 });
    const d3 = createMockDrop("d3", createMockStack("minecraft:stone", 40), { x: 21, y: 64, z: 20 });
    let yieldedCount = 0;
    const spawned = [];
    const dim = {
      id: "minecraft:overworld",
      getEntities: () => [d1, d2, d3],
      spawnItem(stack) {
        spawned.push(stack.amount);
        return { isValid: true, clearVelocity() {} };
      },
    };
    const player = {
      isValid: true,
      dimension: dim,
      location: { x: 0, y: 64, z: 0 },
    };
    const mc = {
      system: {
        currentTick: 100,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob(gen) {
          while (!gen.next().done) {
            yieldedCount += 1;
            // Player walks right next to drops after Step 2 bucketing, right before Step 3 packing
            if (yieldedCount === 3) {
              player.location = { x: 20.5, y: 64, z: 20 };
            }
          }
          return 1;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [player],
      },
    };

    const mgr = createItemManager(mc, { ...ITEM_PACK_CONFIG, minItems: 2, sliceSize: 2 });
    mgr.runNow();

    assert.equal(d1.removed, false);
    assert.equal(d2.removed, false);
    assert.equal(d3.removed, false);
    assert.deepEqual(spawned, []);
  });
});

describe("reduced-visuals xpClumper end-to-end zero-loss clumping & lifecycle", () => {
  function createMockOrb(id, loc, dimension = { id: "minecraft:overworld" }) {
    const orb = {
      id,
      typeId: "minecraft:xp_orb",
      isValid: true,
      dimension,
      location: { ...loc },
      teleports: [],
      removed: false,
      teleport(target, opts) {
        orb.location = { ...target };
        orb.teleports.push({ target: { ...target }, opts });
      },
      remove() {
        orb.removed = true;
        throw new Error("xpClumper must NEVER call remove()");
      },
    };
    return orb;
  }

  it("teleports clustered orbs to centroid anchor, NEVER calls remove(), respects playerSafeRadius (8) and maxMovedPerPass", () => {
    const nearPlayerOrb1 = createMockOrb("near1", { x: 3, y: 64, z: 0 });
    const nearPlayerOrb2 = createMockOrb("near2", { x: 4, y: 64, z: 0 });
    const cluster = [
      createMockOrb("c0", { x: 20.0, y: 64, z: 20 }),
      createMockOrb("c1", { x: 21.0, y: 64, z: 20 }), // centroid-nearest
      createMockOrb("c2", { x: 22.0, y: 64, z: 20 }),
      createMockOrb("c3", { x: 21.8, y: 64, z: 20.5 }),
      createMockOrb("c4", { x: 20.2, y: 64, z: 20.5 }),
    ];
    const allOrbs = [nearPlayerOrb1, nearPlayerOrb2, ...cluster];

    const dim = {
      id: "minecraft:overworld",
      getEntities: () => allOrbs,
    };
    const mc = {
      system: {
        currentTick: 200,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob(gen) {
          while (!gen.next().done) {}
          return 1;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [{ isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } }],
      },
    };

    const clumper = createXpClumper(mc, {
      ...XP_CLUMP_CONFIG,
      minOrbs: 4,
      maxMovedPerPass: 2,
    });
    clumper.runNow();

    assert.equal(allOrbs.every((o) => !o.removed), true, "xpClumper must NEVER delete orbs");
    assert.equal(nearPlayerOrb1.teleports.length, 0, "orbs within 8-block playerSafeRadius must not move");
    assert.equal(nearPlayerOrb2.teleports.length, 0, "orbs within 8-block playerSafeRadius must not move");

    const movedOrbs = cluster.filter((o) => o.teleports.length > 0);
    assert.equal(movedOrbs.length, 2, "must cap moves at maxMovedPerPass");
    assert.equal(
      movedOrbs.every((o) => o.teleports.every((t) => t.opts === undefined)),
      true,
      "teleport must be called without cross-dimension options",
    );
    assert.equal(clumper.stats.clumped, 2);
  });

  it("cancels active job via system.clearJob on stop() and prevents zombie reschedules", () => {
    let scheduledTimeouts = 0;
    const clearedJobs = [];
    let pendingGen = null;

    const mc = {
      system: {
        currentTick: 50,
        runTimeout() {
          scheduledTimeouts += 1;
          return scheduledTimeouts;
        },
        clearRun: () => {},
        runJob(gen) {
          pendingGen = gen;
          gen.next();
          return 888;
        },
        clearJob(id) {
          clearedJobs.push(id);
        },
      },
      world: {
        getAllPlayers: () => [
          {
            isValid: true,
            dimension: {
              id: "minecraft:overworld",
              getEntities: () => [
                createMockOrb("x1", { x: 20, y: 64, z: 20 }),
                createMockOrb("x2", { x: 21, y: 64, z: 20 }),
              ],
            },
            location: { x: 0, y: 64, z: 0 },
          },
        ],
      },
    };

    const clumper = createXpClumper(mc, { ...XP_CLUMP_CONFIG, minOrbs: 2, sliceSize: 1 });
    clumper.start();
    assert.equal(scheduledTimeouts, 1);

    clumper.runNow();
    clumper.stop();
    assert.deepEqual(clearedJobs, [888]);

    while (!pendingGen.next().done) {}
    assert.equal(scheduledTimeouts, 1);
  });

  it("re-checks live clump distance after a yield so orbs carried down a water stream are not pulled backward", () => {
    const o1 = createMockOrb("o1", { x: 21.2, y: 64, z: 21.5 });
    const o2 = createMockOrb("o2", { x: 22.0, y: 64, z: 21.5 });
    const o3 = createMockOrb("o3", { x: 22.8, y: 64, z: 21.5 });
    let yieldedCount = 0;

    const dim = {
      id: "minecraft:overworld",
      getEntities: () => [o1, o2, o3],
    };
    const mc = {
      system: {
        currentTick: 200,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob(gen) {
          while (!gen.next().done) {
            yieldedCount += 1;
            // Yield 3 happens at ops=6 (end of Step 2 bucketing, right before Step 3 teleporting)
            if (yieldedCount === 3) {
              o3.location = { x: 31.0, y: 64, z: 21.5 };
            }
          }
          return 1;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [{ isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } }],
      },
    };

    const clumper = createXpClumper(mc, { ...XP_CLUMP_CONFIG, minOrbs: 2, sliceSize: 2 });
    clumper.runNow();

    // o1 (0.8 blocks from anchor o2) teleports; o3 (now 9 blocks away > maxClumpDistance 4) does NOT
    assert.equal(o1.teleports.length, 1);
    assert.equal(o1.teleports[0].opts, undefined);
    assert.equal(o3.teleports.length, 0);
  });

  it("skips system.runJob completely on empty server and reschedules calmIntervalTicks", () => {
    const scheduled = [];
    let jobsCreated = 0;
    const mc = {
      system: {
        currentTick: 200,
        runTimeout(_fn, ticks) {
          scheduled.push(ticks);
          return scheduled.length;
        },
        clearRun: () => {},
        runJob() {
          jobsCreated += 1;
          return jobsCreated;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [],
      },
    };

    const clumper = createXpClumper(mc, { ...XP_CLUMP_CONFIG, calmIntervalTicks: 80 });
    clumper.start();
    assert.deepEqual(scheduled, [80]);

    clumper.runNow();
    assert.equal(jobsCreated, 0, "empty server must NOT allocate a generator job");
    assert.deepEqual(scheduled, [80, 80]);
    clumper.stop();
  });

  it("aborts XP clumping when a player walks into playerSafeRadius during a generator yield", () => {
    const o1 = createMockOrb("o1", { x: 21.2, y: 64, z: 21.5 });
    const o2 = createMockOrb("o2", { x: 22.0, y: 64, z: 21.5 });
    const o3 = createMockOrb("o3", { x: 22.8, y: 64, z: 21.5 });
    let yieldedCount = 0;

    const dim = {
      id: "minecraft:overworld",
      getEntities: () => [o1, o2, o3],
    };
    const player = {
      isValid: true,
      dimension: dim,
      location: { x: 0, y: 64, z: 0 },
    };
    const mc = {
      system: {
        currentTick: 200,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob(gen) {
          while (!gen.next().done) {
            yieldedCount += 1;
            if (yieldedCount === 3) {
              player.location = { x: 22.0, y: 64, z: 21.5 };
            }
          }
          return 1;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [player],
      },
    };

    const clumper = createXpClumper(mc, { ...XP_CLUMP_CONFIG, minOrbs: 2, sliceSize: 2 });
    clumper.runNow();

    assert.equal(o1.teleports.length, 0);
    assert.equal(o2.teleports.length, 0);
    assert.equal(o3.teleports.length, 0);
  });

  it("skips teleporting any orb whose live dimension changed mid-yield (portal safety) and omits { dimension }", () => {
    const overworld = { id: "minecraft:overworld" };
    const nether = { id: "minecraft:nether" };
    const o1 = createMockOrb("o1", { x: 21.2, y: 64, z: 21.5 }, overworld);
    const o2 = createMockOrb("o2", { x: 22.0, y: 64, z: 21.5 }, overworld);
    const o3 = createMockOrb("o3", { x: 22.8, y: 64, z: 21.5 }, overworld);
    let yieldedCount = 0;

    const dim = {
      id: "minecraft:overworld",
      getEntities: () => [o1, o2, o3],
    };
    const mc = {
      system: {
        currentTick: 200,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob(gen) {
          while (!gen.next().done) {
            yieldedCount += 1;
            // o3 enters a Nether portal mid-yield before Step 3
            if (yieldedCount === 3) {
              o3.dimension = nether;
            }
          }
          return 1;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [{ isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } }],
      },
    };

    const clumper = createXpClumper(mc, { ...XP_CLUMP_CONFIG, minOrbs: 2, sliceSize: 2 });
    clumper.runNow();

    assert.equal(o1.teleports.length, 1, "same-dimension orb still clumps to anchor");
    assert.equal(o1.teleports[0].opts, undefined, "teleport must NOT pass { dimension } option");
    assert.equal(o3.teleports.length, 0, "orb that entered Nether portal must NOT be yanked back");
  });

  it("aborts the entire cell clump when the anchor orb enters a portal mid-yield", () => {
    const overworld = { id: "minecraft:overworld" };
    const nether = { id: "minecraft:nether" };
    const o1 = createMockOrb("o1", { x: 21.2, y: 64, z: 21.5 }, overworld);
    const o2 = createMockOrb("o2", { x: 22.0, y: 64, z: 21.5 }, overworld); // centroid anchor
    const o3 = createMockOrb("o3", { x: 22.8, y: 64, z: 21.5 }, overworld);
    let yieldedCount = 0;

    const dim = {
      id: "minecraft:overworld",
      getEntities: () => [o1, o2, o3],
    };
    const mc = {
      system: {
        currentTick: 200,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob(gen) {
          while (!gen.next().done) {
            yieldedCount += 1;
            if (yieldedCount === 3) {
              o2.dimension = nether;
            }
          }
          return 1;
        },
        clearJob: () => {},
      },
      world: {
        getAllPlayers: () => [{ isValid: true, dimension: dim, location: { x: 0, y: 64, z: 0 } }],
      },
    };

    const clumper = createXpClumper(mc, { ...XP_CLUMP_CONFIG, minOrbs: 2, sliceSize: 2 });
    clumper.runNow();

    assert.equal(o1.teleports.length, 0);
    assert.equal(o2.teleports.length, 0);
    assert.equal(o3.teleports.length, 0);
  });
});

describe("reduced-visuals pure-vanilla controller & legacy migration", () => {
  it("restores legacy rvperf:base_rts once on start, clears legacy properties, and subscribes to ZERO commands or UI events", () => {
    const dynamicProps = new Map([
      [LEGACY_BASE_RTS_PROPERTY, 7],
      [LEGACY_PRESET_PROPERTY, "aggressive"],
    ]);
    let randomTickSpeed = 1;
    let scriptEventSubscribed = false;
    let itemUseSubscribed = false;
    let playerSpawnSubscribed = false;

    const mc = {
      system: {
        currentTick: 0,
        runTimeout: () => 1,
        clearRun: () => {},
        runJob: () => 1,
        clearJob: () => {},
        afterEvents: {
          scriptEventReceive: {
            subscribe() {
              scriptEventSubscribed = true;
            },
          },
        },
      },
      world: {
        gameRules: {
          get randomTickSpeed() {
            return randomTickSpeed;
          },
          set randomTickSpeed(v) {
            randomTickSpeed = v;
          },
        },
        getDynamicProperty: (k) => dynamicProps.get(k),
        setDynamicProperty: (k, v) => {
          if (v === undefined) dynamicProps.delete(k);
          else dynamicProps.set(k, v);
        },
        getAllPlayers: () => [],
        afterEvents: {
          itemUse: {
            subscribe() {
              itemUseSubscribed = true;
            },
          },
          playerSpawn: {
            subscribe() {
              playerSpawnSubscribed = true;
            },
          },
        },
      },
    };

    const ctrl = createController(mc);
    ctrl.start();

    assert.equal(randomTickSpeed, 7, "legacy rvperf:base_rts must be restored on load");
    assert.equal(dynamicProps.has(LEGACY_BASE_RTS_PROPERTY), false);
    assert.equal(dynamicProps.has(LEGACY_PRESET_PROPERTY), false);
    assert.equal(scriptEventSubscribed, false, "must NOT subscribe to scriptEventReceive");
    assert.equal(itemUseSubscribed, false, "must NOT subscribe to itemUse");
    assert.equal(playerSpawnSubscribed, false, "must NOT subscribe to playerSpawn");

    // Subsequent restoreLegacySettings call is a no-op and never touches gameRules
    randomTickSpeed = 5;
    restoreLegacySettings(mc.world);
    assert.equal(randomTickSpeed, 5);

    ctrl.stop();
  });
});
