/**
 * Pure-Node particle count/rate reducer for official vanilla Bedrock particle JSONs.
 *
 * Reduces ONLY emitter counts/rates to PARTICLE_KEEP_RATIO (35% = 65% fewer particles)
 * and strips bounce/slide voxel collisions that lack contact events/expiry, while
 * keeping 100% authentic vanilla billboard sizes, UVs, flipbooks, tinting, textures,
 * materials, lifetimes, shapes, and physics intact.
 */

export const PARTICLE_KEEP_RATIO = 0.35;

const NUMERIC_LITERAL_REGEX = /^\d+(?:\.\d+)?f?$/i;
const RETURN_WORD_REGEX = /\breturn\b/i;
const RETURN_WORD_GLOBAL_REGEX = /\breturn\b/gi;

/**
 * Parses a number or numeric literal string (including optional trailing `f`) into a finite number,
 * or returns null if the value is a Molang expression or non-numeric type.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
function parseNumericLiteral(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (NUMERIC_LITERAL_REGEX.test(trimmed)) {
      const parsed = Number(trimmed.replace(/f$/i, ""));
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

/**
 * Scales a Bedrock particle scalar (number, numeric string, or Molang expression)
 * by `ratio` while respecting minimum floors and safe multi-statement Molang rewriting.
 *
 * @param {unknown} value
 * @param {{
 *   ratio?: number,
 *   minFloor?: number,
 *   roundToInt?: boolean,
 *   tempVar?: string,
 *   minInputToScale?: number,
 * }} [options]
 * @returns {{ value: unknown, changed: boolean }}
 */
export function scaleMolangScalar(
  value,
  {
    ratio = PARTICLE_KEEP_RATIO,
    minFloor = 1,
    roundToInt = true,
    tempVar = "temp.rv_n",
    minInputToScale = 2,
  } = {},
) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= minInputToScale) {
      return { value, changed: false };
    }
    const next = roundToInt
      ? Math.max(minFloor, Math.round(value * ratio))
      : Number(Math.max(minFloor, value * ratio).toFixed(2));
    return { value: next, changed: next !== value };
  }

  if (typeof value !== "string") {
    return { value, changed: false };
  }

  const trimmedRaw = value.trim();
  if (NUMERIC_LITERAL_REGEX.test(trimmedRaw)) {
    const n = Number(trimmedRaw.replace(/f$/i, ""));
    if (!Number.isFinite(n) || n <= minInputToScale) {
      return { value: n, changed: false };
    }
    const next = roundToInt
      ? Math.max(minFloor, Math.round(n * ratio))
      : Number(Math.max(minFloor, n * ratio).toFixed(2));
    return { value: next, changed: next !== n };
  }

  const expr = trimmedRaw.replace(/;+\s*$/, "").trim();
  if (expr.length === 0) {
    return { value, changed: false };
  }

  const wrapScaled = (rhs) =>
    roundToInt
      ? `${tempVar} = (${rhs}); return ${tempVar} > 0 ? math.max(${minFloor}, math.round(${tempVar} * ${ratio})) : 0;`
      : `${tempVar} = (${rhs}); return ${tempVar} > 0 ? math.max(math.min(${tempVar}, ${minFloor}), ${tempVar} * ${ratio}) : 0;`;

  // Single-expression Molang (no semicolons and no `return` keyword)
  if (!expr.includes(";") && !RETURN_WORD_REGEX.test(expr)) {
    return { value: wrapScaled(expr), changed: true };
  }

  // Multi-statement Molang: rewrite ONLY if there is exactly one `return` and it starts the final statement
  const returnMatches = expr.match(RETURN_WORD_GLOBAL_REGEX);
  if (!returnMatches || returnMatches.length !== 1) {
    return { value, changed: false };
  }

  const statements = expr
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (statements.length === 0) {
    return { value, changed: false };
  }

  const lastStmt = statements[statements.length - 1];
  if (!/^return\b/i.test(lastStmt)) {
    return { value, changed: false };
  }

  const rhs = lastStmt.replace(/^return\s*/i, "").trim();
  if (rhs.length === 0) {
    return { value, changed: false };
  }

  const prefix = statements.slice(0, -1).join("; ");
  const scaledTail = wrapScaled(rhs);
  const next = prefix.length > 0 ? `${prefix}; ${scaledTail}` : scaledTail;
  return { value: next, changed: true };
}

/**
 * Returns true ONLY when a `minecraft:particle_motion_collision` component represents
 * expensive bounce/slide voxel collision with NO active `events` (absent or empty `[]`)
 * and `expire_on_contact !== true`.
 *
 * @param {unknown} collisionComp
 * @returns {boolean}
 */
