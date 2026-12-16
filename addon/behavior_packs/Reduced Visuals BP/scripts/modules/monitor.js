// @ts-check
import { attempt } from "../lib/util.js";

const WINDOW = 30; // samples of ~1 s each

/**
 * Read-only diagnostics: a rolling TPS estimate and a per-player entity census.
 * Costs one tiny callback per second.
 *
 * @param {typeof import("@minecraft/server")} mc
 * @param {{ clock?: () => number }} [deps]
 */
export function createMonitor(mc, deps = {}) {
  const { system } = mc;
  const clock = deps.clock ?? Date.now;

  /** @type {number[]} */
  const samples = [];
  let handle = -1;
  let lastTick = 0;
  let lastMs = 0;

  function sample() {
    const tick = system.currentTick;
    const now = clock();
    const dTicks = tick - lastTick;
    const dMs = now - lastMs;
    lastTick = tick;
    lastMs = now;
    if (dTicks <= 0 || dMs <= 0) return;
    samples.push(Math.min(20, (dTicks * 1000) / dMs));
    if (samples.length > WINDOW) samples.shift();
  }

  function stop() {
    if (handle !== -1) {
      system.clearRun(handle);
      handle = -1;
    }
  }

  function start() {
    stop();
    lastTick = system.currentTick;
    lastMs = clock();
    handle = system.runInterval(sample, 20);
  }

  /** @returns {{ avg: number, min: number, seconds: number } | null} */
  function tps() {
    if (samples.length === 0) return null;
    const sum = samples.reduce((a, b) => a + b, 0);
    return { avg: sum / samples.length, min: Math.min(...samples), seconds: samples.length };
  }

  /**
   * Counts entities around a player.
   * @param {import("@minecraft/server").Player} player
   * @param {number} radius
   */
  function census(player, radius) {
    const found = attempt(
      () => player.dimension.getEntities({ location: player.location, maxDistance: radius }),
      [],
    );
    /** @type {Map<string, number>} */
    const counts = new Map();
    let items = 0;
    let xp = 0;
    for (const entity of found) {
      const id = attempt(() => entity.typeId, "unknown");
      counts.set(id, (counts.get(id) ?? 0) + 1);
      if (id === "minecraft:item") items++;
      else if (id === "minecraft:xp_orb") xp++;
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    return { total: found.length, items, xp, top };
  }

  return { start, stop, tps, census };
}
