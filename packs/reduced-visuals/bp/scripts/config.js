// @ts-check
/**
 * Reduced Visuals BP — configuration.
 *
 * Everything tunable lives here as plain data. controller.js applies a tier;
 * nothing in this file touches the world.
 */

export const NAMESPACE = "rvperf";
/** Entities carrying this tag are never counted or removed by the mob guard. */
export const KEEP_TAG = "rvperf_keep";
/** Players carrying this tag are allowed to change tiers and receive the control item. */
export const ADMIN_TAG = "rvperf_admin";
/** World dynamic property that remembers the selected mode ("auto" or a tier name). */
export const PRESET_PROPERTY = "rvperf:preset";
/** World dynamic property that persists the pre-throttle randomTickSpeed baseline across restarts. */
export const BASE_RTS_PROPERTY = "rvperf:base_rts";
export const DEFAULT_PRESET = "auto";
/** Vanilla's own default. Restored whenever a tier doesn't set its own value. */
export const VANILLA_RANDOM_TICK_SPEED = 3;

/** Stackable high-value items that are never deleted by aggressive item expiry. */
export const PROTECTED_STACKABLE_ITEMS = new Set([
  "minecraft:netherite_ingot",
  "minecraft:netherite_scrap",
  "minecraft:ancient_debris",
  "minecraft:diamond",
  "minecraft:diamond_block",
  "minecraft:nether_star",
  "minecraft:beacon",
  "minecraft:dragon_egg",
  "minecraft:heavy_core",
  "minecraft:emerald_block",
  "minecraft:enchanted_golden_apple",
  "minecraft:golden_apple",
]);

/** Item used as the optional control panel clock. Renamed + lore-tagged when given, so no
 *  ordinary clock is ever mistaken for it (see controlPanel.js). */
export const CONTROL_ITEM_TYPE = "minecraft:clock";
export const CONTROL_ITEM_NAME = "§b§lReduced Visuals§r §7- Control Panel";
export const CONTROL_ITEM_LORE = "rvperf-control-v1";

/**
 * @typedef {Object} ItemConfig
 * @property {boolean} enabled
 * @property {number} intervalTicks            How often a pass starts (20 ticks = 1 s).
 * @property {number} minItems                 Skip merging unless this many item entities are near players.
 * @property {number} scanRadius               Blocks around each player that are scanned.
 * @property {number} cellSize                 Same-kind drops inside one grid cell of this size are merge candidates.
 * @property {number} playerSafeRadius         Drops this close to a player are left alone (about to be picked up).
 * @property {number} sliceSize                Entity operations per tick-slice; keeps the script watchdog happy.
 * @property {number} expireSeconds            0 = off. Otherwise remove drops first seen at least this long ago...
 * @property {number} expireMinPlayerDistance  ...but only when no player is within this many blocks.
 */

/**
 * @typedef {Object} GuardConfig
 * @property {boolean} enabled
 * @property {number} intervalTicks
 * @property {number} radius                   Population is counted within this many blocks of each player.
 * @property {boolean} notify                  Chat note to the nearby player when mobs are trimmed.
 * @property {number} sliceSize
 * @property {Record<string, number>} caps     Entity type id -> max population inside `radius`.
 */

/**
 * @typedef {Object} ProjectileConfig
 * @property {boolean} enabled
 * @property {number} intervalTicks
 * @property {number} scanRadius
 * @property {number} sliceSize
 * @property {number} expireSeconds            An arrow must be stopped (near-zero velocity) and this old...
 * @property {number} expireMinPlayerDistance  ...and no player within this many blocks, to be removed.
 * @property {number} stuckSpeedThreshold      Below this blocks/tick, a projectile counts as "stopped" (never touches one still in flight).
 */

/** @typedef {{ description: string, randomTickSpeed: number, items: ItemConfig, guard: GuardConfig, projectiles: ProjectileConfig }} Tier */

/** @type {ItemConfig} */
const ITEMS = {
  enabled: true,
  intervalTicks: 200,
  minItems: 32,
  scanRadius: 48,
  cellSize: 4,
  playerSafeRadius: 4,
  sliceSize: 24,
  expireSeconds: 0,
  expireMinPlayerDistance: 24,
};

/** @type {GuardConfig} */
const GUARD = {
  enabled: false,
  intervalTicks: 200,
  radius: 24,
  notify: false,
  sliceSize: 24,
  caps: {},
};

