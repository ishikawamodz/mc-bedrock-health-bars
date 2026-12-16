import { world } from "@minecraft/server";
import { createBillboardController } from "./runtime/billboardController.js";
import { createDeltaPopupController } from "./runtime/deltaPopupController.js";
import { createPlayerController } from "./runtime/playerController.js";

let initialized = false;

world.afterEvents.worldLoad.subscribe(() => {
  if (initialized) {
    return;
  }
  initialized = true;

  const playerController = createPlayerController();
  const billboardController = createBillboardController();
  const deltaPopupController = createDeltaPopupController();

  playerController.start();
  billboardController.start();
  deltaPopupController.start();
});
