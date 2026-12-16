import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AIM_HOLD_TICKS,
  AIM_MAX_DISTANCE,
  AimTracker,
} from "../packs/heartbar/bp/scripts/core/aimTracker.js";

describe("AimTracker", () => {
  it("exports AIM_HOLD_TICKS === 6 and AIM_MAX_DISTANCE === 16", () => {
    assert.equal(AIM_HOLD_TICKS, 6);
    assert.equal(AIM_MAX_DISTANCE, 16);
  });

  it("tracks single viewer aim and holds target for 6 ticks before expiring", () => {
    const tracker = new AimTracker();
    const res1 = tracker.recordAim("playerA", "mob1", 100);
    assert.deepEqual(res1, { activated: true, releasedTargets: [] });
    assert.equal(tracker.isTargeted("mob1"), true);
    assert.equal(tracker.size, 1);
    assert.deepEqual(tracker.getActiveTargetIds(), ["mob1"]);

    // Still held at tick 106 (delta === 6 <= holdTicks)
    assert.deepEqual(tracker.pruneExpired(106), []);
    assert.equal(tracker.isTargeted("mob1"), true);

    // Expires at tick 107 (delta === 7 > holdTicks)
    assert.deepEqual(tracker.pruneExpired(107), ["mob1"]);
    assert.equal(tracker.isTargeted("mob1"), false);
    assert.equal(tracker.size, 0);
  });

  it("reference-counts multiple viewers so a target stays active until all viewers stop aiming", () => {
    const tracker = new AimTracker();
    assert.deepEqual(tracker.recordAim("viewerA", "mob1", 10), { activated: true, releasedTargets: [] });
    assert.deepEqual(tracker.recordAim("viewerB", "mob1", 14), { activated: false, releasedTargets: [] });
    assert.equal(tracker.size, 1);

    // At tick 17: viewerA (17 - 10 = 7 > 6) expires, viewerB (17 - 14 = 3 <= 6) remains active
    assert.deepEqual(tracker.pruneExpired(17), []);
    assert.equal(tracker.isTargeted("mob1"), true);

    // At tick 21: viewerB (21 - 14 = 7 > 6) expires -> mob1 released cleanly
    assert.deepEqual(tracker.pruneExpired(21), ["mob1"]);
    assert.equal(tracker.isTargeted("mob1"), false);
    assert.equal(tracker.size, 0);
  });

  it("immediately releases previous target when a viewer switches from Mob 1 to Mob 2", () => {
    const tracker = new AimTracker();
    tracker.recordAim("viewerA", "mob1", 20);
    const switched = tracker.recordAim("viewerA", "mob2", 21);

    assert.deepEqual(switched, { activated: true, releasedTargets: ["mob1"] });
    assert.equal(tracker.isTargeted("mob1"), false);
    assert.equal(tracker.isTargeted("mob2"), true);
    assert.equal(tracker.size, 1);

    // Shared target is NOT released when only one viewer switches away
    tracker.recordAim("viewerB", "mob2", 22);
    const sharedSwitch = tracker.recordAim("viewerA", "mob3", 23);
    assert.deepEqual(sharedSwitch, { activated: true, releasedTargets: [] });
    assert.equal(tracker.isTargeted("mob2"), true);
    assert.equal(tracker.isTargeted("mob3"), true);
    assert.equal(tracker.size, 2);
  });

  it("removes viewer immediately on playerLeave and releases targets with zero remaining viewers", () => {
    const tracker = new AimTracker();
    tracker.recordAim("viewerA", "mob1", 30);
    tracker.recordAim("viewerB", "mob1", 30);
    tracker.recordAim("viewerC", "mob2", 30);

    // Removing viewerA leaves viewerB on mob1
    assert.deepEqual(tracker.removeViewer("viewerA"), []);
    assert.equal(tracker.isTargeted("mob1"), true);

    // Removing viewerB drops mob1 to 0 viewers
    assert.deepEqual(tracker.removeViewer("viewerB"), ["mob1"]);
    assert.equal(tracker.isTargeted("mob1"), false);

    // Removing viewerC drops mob2 to 0 viewers
    assert.deepEqual(tracker.removeViewer("viewerC"), ["mob2"]);
    assert.equal(tracker.size, 0);

    // Removing unknown viewer is a safe no-op
    assert.deepEqual(tracker.removeViewer("unknown"), []);
  });

  it("removes target immediately on entityDie/entityRemove and cleans viewer pointers", () => {
    const tracker = new AimTracker();
    tracker.recordAim("viewerA", "mob1", 50);
    tracker.recordAim("viewerB", "mob1", 50);

    assert.equal(tracker.removeTarget("mob1"), true);
    assert.equal(tracker.isTargeted("mob1"), false);
    assert.equal(tracker.size, 0);
    assert.equal(tracker.removeTarget("mob1"), false);

    // Viewer pointers were cleaned so later removeViewer does not report mob1 again
    assert.deepEqual(tracker.removeViewer("viewerA"), []);
    assert.deepEqual(tracker.removeViewer("viewerB"), []);
  });
});
