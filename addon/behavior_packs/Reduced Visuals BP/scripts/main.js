// @ts-check
import * as mc from "@minecraft/server";
import * as ui from "@minecraft/server-ui";
import { createController } from "./controller.js";

// Top-level script code runs in early-execution mode where most world access is
// restricted, so start everything on the first regular tick instead.
mc.system.run(() => {
  createController(mc, ui).start();
});
