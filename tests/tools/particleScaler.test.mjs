import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EARLY_EXPIRE_LIFETIME,
  EARLY_EXPIRE_THRESHOLD,
  PARTICLE_KEEP_RATIO,
  PRESERVED_SINGLE_CUE_IDS,
  gateManualLifetime,
  probabilisticSmallInstant,
  reduceVanillaParticle,
  scaleFlipbookTextures,
  scaleMolangScalar,
  shouldStripCollision,
} from "../../tools/lib/particleScaler.mjs";

describe("tools/lib/particleScaler.mjs — constants, scaleMolangScalar & probabilisticSmallInstant", () => {
  it("exports 70% reduction constants and scales finite numbers / Molang expressions cleanly", () => {
    assert.equal(PARTICLE_KEEP_RATIO, 0.3);
    assert.equal(EARLY_EXPIRE_LIFETIME, 0.0001);
    assert.equal(EARLY_EXPIRE_THRESHOLD, 0.0002);
    assert.ok(EARLY_EXPIRE_LIFETIME > 0);
    assert.ok(EARLY_EXPIRE_THRESHOLD > EARLY_EXPIRE_LIFETIME);

    assert.deepEqual(scaleMolangScalar(100), { value: 30, changed: true });
    assert.deepEqual(scaleMolangScalar(20), { value: 6, changed: true });
    assert.deepEqual(scaleMolangScalar(3, { minFloor: 1, minInputToScale: 2 }), {
      value: 1,
      changed: true,
    });
    assert.deepEqual(scaleMolangScalar(2, { minFloor: 1, minInputToScale: 2 }), {
      value: 2,
      changed: false,
    });
    assert.deepEqual(scaleMolangScalar(1, { minFloor: 1, minInputToScale: 2 }), {
      value: 1,
      changed: false,
    });
    assert.deepEqual(scaleMolangScalar(0), { value: 0, changed: false });
    assert.deepEqual(scaleMolangScalar(Number.NaN), { value: Number.NaN, changed: false });

    // Non-rounded float scaling (spawn_rate)
    assert.deepEqual(
      scaleMolangScalar(31, { minFloor: 1, minInputToScale: 1, roundToInt: false }),
      { value: 9.3, changed: true },
    );
    assert.deepEqual(
      scaleMolangScalar(2, { minFloor: 1, minInputToScale: 1, roundToInt: false }),
      { value: 1, changed: true },
    );
    assert.deepEqual(
      scaleMolangScalar(1, { minFloor: 1, minInputToScale: 1, roundToInt: false }),
      { value: 1, changed: false },
    );
  });

  it("parses numeric strings including f-suffixed Bedrock floats", () => {
    assert.deepEqual(scaleMolangScalar("100.0f"), { value: 30, changed: true });
    assert.deepEqual(scaleMolangScalar(" 40F "), { value: 12, changed: true });
    assert.deepEqual(scaleMolangScalar("2.0f", { minInputToScale: 2 }), {
      value: 2,
      changed: false,
    });
    assert.deepEqual(
      scaleMolangScalar("15.5f", { minFloor: 1, minInputToScale: 1, roundToInt: false }),
      { value: 4.65, changed: true },
    );
  });

  it("wraps single-expression and single-trailing-return multi-statement Molang strings safely", () => {
    const intRes = scaleMolangScalar("variable.particle_count ?? 48.0;", {
      minFloor: 2,
      roundToInt: true,
      tempVar: "temp.rv_m",
    });
    assert.equal(intRes.changed, true);
    assert.equal(
      intRes.value,
      "temp.rv_m = (variable.particle_count ?? 48.0); return temp.rv_m > 0 ? math.max(2, math.round(temp.rv_m * 0.3)) : 0;",
    );

    const floatRes = scaleMolangScalar("7 * variable.plume_height", {
      minFloor: 1,
      roundToInt: false,
      tempVar: "temp.rv_r",
    });
    assert.equal(floatRes.changed, true);
    assert.equal(
      floatRes.value,
      "temp.rv_r = (7 * variable.plume_height); return temp.rv_r > 0 ? math.max(math.min(temp.rv_r, 1), temp.rv_r * 0.3) : 0;",
    );

    const multiOk = scaleMolangScalar(
      "t.base = Math.random(10, 20); return t.base + 5;",
      { minFloor: 1, roundToInt: true, tempVar: "temp.rv_n" },
    );
    assert.equal(multiOk.changed, true);
    assert.equal(
      multiOk.value,
      "t.base = Math.random(10, 20); temp.rv_n = (t.base + 5); return temp.rv_n > 0 ? math.max(1, math.round(temp.rv_n * 0.3)) : 0;",
    );

    // Unsafe multi-statement forms -> skip cleanly
    assert.deepEqual(scaleMolangScalar("t.x > 0 ? { return 10; }; return 20;"), {
      value: "t.x > 0 ? { return 10; }; return 20;",
      changed: false,
    });
    assert.deepEqual(scaleMolangScalar("t.x = 5; t.y = t.x * 2;"), {
      value: "t.x = 5; t.y = t.x * 2;",
      changed: false,
    });
    assert.deepEqual(scaleMolangScalar("return 10; t.dead = 1;"), {
      value: "return 10; t.dead = 1;",
      changed: false,
    });
  });

  it("probabilisticSmallInstant emits exact 0.3 / 0.6 creation-time probabilities for 1 and 2", () => {
    assert.equal(probabilisticSmallInstant(1), "math.random(0, 1) < 0.3 ? 1 : 0");
    assert.equal(probabilisticSmallInstant(2), "math.random(0, 1) < 0.6 ? 1 : 0");
    assert.equal(probabilisticSmallInstant(1, 0.25), "math.random(0, 1) < 0.25 ? 1 : 0");
    assert.equal(probabilisticSmallInstant(2, 0.6), "math.random(0, 1) < 1 ? 1 : 0");
    assert.equal(probabilisticSmallInstant(3), null);
    assert.equal(probabilisticSmallInstant(0), null);
    assert.equal(probabilisticSmallInstant(1.5), null);
  });
});

