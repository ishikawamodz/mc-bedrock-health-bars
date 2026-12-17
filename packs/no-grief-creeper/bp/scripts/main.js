import { world } from "@minecraft/server";
import { shouldSuppressExplosionBlocks } from "./core/explosionFilter.js";

world.beforeEvents.explosion.subscribe((event) => {
  if (shouldSuppressExplosionBlocks(event.source)) {
    event.setImpactedBlocks([]);
  }
});