/** @type {ProjectileConfig} */
const PROJECTILES = {
  enabled: false,
  intervalTicks: 400,
  scanRadius: 48,
  sliceSize: 24,
  expireSeconds: 60,
  expireMinPlayerDistance: 24,
  stuckSpeedThreshold: 0.05,
};

/**
 * The fixed tiers auto-mode steps between (plus "off", which auto never selects -
 * it's a manual escape hatch). Ordered lite -> aggressive; TIER_ORDER below is what
 * auto-mode actually walks.
 * @type {Record<string, Tier>}
 */
export const TIERS = {
  off: {
    description: "Everything disabled (the report/panel still work).",
    randomTickSpeed: VANILLA_RANDOM_TICK_SPEED,
    items: { ...ITEMS, enabled: false },
    guard: { ...GUARD },
    projectiles: { ...PROJECTILES },
  },

  lite: {
    description: "Merges scattered item drops into fuller stacks. Never deletes anything.",
    randomTickSpeed: VANILLA_RANDOM_TICK_SPEED,
    items: { ...ITEMS },
    guard: { ...GUARD },
    projectiles: { ...PROJECTILES },
  },

  balanced: {
    description: "Lite, plus trims crowded passive mobs/fish above generous caps and lightly slows random ticks.",
    randomTickSpeed: 2,
    items: { ...ITEMS, intervalTicks: 100, minItems: 24 },
    guard: {
      ...GUARD,
      enabled: true,
      caps: {
        "minecraft:chicken": 48,
        "minecraft:cow": 32,
        "minecraft:pig": 32,
        "minecraft:sheep": 32,
        "minecraft:rabbit": 24,
        "minecraft:cod": 40,
        "minecraft:salmon": 40,
        "minecraft:tropical_fish": 40,
        "minecraft:pufferfish": 20,
        "minecraft:squid": 20,
        "minecraft:glow_squid": 20,
        "minecraft:bat": 8,
      },
    },
    projectiles: { ...PROJECTILES },
  },

  aggressive: {
    description: "Tighter mob caps, expired junk item drops and stuck arrows, slower random ticks.",
    randomTickSpeed: 1,
    items: { ...ITEMS, intervalTicks: 60, minItems: 16, expireSeconds: 150, expireMinPlayerDistance: 20 },
    guard: {
      ...GUARD,
      enabled: true,
      intervalTicks: 100,
      radius: 32,
      caps: {
        "minecraft:chicken": 24,
        "minecraft:cow": 16,
        "minecraft:pig": 16,
        "minecraft:sheep": 16,
        "minecraft:rabbit": 12,
        "minecraft:cod": 24,
        "minecraft:salmon": 24,
        "minecraft:tropical_fish": 24,
        "minecraft:pufferfish": 10,
        "minecraft:squid": 10,
        "minecraft:glow_squid": 10,
        "minecraft:bat": 4,
      },
    },
    projectiles: { ...PROJECTILES, enabled: true, intervalTicks: 200 },
  },
};

/** The ladder auto-mode climbs and descends. `off` is deliberately excluded. */
export const TIER_ORDER = ["lite", "balanced", "aggressive"];

/**
 * Auto-mode thresholds, one entry per step of TIER_ORDER (index i = boundary between
 * TIER_ORDER[i] and TIER_ORDER[i+1]). Escalation reacts immediately (lag is cheap to
 * over-react to); de-escalation needs `calmChecksNeeded` consecutive calm checks in a
 * row, so one good second doesn't undo a real crowding problem.
 */
export const AUTO = {
  checkIntervalTicks: 300, // ~15 s
  calmChecksNeeded: 3,     // ~45 s of sustained calm before stepping back down
  steps: [
    // lite -> balanced
    { escalateTpsMin: 16, escalateCensus: 180, calmTpsAvg: 19, calmCensus: 100 },
    // balanced -> aggressive
    { escalateTpsMin: 12, escalateCensus: 320, calmTpsAvg: 17, calmCensus: 220 },
  ],
};

/**
 * Own-property check, so names like "constructor" or "__proto__" are never treated as a tier.
 * @param {string} name
 */
export function hasTier(name) {
  return Object.prototype.hasOwnProperty.call(TIERS, name);
}
