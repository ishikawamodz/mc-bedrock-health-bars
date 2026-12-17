import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PARTICLE_KEEP_RATIO,
  reduceVanillaParticle,
  scaleMolangScalar,
  shouldStripCollision,
} from "../../tools/lib/particleScaler.mjs";

describe("tools/lib/particleScaler.mjs — scaleMolangScalar", () => {
  it("scales finite numbers above minInputToScale and preserves small/invalid numbers", () => {
    assert.equal(PARTICLE_KEEP_RATIO, 0.35);

    assert.deepEqual(scaleMolangScalar(100), { value: 35, changed: true });
    assert.deepEqual(scaleMolangScalar(20), { value: 7, changed: true });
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
      { value: 10.85, changed: true },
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
    assert.deepEqual(scaleMolangScalar("100.0f"), { value: 35, changed: true });
    assert.deepEqual(scaleMolangScalar(" 40F "), { value: 14, changed: true });
    assert.deepEqual(scaleMolangScalar("2.0f", { minInputToScale: 2 }), {
      value: 2,
      changed: false,
    });
    assert.deepEqual(
      scaleMolangScalar("15.5f", { minFloor: 1, minInputToScale: 1, roundToInt: false }),
      { value: 5.42, changed: true },
    );
  });

  it("wraps single-expression Molang strings safely for both int and float modes", () => {
    const intRes = scaleMolangScalar("variable.particle_count ?? 48.0;", {
      minFloor: 2,
      roundToInt: true,
      tempVar: "temp.rv_m",
    });
    assert.equal(intRes.changed, true);
    assert.equal(
      intRes.value,
      "temp.rv_m = (variable.particle_count ?? 48.0); return temp.rv_m > 0 ? math.max(2, math.round(temp.rv_m * 0.35)) : 0;",
    );

    const floatRes = scaleMolangScalar("7 * variable.plume_height", {
      minFloor: 1,
      roundToInt: false,
      tempVar: "temp.rv_r",
    });
    assert.equal(floatRes.changed, true);
    assert.equal(
      floatRes.value,
      "temp.rv_r = (7 * variable.plume_height); return temp.rv_r > 0 ? math.max(math.min(temp.rv_r, 1), temp.rv_r * 0.35) : 0;",
    );
  });

  it("rewrites multi-statement Molang ONLY when a single return starts the final statement", () => {
    const multiOk = scaleMolangScalar(
      "t.base = Math.random(10, 20); return t.base + 5;",
      { minFloor: 1, roundToInt: true, tempVar: "temp.rv_n" },
    );
    assert.equal(multiOk.changed, true);
    assert.equal(
      multiOk.value,
      "t.base = Math.random(10, 20); temp.rv_n = (t.base + 5); return temp.rv_n > 0 ? math.max(1, math.round(temp.rv_n * 0.35)) : 0;",
    );

    // Multiple returns -> skip safely
    const multiReturn = "t.x > 0 ? { return 10; }; return 20;";
    assert.deepEqual(scaleMolangScalar(multiReturn), { value: multiReturn, changed: false });

    // No trailing return -> skip safely
    const noTrailingReturn = "t.x = 5; t.y = t.x * 2;";
    assert.deepEqual(scaleMolangScalar(noTrailingReturn), { value: noTrailingReturn, changed: false });

    // Non-trailing return -> skip safely
    const nonTrailingReturn = "return 10; t.dead = 1;";
    assert.deepEqual(scaleMolangScalar(nonTrailingReturn), { value: nonTrailingReturn, changed: false });
  });
});

describe("tools/lib/particleScaler.mjs — shouldStripCollision & reduceVanillaParticle", () => {
  it("strips bounce/slide collisions without active events and preserves expire_on_contact and event-emitting collisions", () => {
    assert.equal(
      shouldStripCollision({ collision_drag: 5, coefficient_of_restitution: 0.1, collision_radius: 0.1 }),
      true,
    );
    assert.equal(
      shouldStripCollision({ collision_drag: 5, collision_radius: 0.1, events: [] }),
      true,
    );
    assert.equal(
      shouldStripCollision({ collision_radius: 0.01, expire_on_contact: true }),
      false,
    );
    assert.equal(
      shouldStripCollision({ collision_radius: 0.01, expire_on_contact: true, events: [] }),
      false,
    );
    assert.equal(
      shouldStripCollision({ collision_radius: 0.01, events: [{ event: "hit_ground" }] }),
      false,
    );
    assert.equal(
      shouldStripCollision({ collision_radius: 0.01, events: { hit_ground: {} } }),
      false,
    );
    assert.equal(shouldStripCollision(null), false);
    assert.equal(shouldStripCollision(undefined), false);
  });

  it("skips spawn_rate scaling on steady emitters when numeric max_particles <= 2", () => {
    const doc = {
      format_version: "1.26.10",
      particle_effect: {
        description: {
          identifier: "minecraft:tiny_steady_test",
          basic_render_parameters: { material: "particles_alpha", texture: "textures/particle/particles" },
        },
        components: {
          "minecraft:emitter_rate_steady": {
            spawn_rate: 10,
            max_particles: 2,
          },
        },
      },
    };
    const res = reduceVanillaParticle(doc);
    assert.equal(res.changed, false);
    assert.equal(res.doc.particle_effect.components["minecraft:emitter_rate_steady"].spawn_rate, 10);
    assert.equal(res.doc.particle_effect.components["minecraft:emitter_rate_steady"].max_particles, 2);
  });

  it("preserves billboard size, uv, flipbook, tinting, lighting, motion, lifetime, shape, texture, and material byte-for-byte", () => {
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

    // Must not mutate input
    assert.deepEqual(vanilla, snapshot);
    assert.equal(res.changed, true);
    assert.equal(res.collisionStripped, false);
    assert.deepEqual(res.scaledFields, ["minecraft:emitter_rate_instant.num_particles"]);
    assert.equal(res.doc.particle_effect.components["minecraft:emitter_rate_instant"].num_particles, 35);

    // Byte-for-byte preservation of visual, physics, and render parameters
    assert.deepEqual(
      res.doc.particle_effect.description,
      vanilla.particle_effect.description,
    );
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
        `${preservedKey} must be preserved untouched`,
      );
    }
  });
});
