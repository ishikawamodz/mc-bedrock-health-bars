import { world } from "@minecraft/server";
import { createMobHoverController } from "./runtime/mobHoverController.js";
import { createPlayerController } from "./runtime/playerController.js";

let initialized = false;

world.afterEvents.worldLoad.subscribe(() => {
  if (initialized) {
    return;
  }
  initialized = true;

  const playerController = createPlayerController();
  const mobHoverController = createMobHoverController({
    isExternallyRendered: () => false,
  });

  playerController.start();
  mobHoverController.start();
});
