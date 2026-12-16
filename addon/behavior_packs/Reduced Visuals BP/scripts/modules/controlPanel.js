// @ts-check
import { CONTROL_ITEM_LORE, CONTROL_ITEM_NAME, CONTROL_ITEM_TYPE } from "../config.js";
import { attempt } from "../lib/util.js";

/**
 * A cheats-free control surface: one item, auto-given on first join, that opens a
 * button menu on use. No /scriptevent, no chat parsing, no experimental toggles -
 * `minecraft:clock` and `@minecraft/server-ui` are both stable APIs.
 *
 * @param {typeof import("@minecraft/server")} mc
 * @param {typeof import("@minecraft/server-ui")} ui
 */
export function createControlPanel(mc, ui) {
  /** @param {import("@minecraft/server").ItemStack} stack */
  function isControlItem(stack) {
    return stack.typeId === CONTROL_ITEM_TYPE && stack.nameTag === CONTROL_ITEM_NAME && getLore(stack).includes(CONTROL_ITEM_LORE);
  }

  /** @param {import("@minecraft/server").ItemStack} stack */
  function getLore(stack) {
    return attempt(() => stack.getLore(), /** @type {string[]} */ ([]));
  }

  function makeControlItem() {
    const stack = new mc.ItemStack(CONTROL_ITEM_TYPE, 1);
    stack.nameTag = CONTROL_ITEM_NAME;
    stack.setLore([CONTROL_ITEM_LORE, "§7Right-click/use to open"]);
    attempt(() => stack.lockMode = mc.ItemLockMode.inventory);
    return stack;
  }

  /**
   * Gives the control item once per player who doesn't already carry one. Safe to call
   * on every join: an existing copy (kept from a previous session) means no-op.
   * @param {import("@minecraft/server").Player} player
   */
  function ensureCarrying(player) {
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
   * Pure: builds the button list and body text from current status. Kept separate from
   * `.show()` so the menu's content can be tested without a real form.
   * @param {{ modeName: string, modeDescription: string, tpsText: string }} status
   * @returns {{ body: string, actions: PanelAction[] }}
   */
  function buildMenu(status) {
    const body = `§7Mode: §b${status.modeName}§r\n§7${status.modeDescription}\n§7TPS: ${status.tpsText}`;
    const actions = [
      { id: "report", label: "Full Report" },
      { id: "mode:auto", label: "Mode: Auto (recommended)" },
      { id: "mode:lite", label: "Mode: Lite" },
      { id: "mode:balanced", label: "Mode: Balanced" },
      { id: "mode:aggressive", label: "Mode: Aggressive" },
      { id: "mode:off", label: "Mode: Off" },
      { id: "help", label: "Help" },
    ];
    return { body, actions };
  }

  /**
   * @param {import("@minecraft/server").Player} player
   * @param {{ modeName: string, modeDescription: string, tpsText: string }} status
   * @param {(actionId: string) => void} onAction
   */
  async function show(player, status, onAction) {
    const { body, actions } = buildMenu(status);
    const form = new ui.ActionFormData().title("Reduced Visuals").body(body);
    for (const a of actions) form.button(a.label);
    const response = await form.show(player);
    if (response.canceled || response.selection === undefined) return;
    const chosen = actions[response.selection];
    if (chosen) onAction(chosen.id);
  }

  return { isControlItem, ensureCarrying, buildMenu, show };
}