describe("tools/lib/particleScaler.mjs — gateManualLifetime", () => {
  it("gates max_lifetime with non-zero 0.0001 floor, wraps billboard.size for zero-flash, and adds NO expiration_expression", () => {
    const components = {
      "minecraft:emitter_rate_manual": { max_particles: 100 },
      "minecraft:particle_lifetime_expression": {
        max_lifetime: "Math.random(0.6, 2.0)",
      },
      "minecraft:particle_appearance_billboard": {
        size: [0.1, "0.1 + variable.particle_random_1 * 0.1"],
      },
    };

    const res = gateManualLifetime(components);
    assert.deepEqual(res, { changed: true, sizeGuarded: true });
    assert.equal(
      components["minecraft:particle_lifetime_expression"].max_lifetime,
      "math.random(0, 1) < 0.3 ? (Math.random(0.6, 2.0)) : 0.0001",
    );
    assert.equal(
      "expiration_expression" in components["minecraft:particle_lifetime_expression"],
      false,
      "must NOT add per-frame expiration_expression",
    );
    assert.deepEqual(components["minecraft:particle_appearance_billboard"].size, [
      "variable.particle_lifetime <= 0.0002 ? 0 : (0.1)",
      "variable.particle_lifetime <= 0.0002 ? 0 : (0.1 + variable.particle_random_1 * 0.1)",
    ]);
  });

  it("skips gating when particle_lifetime_events declares creation_event, expiration_event, or timeline", () => {
    for (const eventField of [
      { creation_event: "spawn_sound" },
      { expiration_event: "pop_event" },
      { timeline: { "0.1": "smoke" } },
    ]) {
      const comps = {
        "minecraft:particle_lifetime_expression": { max_lifetime: 1.5 },
        "minecraft:particle_lifetime_events": eventField,
        "minecraft:particle_appearance_billboard": { size: [0.1, 0.1] },
      };
      const snapshot = structuredClone(comps);
      const res = gateManualLifetime(comps);
      assert.deepEqual(res, { changed: false, sizeGuarded: false });
      assert.deepEqual(comps, snapshot);
    }
  });

  it("skips multi-statement max_lifetime and skips wrapping non-single-expression billboard sizes", () => {
    const multiLife = {
      "minecraft:particle_lifetime_expression": { max_lifetime: "t.a = 1; return t.a;" },
      "minecraft:particle_appearance_billboard": { size: [0.1, 0.1] },
    };
    assert.deepEqual(gateManualLifetime(multiLife), { changed: false, sizeGuarded: false });

    const objSize = {
      "minecraft:particle_lifetime_expression": { max_lifetime: 15 },
      "minecraft:particle_appearance_billboard": {
        size: [{ expression: "v.x", version: 12 }, { expression: "v.x", version: 12 }],
      },
    };
    assert.deepEqual(gateManualLifetime(objSize), { changed: true, sizeGuarded: false });
    assert.equal(
      objSize["minecraft:particle_lifetime_expression"].max_lifetime,
      "math.random(0, 1) < 0.3 ? (15) : 0.0001",
    );
    assert.deepEqual(objSize["minecraft:particle_appearance_billboard"].size, [
      { expression: "v.x", version: 12 },
      { expression: "v.x", version: 12 },
    ]);
  });
});