export function shouldStripCollision(collisionComp) {
  if (!collisionComp || typeof collisionComp !== "object" || Array.isArray(collisionComp)) {
    return false;
  }
  const comp = /** @type {{ events?: unknown, expire_on_contact?: unknown }} */ (collisionComp);
  if (comp.expire_on_contact === true) {
    return false;
  }
  if ("events" in comp && comp.events !== undefined) {
    if (Array.isArray(comp.events)) {
      if (comp.events.length > 0) {
        return false;
      }
    } else if (comp.events && typeof comp.events === "object") {
      if (Object.keys(comp.events).length > 0) {
        return false;
      }
    } else if (comp.events !== null) {
      return false;
    }
  }
  return true;
}

/**
 * Deep-clones a vanilla particle document and scales ONLY emitter particle counts/rates
 * (and strips non-contact-expiring bounce/slide collisions). Never mutates billboard size,
 * UV, flipbook, tinting, lighting, motion dynamics, lifetime, shape, material, or texture.
 *
 * @param {Record<string, any>} particleDoc
 * @param {number} [ratio=PARTICLE_KEEP_RATIO]
 * @returns {{ doc: Record<string, any>, changed: boolean, collisionStripped: boolean, scaledFields: string[] }}
 */
export function reduceVanillaParticle(particleDoc, ratio = PARTICLE_KEEP_RATIO) {
  const doc = structuredClone(particleDoc);
  const comps = doc?.particle_effect?.components;
  if (!comps || typeof comps !== "object" || Array.isArray(comps)) {
    return { doc, changed: false, collisionStripped: false, scaledFields: [] };
  }

  let changed = false;
  let collisionStripped = false;
  const scaledFields = [];

  // 1. Instant emitter: scale num_particles
  const instant = comps["minecraft:emitter_rate_instant"];
  if (instant && typeof instant === "object" && !Array.isArray(instant) && "num_particles" in instant) {
    const res = scaleMolangScalar(instant.num_particles, {
      ratio,
      minFloor: 1,
      minInputToScale: 2,
      roundToInt: true,
      tempVar: "temp.rv_n",
    });
    if (res.changed) {
      instant.num_particles = res.value;
      changed = true;
      scaledFields.push("minecraft:emitter_rate_instant.num_particles");
    }
  }

  // 2. Steady emitter: scale max_particles and spawn_rate (skip spawn_rate if numeric max_particles <= 2)
  const steady = comps["minecraft:emitter_rate_steady"];
  if (steady && typeof steady === "object" && !Array.isArray(steady)) {
    const rawMaxNum = "max_particles" in steady ? parseNumericLiteral(steady.max_particles) : null;
    const skipSpawnRate = rawMaxNum !== null && rawMaxNum <= 2;

    if ("max_particles" in steady) {
      const res = scaleMolangScalar(steady.max_particles, {
        ratio,
        minFloor: 2,
        minInputToScale: 2,
        roundToInt: true,
        tempVar: "temp.rv_m",
      });
      if (res.changed) {
        steady.max_particles = res.value;
        changed = true;
        scaledFields.push("minecraft:emitter_rate_steady.max_particles");
      }
    }

    if ("spawn_rate" in steady && !skipSpawnRate) {
      const res = scaleMolangScalar(steady.spawn_rate, {
        ratio,
        minFloor: 1,
        minInputToScale: 1,
        roundToInt: false,
        tempVar: "temp.rv_r",
      });
      if (res.changed) {
        steady.spawn_rate = res.value;
        changed = true;
        scaledFields.push("minecraft:emitter_rate_steady.spawn_rate");
      }
    }
  }

  // 3. Manual emitter: scale max_particles
  const manual = comps["minecraft:emitter_rate_manual"];
  if (manual && typeof manual === "object" && !Array.isArray(manual) && "max_particles" in manual) {
    const res = scaleMolangScalar(manual.max_particles, {
      ratio,
      minFloor: 2,
      minInputToScale: 2,
      roundToInt: true,
      tempVar: "temp.rv_m",
    });
    if (res.changed) {
      manual.max_particles = res.value;
      changed = true;
      scaledFields.push("minecraft:emitter_rate_manual.max_particles");
    }
  }

  // 4. Strip bounce/slide voxel collisions only when no events and expire_on_contact !== true
  if ("minecraft:particle_motion_collision" in comps) {
    if (shouldStripCollision(comps["minecraft:particle_motion_collision"])) {
      delete comps["minecraft:particle_motion_collision"];
      collisionStripped = true;
      changed = true;
    }
  }

  return { doc, changed, collisionStripped, scaledFields };
}
