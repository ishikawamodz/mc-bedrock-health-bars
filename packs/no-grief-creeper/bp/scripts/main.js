import { world } from "@minecraft/server";
import { shouldPreventBlockDamage } from "./core/explosionFilter.js";

world.beforeEvents.explosion.subscribe((event) => {
  const source = event.source;
  if (source && source.isValid && shouldPreventBlockDamage(source.typeId)) {
    event.setImpactedBlocks([]);
  }
});
