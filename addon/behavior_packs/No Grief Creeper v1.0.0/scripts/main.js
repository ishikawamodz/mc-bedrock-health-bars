import { world } from "@minecraft/server";

// Entities whose explosions can't break blocks.
// Add IDs here later if you want to cover ghasts, wither, etc.
const NO_BLOCK_GRIEF = new Set([
    "minecraft:creeper",
]);

world.beforeEvents.explosion.subscribe((event) => {
    const source = event.source;
    if (source && NO_BLOCK_GRIEF.has(source.typeId)) {
        event.setImpactedBlocks([]);
    }
});