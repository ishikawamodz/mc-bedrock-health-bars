import { system, world } from "@minecraft/server";
import { AIM_HOLD_TICKS, AIM_MAX_DISTANCE, AimTracker } from "../core/aimTracker.js";
import { isEligibleMobType } from "../core/entityFilter.js";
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
 * Lightweight legacy-upgrade sanitizer: strips leftover `\uE800` health lines from mobs
 * saved on pre-0.5.0 worlds and clears stale `ishihb:orig_name` properties.
 * Performs ZERO dynamic property reads and ZERO writes on clean worlds.
 *
 * @param {any} entity
 */
function sanitizeLegacyMobTag(entity) {
  if (!entity || !entity.isValid || !isEligibleMobType(entity.typeId)) {
    return;
  }

  let currentTag;
  try {
    currentTag = typeof entity.nameTag === "string" ? entity.nameTag : "";
  } catch {
    return;
  }

  if (!hasHealthLine(currentTag)) {
    return;
  }

  let storedOrigName;
  try {
    const val = entity.getDynamicProperty(ORIG_NAME_PROPERTY);
    storedOrigName = typeof val === "string" ? val : undefined;
  } catch {
    storedOrigName = undefined;
  }

  const resolution = resolveMobBaseName(currentTag, storedOrigName);
  const desired = composeMobNameTag({ baseName: resolution.baseName, healthLine: "" });
  if (desired !== currentTag) {
    try {
      entity.nameTag = desired;
    } catch {
      // Ignore if entity became invalid mid-tick
    }
  }

  if (storedOrigName !== undefined) {
    try {
      entity.setDynamicProperty(ORIG_NAME_PROPERTY, undefined);
    } catch {
      // Ignore if dynamic properties unsupported
    }
  }
}

/**
 * Sweeps loaded dimensions once on worldLoad to clean any legacy pre-0.5.0 hover nameTags.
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
      sanitizeLegacyMobTag(entity);
    }
  }
}

/**
 * Creates the Mob Crosshair-Hover controller delegating 100% of rendering to the unified
 * `billboardController` via per-player `ishihb:visible` property overrides (zero `mob.nameTag`
 * mutations, zero font switch on hit, zero multiplayer hover leaks).
 *
 * @param {{
 *   billboardController: {
 *     syncHoverViewer: (mob: any, viewerPlayer: any, preReadHealth?: { current: number, max: number } | null) => boolean,
 *     revokeHoverViewer: (mobId: string, viewerPlayerId: string) => void,
 *     releaseHoverTarget: (mobId: string) => void,
 *   },
 *   holdTicks?: number,
 * }} options
 */
export function createMobHoverController({
  billboardController,
  holdTicks = AIM_HOLD_TICKS,
}) {
  const aimTracker = new AimTracker(holdTicks);
  let started = false;

  /**
   * Revokes per-viewer overrides and releases targets reported by `AimTracker`.
   *
   * @param {Array<{ targetId: string, viewerId: string }>} viewers
   * @param {string[]} releasedTargets
   */
  function applyRemovals(viewers, releasedTargets) {
    for (const { targetId, viewerId } of viewers) {
      billboardController.revokeHoverViewer(targetId, viewerId);
    }
    for (const targetId of releasedTargets) {
      billboardController.releaseHoverTarget(targetId);
    }
  }

  /**
   * Executes one crosshair raycast scan across all active non-spectator players and
   * updates private per-viewer billboard visibility overrides.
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
        const { releasedTargets, removedViewers } = aimTracker.removeViewerDetailed(player.id);
        applyRemovals(removedViewers, releasedTargets);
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
        if (isEntityInvisible(entity)) {
          continue;
        }

        const health = readEntityHealth(entity);
        if (!health || health.current <= 0 || health.max <= 0) {
          continue;
        }

        const { releasedTargets, removedViewers } = aimTracker.recordAimDetailed(
          player.id,
          entity.id,
          currentTick,
        );
        applyRemovals(removedViewers, releasedTargets);
        billboardController.syncHoverViewer(entity, player, health);
        break;
      }
    }

    const { releasedTargets, expiredViewers } = aimTracker.pruneExpiredDetailed(currentTick);
    applyRemovals(expiredViewers, releasedTargets);
  }

  /**
   * Starts legacy tag cleanup, lifecycle event subscriptions, and 3-tick raycast interval.
   */
  function start() {
    if (started) {
      return;
    }
    started = true;

    sanitizeLoadedDimensions();

    world.afterEvents.entityLoad.subscribe((event) => {
      sanitizeLegacyMobTag(event.entity);
    });

    world.afterEvents.effectAdd.subscribe((event) => {
      const entity = event.entity;
      if (!entity || !entity.isValid || !aimTracker.isTargeted(entity.id)) {
        return;
      }
      if (event.effect?.typeId === "minecraft:invisibility" || isEntityInvisible(entity)) {
        aimTracker.removeTarget(entity.id);
        billboardController.releaseHoverTarget(entity.id);
      }
    });

    world.afterEvents.playerLeave.subscribe((event) => {
      const { releasedTargets, removedViewers } = aimTracker.removeViewerDetailed(event.playerId);
      applyRemovals(removedViewers, releasedTargets);
    });

    world.afterEvents.entityDie.subscribe((event) => {
      const dead = event.deadEntity;
      if (dead?.id) {
        aimTracker.removeTarget(dead.id);
        billboardController.releaseHoverTarget(dead.id);
      }
    });

    world.afterEvents.entityRemove.subscribe((event) => {
      const removedId = event.removedEntityId;
      if (removedId) {
        aimTracker.removeTarget(removedId);
        billboardController.releaseHoverTarget(removedId);
      }
    });

    system.runInterval(() => {
      tickAimScan();
    }, AIM_SCAN_INTERVAL_TICKS);
  }

  return {
    start,
    sanitizeLegacyMobTag,
    sanitizeLoadedDimensions,
    aimTracker,
  };
}
