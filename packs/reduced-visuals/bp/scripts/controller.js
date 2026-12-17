// @ts-check
import {
  ADMIN_TAG,
  AUTO,
  BASE_RTS_PROPERTY,
  DEFAULT_PRESET,
  KEEP_TAG,
  NAMESPACE,
  PRESET_PROPERTY,
  TIERS,
  TIER_ORDER,
  VANILLA_RANDOM_TICK_SPEED,
  hasTier,
} from "./config.js";
import { attempt, isAdminPlayer, shortId } from "./lib/util.js";
import { createControlPanel } from "./modules/controlPanel.js";
import { createEntityGuard } from "./modules/entityGuard.js";
import { createItemManager } from "./modules/itemManager.js";
import { createMonitor } from "./modules/monitor.js";
import { createProjectileCleanup } from "./modules/projectileCleanup.js";

const REPORT_RADIUS = 64;
const TAG = "\u00a7e[RVPerf]\u00a7r";
const MODES = ["auto", ...TIER_ORDER, "off"];

const HELP = [
  `${TAG} Reduced Visuals Performance Commands:`,
  "\u00a7f/scriptevent rvperf:panel\u00a77 \u2014 open the Reduced Visuals control panel (mode controls are operator-only)",
  "\u00a7f/scriptevent rvperf:give_panel\u00a77 \u2014 grant the optional unlocked Control Panel clock (operators only)",
  "\u00a7f/scriptevent rvperf:report\u00a77 \u2014 TPS, nearby entity counts, and cleanup statistics",
  `\u00a7f/scriptevent rvperf:preset <${MODES.join("|")}>\u00a77 \u2014 switch mode (no argument shows the current one)`,
  `\u00a77Tag a mob \u00a7f${KEEP_TAG}\u00a77 to exclude it from the mob guard, or tag a player \u00a7f${ADMIN_TAG}\u00a77 for panel admin access.`,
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
      return streak >= AUTO.calmChecksNeeded
        ? { nextIndex: currentIndex - 1, calmStreak: 0 }
        : { nextIndex: currentIndex, calmStreak: streak };
    }
  }
  return { nextIndex: currentIndex, calmStreak: 0 };
}

