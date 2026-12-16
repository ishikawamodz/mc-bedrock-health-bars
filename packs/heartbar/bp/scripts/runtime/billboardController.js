import { system, world } from "@minecraft/server";
import {
  BILLBOARD_ENTITY_ID,
  HEARTBEAT_INTERVAL_TICKS,
  MAX_ACTIVE_BILLBOARDS,
  RANGE_SCAN_INTERVAL_TICKS,
  clampBillboardHealth,
  computeBillboardAnchor,
  hasMovedEnough,
  nextHeartbeatEvent,
  selectBillboardsWithinCap,
  shouldEvictBillboard,
  shouldMobHaveBillboard,
} from "../core/billboardLogic.js";
import { isEligibleMobType } from "../core/entityFilter.js";
import { VANILLA_NAMETAG_MAX_DISTANCE } from "../core/healthFormat.js";
import { ORIG_NAME_PROPERTY, stripHealthLine } from "../core/nameTagCodec.js";
import { isEntityInvisible, readEntityHealth } from "./healthReader.js";

const DIMENSION_IDS = ["overworld", "nether", "the_end"];
const MAX_DIST_SQ = VANILLA_NAMETAG_MAX_DISTANCE * VANILLA_NAMETAG_MAX_DISTANCE;
const RANGE_SCAN_EXCLUDE_TYPES = [
  "minecraft:player",
  BILLBOARD_ENTITY_ID,
  "minecraft:item",
  "minecraft:xp_orb",
  "minecraft:arrow",
  "minecraft:armor_stand",
];
const ZERO_ROTATION = { x: 0, y: 0 };

/**
 * Safely despawns a billboard entity, falling back to the `ishihb:expire` event
 * if `remove()` throws (e.g., unloaded chunk edge cases).
 *
 * @param {any} billboard
 */
function despawnBillboardEntity(billboard) {
  if (!billboard || !billboard.isValid) {
    return;
  }
  try {
    billboard.remove();
  } catch {
    try {
      billboard.triggerEvent("ishihb:expire");
    } catch {
      // Ignore if entity already unloaded or despawned
    }
  }
}

/**
 * Returns true if the mob currently carries a non-empty anvil / custom name.
 *
 * @param {any} mob
 * @returns {boolean}
 */
function mobHasCustomName(mob) {
  if (!mob || !mob.isValid) {
    return false;
  }
  try {
    const stored = mob.getDynamicProperty(ORIG_NAME_PROPERTY);
    if (typeof stored === "string" && stripHealthLine(stored).length > 0) {
      return true;
    }
  } catch {
    // Ignore if entity does not support dynamic properties
  }
  try {
    const tag = typeof mob.nameTag === "string" ? stripHealthLine(mob.nameTag) : "";
    return tag.length > 0;
  } catch {
    return false;
  }
}

/**
 * Safely computes the billboard world-space anchor for a mob.
 *
 * @param {any} mob
 * @returns {{ x: number, y: number, z: number } | null}
 */
function getMobAnchor(mob) {
  if (!mob || !mob.isValid) {
    return null;
  }
  let location;
  try {
    location = mob.location;
  } catch {
    return null;
  }
  if (
    !location ||
    !Number.isFinite(location.x) ||
    !Number.isFinite(location.y) ||
    !Number.isFinite(location.z)
  ) {
    return null;
  }

  let headLocation;
  try {
    headLocation = mob.getHeadLocation();
  } catch {
    headLocation = undefined;
  }

  let maxY = Number.POSITIVE_INFINITY;
  try {
    const dimMax = mob.dimension?.heightRange?.max;
    if (Number.isFinite(dimMax)) {
      maxY = dimMax;
    }
  } catch {
    maxY = Number.POSITIVE_INFINITY;
  }

  return computeBillboardAnchor({
    location,
    headLocation,
    hasCustomName: mobHasCustomName(mob),
    maxY,
  });
}

/**
 * Computes squared distance from `pos` to the nearest point in `playerLocations`.
 *
 * @param {{ x: number, y: number, z: number }} pos
 * @param {Array<{ x: number, y: number, z: number }>} playerLocations
 * @returns {number}
 */
