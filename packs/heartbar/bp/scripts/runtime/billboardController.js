import { system, world } from "@minecraft/server";
import {
  BILLBOARD_ENTITY_ID,
  CACHE_REFRESH_INTERVAL_TICKS,
  CLOSE_SYNC_DIST_SQ,
  HEARTBEAT_INTERVAL_TICKS,
  MAX_ACTIVE_BILLBOARDS,
  RANGE_SCAN_INTERVAL_TICKS,
  clampBillboardHealth,
  computeAnchorFromHeightOffset,
  hasMovedEnough,
  nextHeartbeatEvent,
  resolveMobHeightOffset,
  selectBillboardsWithinCap,
  shouldDemoteDamagedBillboard,
  shouldEvictBillboard,
  shouldMobHaveBillboard,
  shouldSyncBillboardOnTick,
} from "../core/billboardLogic.js";
import { isEligibleMobType } from "../core/entityFilter.js";
import { VANILLA_NAMETAG_MAX_DISTANCE } from "../core/healthFormat.js";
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
 * O(1) lookup for a valid player entity by ID.
 *
 * @param {string} playerId
 * @returns {any | null}
 */
function findValidPlayerById(playerId) {
  let entity;
  try {
    entity = world.getEntity(playerId);
  } catch {
    return null;
  }
  if (entity && entity.isValid && entity.typeId === "minecraft:player") {
    return entity;
  }
  return null;
}

/**
 * Safely reads whether a mob currently carries a custom name tag without dynamic property reads.
 *
 * @param {any} mob
 * @returns {boolean}
 */
function mobHasCustomName(mob) {
  if (!mob || !mob.isValid) {
    return false;
  }
  try {
    return Boolean(mob.nameTag);
  } catch {
    return false;
  }
}

/**
 * Safely reads a mob's dimension upper build height limit.
 *
 * @param {any} mob
 * @returns {number}
 */
