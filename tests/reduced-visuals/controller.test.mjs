import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ADMIN_TAG,
  AUTO,
  CONTROL_ITEM_LORE,
  CONTROL_ITEM_NAME,
  CONTROL_ITEM_TYPE,
  PRESET_PROPERTY,
  TIER_ORDER,
  hasTier,
} from "../../packs/reduced-visuals/bp/scripts/config.js";
import { createController, decideAutoTier } from "../../packs/reduced-visuals/bp/scripts/controller.js";
import { isAdminPlayer } from "../../packs/reduced-visuals/bp/scripts/lib/util.js";
import { createControlPanel } from "../../packs/reduced-visuals/bp/scripts/modules/controlPanel.js";

describe("reduced-visuals config & hasTier", () => {
  it("recognizes only own TIERS properties and rejects prototype keys", () => {
    assert.equal(hasTier("off"), true);
    assert.equal(hasTier("lite"), true);
    assert.equal(hasTier("balanced"), true);
    assert.equal(hasTier("aggressive"), true);

    assert.equal(hasTier("auto"), false);
    assert.equal(hasTier("constructor"), false);
    assert.equal(hasTier("__proto__"), false);
    assert.equal(hasTier("toString"), false);
    assert.equal(hasTier("unknown"), false);
  });
});

describe("reduced-visuals decideAutoTier", () => {
  it("returns unchanged index and resets streak when TPS is null", () => {
    assert.deepEqual(decideAutoTier(null, 500, 1, 2), { nextIndex: 1, calmStreak: 0 });
  });

  it("escalates immediately on low min TPS or high census", () => {
    // lite (0) -> balanced (1) via low min TPS (< 16)
    assert.deepEqual(decideAutoTier({ avg: 18, min: 15.5 }, 40, 0, 0), { nextIndex: 1, calmStreak: 0 });
    // lite (0) -> balanced (1) via high census (> 180)
    assert.deepEqual(decideAutoTier({ avg: 20, min: 20 }, 181, 0, 0), { nextIndex: 1, calmStreak: 0 });
    // balanced (1) -> aggressive (2) via low min TPS (< 12)
    assert.deepEqual(decideAutoTier({ avg: 15, min: 11.9 }, 50, 1, 2), { nextIndex: 2, calmStreak: 0 });
    // balanced (1) -> aggressive (2) via high census (> 320)
    assert.deepEqual(decideAutoTier({ avg: 20, min: 20 }, 321, 1, 1), { nextIndex: 2, calmStreak: 0 });
  });

  it("de-escalates only after AUTO.calmChecksNeeded consecutive calm checks and resets on interruption", () => {
    assert.equal(AUTO.calmChecksNeeded, 3);

    // Check 1 & 2 build calm streak without dropping tier yet
    const s1 = decideAutoTier({ avg: 19.5, min: 19 }, 80, 1, 0);
    assert.deepEqual(s1, { nextIndex: 1, calmStreak: 1 });
    const s2 = decideAutoTier({ avg: 19.5, min: 19 }, 80, s1.nextIndex, s1.calmStreak);
    assert.deepEqual(s2, { nextIndex: 1, calmStreak: 2 });

    // Interruption (not calm enough, not bad enough to escalate) resets streak to 0
    const interrupted = decideAutoTier({ avg: 18.0, min: 17.5 }, 120, s2.nextIndex, s2.calmStreak);
    assert.deepEqual(interrupted, { nextIndex: 1, calmStreak: 0 });

    // 3rd consecutive calm check steps down from balanced (1) -> lite (0)
    const s3 = decideAutoTier({ avg: 19.0, min: 19.0 }, 100, 1, 2);
    assert.deepEqual(s3, { nextIndex: 0, calmStreak: 0 });
  });

  it("respects lower and upper tier bounds", () => {
    // At lite (0), calm conditions stay at 0
    assert.deepEqual(decideAutoTier({ avg: 20, min: 20 }, 0, 0, 0), { nextIndex: 0, calmStreak: 0 });
    // At aggressive (max), lag stays at max
    const maxIdx = TIER_ORDER.length - 1;
    assert.deepEqual(decideAutoTier({ avg: 5, min: 4 }, 999, maxIdx, 0), { nextIndex: maxIdx, calmStreak: 0 });
  });
});

