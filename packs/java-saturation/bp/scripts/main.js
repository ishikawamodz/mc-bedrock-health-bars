import { world } from "@minecraft/server";
import { startSaturationController } from "./runtime/saturationController.js";

world.afterEvents.worldLoad.subscribe(() => {
  startSaturationController();
});
