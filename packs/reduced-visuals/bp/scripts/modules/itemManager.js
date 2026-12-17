// @ts-check
import { attempt, createSliceTimer, distSq, isProtectedItemStack } from "../lib/util.js";

/**
 * @typedef {import("@minecraft/server").Entity} Entity
 * @typedef {import("@minecraft/server").ItemStack} ItemStack
 * @typedef {import("@minecraft/server").Dimension} Dimension
 * @typedef {{ entity: Entity, dim: Dimension, stack: ItemStack, x: number, y: number, z: number }} Drop
 */

const ITEM_ENTITY = "minecraft:item";
const MAX_BUCKET = 64; // bounds the pairwise work done for one cluster of drops

/**
 * Keeps dropped-item entity counts down:
 *   1. merges same-kind stacks lying close together into fuller stacks (nothing is deleted), and
 *   2. optionally removes low-value drops that have sat unattended for a long time
 *      (valuable gear, enchanted/named/lore/unstackable items are always protected).
 *
 * Work runs in a `system.runJob` generator so no single tick does much of it, and every
 * entity access is guarded because entities can vanish (or change) mid-pass.
 *
 * @param {typeof import("@minecraft/server")} mc
 * @param {{ clock?: () => number }} [deps]
 */
export function createItemManager(mc, deps = {}) {
  const { system, world } = mc;
  const clock = deps.clock ?? Date.now;

  /** @type {import("../config.js").ItemConfig | null} */
  let cfg = null;
  let handle = -1;
  /** @type {number | null} */
  let jobId = null;
  let busy = false;
  let pass = 0;
  /** entity id -> tick it was first seen (used for expiry) */
  const firstSeen = new Map();
  const stats = { merged: 0, stacksCreated: 0, expired: 0, lastRunMs: 0 };

  /**
   * Fresh copy of the entity's item stack, or undefined if the entity is gone.
   * @param {Entity} entity
   */
  function readStack(entity) {
    return attempt(() => (entity && entity.isValid ? entity.getComponent(ITEM_ENTITY)?.itemStack : undefined));
  }

  /** @param {Drop[]} group  drops already judged stackable together */
  function mergeGroup(group) {
    // Stacks can change between planning and now (vanilla merging, pickups), so
    // re-read every one and re-check the total before touching anything.
    const fresh = [];
    for (const drop of group) {
      const stack = readStack(drop.entity);
      if (stack) fresh.push({ drop, stack });
    }
    if (fresh.length < 2) return;
    const base = fresh[0].stack;
    let total = 0;
    for (const f of fresh) {
      if (!base.isStackableWith(f.stack)) return;
      total += f.stack.amount;
    }
    if (total > base.maxAmount) return;

    const removed = [];
    for (const f of fresh) {
      // Read live location right before removal so moving water-stream drops never teleport backwards.
      const liveLoc = attempt(() => (f.drop.entity.isValid ? f.drop.entity.location : undefined));
      if (
        attempt(() => {
          if (!f.drop.entity.isValid) return false;
          f.drop.entity.remove();
          return true;
        }, false)
      ) {
        removed.push({ ...f, liveLoc });
      }
    }
    if (removed.length === 0) return;

    // Combine only what was actually removed, so nothing is duplicated or lost.
    const sum = removed.reduce((acc, f) => acc + f.stack.amount, 0);
    const merged = removed[0].stack.clone();
    merged.amount = sum;
    const first = removed[0].drop;
    const spawnLoc = removed[0].liveLoc ?? { x: first.x, y: first.y, z: first.z };
    try {
      first.dim.spawnItem(merged, spawnLoc);
      if (removed.length >= 2) {
        stats.merged += removed.length;
        stats.stacksCreated += 1;
      }
    } catch {
      // Couldn't place the combined stack: put every original back.
      for (const f of removed) {
        const restoreLoc = f.liveLoc ?? { x: f.drop.x, y: f.drop.y, z: f.drop.z };
        attempt(() => f.drop.dim.spawnItem(f.stack, restoreLoc));
      }
    }
  }

  /** @param {Drop[]} bucket  same dimension, same item type, same grid cell */
  function mergeBucket(bucket) {
    const list = bucket.length > MAX_BUCKET ? bucket.slice(0, MAX_BUCKET) : bucket;
    const used = new Set();
    for (let i = 0; i < list.length; i++) {
      if (used.has(i)) continue;
      const base = list[i];
      const members = [i];
      let planned = base.stack.amount;
      for (let j = i + 1; j < list.length; j++) {
        if (used.has(j)) continue;
        const other = list[j];
        if (planned + other.stack.amount > base.stack.maxAmount) continue;
        if (!base.stack.isStackableWith(other.stack)) continue;
        members.push(j);
        planned += other.stack.amount;
      }
      if (members.length < 2) continue;
      for (const m of members) used.add(m);
      mergeGroup(members.map((m) => list[m]));
    }
  }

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

      // 1) Collect unique item entities first without reading stacks or locations, sliced by sliceSize.
      const seen = new Set();
      /** @type {Array<{ id: string, entity: Entity, dim: Dimension }>} */
      const uniqueEntities = [];
      let ops = 0;
      for (const a of anchors) {
        const found = attempt(
          () => a.dim.getEntities({ type: ITEM_ENTITY, location: a.loc, maxDistance: c.scanRadius }),
          [],
        );
        for (const entity of found) {
          if (!entity || !attempt(() => entity.isValid, false)) continue;
          const id = attempt(() => entity.id, "");
          if (!id || seen.has(id)) continue;
          seen.add(id);
          uniqueEntities.push({ id, entity, dim: a.dim });
          if (++ops % c.sliceSize === 0) {
            timer.pause();
            yield;
            timer.resume();
          }
        }
      }

      // Idle early-exit when expiry is off and item count is below merge threshold.
      if (c.expireSeconds <= 0) {
        if (firstSeen.size > 0) firstSeen.clear();
        if (uniqueEntities.length < c.minItems) return;
      }

      /** @type {Drop[]} */
      const drops = [];
      for (const entry of uniqueEntities) {
        const stack = readStack(entry.entity);
        const loc = attempt(() => (entry.entity.isValid ? entry.entity.location : undefined));
        if (stack && loc) {
          if (c.expireSeconds > 0 && !firstSeen.has(entry.id)) {
            firstSeen.set(entry.id, now);
          }
          drops.push({ entity: entry.entity, dim: entry.dim, stack, x: loc.x, y: loc.y, z: loc.z });
        }
        if (++ops % c.sliceSize === 0) {
          timer.pause();
          yield;
          timer.resume();
        }
      }

      if (c.expireSeconds > 0) {
        for (const id of firstSeen.keys()) {
          if (!seen.has(id)) firstSeen.delete(id);
        }
      }

      // 2) Optional expiry of long-unattended low-value drops.
      /** @type {Set<Entity>} */
      const gone = new Set();
      if (c.expireSeconds > 0) {
        const limit = c.expireSeconds * 20;
        const minSq = c.expireMinPlayerDistance * c.expireMinPlayerDistance;
        for (const d of drops) {
          if (!attempt(() => d.entity.isValid, false)) continue;
          if (isProtectedItemStack(d.stack)) continue;
          const id = attempt(() => d.entity.id, "");
          const born = firstSeen.get(id);
          if (born === undefined || now - born < limit) continue;
          const unattended = anchors.every((a) => a.dim.id !== d.dim.id || distSq(a.loc, d) >= minSq);
          if (!unattended) continue;
          if (
            attempt(() => {
              if (!d.entity.isValid) return false;
              d.entity.remove();
              return true;
            }, false)
          ) {
            gone.add(d.entity);
            firstSeen.delete(id);
            stats.expired++;
          }
          if (++ops % c.sliceSize === 0) {
            timer.pause();
            yield;
            timer.resume();
          }
        }
      }

      // 3) Merge nearby same-kind stacks when remaining active drops meet threshold.
      if (drops.length - gone.size >= c.minItems) {
        const cell = c.cellSize;
        // Alternate the grid origin so clusters split by a cell border get merged next pass.
        const offset = (pass++ % 2) * (cell / 2);
        const safeSq = c.playerSafeRadius * c.playerSafeRadius;
        /** @type {Map<string, Drop[]>} */
        const buckets = new Map();
        for (const d of drops) {
          if (++ops % c.sliceSize === 0) {
            timer.pause();
            yield;
            timer.resume();
          }
          if (gone.has(d.entity)) continue;
          if (!attempt(() => d.entity.isValid, false)) continue;
          if (d.stack.amount >= d.stack.maxAmount) continue;
          if (anchors.some((a) => a.dim.id === d.dim.id && distSq(a.loc, d) <= safeSq)) continue;
          const key = [
            d.dim.id,
            d.stack.typeId,
            Math.floor((d.x + offset) / cell),
            Math.floor((d.y + offset) / cell),
            Math.floor((d.z + offset) / cell),
          ].join("|");
          const list = buckets.get(key);
          if (list) list.push(d);
          else buckets.set(key, [d]);
        }
        for (const bucket of buckets.values()) {
          if (bucket.length >= 2) mergeBucket(bucket);
          if (++ops % c.sliceSize === 0) {
            timer.pause();
            yield;
            timer.resume();
          }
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
    firstSeen.clear();
  }

  function start() {
    stop();
    if (cfg && cfg.enabled) handle = system.runInterval(runNow, cfg.intervalTicks);
  }

  return {
    stats,
    /** @param {import("../config.js").ItemConfig} next */
    configure(next) {
      cfg = next;
    },
    start,
    stop,
    runNow,
  };
}