function readDimensionMaxY(mob) {
  try {
    const dimMax = mob.dimension?.heightRange?.max;
    return Number.isFinite(dimMax) ? dimMax : Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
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
 * Computes a world-space billboard anchor directly from cached height/name/maxY metadata
 * so per-tick position tracking reads ONLY `mob.location`.
 *
 * @param {{ x: number, y: number, z: number }} location
 * @param {{ cachedHeightOffset: number, cachedHasCustomName: boolean, cachedMaxY: number }} entry
 * @returns {{ x: number, y: number, z: number }}
 */
function computeAnchorFromCache(location, entry) {
  return computeAnchorFromHeightOffset({
    location,
    heightOffset: entry.cachedHeightOffset,
    hasCustomName: entry.cachedHasCustomName,
    maxY: entry.cachedMaxY,
  });
}

/**
 * Creates the unified mob billboard controller managing BOTH:
 * - Full-HP private hover billboards (`ishihb:visible = false` globally + per-viewer `setPropertyOverrideForEntity`)
 * - Damaged-mob passive billboards (`ishihb:visible = true` globally, 64-block parity, 32-mob cap)
 * on the exact same `ishihb:health_billboard` entity with zero font switch, zero `mob.nameTag` writes,
 * cached 20-tick metadata, spatial C++ range queries, and 10Hz/20Hz distance-throttled tracking.
 */
export function createBillboardController() {
  /**
   * @type {Map<string, {
   *   billboard: any,
   *   billboardId: string,
   *   mobRef: any,
   *   typeId: string,
   *   dimensionId: string,
   *   isDamagedOwned: boolean,
   *   globalVisible: boolean,
   *   hoverViewerIds: Set<string>,
   *   overrideViewers: Set<string>,
   *   lastHp: number,
   *   lastMaxHp: number,
   *   lastPos: { x: number, y: number, z: number },
   *   cachedHeightOffset: number,
   *   cachedHasCustomName: boolean,
   *   cachedMaxY: number,
   *   lastCacheTick: number,
   *   isClose: boolean,
   *   lastHeartbeatTick: number,
   *   ttlGroup: "a" | "b",
   * }>}
   */
  const activeByMobId = new Map();
  /** @type {Set<string>} */
  const ownedBillboardIds = new Set();
  /** @type {Map<string, string>} */
  const mobIdByBillboardId = new Map();

  let started = false;

  /**
   * Returns true when `mobId` currently owns a valid active billboard entity.
   *
   * @param {string} mobId
   * @returns {boolean}
   */
  function isExternallyRendered(mobId) {
    const entry = activeByMobId.get(mobId);
    return Boolean(entry && entry.billboard && entry.billboard.isValid);
  }

  /**
   * Applies a private `ishihb:visible = true` property override for a single viewer (diff-only).
   *
   * @param {any} entry
   * @param {any} player
   */
  function applyViewerOverride(entry, player) {
    if (!entry.billboard || !entry.billboard.isValid || !player || !player.isValid) {
      return;
    }
    if (entry.overrideViewers.has(player.id)) {
      return;
    }
    try {
      player.setPropertyOverrideForEntity(entry.billboard, "ishihb:visible", true);
      entry.overrideViewers.add(player.id);
    } catch {
      // Ignore if player disconnected or entity unloaded mid-tick
    }
  }

  /**
   * Clears a single viewer's `ishihb:visible` property override if currently applied.
   *
   * @param {any} entry
   * @param {string} viewerId
   * @param {any} [playerRef]
   */
  function clearViewerOverride(entry, viewerId, playerRef) {
    if (!entry.overrideViewers.has(viewerId)) {
      return;
    }
    entry.overrideViewers.delete(viewerId);
    if (!entry.billboard || !entry.billboard.isValid) {
      return;
    }
    const player = playerRef && playerRef.isValid ? playerRef : findValidPlayerById(viewerId);
    if (!player || !player.isValid) {
      return;
    }
    try {
      player.removePropertyOverrideForEntity(entry.billboard, "ishihb:visible");
    } catch {
      // Ignore if override already cleared or entity unloaded
    }
  }

  /**
   * Clears all active per-viewer `ishihb:visible` overrides on an entry.
   *
   * @param {any} entry
   */
  function clearAllViewerOverrides(entry) {
    for (const viewerId of [...entry.overrideViewers]) {
      clearViewerOverride(entry, viewerId);
    }
  }

  /**
   * Diff-only setter for the global `ishihb:visible` synced entity property.
   *
   * @param {any} entry
   * @param {boolean} visible
   * @returns {boolean}
   */
  function setGlobalVisible(entry, visible) {
    if (entry.globalVisible === visible) {
      return true;
    }
    try {
      entry.billboard.setProperty("ishihb:visible", visible);
      entry.globalVisible = visible;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Diff-only setter for `ishihb:max_hp` and `ishihb:hp`.
   *
   * @param {any} entry
   * @param {number} hp
   * @param {number} maxHp
   * @returns {boolean}
   */
  function syncHealthProperties(entry, hp, maxHp) {
    try {
      if (entry.lastMaxHp !== maxHp) {
        entry.billboard.setProperty("ishihb:max_hp", maxHp);
        entry.lastMaxHp = maxHp;
      }
      if (entry.lastHp !== hp) {
        entry.billboard.setProperty("ishihb:hp", hp);
        entry.lastHp = hp;
      }
      return true;
    } catch {
      return false;
    }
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
    clearAllViewerOverrides(entry);
    entry.hoverViewerIds.clear();
    despawnBillboardEntity(entry.billboard);
  }

  /**
   * Refreshes cached height offset, custom name presence, and dimension maxY on an entry.
   *
   * @param {any} mob
   * @param {any} entry
   * @param {number} currentTick
   */
  function refreshEntryCache(mob, entry, currentTick) {
    if (!mob || !mob.isValid) {
      return;
    }
    let location;
    try {
      location = mob.location;
    } catch {
      return;
    }
    if (!location || !Number.isFinite(location.y)) {
      return;
    }

    let headLocation;
    try {
      headLocation = mob.getHeadLocation();
    } catch {
      headLocation = undefined;
    }

    entry.cachedHeightOffset = resolveMobHeightOffset(entry.typeId, location, headLocation);
    entry.cachedHasCustomName = mobHasCustomName(mob);
    entry.cachedMaxY = readDimensionMaxY(mob);
    entry.lastCacheTick = currentTick;
  }

  /**
   * Transitions a previously damaged-owned billboard down to private hover-only mode
   * if hover viewers remain, or despawns it immediately when no hover viewers remain.
   *
   * @param {string} mobId
   * @param {any} entry
   * @param {number} [hp]
   * @param {number} [maxHp]
   */
  function demoteOrRemoveDamaged(mobId, entry, hp, maxHp) {
    if (entry.hoverViewerIds.size === 0) {
      removeBillboardForMob(mobId);
      return;
    }

    entry.isDamagedOwned = false;
    if (hp !== undefined && maxHp !== undefined) {
      if (!syncHealthProperties(entry, hp, maxHp)) {
        removeBillboardForMob(mobId);
        return;
      }
    }
    if (!setGlobalVisible(entry, false)) {
      removeBillboardForMob(mobId);
      return;
    }

    for (const viewerId of [...entry.hoverViewerIds]) {
      const player = findValidPlayerById(viewerId);
      if (player) {
        applyViewerOverride(entry, player);
      } else {
        entry.hoverViewerIds.delete(viewerId);
        entry.overrideViewers.delete(viewerId);
      }
    }

    if (entry.hoverViewerIds.size === 0) {
      removeBillboardForMob(mobId);
    }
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
   * Enforces `MAX_ACTIVE_BILLBOARDS` strictly across passive damaged-owned billboards
   * (hover-only billboards bypass the 32-mob farm cap).
   *
   * @param {number} incomingDistSq
   * @returns {boolean}
   */
  function ensureCapacityForDamaged(incomingDistSq) {
    let damagedCount = 0;
    for (const entry of activeByMobId.values()) {
      if (entry.isDamagedOwned) {
        damagedCount += 1;
      }
    }
    if (damagedCount < MAX_ACTIVE_BILLBOARDS) {
      return true;
    }
    if (!Number.isFinite(incomingDistSq)) {
      return false;
    }

    /** @type {Map<string, Array<{ x: number, y: number, z: number }>>} */
    const playerLocsByDim = new Map();
    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return false;
    }

    for (const player of players) {
      if (!player || !player.isValid) {
        continue;
      }
      try {
        const dimId = player.dimension.id;
        const loc = player.location;
        if (!Number.isFinite(loc.x) || !Number.isFinite(loc.y) || !Number.isFinite(loc.z)) {
          continue;
        }
        let locs = playerLocsByDim.get(dimId);
        if (!locs) {
          locs = [];
          playerLocsByDim.set(dimId, locs);
        }
        locs.push(loc);
      } catch {
        continue;
      }
    }

    let farthestMobId = null;
    let farthestDistSq = incomingDistSq;

    for (const [mobId, entry] of activeByMobId) {
      if (!entry.isDamagedOwned || entry.hoverViewerIds.size > 0) {
        continue;
      }
      const mob = entry.mobRef;
      if (!mob || !mob.isValid) {
        removeBillboardForMob(mobId);
        return true;
      }
      let dSq = Number.POSITIVE_INFINITY;
      try {
        const mobDimId = mob.dimension.id;
        const dimLocs = playerLocsByDim.get(mobDimId);
        if (dimLocs) {
          const mobLoc = mob.location;
          if (
            mobLoc &&
            Number.isFinite(mobLoc.x) &&
            Number.isFinite(mobLoc.y) &&
            Number.isFinite(mobLoc.z)
          ) {
            dSq = minDistSqToLocations(mobLoc, dimLocs);
          }
        }
      } catch {
        dSq = Number.POSITIVE_INFINITY;
      }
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
   * Spawns a fresh `ishihb:health_billboard` entity for `mob` and registers it in `activeByMobId`.
   *
   * @param {any} mob
   * @param {string} dimId
   * @param {number} hp
   * @param {number} maxHp
   * @param {boolean} isDamagedOwned
   * @param {boolean} isClose
   * @returns {any | null}
   */
  function spawnBillboardEntry(mob, dimId, hp, maxHp, isDamagedOwned, isClose) {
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

    const typeId = mob.typeId;
    const hasCustomName = mobHasCustomName(mob);
    const maxY = readDimensionMaxY(mob);
    const heightOffset = resolveMobHeightOffset(typeId, location, headLocation);
    const anchor = computeAnchorFromHeightOffset({
      location,
      heightOffset,
      hasCustomName,
      maxY,
    });

    let billboard;
    try {
      billboard = mob.dimension.spawnEntity(BILLBOARD_ENTITY_ID, anchor);
    } catch {
      return null;
    }

    if (!billboard || !billboard.isValid) {
      return null;
    }

    const billboardId = billboard.id;
    ownedBillboardIds.add(billboardId);

    try {
      billboard.teleport(anchor, { rotation: ZERO_ROTATION });
      billboard.setProperty("ishihb:max_hp", maxHp);
      billboard.setProperty("ishihb:hp", hp);
      if (isDamagedOwned) {
        billboard.setProperty("ishihb:visible", true);
      }
    } catch {
      ownedBillboardIds.delete(billboardId);
      despawnBillboardEntity(billboard);
      return null;
    }

    const nowTick = system.currentTick;
    const entry = {
      billboard,
      billboardId,
      mobRef: mob,
      typeId,
      dimensionId: dimId,
      isDamagedOwned,
      globalVisible: isDamagedOwned,
      hoverViewerIds: new Set(),
      overrideViewers: new Set(),
      lastHp: hp,
      lastMaxHp: maxHp,
      lastPos: anchor,
      cachedHeightOffset: heightOffset,
      cachedHasCustomName: hasCustomName,
      cachedMaxY: maxY,
      lastCacheTick: nowTick,
      isClose,
      lastHeartbeatTick: nowTick,
      ttlGroup: "a",
    };

    activeByMobId.set(mob.id, entry);
    mobIdByBillboardId.set(billboardId, mob.id);
    return entry;
  }

  /**
   * Ensures a damaged mob has an active globally visible passive billboard, seamlessly
   * upgrading an existing hover-only billboard in-place (zero respawn, zero font switch).
   *
   * @param {any} mob
   * @param {number} hp
   * @param {number} maxHp
   * @param {number} [nearestDistSq]
   * @returns {boolean}
   */
  function ensureDamagedBillboard(mob, hp, maxHp, nearestDistSq = Number.POSITIVE_INFINITY) {
    if (!mob || !mob.isValid) {
      return false;
    }

    let dimId;
    try {
      dimId = mob.dimension.id;
    } catch {
      return false;
    }

    const isClose = nearestDistSq <= CLOSE_SYNC_DIST_SQ;
    const existing = activeByMobId.get(mob.id);

    if (existing) {
      if (existing.billboard && existing.billboard.isValid && existing.dimensionId === dimId) {
        existing.mobRef = mob;
        existing.isClose = isClose;
        if (!existing.isDamagedOwned) {
          if (!ensureCapacityForDamaged(nearestDistSq)) {
            // Still sync HP for hover viewers if cap is full
            syncHealthProperties(existing, hp, maxHp);
            return false;
          }
          existing.isDamagedOwned = true;
        }
        if (!syncHealthProperties(existing, hp, maxHp) || !setGlobalVisible(existing, true)) {
          removeBillboardForMob(mob.id);
          return false;
        }
        // Clear any per-viewer overrides so healing later never leaves stuck private visibility
        clearAllViewerOverrides(existing);
        return true;
      }
      removeBillboardForMob(mob.id);
    }

    if (!ensureCapacityForDamaged(nearestDistSq)) {
      return false;
    }

    return spawnBillboardEntry(mob, dimId, hp, maxHp, true, isClose) !== null;
  }

  /**
   * Ensures a crosshair-hovered mob is visible to `viewerPlayer` using the unified billboard.
   * For Full-HP mobs, spawns/reuses a globally hidden (`ishihb:visible = false`) billboard and
   * applies a private per-player `setPropertyOverrideForEntity` override (bypasses 32-mob cap).
   *
   * @param {any} mob
   * @param {any} viewerPlayer
   * @param {{ current: number, max: number } | null} [preReadHealth]
   * @returns {boolean}
   */
  function syncHoverViewer(mob, viewerPlayer, preReadHealth) {
    if (!mob || !mob.isValid || !viewerPlayer || !viewerPlayer.isValid) {
      return false;
    }

    let dimId;
    try {
      dimId = mob.dimension.id;
    } catch {
      return false;
    }

    let entry = activeByMobId.get(mob.id);
    if (
      entry &&
      entry.billboard &&
      entry.billboard.isValid &&
      entry.dimensionId === dimId &&
      entry.hoverViewerIds.has(viewerPlayer.id) &&
      (entry.isDamagedOwned || entry.overrideViewers.has(viewerPlayer.id))
    ) {
      const health = preReadHealth ?? readEntityHealth(mob);
      if (!health || health.current <= 0 || health.max <= 0) {
        return false;
      }
      const clamped = clampBillboardHealth(health.current, health.max);
      if (clamped.hp <= 0) {
        return false;
      }
      entry.mobRef = mob;
      entry.isClose = true;
      if (!syncHealthProperties(entry, clamped.hp, clamped.maxHp)) {
        removeBillboardForMob(mob.id);
        return false;
      }
      return true;
    }

    if (!isEligibleMobType(mob.typeId) || isEntityInvisible(mob)) {
      return false;
    }

    const health = preReadHealth ?? readEntityHealth(mob);
    if (!health || health.current <= 0 || health.max <= 0) {
      return false;
    }

    const clamped = clampBillboardHealth(health.current, health.max);
    if (clamped.hp <= 0) {
      return false;
    }

    if (entry) {
      if (!entry.billboard || !entry.billboard.isValid || entry.dimensionId !== dimId) {
        removeBillboardForMob(mob.id);
        entry = undefined;
      }
    }

    if (entry) {
      entry.mobRef = mob;
      entry.isClose = true;
      entry.hoverViewerIds.add(viewerPlayer.id);
      if (!syncHealthProperties(entry, clamped.hp, clamped.maxHp)) {
        removeBillboardForMob(mob.id);
        return false;
      }
      if (!entry.isDamagedOwned) {
        if (!setGlobalVisible(entry, false)) {
          removeBillboardForMob(mob.id);
          return false;
        }
        applyViewerOverride(entry, viewerPlayer);
      }
      return true;
    }

    // Spawn new hover-only billboard (global visible = false, bypasses 32-mob farm cap)
    entry = spawnBillboardEntry(mob, dimId, clamped.hp, clamped.maxHp, false, true);
    if (!entry) {
      return false;
    }
    entry.hoverViewerIds.add(viewerPlayer.id);
    applyViewerOverride(entry, viewerPlayer);
    return true;
  }

  /**
   * Revokes a single viewer's private hover override on `mobId`, despawning the billboard
   * immediately if it is not damaged-owned and has no remaining hover viewers.
   *
   * @param {string} mobId
   * @param {string} viewerPlayerId
   */
  function revokeHoverViewer(mobId, viewerPlayerId) {
    const entry = activeByMobId.get(mobId);
    if (!entry) {
      return;
    }
    entry.hoverViewerIds.delete(viewerPlayerId);
    clearViewerOverride(entry, viewerPlayerId);
    if (!entry.isDamagedOwned && entry.hoverViewerIds.size === 0) {
      removeBillboardForMob(mobId);
    }
  }

  /**
   * Releases all hover viewers from `mobId`, despawning the billboard if not damaged-owned.
   *
   * @param {string} mobId
   */
  function releaseHoverTarget(mobId) {
    const entry = activeByMobId.get(mobId);
    if (!entry) {
      return;
    }
    entry.hoverViewerIds.clear();
    clearAllViewerOverrides(entry);
    if (!entry.isDamagedOwned) {
      removeBillboardForMob(mobId);
    }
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
   * Ultra-light per-tick position & TTL heartbeat loop.
   * Reads ONLY `mob.location` (zero `getEffect`, zero `getComponent`, zero `getHeadLocation`,
   * zero `getDynamicProperty`) and throttles distant non-hovered mobs to 10 Hz.
   */
  function tickSync() {
    if (activeByMobId.size === 0) {
      return;
    }

    const currentTick = system.currentTick;
    for (const [mobId, entry] of activeByMobId) {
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

      const heartbeatDue = currentTick - entry.lastHeartbeatTick >= HEARTBEAT_INTERVAL_TICKS;
      const isHoverOwned = entry.hoverViewerIds.size > 0;
      const shouldSyncPos = shouldSyncBillboardOnTick({
        isClose: entry.isClose,
        isHoverOwned,
        currentTick,
      });

      if (!heartbeatDue && !shouldSyncPos) {
        continue;
      }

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

      if (heartbeatDue) {
        const next = nextHeartbeatEvent(entry.ttlGroup);
        try {
          entry.billboard.triggerEvent(next.event);
          entry.ttlGroup = next.group;
          entry.lastHeartbeatTick = currentTick;
        } catch {
          removeBillboardForMob(mobId);
          continue;
        }
      }

      if (!shouldSyncPos) {
        continue;
      }

      let location;
      try {
        location = mob.location;
      } catch {
        removeBillboardForMob(mobId);
        continue;
      }
      if (
        !location ||
        !Number.isFinite(location.x) ||
        !Number.isFinite(location.y) ||
        !Number.isFinite(location.z)
      ) {
        continue;
      }

      const anchor = computeAnchorFromCache(location, entry);
      if (hasMovedEnough(entry.lastPos, anchor)) {
        try {
          entry.billboard.teleport(anchor, { rotation: ZERO_ROTATION });
          entry.lastPos = anchor;
        } catch {
          removeBillboardForMob(mobId);
        }
      }
    }
  }

  /**
   * Periodic 20-tick spatial C++ range scan, 32-billboard cap reconciliation,
   * metadata cache refresh, and invisibility/health drift guard.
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

    const currentTick = system.currentTick;
    const activePlayerDimIds = new Set(playersByDim.keys());
    const scannedDimIds = new Set();
    const reconciledMobIds = new Set();

    /** @type {Array<{ id: string, distSq: number, entity: any, hp: number, maxHp: number }>} */
    const candidates = [];

    for (const [dimId, { dimension, locations }] of playersByDim.entries()) {
      /** @type {Map<string, any>} */
      const seenEntities = new Map();
      let dimScanSucceeded = true;

      for (const playerLoc of locations) {
        let nearby;
        try {
          nearby = dimension.getEntities({
            location: playerLoc,
            maxDistance: VANILLA_NAMETAG_MAX_DISTANCE,
            excludeTypes: RANGE_SCAN_EXCLUDE_TYPES,
          });
        } catch {
          try {
            nearby = dimension.getEntities({
              location: playerLoc,
              maxDistance: VANILLA_NAMETAG_MAX_DISTANCE,
              excludeTypes: ["minecraft:player", BILLBOARD_ENTITY_ID],
            });
          } catch {
            dimScanSucceeded = false;
            continue;
          }
        }

        for (const entity of nearby) {
          if (entity && entity.isValid && !seenEntities.has(entity.id)) {
            seenEntities.set(entity.id, entity);
          }
        }
      }

      if (dimScanSucceeded) {
        scannedDimIds.add(dimId);
      }

      for (const entity of seenEntities.values()) {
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

        const activeEntry = activeByMobId.get(entity.id);
        const invisible = isEntityInvisible(entity);
        if (activeEntry) {
          reconciledMobIds.add(entity.id);
          activeEntry.isClose = nearestDistSq <= CLOSE_SYNC_DIST_SQ;
          if (invisible) {
            removeBillboardForMob(entity.id);
            continue;
          }
          if (currentTick - activeEntry.lastCacheTick >= CACHE_REFRESH_INTERVAL_TICKS) {
            refreshEntryCache(entity, activeEntry, currentTick);
          }
        } else if (invisible) {
          continue;
        }

        const health = readEntityHealth(entity);
        if (!health || health.current <= 0) {
          if (activeEntry) {
            removeBillboardForMob(entity.id);
          }
          continue;
        }

        const clamped = clampBillboardHealth(health.current, health.max);
        if (!clamped.isDamaged) {
          if (activeEntry) {
            if (activeEntry.isDamagedOwned) {
              demoteOrRemoveDamaged(entity.id, activeEntry, clamped.hp, clamped.maxHp);
            } else {
              syncHealthProperties(activeEntry, clamped.hp, clamped.maxHp);
            }
          }
          continue;
        }

        if (
          !shouldMobHaveBillboard({
            typeId: entity.typeId,
            isInvisible: false,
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

    // Reconcile active entries (protect hover-owned billboards from passive farm cap eviction)
    for (const [mobId, entry] of [...activeByMobId.entries()]) {
      const mob = entry.mobRef;
      if (!mob || !mob.isValid) {
        removeBillboardForMob(mobId);
        continue;
      }

      if (!reconciledMobIds.has(mobId)) {
        if (isEntityInvisible(mob)) {
          removeBillboardForMob(mobId);
          continue;
        }

        if (currentTick - entry.lastCacheTick >= CACHE_REFRESH_INTERVAL_TICKS) {
          refreshEntryCache(mob, entry, currentTick);
        }
      }

      const hasHoverViewers = entry.hoverViewerIds.size > 0;
      if (entry.isDamagedOwned && !allowedIds.has(mobId)) {
        if (
          shouldDemoteDamagedBillboard({
            mobId,
            dimensionId: entry.dimensionId,
            allowedIds,
            scannedDimIds,
            activePlayerDimIds,
            hasHoverViewers,
          })
        ) {
          const health = readEntityHealth(mob);
          if (!health || health.current <= 0) {
            removeBillboardForMob(mobId);
          } else {
            const clamped = clampBillboardHealth(health.current, health.max);
            demoteOrRemoveDamaged(mobId, entry, clamped.hp, clamped.maxHp);
          }
        } else if (
          shouldEvictBillboard({
            mobId,
            dimensionId: entry.dimensionId,
            allowedIds,
            scannedDimIds,
            activePlayerDimIds,
            hasHoverViewers,
          })
        ) {
          removeBillboardForMob(mobId);
        }
      } else if (!entry.isDamagedOwned && !hasHoverViewers) {
        removeBillboardForMob(mobId);
      }
    }

    // Spawn or sync billboards for selected nearby damaged mobs
    for (const cand of candidates) {
      if (allowedIds.has(cand.id)) {
        ensureDamagedBillboard(cand.entity, cand.hp, cand.maxHp, cand.distSq);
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
      const existing = activeByMobId.get(entity.id);

      if (currentHealth <= 0 || maxHealth <= 0 || isEntityInvisible(entity)) {
        removeBillboardForMob(entity.id);
        return;
      }

      const clamped = clampBillboardHealth(currentHealth, maxHealth);
      if (!clamped.isDamaged) {
        if (existing) {
          if (existing.isDamagedOwned) {
            demoteOrRemoveDamaged(entity.id, existing, clamped.hp, clamped.maxHp);
          } else {
            syncHealthProperties(existing, clamped.hp, clamped.maxHp);
          }
        }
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
        ensureDamagedBillboard(entity, clamped.hp, clamped.maxHp, nearestDistSq);
      } else if (existing) {
        if (existing.isDamagedOwned) {
          demoteOrRemoveDamaged(entity.id, existing, clamped.hp, clamped.maxHp);
        } else {
          syncHealthProperties(existing, clamped.hp, clamped.maxHp);
        }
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
        const entry = activeByMobId.get(ownerMobId);
        activeByMobId.delete(ownerMobId);
        ownedBillboardIds.delete(removedId);
        mobIdByBillboardId.delete(removedId);
        if (entry) {
          entry.overrideViewers.clear();
          entry.hoverViewerIds.clear();
        }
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
    syncHoverViewer,
    revokeHoverViewer,
    releaseHoverTarget,
    removeBillboardForMob,
    sweepUnownedBillboards,
  };
}
