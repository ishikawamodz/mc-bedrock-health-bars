import { world } from "@minecraft/server";
import { createBillboardController } from "./runtime/billboardController.js";
import { createDeltaPopupController } from "./runtime/deltaPopupController.js";
import { createMobHoverController } from "./runtime/mobHoverController.js";
import { createPlayerController } from "./runtime/playerController.js";

let initialized = false;

world.afterEvents.worldLoad.subscribe(() => {
  if (initialized) {
    return;
  }
  initialized = true;

  let mobHoverController;

  const playerController = createPlayerController();
  const billboardController = createBillboardController({
    onBillboardActivated: (mobId) => {
      mobHoverController?.suppressTarget(mobId);
    },
  });
  mobHoverController = createMobHoverController({
    isExternallyRendered: (mobId) => billboardController.isExternallyRendered(mobId),
  });
  const deltaPopupController = createDeltaPopupController();

  playerController.start();
  billboardController.start();
  mobHoverController.start();
  deltaPopupController.start();
});
