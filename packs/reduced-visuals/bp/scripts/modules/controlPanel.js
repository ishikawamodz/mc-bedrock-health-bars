// @ts-check
import { CONTROL_ITEM_LORE, CONTROL_ITEM_NAME, CONTROL_ITEM_TYPE } from "../config.js";
import { attempt } from "../lib/util.js";

const MAX_BUSY_RETRIES = 12;
const BUSY_RETRY_DELAY_TICKS = 5;

/**
 * A control surface opened via `/scriptevent rvperf:panel` or the optional Control Panel
 * clock granted via `/scriptevent rvperf:give_panel`. Uses only stable `@minecraft/server`
 * and `@minecraft/server-ui` APIs.
 *
 * @param {typeof import("@minecraft/server")} mc
 * @param {typeof import("@minecraft/server-ui")} ui
 */
export function createControlPanel(mc, ui) {
  /** Tracks players with an in-flight panel / UserBusy retry loop to prevent concurrent duplicates. */
  /** @type {Set<string>} */
  const activePanels = new Set();

  /** @param {import("@minecraft/server").ItemStack} stack */
  function isControlItem(stack) {
    return Boolean(
      stack &&
        stack.typeId === CONTROL_ITEM_TYPE &&
        stack.nameTag === CONTROL_ITEM_NAME &&
        getLore(stack).includes(CONTROL_ITEM_LORE),
    );
  }

  /** @param {import("@minecraft/server").ItemStack} stack */
  function getLore(stack) {
    return attempt(() => stack.getLore(), /** @type {string[]} */ ([]));
  }

  function makeControlItem() {
    const stack = new mc.ItemStack(CONTROL_ITEM_TYPE, 1);
    stack.nameTag = CONTROL_ITEM_NAME;
    stack.setLore([CONTROL_ITEM_LORE, "§7Right-click/use to open"]);
    return stack;
  }

  /**
   * Gives the optional control clock once if the player doesn't already carry one.
   * The clock is unlocked so players can freely store it in chests.
   * @param {import("@minecraft/server").Player} player
   */
  function ensureCarrying(player) {
    if (!player || !attempt(() => player.isValid, false)) return;
    const inventory = attempt(() => player.getComponent("minecraft:inventory")?.container);
    if (!inventory) return;
    for (let i = 0; i < inventory.size; i++) {
      const slot = attempt(() => inventory.getItem(i));
      if (slot && isControlItem(slot)) return;
    }
    const leftover = attempt(() => inventory.addItem(makeControlItem()));
    if (leftover) attempt(() => player.dimension.spawnItem(leftover, player.location));
  }

  /**
   * @typedef {Object} PanelAction
   * @property {string} label
   * @property {string} id
   */

  /**
   * Pure: builds the button list and body text from current status. Everyone sees
   * Full Report and Help; only operators/admins (`isAdmin === true`) see the 5 mode buttons.
   * @param {{ modeName: string, modeDescription: string, tpsText: string }} status
   * @param {boolean} [isAdmin=false]
   * @returns {{ body: string, actions: PanelAction[] }}
   */
  function buildMenu(status, isAdmin = false) {
    const body = `§7Mode: ${status.modeName}§r\n§7${status.modeDescription}\n§7TPS: ${status.tpsText}`;
    /** @type {PanelAction[]} */
    const actions = [{ id: "report", label: "Full Report" }];
    if (isAdmin === true) {
      actions.push(
        { id: "mode:auto", label: "Mode: Auto (recommended)" },
        { id: "mode:lite", label: "Mode: Lite" },
        { id: "mode:balanced", label: "Mode: Balanced" },
        { id: "mode:aggressive", label: "Mode: Aggressive" },
        { id: "mode:off", label: "Mode: Off" },
      );
    }
    actions.push({ id: "help", label: "Help" });
    return { body, actions };
  }

  /**
   * @param {number} ticks
   * @returns {Promise<void>}
   */
  function waitTicks(ticks) {
    return new Promise((resolve) => {
      mc.system.runTimeout(() => resolve(), ticks);
    });
  }

  /**
   * Shows the ActionFormData control menu, retrying up to 12 times (5 ticks apart) when
   * Bedrock returns `UserBusy` (e.g. while the chat window is closing after `/scriptevent`).
   * Deduplicates concurrent calls per player via `activePanels`.
   *
   * @param {import("@minecraft/server").Player} player
   * @param {{ modeName: string, modeDescription: string, tpsText: string }} status
   * @param {(actionId: string) => void} onAction
   * @param {boolean} [isAdmin=false]
   */
  async function show(player, status, onAction, isAdmin = false) {
    if (!player || !attempt(() => player.isValid, false)) return;
    const playerId = attempt(() => player.id, "");
    if (playerId && activePanels.has(playerId)) return;
    if (playerId) activePanels.add(playerId);

    try {
      const { body, actions } = buildMenu(status, isAdmin);
      const form = new ui.ActionFormData().title("Reduced Visuals").body(body);
      for (const a of actions) form.button(a.label);

      for (let attemptIndex = 0; attemptIndex <= MAX_BUSY_RETRIES; attemptIndex++) {
        if (!attempt(() => player.isValid, false)) return;
        let response;
        try {
          response = await form.show(player);
        } catch {
          return;
        }
        if (!response) return;
        if (response.canceled) {
          const reason = String(response.cancelationReason ?? "").toLowerCase();
          if (reason === "userbusy" && attemptIndex < MAX_BUSY_RETRIES && attempt(() => player.isValid, false)) {
            try {
              await waitTicks(BUSY_RETRY_DELAY_TICKS);
            } catch {
              return;
            }
            continue;
          }
          return;
        }
        if (response.selection === undefined) return;
        const chosen = actions[response.selection];
        if (chosen) {
          attempt(() => onAction(chosen.id));
        }
        return;
      }
    } finally {
      if (playerId) activePanels.delete(playerId);
    }
  }

  return { isControlItem, makeControlItem, ensureCarrying, buildMenu, show };
}