describe("reduced-visuals isAdminPlayer", () => {
  it("accepts rvperf_admin tag, Operator permission (=== 2), and commandPermissionLevel >= 1", () => {
    assert.equal(isAdminPlayer({ hasTag: (t) => t === ADMIN_TAG, playerPermissionLevel: 1, commandPermissionLevel: 0 }), true);
    assert.equal(isAdminPlayer({ getTags: () => [ADMIN_TAG], playerPermissionLevel: 1, commandPermissionLevel: 0 }), true);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: 2, commandPermissionLevel: 0 }), true);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: "Operator", commandPermissionLevel: 0 }), true);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: "operator", commandPermissionLevel: 0 }), true);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: 1, commandPermissionLevel: 1 }), true);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: 1, commandPermissionLevel: 2 }), true);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: 1, commandPermissionLevel: "GameDirectors" }), true);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: 1, commandPermissionLevel: "admin" }), true);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: 1, commandPermissionLevel: "Host" }), true);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: 1, commandPermissionLevel: "Owner" }), true);
  });

  it("rejects Custom permission level (=== 3), regular Members, Visitors, and null/throwing players", () => {
    // Critical Bedrock gotcha: PlayerPermissionLevel.Custom === 3 is NOT an operator
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: 3, commandPermissionLevel: 0 }), false);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: "Custom", commandPermissionLevel: "Any" }), false);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: 1, commandPermissionLevel: 0 }), false);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: 0, commandPermissionLevel: 0 }), false);
    assert.equal(isAdminPlayer({ hasTag: () => false, playerPermissionLevel: "Member", commandPermissionLevel: "Any" }), false);
    assert.equal(isAdminPlayer(null), false);
    assert.equal(isAdminPlayer(undefined), false);
    assert.equal(
      isAdminPlayer({
        get playerPermissionLevel() {
          throw new Error("invalid entity");
        },
        get commandPermissionLevel() {
          throw new Error("invalid entity");
        },
        hasTag() {
          throw new Error("invalid entity");
        },
      }),
      false,
    );
  });
});

