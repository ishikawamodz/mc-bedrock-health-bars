// @ts-check
import {
  ITEM_PACK_CONFIG,
  LEGACY_BASE_RTS_PROPERTY,
  LEGACY_PRESET_PROPERTY,
  XP_CLUMP_CONFIG,
} from "./config.js";
import { attempt } from "./lib/util.js";
import { createItemManager } from "./modules/itemManager.js";
import { createXpClumper } from "./modules/xpClumper.js";

/**
 * One-time migration cleanup for worlds upgrading from Reduced Visuals 1.2.x.
 * Restores any saved baseline `randomTickSpeed` and clears legacy dynamic
 * properties so 1.3.0 runs 100% pure-vanilla without touching game rules.
 *
 * @param {import("@minecraft/server").World} world
 */
export function restoreLegacySettings(world) {
  const savedBase = attempt(() => world.getDynamicProperty(LEGACY_BASE_RTS_PROPERTY), undefined);
  if (typeof savedBase === "number" && Number.isFinite(savedBase)) {
    attempt(() => {
      if (world.gameRules.randomTickSpeed !== savedBase) {
        world.gameRules.randomTickSpeed = savedBase;
      }
    });
    attempt(() => world.setDynamicProperty(LEGACY_BASE_RTS_PROPERTY, undefined));
  }
  const savedPreset = attempt(() => world.getDynamicProperty(LEGACY_PRESET_PROPERTY), undefined);
  if (savedPreset !== undefined) {
    attempt(() => world.setDynamicProperty(LEGACY_PRESET_PROPERTY, undefined));
  }
}

/**
 * Pure-vanilla plug-and-play Reduced Visuals BP controller.
 * Starts only the lossless item stack-packer and zero-loss XP orb clumper with
 * zero commands, zero UI, and zero gameplay alterations.
 *
 * @param {typeof import("@minecraft/server")} mc
 * @param {{
 *   clock?: () => number,
 *   itemConfig?: import("./config.js").ItemPackConfig,
 *   xpConfig?: import("./config.js").XpClumpConfig,
 * }} [deps]
 */
export function createController(mc, deps = {}) {
  const items = createItemManager(mc, deps.itemConfig ?? ITEM_PACK_CONFIG, deps);
  const xp = createXpClumper(mc, deps.xpConfig ?? XP_CLUMP_CONFIG, deps);

  function start() {
    restoreLegacySettings(mc.world);
    items.start();
    xp.start();
  }

  function stop() {
    items.stop();
    xp.stop();
  }

  return { start, stop, items, xp };
}