describe("tools/lib/particleScaler.mjs — reduceVanillaParticle & PRESERVED_SINGLE_CUE_IDS", () => {
  it("strips bounce/slide collisions without active events and preserves expire_on_contact and event-emitting collisions", () => {
    assert.equal(
      shouldStripCollision({ collision_drag: 5, coefficient_of_restitution: 0.1, collision_radius: 0.1 }),
      true,
    );
    assert.equal(
      shouldStripCollision({ collision_drag: 5, collision_radius: 0.1, events: [] }),
      true,
    );
    assert.equal(shouldStripCollision({ collision_radius: 0.01, expire_on_contact: true }), false);
    assert.equal(shouldStripCollision({ collision_radius: 0.01, events: [{ event: "hit" }] }), false);
    assert.equal(shouldStripCollision(null), false);
  });

  it("applies probabilistic 0.3 / 0.6 emission to small instant clutter while preserving PRESERVED_SINGLE_CUE_IDS untouched", () => {
    assert.equal(PRESERVED_SINGLE_CUE_IDS.has("minecraft:totem_particle"), true);
    assert.equal(PRESERVED_SINGLE_CUE_IDS.has("minecraft:totem_manual"), true);
    assert.equal(PRESERVED_SINGLE_CUE_IDS.has("minecraft:sonic_explosion"), true);

    const clutter1 = {
      format_version: "1.10.0",
      particle_effect: {
        description: {
          identifier: "minecraft:explosion_particle",
          basic_render_parameters: { material: "particles_alpha", texture: "textures/particle/particles" },
        },
        components: {
          "minecraft:emitter_rate_instant": { num_particles: 1 },
          "minecraft:particle_lifetime_expression": { max_lifetime: 1.0 },
        },
      },
    };
    const r1 = reduceVanillaParticle(clutter1);
    assert.equal(r1.changed, true);
    assert.equal(
      r1.doc.particle_effect.components["minecraft:emitter_rate_instant"].num_particles,
      "math.random(0, 1) < 0.3 ? 1 : 0",
    );

    const clutter2 = structuredClone(clutter1);
    clutter2.particle_effect.components["minecraft:emitter_rate_instant"].num_particles = 2;
    const r2 = reduceVanillaParticle(clutter2);
    assert.equal(
      r2.doc.particle_effect.components["minecraft:emitter_rate_instant"].num_particles,
      "math.random(0, 1) < 0.6 ? 1 : 0",
    );

    // Preserved rare cue (num_particles = 1) must NOT be probabilistically zeroed
    const sonic = structuredClone(clutter1);
    sonic.particle_effect.description.identifier = "minecraft:sonic_explosion";
    const rSonic = reduceVanillaParticle(sonic);
    assert.equal(rSonic.changed, false);
    assert.equal(rSonic.doc.particle_effect.components["minecraft:emitter_rate_instant"].num_particles, 1);

    // Preserved manual cue (minecraft:totem_manual) scales max_particles but does NOT gate max_lifetime
    const totemManual = {
      format_version: "1.10.0",
      particle_effect: {
        description: {
          identifier: "minecraft:totem_manual",
          basic_render_parameters: { material: "particles_alpha", texture: "textures/particle/particles" },
        },
        components: {
          "minecraft:emitter_rate_manual": { max_particles: 50 },
          "minecraft:particle_lifetime_expression": { max_lifetime: "3.0 + Math.random(0.0, 0.6)" },
          "minecraft:particle_appearance_billboard": { size: [0.05, 0.05] },
        },
      },
    };
    const rTotemManual = reduceVanillaParticle(totemManual);
    assert.equal(rTotemManual.doc.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 15);
    assert.equal(
      rTotemManual.doc.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
      "3.0 + Math.random(0.0, 0.6)",
    );
    assert.deepEqual(
      rTotemManual.doc.particle_effect.components["minecraft:particle_appearance_billboard"].size,
      [0.05, 0.05],
    );
  });

  it("preserves billboard size, uv, flipbook, tinting, lighting, motion, lifetime, shape, texture, and material on instant bursts >= 3", () => {
    const vanilla = {
      format_version: "1.26.10",
      particle_effect: {
        description: {
          identifier: "minecraft:test_splash",
          basic_render_parameters: {
            material: "particles_alpha",
            texture: "textures/particle/particles",
          },
        },
        components: {
          "minecraft:emitter_lifetime_once": {},
          "minecraft:emitter_rate_instant": { num_particles: 100 },
          "minecraft:emitter_shape_point": { offset: [0, 0, 0], direction: [0, 1, 0] },
          "minecraft:particle_lifetime_expression": { max_lifetime: "Math.random(0.7, 1.5)" },
          "minecraft:particle_motion_dynamic": {
            linear_acceleration: [0, -9.8, 0],
            linear_drag_coefficient: 2.5,
          },
          "minecraft:particle_motion_collision": {
            collision_drag: 1,
            collision_radius: 0.01,
            expire_on_contact: true,
            events: [],
          },
          "minecraft:particle_appearance_billboard": {
            size: [0.125, 0.125],
            facing_camera_mode: "lookat_xyz",
            uv: {
              texture_width: 128,
              texture_height: 128,
              flipbook: {
                base_UV: [64, 64],
                size_UV: [8, 8],
                step_UV: [-8, 0],
                frames_per_second: 4,
                max_frame: 8,
                stretch_to_lifetime: true,
              },
            },
          },
          "minecraft:particle_appearance_lighting": {},
          "minecraft:particle_appearance_tinting": {
            color: [0.8, 0.2, 0.9, 1.0],
          },
        },
      },
    };

    const snapshot = structuredClone(vanilla);
    const res = reduceVanillaParticle(vanilla);

    assert.deepEqual(vanilla, snapshot);
    assert.equal(res.changed, true);
    assert.equal(res.collisionStripped, false);
    assert.deepEqual(res.scaledFields, ["minecraft:emitter_rate_instant.num_particles"]);
    assert.equal(res.doc.particle_effect.components["minecraft:emitter_rate_instant"].num_particles, 30);

    for (const preservedKey of [
      "minecraft:emitter_lifetime_once",
      "minecraft:emitter_shape_point",
      "minecraft:particle_lifetime_expression",
      "minecraft:particle_motion_dynamic",
      "minecraft:particle_motion_collision",
      "minecraft:particle_appearance_billboard",
      "minecraft:particle_appearance_lighting",
      "minecraft:particle_appearance_tinting",
    ]) {
      assert.deepEqual(
        res.doc.particle_effect.components[preservedKey],
        vanilla.particle_effect.components[preservedKey],
      );
    }
  });
});