function minDistSqToLocations(pos, playerLocations) {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < playerLocations.length; i++) {
    const p = playerLocations[i];
    const dx = pos.x - p.x;
    const dy = pos.y - p.y;
    const dz = pos.z - p.z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < best) {
      best = dSq;
    }
  }
  return best;
}

/**
 * Creates the damaged-mob passive billboard runtime controller.
 * Manages ghost-proof lifecycle sweeps, 64-block range parity, 32-billboard farm capping,
 * diff-only HP property sync, and 20-tick alternating TTL heartbeats.
 *
 * @param {{
 *   onBillboardActivated?: (mobId: string) => void,
 * }} [options]
 */
export function createBillboardController({ onBillboardActivated = () => {} } = {}) {
  /** @type {Map<string, { billboard: any, billboardId: string, mobRef: any, dimensionId: string, lastHp: number, lastMaxHp: number, lastPos: { x: number, y: number, z: number }, lastHeartbeatTick: number, ttlGroup: "a" | "b" }>} */
  const activeByMobId = new Map();
  /** @type {Set<string>} */
  const ownedBillboardIds = new Set();
  /** @type {Map<string, string>} */
  const mobIdByBillboardId = new Map();

  let started = false;

  /**
   * Returns true ONLY when `mobId` currently has a valid active billboard entity.
   *
   * @param {string} mobId
   * @returns {boolean}
   */
  function isExternallyRendered(mobId) {
    const entry = activeByMobId.get(mobId);
    return Boolean(entry && entry.billboard && entry.billboard.isValid);
  }

  /**
   * Unregisters and despawns any billboard owned by `mobId`.
   *
   * @param {string} mobId
   */
  function removeBillboardForMob(mobId) {
    const entry = activeByMobId.get(mobId);
    if (!entry) {
      return;
    }
    activeByMobId.delete(mobId);
    ownedBillboardIds.delete(entry.billboardId);
    mobIdByBillboardId.delete(entry.billboardId);
    despawnBillboardEntity(entry.billboard);
  }

  /**
   * Computes squared distance from a mob to the nearest valid player in the same dimension.
   *
   * @param {any} mob
   * @returns {number}
   */
  function getNearestPlayerDistSq(mob) {
    if (!mob || !mob.isValid) {
      return Number.POSITIVE_INFINITY;
    }
    let mobLoc;
    let mobDimId;
    try {
      mobLoc = mob.location;
      mobDimId = mob.dimension.id;
    } catch {
      return Number.POSITIVE_INFINITY;
    }

    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return Number.POSITIVE_INFINITY;
    }

    let best = Number.POSITIVE_INFINITY;
    for (const player of players) {
      if (!player || !player.isValid) {
        continue;
      }
      try {
        if (player.dimension.id !== mobDimId) {
          continue;
        }
        const pLoc = player.location;
        const dx = mobLoc.x - pLoc.x;
        const dy = mobLoc.y - pLoc.y;
        const dz = mobLoc.z - pLoc.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < best) {
          best = dSq;
        }
      } catch {
        continue;
      }
    }
    return best;
  }

  /**
   * Evicts the farthest active billboard if we are at `MAX_ACTIVE_BILLBOARDS` and
   * the incoming mob is strictly closer to a player.
   *
   * @param {number} incomingDistSq
   * @returns {boolean} true if capacity is available to spawn
   */
  function ensureCapacityForIncoming(incomingDistSq) {
    if (activeByMobId.size < MAX_ACTIVE_BILLBOARDS) {
      return true;
    }
    if (!Number.isFinite(incomingDistSq)) {
      return false;
    }

    let farthestMobId = null;
    let farthestDistSq = incomingDistSq;

    for (const [mobId, entry] of activeByMobId.entries()) {
      const mob = entry.mobRef;
      if (!mob || !mob.isValid) {
        removeBillboardForMob(mobId);
        return true;
      }
      const dSq = getNearestPlayerDistSq(mob);
      if (dSq > farthestDistSq) {
        farthestDistSq = dSq;
        farthestMobId = mobId;
      }
    }

    if (farthestMobId !== null) {
      removeBillboardForMob(farthestMobId);
      return true;
    }
    return false;
  }

  /**
   * Spawns or updates a damaged mob's billboard and notifies `onBillboardActivated`
   * when a new billboard takes ownership of the mob.
   *
   * @param {any} mob
   * @param {number} hp
   * @param {number} maxHp
   * @param {number} [nearestDistSq]
   * @returns {boolean}
   */
  function ensureBillboard(mob, hp, maxHp, nearestDistSq = Number.POSITIVE_INFINITY) {
    if (!mob || !mob.isValid) {
      return false;
    }

    let dimId;
    try {
      dimId = mob.dimension.id;
    } catch {
      return false;
    }

    const existing = activeByMobId.get(mob.id);
    if (existing) {
      if (
        existing.billboard &&
        existing.billboard.isValid &&
        existing.dimensionId === dimId
      ) {
        existing.mobRef = mob;
        try {
          if (existing.lastMaxHp !== maxHp) {
            existing.billboard.setProperty("ishihb:max_hp", maxHp);
            existing.lastMaxHp = maxHp;
          }
          if (existing.lastHp !== hp) {
            existing.billboard.setProperty("ishihb:hp", hp);
            existing.lastHp = hp;
          }
          return true;
        } catch {
          removeBillboardForMob(mob.id);
        }
      } else {
        removeBillboardForMob(mob.id);
      }
    }

    if (!ensureCapacityForIncoming(nearestDistSq)) {
      return false;
    }

    const anchor = getMobAnchor(mob);
    if (!anchor) {
      return false;
    }

    let billboard;
    try {
      billboard = mob.dimension.spawnEntity(BILLBOARD_ENTITY_ID, anchor);
    } catch {
      return false;
    }

    if (!billboard || !billboard.isValid) {
      return false;
    }

    const billboardId = billboard.id;
    ownedBillboardIds.add(billboardId);

    try {
      billboard.teleport(anchor, { rotation: ZERO_ROTATION });
      billboard.setProperty("ishihb:max_hp", maxHp);
      billboard.setProperty("ishihb:hp", hp);
    } catch {
      ownedBillboardIds.delete(billboardId);
      despawnBillboardEntity(billboard);
      return false;
    }

    activeByMobId.set(mob.id, {
      billboard,
      billboardId,
      mobRef: mob,
      dimensionId: dimId,
      lastHp: hp,
      lastMaxHp: maxHp,
      lastPos: anchor,
      lastHeartbeatTick: system.currentTick,
      ttlGroup: "a",
    });
    mobIdByBillboardId.set(billboardId, mob.id);

    onBillboardActivated(mob.id);
    return true;
  }

  /**
   * Sweeps all loaded dimensions for orphaned/unowned `ishihb:health_billboard` entities
   * (e.g., leftovers after an unclean server crash).
   */
  function sweepUnownedBillboards() {
    for (const dimId of DIMENSION_IDS) {
      let billboards;
      try {
        const dimension = world.getDimension(dimId);
        billboards = dimension.getEntities({ type: BILLBOARD_ENTITY_ID });
      } catch {
        continue;
      }
      for (const entity of billboards) {
        if (entity && entity.isValid && !ownedBillboardIds.has(entity.id)) {
          despawnBillboardEntity(entity);
        }
      }
    }
  }

  /**
   * Per-tick smooth sync loop. Performs zero work when no damaged billboards are active.
   */
  function tickSync() {
    if (activeByMobId.size === 0) {
      return;
    }

    const currentTick = system.currentTick;
    for (const [mobId, entry] of [...activeByMobId.entries()]) {
      if (!entry.billboard || !entry.billboard.isValid) {
        removeBillboardForMob(mobId);
        continue;
      }

      let mob = entry.mobRef;
      if (!mob || !mob.isValid) {
        try {
          mob = world.getEntity(mobId);
        } catch {
          mob = undefined;
        }
      }
      if (!mob || !mob.isValid) {
        removeBillboardForMob(mobId);
        continue;
      }
      entry.mobRef = mob;

      let mobDimId;
      try {
        mobDimId = mob.dimension.id;
      } catch {
        removeBillboardForMob(mobId);
        continue;
      }
      if (mobDimId !== entry.dimensionId) {
        removeBillboardForMob(mobId);
        continue;
      }

      if (isEntityInvisible(mob)) {
        removeBillboardForMob(mobId);
        continue;
      }

      const health = readEntityHealth(mob);
      if (!health) {
        removeBillboardForMob(mobId);
        continue;
      }

      const clamped = clampBillboardHealth(health.current, health.max);
      if (!clamped.isDamaged) {
        removeBillboardForMob(mobId);
        continue;
      }

      const anchor = getMobAnchor(mob);
      if (!anchor) {
        removeBillboardForMob(mobId);
        continue;
      }

      if (hasMovedEnough(entry.lastPos, anchor)) {
        try {
          entry.billboard.teleport(anchor, { rotation: ZERO_ROTATION });
          entry.lastPos = anchor;
        } catch {
          removeBillboardForMob(mobId);
          continue;
        }
      }

      if (entry.lastMaxHp !== clamped.maxHp) {
        try {
          entry.billboard.setProperty("ishihb:max_hp", clamped.maxHp);
          entry.lastMaxHp = clamped.maxHp;
        } catch {
          removeBillboardForMob(mobId);
          continue;
        }
      }

      if (entry.lastHp !== clamped.hp) {
        try {
          entry.billboard.setProperty("ishihb:hp", clamped.hp);
          entry.lastHp = clamped.hp;
        } catch {
          removeBillboardForMob(mobId);
          continue;
        }
      }

      if (currentTick - entry.lastHeartbeatTick >= HEARTBEAT_INTERVAL_TICKS) {
        const next = nextHeartbeatEvent(entry.ttlGroup);
        try {
          entry.billboard.triggerEvent(next.event);
          entry.ttlGroup = next.group;
          entry.lastHeartbeatTick = currentTick;
        } catch {
          removeBillboardForMob(mobId);
        }
      }
    }
  }

  /**
   * Periodic 64-block range & 32-billboard farm-cap reconciliation scan.
   * Queries each active player dimension once with C++ `excludeTypes`.
   */
  function tickRangeScan() {
    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return;
    }

    /** @type {Map<string, { dimension: any, locations: Array<{ x: number, y: number, z: number }> }>} */
    const playersByDim = new Map();
    for (const player of players) {
      if (!player || !player.isValid) {
        continue;
      }
      try {
        const dim = player.dimension;
        const loc = player.location;
        if (!Number.isFinite(loc.x) || !Number.isFinite(loc.y) || !Number.isFinite(loc.z)) {
          continue;
        }
        let group = playersByDim.get(dim.id);
        if (!group) {
          group = { dimension: dim, locations: [] };
          playersByDim.set(dim.id, group);
        }
        group.locations.push(loc);
      } catch {
        continue;
      }
    }

    if (playersByDim.size === 0) {
      for (const mobId of [...activeByMobId.keys()]) {
        removeBillboardForMob(mobId);
      }
      return;
    }

    const activePlayerDimIds = new Set(playersByDim.keys());
    const scannedDimIds = new Set();

    /** @type {Array<{ id: string, distSq: number, entity: any, hp: number, maxHp: number }>} */
    const candidates = [];

    for (const [dimId, { dimension, locations }] of playersByDim.entries()) {
      let entities;
      try {
        entities = dimension.getEntities({ excludeTypes: RANGE_SCAN_EXCLUDE_TYPES });
      } catch {
        try {
          entities = dimension.getEntities({
            excludeTypes: ["minecraft:player", BILLBOARD_ENTITY_ID],
          });
        } catch {
          continue;
        }
      }
      scannedDimIds.add(dimId);

      for (const entity of entities) {
        if (!entity || !entity.isValid || !isEligibleMobType(entity.typeId)) {
          continue;
        }

        let loc;
        try {
          loc = entity.location;
        } catch {
          continue;
        }

        const nearestDistSq = minDistSqToLocations(loc, locations);
        if (nearestDistSq > MAX_DIST_SQ) {
          continue;
        }

        const health = readEntityHealth(entity);
        if (!health) {
          continue;
        }

        const clamped = clampBillboardHealth(health.current, health.max);
        if (!clamped.isDamaged) {
          continue;
        }

        const invisible = isEntityInvisible(entity);
        if (
          !shouldMobHaveBillboard({
            typeId: entity.typeId,
            isInvisible: invisible,
            currentHealth: health.current,
            maxHealth: health.max,
            nearestPlayerDistSq: nearestDistSq,
          })
        ) {
          continue;
        }

        candidates.push({
          id: entity.id,
          distSq: nearestDistSq,
          entity,
          hp: clamped.hp,
          maxHp: clamped.maxHp,
        });
      }
    }

    const allowedIds = selectBillboardsWithinCap(candidates, MAX_ACTIVE_BILLBOARDS);

    // Despawn billboards for mobs out of range, healed, invisible, or evicted by cap
    for (const [mobId, entry] of [...activeByMobId.entries()]) {
      if (
        shouldEvictBillboard({
          mobId,
          dimensionId: entry.dimensionId,
          allowedIds,
          scannedDimIds,
          activePlayerDimIds,
        })
      ) {
        removeBillboardForMob(mobId);
      }
    }

    // Spawn or sync billboards for selected nearby damaged mobs
    for (const cand of candidates) {
      if (allowedIds.has(cand.id)) {
        ensureBillboard(cand.entity, cand.hp, cand.maxHp, cand.distSq);
      }
    }
  }

  /**
   * Starts boot ghost sweep, event subscriptions, per-tick sync, and 20-tick range scan.
   */
  function start() {
    if (started) {
      return;
    }
    started = true;

    sweepUnownedBillboards();

    world.afterEvents.entityLoad.subscribe((event) => {
      const entity = event.entity;
      if (
        entity &&
        entity.isValid &&
        entity.typeId === BILLBOARD_ENTITY_ID &&
        !ownedBillboardIds.has(entity.id)
      ) {
        despawnBillboardEntity(entity);
      }
    });

    world.afterEvents.entityHealthChanged.subscribe((event) => {
      const entity = event.entity;
      if (!entity || !entity.isValid || !isEligibleMobType(entity.typeId)) {
        return;
      }

      const health = readEntityHealth(entity);
      const currentHealth = Number.isFinite(event.newValue)
        ? event.newValue
        : (health?.current ?? 0);
      const maxHealth = health?.max ?? 0;
      const clamped = clampBillboardHealth(currentHealth, maxHealth);

      if (!clamped.isDamaged || isEntityInvisible(entity)) {
        removeBillboardForMob(entity.id);
        return;
      }

      const nearestDistSq = getNearestPlayerDistSq(entity);
      if (
        shouldMobHaveBillboard({
          typeId: entity.typeId,
          isInvisible: false,
          currentHealth,
          maxHealth,
          nearestPlayerDistSq: nearestDistSq,
        })
      ) {
        ensureBillboard(entity, clamped.hp, clamped.maxHp, nearestDistSq);
      } else {
        removeBillboardForMob(entity.id);
      }
    });

    world.afterEvents.effectAdd.subscribe((event) => {
      const entity = event.entity;
      if (!entity || !entity.isValid || !activeByMobId.has(entity.id)) {
        return;
      }
      if (event.effect?.typeId === "minecraft:invisibility" || isEntityInvisible(entity)) {
        removeBillboardForMob(entity.id);
      }
    });

    world.afterEvents.entityDie.subscribe((event) => {
      const dead = event.deadEntity;
      if (dead?.id) {
        removeBillboardForMob(dead.id);
      }
    });

    world.afterEvents.entityRemove.subscribe((event) => {
      const removedId = event.removedEntityId;
      if (!removedId) {
        return;
      }
      if (activeByMobId.has(removedId)) {
        removeBillboardForMob(removedId);
      }
      const ownerMobId = mobIdByBillboardId.get(removedId);
      if (ownerMobId) {
        activeByMobId.delete(ownerMobId);
        ownedBillboardIds.delete(removedId);
        mobIdByBillboardId.delete(removedId);
      }
    });

    system.runInterval(() => {
      tickSync();
    }, 1);

    system.runInterval(() => {
      tickRangeScan();
    }, RANGE_SCAN_INTERVAL_TICKS);
  }

  return {
    start,
    isExternallyRendered,
    removeBillboardForMob,
    sweepUnownedBillboards,
  };
}