/**
 * Wires every module together: tier application, auto-mode, operator-gated control
 * panel, and `/scriptevent` commands.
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

  /**
   * @param {unknown} entity
   * @returns {entity is import("@minecraft/server").Player}
   */
  function isPlayerEntity(entity) {
    return Boolean(
      entity &&
        attempt(() => /** @type {any} */ (entity).isValid, false) &&
        ((typeof mc.Player === "function" && entity instanceof mc.Player) ||
          attempt(() => /** @type {any} */ (entity).typeId === "minecraft:player", false)),
    );
  }

  /**
   * Applies tier randomTickSpeed safely without clobbering or increasing a world's
   * custom baseline across tier transitions or server restarts.
   * @param {number} tierRandomTickSpeed
   */
  function applyRandomTickSpeed(tierRandomTickSpeed) {
    try {
      const savedBase = world.getDynamicProperty(BASE_RTS_PROPERTY);
      const hasSavedBase = typeof savedBase === "number" && Number.isFinite(savedBase);

      if (tierRandomTickSpeed !== VANILLA_RANDOM_TICK_SPEED) {
        let baseRts = hasSavedBase ? savedBase : undefined;
        if (baseRts === undefined) {
          const current = world.gameRules.randomTickSpeed;
          baseRts = typeof current === "number" && Number.isFinite(current) ? current : VANILLA_RANDOM_TICK_SPEED;
          world.setDynamicProperty(BASE_RTS_PROPERTY, baseRts);
        }
        const target = Math.min(baseRts, tierRandomTickSpeed);
        if (world.gameRules.randomTickSpeed !== target) {
          world.gameRules.randomTickSpeed = target;
        }
      } else if (hasSavedBase) {
        if (world.gameRules.randomTickSpeed !== savedBase) {
          world.gameRules.randomTickSpeed = savedBase;
        }
        world.setDynamicProperty(BASE_RTS_PROPERTY, undefined);
      }
    } catch {
      /* ignored */
    }
  }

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
    applyRandomTickSpeed(tier.randomTickSpeed);
  }

  function stopAuto() {
    if (autoHandle !== -1) {
      system.clearRun(autoHandle);
      autoHandle = -1;
    }
  }

  function autoCheck() {
    const players = attempt(() => world.getAllPlayers(), []).filter((p) => attempt(() => p.isValid, false));
    if (players.length === 0) return;

    let worst = 0;
    for (const p of players) {
      const count = monitor.countNearby(p, REPORT_RADIUS);
      if (count > worst) worst = count;
    }
    const { nextIndex, calmStreak } = decideAutoTier(monitor.tps(), worst, autoIndex, autoCalmStreak);
    autoCalmStreak = calmStreak;
    if (nextIndex !== autoIndex) {
      const escalated = nextIndex > autoIndex;
      autoIndex = nextIndex;
      applyTier(TIER_ORDER[autoIndex]);
      if (escalated) {
        monitor.resetSamples();
      }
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
    if (isPlayerEntity(source)) {
      attempt(() => source.sendMessage(text));
      return;
    }
    attempt(() => world.sendMessage(text));
    console.log(text.replace(/\u00a7./g, ""));
  }

  function modeStatusLine() {
    return modeName === "auto"
      ? `\u00a7bauto\u00a7r \u00a77(currently: \u00a7b${activeTier}\u00a77)`
      : `\u00a7b${modeName}\u00a7r`;
  }

  function tpsText() {
    const t = monitor.tps();
    return t
      ? `\u00a7a${t.avg.toFixed(1)}\u00a77 (low \u00a7f${t.min.toFixed(1)}\u00a77 over ${t.seconds}s)`
      : "\u00a77warming up";
  }

  /** @param {import("@minecraft/server").Entity | undefined} source */
  function buildReport(source) {
    const lines = [`${TAG} mode ${modeStatusLine()} | TPS ${tpsText()}`];
    const targets = isPlayerEntity(source)
      ? [source]
      : attempt(() => world.getAllPlayers(), [])
          .filter((p) => attempt(() => p.isValid, false))
          .slice(0, 4);
    for (const player of targets) {
      if (!attempt(() => player.isValid, false)) continue;
      const c = monitor.census(player, REPORT_RADIUS);
      const top = c.top.map(([id, n]) => `${shortId(id)} x${n}`).join(", ") || "none";
      lines.push(
        `\u00a77${player.name} (${REPORT_RADIUS} blocks): \u00a7f${c.total}\u00a77 entities \u2014 items \u00a7f${c.items}\u00a77, xp orbs \u00a7f${c.xp}`,
        `\u00a77  top: \u00a7f${top}`,
      );
    }
    lines.push(
      `\u00a77Since load: merged \u00a7f${items.stats.merged}\u00a77 drops into \u00a7f${items.stats.stacksCreated}\u00a77 stacks, ` +
        `expired \u00a7f${items.stats.expired}\u00a77 items + \u00a7f${projectiles.stats.expired}\u00a77 stuck arrows, trimmed \u00a7f${guard.stats.trimmed}\u00a77 mobs.`,
    );
    return lines.join("\n");
  }

  /** @param {import("@minecraft/server").ScriptEventCommandMessageAfterEvent} ev */
  function handleScriptEvent(ev) {
    const action = String(ev.id ?? "").slice(NAMESPACE.length + 1);
    const arg = String(ev.message ?? "").trim().toLowerCase();
    const source = ev.sourceEntity;

    switch (action) {
      case "panel":
        if (!isPlayerEntity(source)) {
          reply(source, `${TAG} /scriptevent rvperf:panel requires an in-game player.`);
        } else {
          openPanel(source);
        }
        break;
      case "give_panel":
        if (!isPlayerEntity(source)) {
          reply(source, `${TAG} /scriptevent rvperf:give_panel requires an in-game player.`);
        } else if (!isAdminPlayer(source)) {
          reply(source, `${TAG} operator permission (or "${ADMIN_TAG}" tag) is required to receive the Control Panel item.`);
        } else {
          panel.ensureCarrying(source);
          reply(source, `${TAG} Control Panel clock granted.`);
        }
        break;
      case "report":
        reply(source, buildReport(source));
        break;
      case "preset":
        if (arg === "") {
          reply(source, `${TAG} current mode: ${modeStatusLine()}\n\u00a77Options: ${MODES.join(", ")}`);
        } else if (!setMode(arg)) {
          reply(source, `${TAG} unknown mode "${arg}". Options: ${MODES.join(", ")}`);
        } else {
          attempt(() => world.setDynamicProperty(PRESET_PROPERTY, arg));
          reply(source, `${TAG} mode set to ${modeStatusLine()}`);
        }
        break;
      case "help":
        reply(source, HELP);
        break;
      default:
        reply(source, `${TAG} unknown command "${action}". Try \u00a7f/scriptevent rvperf:help`);
    }
  }

  /** @param {import("@minecraft/server").Player} player */
  function openPanel(player) {
    if (!isPlayerEntity(player)) return;
    const admin = isAdminPlayer(player);
    const description =
      modeName === "auto"
        ? `Auto \u2014 currently running \u00a7b${activeTier}\u00a7r`
        : TIERS[activeTier].description;
    void panel.show(
      player,
      { modeName: modeStatusLine(), modeDescription: description, tpsText: tpsText() },
      (actionId) => {
        if (actionId === "report") {
          reply(player, buildReport(player));
        } else if (actionId === "help") {
          reply(player, HELP);
        } else if (actionId.startsWith("mode:")) {
          if (!isAdminPlayer(player)) {
            reply(player, `${TAG} operator permission (or "${ADMIN_TAG}" tag) is required to change modes.`);
            return;
          }
          const name = actionId.slice("mode:".length);
          if (!setMode(name)) return;
          attempt(() => world.setDynamicProperty(PRESET_PROPERTY, name));
          reply(player, `${TAG} mode set to ${modeStatusLine()}`);
        }
      },
      admin,
    );
  }

  function start() {
    const saved = attempt(() => world.getDynamicProperty(PRESET_PROPERTY), undefined);
    modeName = typeof saved === "string" && (saved === "auto" || hasTier(saved)) ? saved : DEFAULT_PRESET;
    if (modeName === "auto") startAuto();
    else applyTier(modeName);

    monitor.start();
    system.afterEvents.scriptEventReceive.subscribe(handleScriptEvent, { namespaces: [NAMESPACE] });
    world.afterEvents.itemUse.subscribe((ev) => {
      if (ev.itemStack && isPlayerEntity(ev.source) && panel.isControlItem(ev.itemStack)) {
        openPanel(ev.source);
      }
    });
  }

  return { start, setMode, handleScriptEvent, buildReport, openPanel };
}
