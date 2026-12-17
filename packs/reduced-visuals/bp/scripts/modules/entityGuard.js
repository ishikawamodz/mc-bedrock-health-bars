// @ts-check
import { KEEP_TAG } from "../config.js";
import { attempt, createSliceTimer, distSq } from "../lib/util.js";

/** Tamable mob types where checking `minecraft:is_tamed` is meaningful. */
const TAMABLE_TYPES = new Set([
  "minecraft:wolf",
  "minecraft:cat",
  "minecraft:parrot",
  "minecraft:horse",
  "minecraft:donkey",
  "minecraft:mule",
  "minecraft:llama",
  "minecraft:trader_llama",
  "minecraft:camel",
  "minecraft:allay",
  "minecraft:axolotl",
  "minecraft:fox",
]);

/**
 * Mobs a player has clearly invested in (and HeartBar helper entities) are never removed.
 * Skips irrelevant saddle/tame component reads on untamable passive/fish mobs.
 * @param {import("@minecraft/server").Entity} entity
 */
function isProtected(entity) {
  if (!entity || !entity.isValid) return true;
  const typeId = entity.typeId;
  if (typeof typeId === "string" && typeId.startsWith("ishihb:")) return true;
  if (entity.nameTag) return true;
  if (entity.getTags().length > 0) return true;
  if (entity.getComponent("minecraft:leashable")?.isLeashed) return true;
  if (TAMABLE_TYPES.has(typeId) && entity.getComponent("minecraft:is_tamed")) return true;
  if (typeId === "minecraft:pig" && entity.getComponent("minecraft:is_saddled")) return true;
  return false;
}

/**
 * Keeps passive-mob and fish populations near each player under a per-type cap by
 * removing the surplus (farthest from the player first). Named, tagged, leashed,
 * tamed, saddled, and `ishihb:*` helper entities are never touched, and anything
 * tagged `rvperf_keep` is ignored entirely.
 *
 * @param {typeof import("@minecraft/server")} mc
 * @param {{ clock?: () => number }} [deps]
 */
export function createEntityGuard(mc, deps = {}) {
  const { system, world } = mc;
  const clock = deps.clock ?? Date.now;

  /** @type {import("../config.js").GuardConfig | null} */
  let cfg = null;
  let handle = -1;
  /** @type {number | null} */
  let jobId = null;
  let busy = false;
  const stats = { trimmed: 0, lastRunMs: 0 };

  /**
   * Yields every `sliceSize` entity checks/removals while pausing/resuming the slice timer.
   * @param {import("@minecraft/server").Dimension} dim
   * @param {import("../lib/util.js").Vec3} origin
   * @param {string} typeId
   * @param {number} cap
   * @param {number} radius
   * @param {number} sliceSize
   * @param {{ count: number }} ops
   * @param {ReturnType<typeof createSliceTimer>} timer
   * @returns {Generator<void, number, void>} how many were removed
   */
  function* trimType(dim, origin, typeId, cap, radius, sliceSize, ops, timer) {
    const list = attempt(
      () => dim.getEntities({ type: typeId, location: origin, maxDistance: radius, excludeTags: [KEEP_TAG] }),
      [],
    );
    const excess = list.length - cap;
    if (excess <= 0) return 0;

    const removable = [];
    for (const entity of list) {
      if (entity && attempt(() => entity.isValid, false)) {
        const loc = attempt(() => entity.location);
        if (loc && !attempt(() => isProtected(entity), true)) {
          removable.push({ entity, d: distSq(loc, origin) });
        }
      }
      if (++ops.count % sliceSize === 0) {
        timer.pause();
        yield;
        timer.resume();
      }
    }
    removable.sort((a, b) => b.d - a.d);

    let removed = 0;
    for (const r of removable) {
      if (removed >= excess) break;
      if (
        attempt(() => {
          if (!r.entity.isValid) return false;
          r.entity.remove();
          return true;
        }, false)
      ) {
        removed++;
      }
      if (++ops.count % sliceSize === 0) {
        timer.pause();
        yield;
        timer.resume();
      }
    }
    stats.trimmed += removed;
    return removed;
  }

  /** @returns {Generator<void, void, void>} */
  function* job() {
    const c = cfg;
    if (!c || !c.enabled) return;
    const timer = createSliceTimer(clock);
    busy = true;
    try {
      const ops = { count: 0 };
      for (const player of attempt(() => world.getAllPlayers(), [])) {
        if (!player || !attempt(() => player.isValid, false)) continue;
        const dim = attempt(() => player.dimension);
        const origin = attempt(() => player.location);
        if (!dim || !origin) continue;
        let trimmedHere = 0;
        for (const [typeId, cap] of Object.entries(c.caps)) {
          trimmedHere += yield* trimType(dim, origin, typeId, cap, c.radius, c.sliceSize, ops, timer);
          if (++ops.count % c.sliceSize === 0) {
            timer.pause();
            yield;
            timer.resume();
          }
        }
        if (trimmedHere > 0 && c.notify && attempt(() => player.isValid, false)) {
          attempt(() => player.sendMessage(`§7[RVPerf] trimmed ${trimmedHere} crowded mobs nearby`));
        }
      }
    } finally {
      busy = false;
      jobId = null;
      stats.lastRunMs = Math.round(timer.stop());
    }
  }

  function runNow() {
    if (!cfg || !cfg.enabled || busy) return;
    jobId = system.runJob(job());
  }

  function stop() {
    if (handle !== -1) {
      system.clearRun(handle);
      handle = -1;
    }
    if (jobId !== null) {
      attempt(() => system.clearJob(jobId));
      jobId = null;
    }
    busy = false;
  }

  function start() {
    stop();
    if (cfg && cfg.enabled) handle = system.runInterval(runNow, cfg.intervalTicks);
  }

  return {
    stats,
    /** @param {import("../config.js").GuardConfig} next */
    configure(next) {
      cfg = next;
    },
    start,
    stop,
    runNow,
  };
}
