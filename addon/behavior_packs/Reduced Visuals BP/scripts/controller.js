// @ts-check
import { AUTO, DEFAULT_PRESET, NAMESPACE, PRESET_PROPERTY, TIERS, TIER_ORDER, VANILLA_RANDOM_TICK_SPEED, hasTier } from "./config.js";
import { shortId } from "./lib/util.js";
import { createControlPanel } from "./modules/controlPanel.js";
import { createEntityGuard } from "./modules/entityGuard.js";
import { createItemManager } from "./modules/itemManager.js";
import { createMonitor } from "./modules/monitor.js";
import { createProjectileCleanup } from "./modules/projectileCleanup.js";

const REPORT_RADIUS = 64;
const TAG = "§e[RVPerf]§r";
const MODES = ["auto", ...TIER_ORDER, "off"];

const HELP = [
  `${TAG} Right-click/use the "Reduced Visuals" clock in your inventory to open the panel.`,
  "§7Operators can also use:",
  "§f/scriptevent rvperf:report§7 — TPS, nearby entity counts, what the pack has done",
  `§f/scriptevent rvperf:preset <${MODES.join("|")}>§7 — switch mode (no argument shows the current one)`,
  "§7Tag a mob §frvperf_keep§7 to exclude it from the mob guard entirely.",
].join("\n");

/**
 * Pure auto-mode decision: given current conditions and how long things have been
 * calm, returns the tier index to run next. Escalates immediately (one tier); only
 * de-escalates after `AUTO.calmChecksNeeded` consecutive calm checks, so one good
 * reading doesn't undo a real crowding problem.
 *
 * @param {{ avg: number, min: number } | null} tps
 * @param {number} worstCensus
 * @param {number} currentIndex   index into TIER_ORDER
 * @param {number} calmStreak
 * @returns {{ nextIndex: number, calmStreak: number }}
 */
export function decideAutoTier(tps, worstCensus, currentIndex, calmStreak) {
  if (!tps) return { nextIndex: currentIndex, calmStreak: 0 };

  if (currentIndex < TIER_ORDER.length - 1) {
    const step = AUTO.steps[currentIndex];
    if (tps.min < step.escalateTpsMin || worstCensus > step.escalateCensus) {
      return { nextIndex: currentIndex + 1, calmStreak: 0 };
    }
  }
  if (currentIndex > 0) {
    const step = AUTO.steps[currentIndex - 1];
    if (tps.avg >= step.calmTpsAvg && worstCensus <= step.calmCensus) {
      const streak = calmStreak + 1;
      return streak >= AUTO.calmChecksNeeded ? { nextIndex: currentIndex - 1, calmStreak: 0 } : { nextIndex: currentIndex, calmStreak: streak };
    }
  }
  return { nextIndex: currentIndex, calmStreak: 0 };
}

/**
 * Wires every module together: tier application, auto-mode, the no-cheats control
 * panel, and the operator /scriptevent commands.
 *
 * @param {typeof import("@minecraft/server")} mc
 * @param {typeof import("@minecraft/server-ui")} ui
 * @param {{ clock?: () => number }} [deps]
 */