describe("tools/lib/particleScaler.mjs — scaleFlipbookTextures", () => {
  it("scales ticks_per_frame by 2.5x with default 1 -> 3, max cap 60, and preserves all other fields", () => {
    const input = [
      {
        flipbook_texture: "textures/blocks/water_still",
        atlas_tile: "still_water",
        ticks_per_frame: 2,
        blend_frames: true,
        frames: [0, 1, 2],
      },
      {
        flipbook_texture: "textures/blocks/fire_0",
        atlas_tile: "fire_0",
        atlas_index: 0,
        replicate: 2,
      },
      {
        flipbook_texture: "textures/blocks/prismarine_rough",
        atlas_tile: "prismarine",
        atlas_tile_variant: 0,
        ticks_per_frame: 300,
      },
    ];
    const snapshot = structuredClone(input);

    const out = scaleFlipbookTextures(input);
    assert.deepEqual(input, snapshot, "must not mutate input");
    assert.equal(out.length, 3);

    assert.equal(out[0].ticks_per_frame, 5);
    assert.equal(out[0].blend_frames, true);
    assert.deepEqual(out[0].frames, [0, 1, 2]);

    // Missing ticks_per_frame defaults to 1 -> round(1 * 2.5) = 3
    assert.equal(out[1].ticks_per_frame, 3);
    assert.equal(out[1].atlas_index, 0);
    assert.equal(out[1].replicate, 2);

    // High ticks_per_frame capped at maxTicks = 60
    assert.equal(out[2].ticks_per_frame, 60);
    assert.equal(out[2].atlas_tile_variant, 0);

    assert.throws(() => scaleFlipbookTextures(/** @type {any} */ ({})), TypeError);
  });
});
