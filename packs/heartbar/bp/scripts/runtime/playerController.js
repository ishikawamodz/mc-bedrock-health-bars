import { system, world } from "@minecraft/server";
import { isSpectatorGameMode, shouldShowPlayerHealth } from "../core/entityFilter.js";
import { formatStyledHealthLine } from "../core/healthFormat.js";
import { composePlayerNameTag } from "../core/nameTagCodec.js";
import { isEntityInvisible, isPlayerSpectator, readEntityHealth } from "./healthReader.js";

const PLAYER_SYNC_INTERVAL_TICKS = 2;

/**
 * Creates the Player NameTag controller managing standing, crouching, invisibility,
 * and Spectator visibility using diff-only `player.nameTag` updates.
 */
export function createPlayerController() {
  let started = false;

  /**
   * Synchronizes a single player's nameTag with their current health and visibility state.
   *
   * @param {any} player
   * @param {{ currentHealth?: number, gameMode?: unknown }} [overrides]
   */
  function syncPlayer(player, overrides = {}) {
    if (!player || !player.isValid) {
      return;
    }

    const health = readEntityHealth(player);
    const currentHealth =
      overrides.currentHealth !== undefined && Number.isFinite(overrides.currentHealth)
        ? overrides.currentHealth
        : (health?.current ?? 0);
    const maxHealth = health?.max ?? 0;

    const isSpectator =
      overrides.gameMode !== undefined
        ? isSpectatorGameMode(overrides.gameMode)
        : isPlayerSpectator(player);
    const isInvisible = isEntityInvisible(player);
    const isSneaking = Boolean(player.isSneaking);

    const show = shouldShowPlayerHealth({
      isSneaking,
      isInvisible,
      isSpectator,
      currentHealth,
      maxHealth,
    });

    const healthLine = show ? formatStyledHealthLine(currentHealth, maxHealth) : "";
    const currentTag = typeof player.nameTag === "string" ? player.nameTag : "";
    const desired = composePlayerNameTag({
      currentTag,
      playerName: player.name,
      healthLine,
    });

    if (desired !== player.nameTag) {
      try {
        player.nameTag = desired;
      } catch {
        // Ignore if player unloaded or disconnected mid-tick
      }
    }
  }

  /**
   * Synchronizes all currently connected players.
   */
  function syncAllPlayers() {
    let players;
    try {
      players = world.getAllPlayers();
    } catch {
      return;
    }

    for (const player of players) {
      syncPlayer(player);
    }
  }

  /**
   * Starts player event subscriptions and the 2-tick crouch/invisibility sync interval.
   */
  function start() {
    if (started) {
      return;
    }
    started = true;

    syncAllPlayers();

    world.afterEvents.playerSpawn.subscribe((event) => {
      syncPlayer(event.player);
    });

    world.afterEvents.entityHealthChanged.subscribe((event) => {
      const entity = event.entity;
      if (entity && entity.isValid && entity.typeId === "minecraft:player") {
        syncPlayer(entity, { currentHealth: event.newValue });
      }
    });

    world.afterEvents.playerGameModeChange.subscribe((event) => {
      syncPlayer(event.player, { gameMode: event.toGameMode });
    });

    world.afterEvents.effectAdd.subscribe((event) => {
      const entity = event.entity;
      if (entity && entity.isValid && entity.typeId === "minecraft:player") {
        syncPlayer(entity);
      }
    });

    world.afterEvents.entityDie.subscribe((event) => {
      const entity = event.deadEntity;
      if (entity && entity.isValid && entity.typeId === "minecraft:player") {
        syncPlayer(entity, { currentHealth: 0 });
      }
    });

    system.runInterval(() => {
      syncAllPlayers();
    }, PLAYER_SYNC_INTERVAL_TICKS);
  }

  return {
    start,
    syncPlayer,
    syncAllPlayers,
  };
}
