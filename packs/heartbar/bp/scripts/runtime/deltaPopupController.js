import { MolangVariableMap, system, world } from "@minecraft/server";
import {
  DELTA_PARTICLE_ID,
  MAX_POPUPS_PER_TICK,
  buildDeltaPopupChars,
  computeHealthDelta,
  computePopupMotion,
  computePopupOrigin,
  shouldEmitDeltaPopup,
} from "../core/deltaPopupLogic.js";
import { isEntityInvisible, isPlayerSpectator } from "./healthReader.js";

/**
 * Computes squared distance from an entity location to the nearest valid player
 * in the same dimension.
 *
 * @param {{ x: number, y: number, z: number }} entityLoc
 * @param {string} dimId
 * @returns {number}
 */
function getNearestPlayerDistSq(entityLoc, dimId) {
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
      if (player.dimension.id !== dimId) {
        continue;
      }
      const pLoc = player.location;
      const dx = entityLoc.x - pLoc.x;
      const dy = entityLoc.y - pLoc.y;
      const dz = entityLoc.z - pLoc.z;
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
 * Creates the zero-entity `-health` / `+health` floating particle popup controller.
 * Respects player crouch, invisibility, spectator mode, excluded entities, 32-block range,
 * and a per-tick global rate cap of 12 popups.
 */
export function createDeltaPopupController() {
  let started = false;
  let lastPopupTick = -1;
  let popupsThisTick = 0;

  function start() {
    if (started) {
      return;
    }
    started = true;

    world.afterEvents.entityHealthChanged.subscribe((event) => {
      const delta = computeHealthDelta(event.oldValue, event.newValue);
      if (!delta) {
        return;
      }

      const entity = event.entity;
      if (!entity || !entity.isValid) {
        return;
      }

      const typeId = entity.typeId;
      const isPlayer = typeId === "minecraft:player";

      let isSneaking = false;
      if (isPlayer) {
        try {
          isSneaking = Boolean(entity.isSneaking);
        } catch {
          return;
        }
      }

      const isInvisible = isEntityInvisible(entity);
      const isSpectator = isPlayer ? isPlayerSpectator(entity) : false;

      let location;
      let dimension;
      let dimId;
      try {
        location = entity.location;
        dimension = entity.dimension;
        dimId = dimension.id;
      } catch {
        return;
      }

      if (
        !location ||
        !Number.isFinite(location.x) ||
        !Number.isFinite(location.y) ||
        !Number.isFinite(location.z)
      ) {
        return;
      }

      const nearestPlayerDistSq = getNearestPlayerDistSq(location, dimId);
      if (
        !shouldEmitDeltaPopup({
          typeId,
          isSneaking,
          isInvisible,
          isSpectator,
          nearestPlayerDistSq,
        })
      ) {
        return;
      }

      const currentTick = system.currentTick;
      if (currentTick !== lastPopupTick) {
        lastPopupTick = currentTick;
        popupsThisTick = 0;
      }
      if (popupsThisTick >= MAX_POPUPS_PER_TICK) {
        return;
      }

      const slots = buildDeltaPopupChars(delta.kind, delta.amount);
      if (slots.length === 0) {
        return;
      }

      let headLocation;
      try {
        headLocation = entity.getHeadLocation();
      } catch {
        headLocation = undefined;
      }

      let maxY = Number.POSITIVE_INFINITY;
      try {
        const dimMax = dimension?.heightRange?.max;
        if (Number.isFinite(dimMax)) {
          maxY = dimMax;
        }
      } catch {
        maxY = Number.POSITIVE_INFINITY;
      }

      popupsThisTick += 1;

      const motion = computePopupMotion(delta.kind, Math.random(), isPlayer);
      const origin = computePopupOrigin({
        location,
        headLocation,
        ox: motion.ox,
        oz: motion.oz,
        isPlayer,
        maxY,
      });

      for (const slot of slots) {
        try {
          const vars = new MolangVariableMap();
          vars.setFloat("variable.ishihb_u", slot.u);
          vars.setFloat("variable.ishihb_v", slot.v);
          vars.setFloat("variable.ishihb_vx", motion.vx);
          vars.setFloat("variable.ishihb_vy", motion.vy);
          vars.setFloat("variable.ishihb_vz", motion.vz);
          vars.setFloat("variable.ishihb_ay", motion.ay);
          dimension.spawnParticle(DELTA_PARTICLE_ID, origin, vars);
        } catch {
          // Ignore if chunk unloaded or particle spawn fails mid-tick
        }
      }
    });
  }

  return {
    start,
  };
}
