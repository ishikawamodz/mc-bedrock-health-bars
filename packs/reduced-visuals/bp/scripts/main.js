// @ts-check
import * as mc from "@minecraft/server";
import * as ui from "@minecraft/server-ui";
import { createController } from "./controller.js";

let initialized = false;

mc.world.afterEvents.worldLoad.subscribe(() => {
  if (initialized) return;
  initialized = true;
  createController(mc, ui).start();
});
