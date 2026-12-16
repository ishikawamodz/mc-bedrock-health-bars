import { system, world } from "@minecraft/server";
import { AIM_HOLD_TICKS, AIM_MAX_DISTANCE, AimTracker } from "../core/aimTracker.js";
import { isEligibleMobType, shouldShowMobHoverHealth } from "../core/entityFilter.js";
import { formatStyledHealthLine } from "../core/healthFormat.js";
import {
  ORIG_NAME_PROPERTY,
  composeMobNameTag,
  hasHealthLine,
  resolveMobBaseName,
} from "../core/nameTagCodec.js";
import { isEntityInvisible, isPlayerSpectator, readEntityHealth } from "./healthReader.js";

const AIM_SCAN_INTERVAL_TICKS = 3;
const DIMENSION_IDS = ["overworld", "nether", "the_end"];

/**
 * Safely reads the stored original anvil name dynamic property from an entity.
 *
 * @param {any} entity
 * @returns {string | undefined}
 */
function readOrigNameProperty(entity) {
  if (!entity || !entity.isValid) {
    return undefined;
  }
  try {
    const val = entity.getDynamicProperty(ORIG_NAME_PROPERTY);
    return typeof val === "string" ? val : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Updates `ishihb:orig_name` only when a non-empty anvil name must be persisted or
 * when a stale property on an unnamed mob needs clearing (avoids unnecessary LevelDB writes).
 *
 * @param {any} entity
 * @param {string | undefined} storedOrigName
 * @param {{ baseName: string, shouldPersist: boolean, persistedValue: string | undefined }} resolution
 */
function syncOrigNameProperty(entity, storedOrigName, resolution) {
  if (!entity || !entity.isValid) {
    return;
  }
  try {
    if (resolution.shouldPersist) {
      if (storedOrigName !== resolution.persistedValue) {
        entity.setDynamicProperty(ORIG_NAME_PROPERTY, resolution.persistedValue);
      }
    } else if (storedOrigName !== undefined) {
      entity.setDynamicProperty(ORIG_NAME_PROPERTY, undefined);
    }
  } catch {
    // Ignore entities that do not support dynamic properties or unloaded mid-tick
  }
}

/**
 * Creates the Mob Crosshair-Hover NameTag controller.
 * Exposes an `isExternallyRendered(entityId)` seam so M2 damaged-mob billboards
 * suppress duplicate hover nameTag lines without modifying M1 code.
 *
 * @param {{
 *   isExternallyRendered?: (entityId: string) => boolean,
 *   holdTicks?: number,
 * }} [options]
 */
export function createMobHoverController({
  isExternallyRendered = () => false,
  holdTicks = AIM_HOLD_TICKS,
} = {}) {
  const aimTracker = new AimTracker(holdTicks);
  let started = false;

  /**
   * Restores a mob's clean nameTag (stripping any HeartBar line while preserving anvil names).
   *
   * @param {any} entity
   */
  function restoreCleanTag(entity) {
    if (!entity || !entity.isValid) {
      return;
    }

    const currentTag = typeof entity.nameTag === "string" ? entity.nameTag : "";
    if (!hasHealthLine(currentTag)) {
      return;
    }

    const storedOrigName = readOrigNameProperty(entity);
    const resolution = resolveMobBaseName(currentTag, storedOrigName);
    syncOrigNameProperty(entity, storedOrigName, resolution);

    const desired = composeMobNameTag({ baseName: resolution.baseName, healthLine: "" });
    if (desired !== entity.nameTag) {
      try {
        entity.nameTag = desired;
      } catch {
        // Ignore if entity became invalid mid-tick
      }
    }
  }

  /**
   * Restores the clean nameTag for an entity by ID if it is still loaded and valid.
   *
   * @param {string} targetId
   */
  function releaseTargetById(targetId) {
    let entity;
    try {
      entity = world.getEntity(targetId);
    } catch {
      return;
    }
    if (entity && entity.isValid) {
      restoreCleanTag(entity);
    }
  }

  /**
   * Applies or updates the hover health line on a targeted mob using diff-only writes.
   * Returns true if a health line is currently shown, or false if stripped/suppressed.
   *
   * @param {any} entity
   * @param {number} [healthOverride]
   * @returns {boolean}
   */
  function applyHoverTag(entity, healthOverride) {
    if (!entity || !entity.isValid) {
      return false;
    }

    const health = readEntityHealth(entity);
    const currentHealth =
      healthOverride !== undefined && Number.isFinite(healthOverride)
        ? healthOverride
        : (health?.current ?? 0);
    const maxHealth = health?.max ?? 0;
    const isInvisible = isEntityInvisible(entity);
    const externallyRendered = Boolean(isExternallyRendered(entity.id));

    const allowed = shouldShowMobHoverHealth({
      typeId: entity.typeId,
      isInvisible,
      currentHealth,
      maxHealth,
      isExternallyRendered: externallyRendered,
    });

    if (!allowed) {
      restoreCleanTag(entity);
      return false;
    }

    const healthLine = formatStyledHealthLine(currentHealth, maxHealth);
    if (!healthLine) {
      restoreCleanTag(entity);
      return false;
    }

    const currentTag = typeof entity.nameTag === "string" ? entity.nameTag : "";
    const storedOrigName = readOrigNameProperty(entity);
    const resolution = resolveMobBaseName(currentTag, storedOrigName);
    syncOrigNameProperty(entity, storedOrigName, resolution);

    const desired = composeMobNameTag({ baseName: resolution.baseName, healthLine });
    if (desired !== entity.nameTag) {
      try {
        entity.nameTag = desired;
      } catch {
        return false;
      }
    }

    return true;
  }

  /**
   * Strips any leftover HeartBar line from a mob that is not actively tracked
   * (e.g., after a server crash or chunk reload).
   *
   * @param {any} entity
   */
  function sanitizeMobIfStale(entity) {
    if (!entity || !entity.isValid) {
      return;
    }
    if (!isEligibleMobType(entity.typeId)) {
      return;
    }
    if (aimTracker.isTargeted(entity.id)) {
      return;
    }
    restoreCleanTag(entity);
  }

  /**
   * Sweeps all loaded non-player entities across overworld, nether, and the_end on worldLoad.
   */
  function sanitizeLoadedDimensions() {
    for (const dimId of DIMENSION_IDS) {
      let entities;
      try {
        const dimension = world.getDimension(dimId);
        entities = dimension.getEntities({ excludeTypes: ["minecraft:player"] });
      } catch {
        continue;
      }
      for (const entity of entities) {
        sanitizeMobIfStale(entity);
      }
    }
  }

  /**
   * Immediately stops tracking and cleans up a target entity (hook for M2 external renderers).
   *
   * @param {string} entityId
   */
  function suppressTarget(entityId) {
    aimTracker.removeTarget(entityId);
    releaseTargetById(entityId);
  }

  /**
   * Executes one crosshair raycast scan across all active non-spectator players,
   * prunes expired hysteresis holds, and re-validates held targets.
   */
  function tickAimScan() {
    const currentTick = system.currentTick;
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

      if (isPlayerSpectator(player)) {
        const released = aimTracker.removeViewer(player.id);
        for (const targetId of released) {
          releaseTargetById(targetId);
        }
        continue;
      }

      let hits;
      try {
        hits = player.getEntitiesFromViewDirection({
          maxDistance: AIM_MAX_DISTANCE,
          ignoreBlockCollision: false,
        });
      } catch {
        continue;
      }

      if (!Array.isArray(hits) || hits.length === 0) {
        continue;
      }

      const orderedHits = hits.length > 1 ? [...hits].sort((a, b) => a.distance - b.distance) : hits;

      for (const hit of orderedHits) {
        const entity = hit?.entity;
        if (!entity || !entity.isValid) {
          continue;
        }
        if (entity.typeId === "minecraft:player") {
          if (!isEntityInvisible(entity) && !isPlayerSpectator(entity)) {
            break;
          }
          continue;
        }
        if (!isEligibleMobType(entity.typeId)) {
          continue;
        }
        if (isExternallyRendered(entity.id)) {
          break;
        }
        if (isEntityInvisible(entity)) {
          continue;
        }

        const health = readEntityHealth(entity);
        if (!health || health.current <= 0 || health.max <= 0) {
          continue;
        }

        const { releasedTargets } = aimTracker.recordAim(player.id, entity.id, currentTick);
        for (const prevTargetId of releasedTargets) {
          releaseTargetById(prevTargetId);
        }
        applyHoverTag(entity);
        break;
      }
    }

    const expiredTargets = aimTracker.pruneExpired(currentTick);
    for (const targetId of expiredTargets) {
      releaseTargetById(targetId);
    }

    for (const targetId of aimTracker.getActiveTargetIds()) {
      let entity;
      try {
        entity = world.getEntity(targetId);
      } catch {
        aimTracker.removeTarget(targetId);
        continue;
      }

      if (!entity || !entity.isValid) {
        aimTracker.removeTarget(targetId);
        continue;
      }

      const stillShown = applyHoverTag(entity);
      if (!stillShown) {
        aimTracker.removeTarget(targetId);
      }
    }
  }

  /**
   * Starts mob hover event subscriptions, initial crash-recovery sweep, and 3-tick raycast interval.
   */
  function start() {
    if (started) {
      return;
    }
    started = true;

    sanitizeLoadedDimensions();

    world.afterEvents.entityLoad.subscribe((event) => {
      sanitizeMobIfStale(event.entity);
    });

    world.afterEvents.entityHealthChanged.subscribe((event) => {
      const entity = event.entity;
      if (entity && entity.isValid && aimTracker.isTargeted(entity.id)) {
        const shown = applyHoverTag(entity, event.newValue);
        if (!shown) {
          aimTracker.removeTarget(entity.id);
        }
      }
    });

    world.afterEvents.effectAdd.subscribe((event) => {
      const entity = event.entity;
      if (entity && entity.isValid && aimTracker.isTargeted(entity.id)) {
        const shown = applyHoverTag(entity);
        if (!shown) {
          aimTracker.removeTarget(entity.id);
        }
      }
    });

    world.afterEvents.playerLeave.subscribe((event) => {
      const released = aimTracker.removeViewer(event.playerId);
      for (const targetId of released) {
        releaseTargetById(targetId);
      }
    });

    world.afterEvents.entityDie.subscribe((event) => {
      const dead = event.deadEntity;
      if (dead) {
        aimTracker.removeTarget(dead.id);
        if (dead.isValid) {
          restoreCleanTag(dead);
        }
      }
    });

    world.afterEvents.entityRemove.subscribe((event) => {
      aimTracker.removeTarget(event.removedEntityId);
    });

    system.runInterval(() => {
      tickAimScan();
    }, AIM_SCAN_INTERVAL_TICKS);
  }

  return {
    start,
    sanitizeMobIfStale,
    sanitizeLoadedDimensions,
    suppressTarget,
    aimTracker,
  };
}
