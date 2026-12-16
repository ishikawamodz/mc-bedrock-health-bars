import { world } from "@minecraft/server";
import { formatHealthLabel } from "./core/healthFormat.js";

world.afterEvents.worldLoad.subscribe(() => {
  void formatHealthLabel(20, 20);
});