describe("reduced-visuals controlPanel menu, unlocked clock & UserBusy retries", () => {
  function createMockPanelEnv(responses) {
    const timeoutDelays = [];
    let showCalls = 0;

    class MockItemStack {
      constructor(typeId, amount) {
        this.typeId = typeId;
        this.amount = amount;
        this.nameTag = undefined;
        this._lore = [];
      }
      setLore(lore) {
        this._lore = lore;
      }
      getLore() {
        return this._lore;
      }
    }

    class MockActionFormData {
      title() {
        return this;
      }
      body() {
        return this;
      }
      button() {
        return this;
      }
      async show() {
        const next = responses[Math.min(showCalls, responses.length - 1)];
        showCalls++;
        if (next instanceof Error) throw next;
        return next;
      }
    }

    const mc = {
      ItemStack: MockItemStack,
      system: {
        runTimeout(fn, ticks) {
          timeoutDelays.push(ticks);
          queueMicrotask(fn);
          return timeoutDelays.length;
        },
      },
    };
    const ui = { ActionFormData: MockActionFormData };
    return {
      panel: createControlPanel(mc, ui),
      timeoutDelays,
      getShowCalls: () => showCalls,
    };
  }

  it("gates mode-switching buttons behind isAdmin === true and creates an unlocked clock", () => {
    const { panel } = createMockPanelEnv([]);
    const status = { modeName: "auto", modeDescription: "desc", tpsText: "20.0" };

    const memberMenu = panel.buildMenu(status, false);
    assert.deepEqual(
      memberMenu.actions.map((a) => a.id),
      ["report", "help"],
    );

    const adminMenu = panel.buildMenu(status, true);
    assert.deepEqual(
      adminMenu.actions.map((a) => a.id),
      ["report", "mode:auto", "mode:lite", "mode:balanced", "mode:aggressive", "mode:off", "help"],
    );

    const clock = panel.makeControlItem();
    assert.equal(clock.typeId, CONTROL_ITEM_TYPE);
    assert.equal(clock.nameTag, CONTROL_ITEM_NAME);
    assert.equal(clock.getLore().includes(CONTROL_ITEM_LORE), true);
    assert.equal("lockMode" in clock, false);
    assert.equal(panel.isControlItem(clock), true);
  });

  it("retries up to 12 times with 5-tick delays on UserBusy until the form succeeds", async () => {
    const { panel, timeoutDelays, getShowCalls } = createMockPanelEnv([
      { canceled: true, cancelationReason: "UserBusy" },
      { canceled: true, cancelationReason: "UserBusy" },
      { canceled: true, cancelationReason: "UserBusy" },
      { canceled: false, selection: 0 },
    ]);
    const picked = [];
    const player = { isValid: true };

    await panel.show(
      player,
      { modeName: "auto", modeDescription: "desc", tpsText: "20.0" },
      (id) => picked.push(id),
      false,
    );

    assert.equal(getShowCalls(), 4);
    assert.deepEqual(timeoutDelays, [5, 5, 5]);
    assert.deepEqual(picked, ["report"]);
  });

  it("aborts immediately on UserClosed, stops after 12 retries on persistent UserBusy, and handles errors safely", async () => {
    const closedEnv = createMockPanelEnv([{ canceled: true, cancelationReason: "UserClosed" }]);
    const picked = [];
    await closedEnv.panel.show(
      { isValid: true },
      { modeName: "auto", modeDescription: "desc", tpsText: "20.0" },
      (id) => picked.push(id),
      true,
    );
    assert.equal(closedEnv.getShowCalls(), 1);
    assert.deepEqual(closedEnv.timeoutDelays, []);
    assert.deepEqual(picked, []);

    const busyForeverEnv = createMockPanelEnv([{ canceled: true, cancelationReason: "UserBusy" }]);
    await busyForeverEnv.panel.show(
      { isValid: true },
      { modeName: "auto", modeDescription: "desc", tpsText: "20.0" },
      (id) => picked.push(id),
      true,
    );
    assert.equal(busyForeverEnv.getShowCalls(), 13);
    assert.equal(busyForeverEnv.timeoutDelays.length, 12);

    const errEnv = createMockPanelEnv([new Error("UI failure")]);
    await errEnv.panel.show(
      { isValid: true },
      { modeName: "auto", modeDescription: "desc", tpsText: "20.0" },
      (id) => picked.push(id),
      true,
    );
    assert.equal(errEnv.getShowCalls(), 1);
    assert.deepEqual(picked, []);
  });
});

