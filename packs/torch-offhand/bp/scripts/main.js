import { world } from "@minecraft/server";
import { startTorchOffhandController } from "./runtime/torchOffhandController.js";

world.afterEvents.worldLoad.subscribe(() => {
  startTorchOffhandController();
});