export function createController(mc, ui, deps = {}) {
  const { system, world } = mc;
  const monitor = createMonitor(mc, deps);
  const items = createItemManager(mc, deps);
  const guard = createEntityGuard(mc, deps);
  const projectiles = createProjectileCleanup(mc, deps);
  const panel = createControlPanel(mc, ui);

  let modeName = DEFAULT_PRESET; // what's persisted/reported: "auto" or a concrete tier name
  let activeTier = "lite"; // the tier actually running right now
  let autoHandle = -1;
  let autoIndex = TIER_ORDER.indexOf("lite");
  let autoCalmStreak = 0;

  /** @param {string} tierName */
  function applyTier(tierName) {
    const tier = TIERS[tierName];
    activeTier = tierName;
    items.stop();
    guard.stop();
    projectiles.stop();
    items.configure(tier.items);
    guard.configure(tier.guard);
    projectiles.configure(tier.projectiles);
    items.start();
    guard.start();
    projectiles.start();
    // Gamerule writes can't realistically fail, but a tier switch should never crash over one.
    try {
      world.gameRules.randomTickSpeed = tier.randomTickSpeed;
    } catch {
      /* ignored */
    }
  }

  function stopAuto() {
    if (autoHandle !== -1) {
      system.clearRun(autoHandle);
      autoHandle = -1;
    }
  }

  function autoCheck() {
    const worst = Math.max(0, ...world.getAllPlayers().map((p) => monitor.census(p, REPORT_RADIUS).total));
    const { nextIndex, calmStreak } = decideAutoTier(monitor.tps(), worst, autoIndex, autoCalmStreak);
    autoCalmStreak = calmStreak;
    if (nextIndex !== autoIndex) {
      autoIndex = nextIndex;
      applyTier(TIER_ORDER[autoIndex]);
    }
  }

  function startAuto() {
    stopAuto();
    autoIndex = TIER_ORDER.indexOf("lite");
    autoCalmStreak = 0;
    applyTier("lite");
    autoHandle = system.runInterval(autoCheck, AUTO.checkIntervalTicks);
  }

  /**
   * @param {string} name  "auto", or one of TIER_ORDER, or "off"
   * @returns {boolean} false if `name` isn't a real mode
   */
  function setMode(name) {
    if (name !== "auto" && !hasTier(name)) return false;
    modeName = name;
    stopAuto();
    if (name === "auto") startAuto();
    else applyTier(name);
    return true;
  }

  /**
   * Replies to whoever asked; console/command-block callers get a broadcast.
   * @param {import("@minecraft/server").Entity | undefined} source
   * @param {string} text
   */
  function reply(source, text) {
    if (source instanceof mc.Player) {
      source.sendMessage(text);
      return;
    }
    world.sendMessage(text);
    console.log(text.replace(/§./g, ""));
  }

  function modeStatusLine() {
    return modeName === "auto" ? `§bauto§r §7(currently: §b${activeTier}§7)` : `§b${modeName}§r`;
  }

  function tpsText() {
    const t = monitor.tps();
    return t ? `§a${t.avg.toFixed(1)}§7 (low §f${t.min.toFixed(1)}§7 over ${t.seconds}s)` : "§7warming up";
  }

  /** @param {import("@minecraft/server").Entity | undefined} source */
  function buildReport(source) {
    const lines = [`${TAG} mode ${modeStatusLine()} | TPS ${tpsText()}`];
    const targets = source instanceof mc.Player ? [source] : world.getAllPlayers().slice(0, 4);
    for (const player of targets) {
      const c = monitor.census(player, REPORT_RADIUS);
      const top = c.top.map(([id, n]) => `${shortId(id)} x${n}`).join(", ") || "none";
      lines.push(
        `§7${player.name} (${REPORT_RADIUS} blocks): §f${c.total}§7 entities — items §f${c.items}§7, xp orbs §f${c.xp}`,
        `§7  top: §f${top}`,
      );
    }
    lines.push(
      `§7Since load: merged §f${items.stats.merged}§7 drops into §f${items.stats.stacksCreated}§7 stacks, ` +
        `expired §f${items.stats.expired}§7 items + §f${projectiles.stats.expired}§7 stuck arrows, trimmed §f${guard.stats.trimmed}§7 mobs.`,
    );
    return lines.join("\n");
  }

  /** @param {import("@minecraft/server").ScriptEventCommandMessageAfterEvent} ev */
  function handleScriptEvent(ev) {
    const action = ev.id.slice(NAMESPACE.length + 1);
    const arg = ev.message.trim().toLowerCase();
    const source = ev.sourceEntity;

    switch (action) {
      case "report":
        reply(source, buildReport(source));
        break;
      case "preset":
        if (arg === "") {
          reply(source, `${TAG} current mode: ${modeStatusLine()}\n§7Options: ${MODES.join(", ")}`);
        } else if (!setMode(arg)) {
          reply(source, `${TAG} unknown mode "${arg}". Options: ${MODES.join(", ")}`);
        } else {
          world.setDynamicProperty(PRESET_PROPERTY, arg);
          reply(source, `${TAG} mode set to ${modeStatusLine()}`);
        }
        break;
      case "help":
        reply(source, HELP);
        break;
      default:
        reply(source, `${TAG} unknown command "${action}". Try §f/scriptevent rvperf:help`);
    }
  }

  /** @param {import("@minecraft/server").Player} player */
  function openPanel(player) {
    const description = modeName === "auto" ? `Auto — currently running §b${activeTier}§r` : TIERS[activeTier].description;
    panel.show(player, { modeName: modeStatusLine(), modeDescription: description, tpsText: tpsText() }, (actionId) => {
      if (actionId === "report") {
        reply(player, buildReport(player));
      } else if (actionId === "help") {
        reply(player, HELP);
      } else if (actionId.startsWith("mode:")) {
        const name = actionId.slice("mode:".length);
        setMode(name);
        world.setDynamicProperty(PRESET_PROPERTY, name);
        reply(player, `${TAG} mode set to ${modeStatusLine()}`);
      }
    });
  }

  function start() {
    const saved = world.getDynamicProperty(PRESET_PROPERTY);
    modeName = typeof saved === "string" && (saved === "auto" || hasTier(saved)) ? saved : DEFAULT_PRESET;
    if (modeName === "auto") startAuto();
    else applyTier(modeName);

    monitor.start();
    system.afterEvents.scriptEventReceive.subscribe(handleScriptEvent, { namespaces: [NAMESPACE] });
    world.afterEvents.playerSpawn.subscribe((ev) => {
      if (ev.initialSpawn) panel.ensureCarrying(ev.player);
    });
    world.afterEvents.itemUse.subscribe((ev) => {
      if (panel.isControlItem(ev.itemStack)) openPanel(ev.source);
    });
  }

  return { start, setMode, handleScriptEvent, buildReport, openPanel };
}
