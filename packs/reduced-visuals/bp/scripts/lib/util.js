// @ts-check
import { ADMIN_TAG, PROTECTED_STACKABLE_ITEMS } from "../config.js";

/** @typedef {{ x: number, y: number, z: number }} Vec3 */

/**
 * Squared distance between two points.
 * @param {Vec3} a
 * @param {Vec3} b
 */
export function distSq(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Runs `fn` and returns its result, or `fallback` if it throws. Entities can become
 * invalid between (and even within) ticks, so nearly every entity access goes through here.
 * @template T, [F=undefined]
 * @param {() => T} fn
 * @param {F} [fallback]
 * @returns {T | F}
 */
export function attempt(fn, fallback) {
  try {
    return fn();
  } catch {
    return /** @type {F} */ (fallback);
  }
}

/**
 * "minecraft:chicken" -> "chicken"
 * @param {string} typeId
 */
export function shortId(typeId) {
  return typeId.startsWith("minecraft:") ? typeId.slice("minecraft:".length) : typeId;
}

/**
 * Excludes players and HeartBar billboard helper entities (`ishihb:*`) from entity
 * census counts so HUD helpers never inflate auto-scaling pressure.
 * @param {string} typeId
 * @returns {boolean}
 */
export function isExcludedFromCensus(typeId) {
  return typeof typeId === "string" && (typeId === "minecraft:player" || typeId.startsWith("ishihb:"));
}

/**
 * Returns true if an item stack represents valuable or customized player gear that
 * must NEVER be deleted by aggressive item expiry.
 * @param {import("@minecraft/server").ItemStack | undefined | null} stack
 * @returns {boolean}
 */
export function isProtectedItemStack(stack) {
  if (!stack) return true;
  if (attempt(() => stack.maxAmount === 1, true)) return true;
  if (attempt(() => Boolean(stack.nameTag), true)) return true;
  const typeId = attempt(() => stack.typeId, "");
  if (typeof typeId === "string" && PROTECTED_STACKABLE_ITEMS.has(typeId)) return true;
  const lore = attempt(() => (typeof stack.getLore === "function" ? stack.getLore() : []), /** @type {string[]} */ ([]));
  if (Array.isArray(lore) && lore.length > 0) return true;
  const dynamicPropIds = attempt(
    () => (typeof stack.getDynamicPropertyIds === "function" ? stack.getDynamicPropertyIds() : []),
    /** @type {string[]} */ ([]),
  );
  if (Array.isArray(dynamicPropIds) && dynamicPropIds.length > 0) return true;
  const enchantments = attempt(
    () => {
      const comp = typeof stack.getComponent === "function" ? stack.getComponent("minecraft:enchantable") : undefined;
      return comp && typeof comp.getEnchantments === "function" ? comp.getEnchantments() : [];
    },
    /** @type {unknown[]} */ ([]),
  );
  if (Array.isArray(enchantments) && enchantments.length > 0) return true;
  return false;
}

const ADMIN_COMMAND_LEVELS = new Set(["gamedirectors", "admin", "host", "owner"]);

/**
 * Returns true only for players with ADMIN_TAG, operator player permission level
 * (strictly 2 / "operator" — NEVER >= 2 because PlayerPermissionLevel.Custom === 3),
 * or elevated command permission level (>= 1 / gamedirectors / admin / host / owner).
 * @param {import("@minecraft/server").Player | undefined | null} player
 * @returns {boolean}
 */
export function isAdminPlayer(player) {
  if (!player) return false;
  const hasAdminTag = attempt(() => {
    if (typeof player.hasTag === "function") return Boolean(player.hasTag(ADMIN_TAG));
    if (typeof player.getTags === "function") return player.getTags().includes(ADMIN_TAG);
    return false;
  }, false);
  if (hasAdminTag) return true;

  const playerPerm = attempt(() => player.playerPermissionLevel, undefined);
  if (playerPerm === 2 || (typeof playerPerm === "string" && playerPerm.toLowerCase() === "operator")) {
    return true;
  }

  const cmdPerm = attempt(() => player.commandPermissionLevel, undefined);
  if (typeof cmdPerm === "number" && cmdPerm >= 1) {
    return true;
  }
  if (typeof cmdPerm === "string" && ADMIN_COMMAND_LEVELS.has(cmdPerm.toLowerCase())) {
    return true;
  }

  return false;
}

/**
 * Measures time actually spent working inside a generator job, excluding the ticks
 * it sleeps between slices.
 * @param {() => number} clock
 */
export function createSliceTimer(clock) {
  let active = 0;
  let mark = clock();
  let running = true;
  return {
    pause() {
      if (running) {
        active += clock() - mark;
        running = false;
      }
    },
    resume() {
      mark = clock();
      running = true;
    },
    /** @returns {number} total active milliseconds */
    stop() {
      this.pause();
      return active;
    },
  };
}
