import { EquipmentSlot, system, world } from "@minecraft/server";
import {
  ACTIVE_LIGHTS_PROPERTY,
  LightRegistry,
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
  makeCoordKey,
  resolveHeldLightLevel,
  serializeLightCoords,
} from "../core/torchLightLogic.js";

const FALLBACK_MIN_Y = -64;
const FALLBACK_MAX_Y = 319;

let started = false;

/**
 * Checks whether a world block is safe to receive a dynamic light block (strictly air or light block).
 *
 * @param {any} block
 * @returns {boolean}
 */
function isReplaceableForLight(block) {
  return Boolean(block && block.isValid && (block.isAir || isLightBlockTypeId(block.typeId)));
}

/**
 * Checks whether an ItemStack carries custom metadata (nameTag, lore, dynamic properties, or enchantments)
 * that would be lost if transferred via `replaceitem`.
 *
 * @param {any} item
 * @returns {boolean}
 */
function hasProtectedMetadata(item) {
  if (typeof item.nameTag === "string" && item.nameTag.length > 0) {
    return true;
  }
  try {
    if (typeof item.getLore === "function" && item.getLore().length > 0) {
      return true;
    }
  } catch {
    return true;
  }
  try {
    if (typeof item.getDynamicPropertyIds === "function" && item.getDynamicPropertyIds().length > 0) {
      return true;
    }
  } catch {
    return true;
  }
  try {
    const ench = item.getComponent("minecraft:enchantable");
    if (ench && typeof ench.getEnchantments === "function" && ench.getEnchantments().length > 0) {
      return true;
    }
  } catch {
    // Non-enchantable items may throw or return undefined; treat as no enchantments
  }
  return false;
}

/**
 * Starts the Torch Offhand + Dynamic Light runtime controller. Safe to invoke from worldLoad.
 */
