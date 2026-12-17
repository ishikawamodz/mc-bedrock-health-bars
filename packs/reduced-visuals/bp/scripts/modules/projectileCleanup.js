// @ts-check
import { attempt, createSliceTimer, distSq } from "../lib/util.js";

/** Stuck projectile types eligible for cleanup (never includes player tridents). */
export const PROJECTILE_TYPES = ["minecraft:arrow"];

/**
 * Removes arrows that have been stuck (near-zero velocity, so nothing still
 * flying is ever touched) and unattended for a long time. Vanilla already despawns
 * loose arrows eventually; this only shortens that for large, unattended piles
 * (dispenser clocks, skeleton farms).
 *
 * Same age-tracking + unattended-distance shape as the item manager's expiry pass.
 *
 * @param {typeof import("@minecraft/server")} mc
 * @param {{ clock?: () => number }} [deps]
 */
export function createProjectileCleanup(mc, deps = {}) {
  const { system, world } = mc;
  const clock = deps.clock ?? Date.now;

  /** @type {import("../config.js").ProjectileConfig | null} */
  let cfg = null;
  let handle = -1;
  /** @type {number | null} */
  let jobId = null;
  let busy = false;
  /** entity id -> tick it was first seen stuck */
  const stuckSince = new Map();
  const stats = { expired: 0, lastRunMs: 0 };

  /** @returns {Generator<void, void, void>} */
  function* job() {
    const c = cfg;
    if (!c || !c.enabled) return;
    const timer = createSliceTimer(clock);
    busy = true;
    try {
      const players = attempt(() => world.getAllPlayers(), []);
      if (players.length === 0) return;
      const now = system.currentTick;
      const anchors = [];
      for (const p of players) {
        if (!p || !attempt(() => p.isValid, false)) continue;
        const dim = attempt(() => p.dimension);
        const loc = attempt(() => p.location);
        if (dim && loc) anchors.push({ dim, loc });
      }
      if (anchors.length === 0) return;

      /** All arrow IDs visited this pass so overlapping players never double-check moving arrows. */
      const seen = new Set();
      const seenStuck = new Set();
      const limit = c.expireSeconds * 20;
      const minSq = c.expireMinPlayerDistance * c.expireMinPlayerDistance;
      let ops = 0;

      for (const a of anchors) {
        for (const type of PROJECTILE_TYPES) {
          const found = attempt(
            () => a.dim.getEntities({ type, location: a.loc, maxDistance: c.scanRadius }),
            [],
          );
          for (const entity of found) {
            if (!entity || !attempt(() => entity.isValid, false)) continue;
            const id = attempt(() => entity.id, "");
            if (!id || seen.has(id)) {
              if (++ops % c.sliceSize === 0) {
                timer.pause();
                yield;
                timer.resume();
              }
              continue;
            }
            seen.add(id);

            const velocity = attempt(() => (entity.isValid ? entity.getVelocity() : undefined));
            const loc = attempt(() => (entity.isValid ? entity.location : undefined));
            const speedSq = velocity ? velocity.x * velocity.x + velocity.y * velocity.y + velocity.z * velocity.z : null;
            const stopped = speedSq !== null && speedSq <= c.stuckSpeedThreshold * c.stuckSpeedThreshold;

            if (!stopped || !loc) {
              stuckSince.delete(id); // moving again (or unreadable) - forget any prior stuck timer
            } else {
              seenStuck.add(id);
              const since = stuckSince.get(id) ?? (stuckSince.set(id, now), now);
              if (now - since >= limit) {
                const unattended = anchors.every((anc) => anc.dim.id !== a.dim.id || distSq(anc.loc, loc) >= minSq);
                if (
                  unattended &&
                  attempt(() => {
                    if (!entity.isValid) return false;
                    entity.remove();
                    return true;
                  }, false)
                ) {
                  stuckSince.delete(id);
                  stats.expired++;
                }
              }
            }
            if (++ops % c.sliceSize === 0) {
              timer.pause();
              yield;
              timer.resume();
            }
          }
        }
      }
      for (const id of stuckSince.keys()) {
        if (!seenStuck.has(id)) stuckSince.delete(id);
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
    stuckSince.clear();
  }

  function start() {
    stop();
    if (cfg && cfg.enabled) handle = system.runInterval(runNow, cfg.intervalTicks);
  }

  return {
    stats,
    /** @param {import("../config.js").ProjectileConfig} next */
    configure(next) {
      cfg = next;
    },
    start,
    stop,
    runNow,
  };
}