describe("reduced-visuals controller commands & admin defense-in-depth", () => {
  it("handles rvperf:panel, rvperf:give_panel, no playerSpawn auto-grant, and diff-guarded randomTickSpeed", async () => {
    const subscriptions = { scriptEvent: null, itemUse: null, playerSpawnSubscribed: false };
    const dynamicProps = new Map();
    let randomTickSpeedWrites = 0;
    let currentRandomTickSpeed = 3;
    const worldMessages = [];
    const formResponses = [];

    class MockPlayer {
      constructor(opts) {
        this.isValid = opts.isValid ?? true;
        this.typeId = "minecraft:player";
        this.name = opts.name ?? "Steve";
        this.playerPermissionLevel = opts.playerPermissionLevel ?? 1;
        this.commandPermissionLevel = opts.commandPermissionLevel ?? 0;
        this._tags = new Set(opts.tags ?? []);
        this.messages = [];
        this.inventoryItems = [];
        this.dimension = {
          id: "minecraft:overworld",
          getEntities: () => [],
          spawnItem: () => {},
        };
        this.location = { x: 0, y: 64, z: 0 };
      }
      hasTag(t) {
        return this._tags.has(t);
      }
      sendMessage(msg) {
        this.messages.push(msg);
      }
      getComponent(id) {
        if (id === "minecraft:inventory") {
          return {
            container: {
              size: 9,
              getItem: (i) => this.inventoryItems[i],
              addItem: (item) => {
                this.inventoryItems.push(item);
                return undefined;
              },
            },
          };
        }
        return undefined;
      }
    }

    class MockItemStack {
      constructor(typeId, amount) {
        this.typeId = typeId;
        this.amount = amount;
        this._lore = [];
      }
      setLore(l) {
        this._lore = l;
      }
      getLore() {
        return this._lore;
      }
    }

    class MockActionFormData {
      constructor() {
        this.buttons = [];
      }
      title() {
        return this;
      }
      body() {
        return this;
      }
      button(label) {
        this.buttons.push(label);
        return this;
      }
      async show() {
        return formResponses.shift() ?? { canceled: true, cancelationReason: "UserClosed" };
      }
    }

    const mc = {
      Player: MockPlayer,
      ItemStack: MockItemStack,
      system: {
        currentTick: 100,
        runInterval: () => 1,
        clearRun: () => {},
        runJob: () => 1,
        runTimeout: (fn) => {
          queueMicrotask(fn);
          return 1;
        },
        afterEvents: {
          scriptEventReceive: {
            subscribe(fn) {
              subscriptions.scriptEvent = fn;
            },
          },
        },
      },
      world: {
        gameRules: {
          get randomTickSpeed() {
            return currentRandomTickSpeed;
          },
          set randomTickSpeed(val) {
            randomTickSpeedWrites++;
            currentRandomTickSpeed = val;
          },
        },
        getDynamicProperty: (k) => dynamicProps.get(k),
        setDynamicProperty: (k, v) => dynamicProps.set(k, v),
        getAllPlayers: () => [],
        sendMessage: (m) => worldMessages.push(m),
        afterEvents: {
          itemUse: {
            subscribe(fn) {
              subscriptions.itemUse = fn;
            },
          },
          playerSpawn: {
            subscribe() {
              subscriptions.playerSpawnSubscribed = true;
            },
          },
        },
      },
    };

    const controller = createController(mc, { ActionFormData: MockActionFormData });
    controller.start();

    // Must never force-give clock on playerSpawn, and initial lite tier matches vanilla 3 so 0 writes
    assert.equal(subscriptions.playerSpawnSubscribed, false);
    assert.equal(randomTickSpeedWrites, 0);

    // Non-player rvperf:panel replies cleanly
    subscriptions.scriptEvent({ id: "rvperf:panel", message: "", sourceEntity: undefined });
    assert.match(worldMessages.at(-1), /requires an in-game player/);

    // Member cannot use rvperf:give_panel
    const member = new MockPlayer({ name: "Member", playerPermissionLevel: 1, commandPermissionLevel: 0 });
    subscriptions.scriptEvent({ id: "rvperf:give_panel", message: "", sourceEntity: member });
    assert.equal(member.inventoryItems.length, 0);
    assert.match(member.messages.at(-1), /operator permission/);

    // Operator receives unlocked clock via rvperf:give_panel
    const op = new MockPlayer({ name: "Op", playerPermissionLevel: 2, commandPermissionLevel: 1 });
    subscriptions.scriptEvent({ id: "rvperf:give_panel", message: "", sourceEntity: op });
    assert.equal(op.inventoryItems.length, 1);
    assert.equal(op.inventoryItems[0].typeId, CONTROL_ITEM_TYPE);

    // Operator choosing balanced updates randomTickSpeed once (3 -> 2) and persists preset
    formResponses.push({ canceled: false, selection: 3 }); // report(0), auto(1), lite(2), balanced(3)
    subscriptions.scriptEvent({ id: "rvperf:panel", message: "", sourceEntity: op });
    await new Promise((r) => setImmediate(r));
    assert.equal(currentRandomTickSpeed, 2);
    assert.equal(randomTickSpeedWrites, 1);
    assert.equal(dynamicProps.get(PRESET_PROPERTY), "balanced");
  });
});