export function startTorchOffhandController() {
  if (started) {
    return;
  }
  started = true;

  const registry = new LightRegistry();
  /** @type {Map<string, { dimId: string, x: number, y: number, z: number }>} */
  const pendingCleanup = new Map();
  /** @type {Map<string, number>} */
  const lastHealCheckTick = new Map();
  /** @type {Map<string, number>} */
  const lastEquipAttemptTick = new Map();

  let dirty = false;

  function enqueueCleanup(coord) {
    const key = makeCoordKey(coord);
    if (!pendingCleanup.has(key)) {
      pendingCleanup.set(key, { ...coord });
      dirty = true;
    }
  }

  function flushPersistedLights(force = false) {
    if (!force && !dirty) {
      return;
    }
    const combined = [...registry.getAllActiveCoords(), ...pendingCleanup.values()];
    try {
      if (combined.length === 0) {
        world.setDynamicProperty(ACTIVE_LIGHTS_PROPERTY, undefined);
      } else {
        world.setDynamicProperty(ACTIVE_LIGHTS_PROPERTY, serializeLightCoords(combined));
      }
      dirty = false;
    } catch {
      // Retain dirty flag so next flush retries cleanly
    }
  }

  /**
   * Attempts to place a light block at coord with the given level.
   * Returns true only if the block was safely set (or already held the exact target light block).
   *
   * @param {{ dimId: string, x: number, y: number, z: number }} coord
   * @param {number} level
   * @returns {boolean}
   */
  function tryPlaceLightBlock(coord, level) {
    try {
      const dim = world.getDimension(coord.dimId);
      const block = dim.getBlock({ x: coord.x, y: coord.y, z: coord.z });
      if (!isReplaceableForLight(block)) {
        return false;
      }
      const targetId = lightBlockIdForLevel(level);
      if (block.typeId !== targetId) {
        block.setType(targetId);
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Attempts to clear a light block back to minecraft:air.
   * Returns true if cleared (or no longer a light block), false if chunk is unloaded / failed.
   *
   * @param {{ dimId: string, x: number, y: number, z: number }} coord
   * @returns {boolean}
   */
  function tryClearLightBlock(coord) {
    try {
      const dim = world.getDimension(coord.dimId);
      const block = dim.getBlock({ x: coord.x, y: coord.y, z: coord.z });
      if (!block || !block.isValid) {
        return false;
      }
      if (isLightBlockTypeId(block.typeId)) {
        block.setType("minecraft:air");
      }
      return true;
    } catch {
      return false;
    }
  }

  function applyOldOp(oldOp) {
    if (!oldOp) {
      return;
    }
    if (oldOp.action === "clear") {
      if (!tryClearLightBlock(oldOp.coord)) {
        enqueueCleanup(oldOp.coord);
      } else {
        pendingCleanup.delete(makeCoordKey(oldOp.coord));
      }
      dirty = true;
    } else if (oldOp.action === "update") {
      if (!tryPlaceLightBlock(oldOp.coord, oldOp.level)) {
        // If updating a remaining cell fails (unloaded), queue cleanup only when empty later
        dirty = true;
      }
    }
  }

  function clearPlayerLight(playerId) {
    lastHealCheckTick.delete(playerId);
    const op = registry.removeHolder(playerId);
    if (op) {
      applyOldOp(op);
    }
  }

  function retryPendingCleanups() {
    if (pendingCleanup.size === 0) {
      return;
    }
    for (const [key, coord] of pendingCleanup.entries()) {
      if (registry.getCellLevel(coord) > 0) {
        pendingCleanup.delete(key);
        dirty = true;
        continue;
      }
      if (tryClearLightBlock(coord)) {
        pendingCleanup.delete(key);
        dirty = true;
      }
    }
  }

  function findReplaceableTargetCoord(player) {
    const dim = player.dimension;
    const dimId = dim.id;
    let minY = FALLBACK_MIN_Y;
    let maxY = FALLBACK_MAX_Y;
    try {
      const range = dim.heightRange;
      if (range && Number.isFinite(range.min) && Number.isFinite(range.max)) {
        minY = range.min;
        maxY = range.max;
      }
    } catch {
      // Use fallback height range
    }

    const loc = player.location;
    const head = player.getHeadLocation();
    const x = Math.floor(loc.x);
    const z = Math.floor(loc.z);
    const headY = clampYToRange(head.y, minY, maxY);
    const feetY = clampYToRange(loc.y, minY, maxY);

    try {
      const headBlock = dim.getBlock({ x, y: headY, z });
      if (isReplaceableForLight(headBlock)) {
        return { dimId, x, y: headY, z, block: headBlock };
      }
    } catch {
      // Fall through to feet candidate
    }

    if (feetY !== headY) {
      try {
        const feetBlock = dim.getBlock({ x, y: feetY, z });
        if (isReplaceableForLight(feetBlock)) {
          return { dimId, x, y: feetY, z, block: feetBlock };
        }
      } catch {
        // Neither head nor feet block is replaceable
      }
    }

    return null;
  }

  function tickPlayer(player, tick) {
    const equip = player.getComponent("minecraft:equippable");
    if (!equip) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    // Near-zero idle fast path: check held items before reading gameMode, health, or blocks
    const main = equip.getEquipment(EquipmentSlot.Mainhand);
    const off = equip.getEquipment(EquipmentSlot.Offhand);
    const rawLevel = Math.max(getItemLightLevel(main?.typeId), getItemLightLevel(off?.typeId));
    if (rawLevel === 0) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    let spectator = false;
    try {
      spectator = isSpectatorMode(player.getGameMode());
    } catch {
      spectator = false;
    }

    let alive = true;
    try {
      const health = player.getComponent("minecraft:health");
      if (health && health.currentValue <= 0) {
        alive = false;
      }
    } catch {
      alive = true;
    }

    const level = resolveHeldLightLevel({
      mainhandTypeId: main?.typeId,
      offhandTypeId: off?.typeId,
      isSpectator: spectator,
      isAlive: alive,
    });

    if (level <= 0) {
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    const target = findReplaceableTargetCoord(player);
    if (!target) {
      // Underwater or inside 2-tall non-air blocks: release any prior light so none sticks behind
      if (registry.hasHolder(player.id)) {
        clearPlayerLight(player.id);
      }
      return;
    }

    const { block: targetBlock, ...targetCoord } = target;
    const { oldOp, newOp } = registry.setHolderLight(player.id, targetCoord, level);

    if (!oldOp && !newOp) {
      const prevCheck = lastHealCheckTick.get(player.id) ?? 0;
      if (tick - prevCheck >= SELF_HEAL_INTERVAL_TICKS) {
        lastHealCheckTick.set(player.id, tick);
        try {
          const cellLevel = registry.getCellLevel(targetCoord) || level;
          const targetId = lightBlockIdForLevel(cellLevel);
          if (targetBlock && targetBlock.isValid && targetBlock.typeId !== targetId) {
            targetBlock.setType(targetId);
          }
        } catch {
          // Ignore transient chunk edge write errors during self-heal
        }
      }
      return;
    }

    // Place-before-clear: write new light block first to eliminate cave flicker
    if (newOp) {
      const placed = tryPlaceLightBlock(newOp.coord, newOp.level);
      if (!placed) {
        // Roll back registry so state never drifts from the world, and still execute oldOp
        registry.removeHolder(player.id);
        applyOldOp(oldOp);
        dirty = true;
        return;
      }
      pendingCleanup.delete(makeCoordKey(newOp.coord));
      dirty = true;
    }

    if (oldOp) {
      applyOldOp(oldOp);
    }

    lastHealCheckTick.set(player.id, tick);
  }

  function scheduleOffhandEquip(player) {
    if (!player || !player.isValid) {
      return;
    }
    let sneaking = false;
    try {
      sneaking = player.isSneaking === true;
    } catch {
      return;
    }
    if (!sneaking) {
      return;
    }

    const now = system.currentTick;
    if (lastEquipAttemptTick.get(player.id) === now) {
      return;
    }
    lastEquipAttemptTick.set(player.id, now);

    const preEquip = player.getComponent("minecraft:equippable");
    if (!preEquip || preEquip.getEquipment(EquipmentSlot.Offhand) !== undefined) {
      return;
    }
    const preHand = preEquip.getEquipment(EquipmentSlot.Mainhand);
    if (!preHand || !isValidEquippableItemId(preHand.typeId)) {
      return;
    }

    system.run(() => {
      if (!player.isValid) {
        return;
      }
      let stillSneaking = false;
      try {
        stillSneaking = player.isSneaking === true;
      } catch {
        return;
      }
      if (!stillSneaking) {
        return;
      }

      const equip = player.getComponent("minecraft:equippable");
      if (!equip) {
        return;
      }
      if (equip.getEquipment(EquipmentSlot.Offhand) !== undefined) {
        return;
      }

      const hand = equip.getEquipment(EquipmentSlot.Mainhand);
      if (
        !hand ||
        !isValidEquippableItemId(hand.typeId) ||
        !Number.isInteger(hand.amount) ||
        hand.amount < 1 ||
        hand.amount > 64
      ) {
        return;
      }

      if (hasProtectedMetadata(hand)) {
        return;
      }

      try {
        const res = player.runCommand(
          `replaceitem entity @s slot.weapon.offhand 0 keep ${hand.typeId} ${hand.amount}`,
        );
        if (res && res.successCount > 0) {
          equip.setEquipment(EquipmentSlot.Mainhand, undefined);
        }
      } catch {
        // Leave mainhand intact if replaceitem fails
      }
    });
  }

  // Sweep any leftover light blocks persisted before an unexpected server crash/stop
  try {
    const persisted = world.getDynamicProperty(ACTIVE_LIGHTS_PROPERTY);
    const leftoverCoords = deserializeLightCoords(persisted);
    for (const coord of leftoverCoords) {
      if (!tryClearLightBlock(coord)) {
        enqueueCleanup(coord);
      }
    }
    flushPersistedLights(true);
  } catch {
    // Ignore transient startup sweep errors
  }

  // Main 2-tick polling loop
  system.runInterval(() => {
    const tick = system.currentTick;
    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return;
    }
    for (const player of players) {
      if (!player || !player.isValid) {
        continue;
      }
      try {
        tickPlayer(player, tick);
      } catch {
        // Isolate per-player runtime errors
      }
    }
  }, POLL_INTERVAL_TICKS);

  // 20-tick dirty persistence flush
  system.runInterval(() => {
    flushPersistedLights(false);
  }, PERSIST_INTERVAL_TICKS);

  // 40-tick unloaded-chunk cleanup retry
  system.runInterval(() => {
    retryPendingCleanups();
  }, SELF_HEAL_INTERVAL_TICKS);

  // Double-locked sneak + hit/break offhand equip triggers
  world.afterEvents.entityHitBlock.subscribe((event) => {
    try {
      const p = event.damagingEntity;
      if (p && p.isValid && p.typeId === "minecraft:player") {
        scheduleOffhandEquip(p);
      }
    } catch {
      // Ignore transient entity errors
    }
  });

  world.afterEvents.playerBreakBlock.subscribe((event) => {
    if (event.player) {
      scheduleOffhandEquip(event.player);
    }
  });

  // Lifecycle cleanup hooks
  world.afterEvents.playerLeave.subscribe((event) => {
    clearPlayerLight(event.playerId);
    lastEquipAttemptTick.delete(event.playerId);
    flushPersistedLights(true);
  });

  world.afterEvents.entityDie.subscribe((event) => {
    try {
      const entity = event.deadEntity;
      if (entity && entity.typeId === "minecraft:player") {
        clearPlayerLight(entity.id);
      }
    } catch {
      // Ignore if deadEntity was already removed from memory
    }
  });

  world.afterEvents.playerDimensionChange.subscribe((event) => {
    try {
      if (event.player) {
        clearPlayerLight(event.player.id);
      }
    } catch {
      // Ignore transient dimension-change entity errors
    }
    retryPendingCleanups();
    flushPersistedLights(true);
  });

  world.afterEvents.playerSpawn.subscribe(() => {
    retryPendingCleanups();
  });

  if (world.afterEvents.playerGameModeChange) {
    world.afterEvents.playerGameModeChange.subscribe((event) => {
      try {
        if (event.player && isSpectatorMode(event.toGameMode)) {
          clearPlayerLight(event.player.id);
        }
      } catch {
        // Ignore transient gameMode change errors
      }
    });
  }
}
