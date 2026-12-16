// @ts-check
import { attempt, isExcludedFromCensus } from "../lib/util.js";

const WINDOW = 15; // samples of ~1 s each, matching the 15 s autoCheck cadence
const MAX_SAMPLE_DELTA_MS = 5000; // ignore pause/backgrounding wall-clock jumps
const CENSUS_EXCLUDE_TYPES = ["minecraft:player", "ishihb:health_billboard"];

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
    if (dTicks <= 0 || dMs <= 0 || dMs > MAX_SAMPLE_DELTA_MS) return;
    samples.push(Math.min(20, (dTicks * 1000) / dMs));
    if (samples.length > WINDOW) samples.shift();
  }

  function resetSamples() {
    samples.length = 0;
    lastTick = system.currentTick;
    lastMs = clock();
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
   * Queries nearby entities using C++-side excludeTypes with a safe fallback.
   * @param {import("@minecraft/server").Player} player
   * @param {number} radius
   */
  function queryNearbyEntities(player, radius) {
    try {
      return player.dimension.getEntities({
        location: player.location,
        maxDistance: radius,
        excludeTypes: CENSUS_EXCLUDE_TYPES,
      });
    } catch {
      return attempt(
        () => player.dimension.getEntities({ location: player.location, maxDistance: radius }),
        [],
      );
    }
  }

  /**
   * Counts entities around a player, excluding players and HeartBar helper billboards.
   * @param {import("@minecraft/server").Player} player
   * @param {number} radius
   */
  function census(player, radius) {
    if (!player || !attempt(() => player.isValid, false)) {
      return { total: 0, items: 0, xp: 0, top: /** @type {[string, number][]} */ ([]) };
    }
    const found = queryNearbyEntities(player, radius);
    /** @type {Map<string, number>} */
    const counts = new Map();
    let total = 0;
    let items = 0;
    let xp = 0;
    for (const entity of found) {
      if (!entity || !attempt(() => entity.isValid, false)) continue;
      const id = attempt(() => entity.typeId, "");
      if (!id || isExcludedFromCensus(id)) continue;
      total++;
      counts.set(id, (counts.get(id) ?? 0) + 1);
      if (id === "minecraft:item") items++;
      else if (id === "minecraft:xp_orb") xp++;
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    return { total, items, xp, top };
  }

  /**
   * Lightweight count of non-excluded entities around a player (zero Map/sort overhead).
   * @param {import("@minecraft/server").Player} player
   * @param {number} radius
   * @returns {number}
   */
  function countNearby(player, radius) {
    if (!player || !attempt(() => player.isValid, false)) return 0;
    const found = queryNearbyEntities(player, radius);
    let total = 0;
    for (const entity of found) {
      if (!entity || !attempt(() => entity.isValid, false)) continue;
      const id = attempt(() => entity.typeId, "");
      if (!id || isExcludedFromCensus(id)) continue;
      total++;
    }
    return total;
  }

  return { start, stop, tps, resetSamples, census, countNearby };
}
