/**
 * Pure-Node particle count/rate reducer and flipbook animation throttler for
 * official vanilla Bedrock particle & flipbook JSONs.
 *
 * Reduces particle counts across all three emitter types to PARTICLE_KEEP_RATIO
 * (30% = 70% fewer particles):
 *   - `emitter_rate_instant`: scales counts >= 3 / Molang expressions, and applies
 *     probabilistic emission to loop-fired 1/2-particle clutter (preserving rare
 *     one-shot gameplay/navigation cues at 100%).
 *   - `emitter_rate_steady`: scales `max_particles` and `spawn_rate`.
 *   - `emitter_rate_manual`: scales `max_particles` AND gates `max_lifetime` once
 *     at creation with a non-zero early-expire floor (0.0001, preventing div-by-0
 *     NaN) plus a zero-1-frame-flash billboard size guard, with zero per-frame
 *     `expiration_expression` overhead and skipping event-bearing emitters.
 *   - Strips bounce/slide voxel collisions that lack contact events or expiry.
 *
 * Keeps 100% authentic vanilla particle visuals (sizes on surviving 30%, UVs,
 * flipbooks, tinting, textures, materials, shapes, and physics) untouched.
 */

export const PARTICLE_KEEP_RATIO = 0.3;
export const EARLY_EXPIRE_LIFETIME = 0.0001;
export const EARLY_EXPIRE_THRESHOLD = 0.0002;

/**
 * Rare one-shot gameplay, boss, and navigation cues that must remain at 100%
 * visibility when emitted as manual or 1-2 particle instant bursts.
 */
export const PRESERVED_SINGLE_CUE_IDS = new Set([
  "minecraft:totem_particle",
  "minecraft:totem_manual",
  "minecraft:shriek_particle",
  "minecraft:sonic_explosion",
  "minecraft:vibration_signal",
  "minecraft:warden_dig",
  "minecraft:trial_spawner_detection",
  "minecraft:trial_spawner_detection_ominous",
  "minecraft:vault_connection_particle",
  "minecraft:eye_of_ender_bubble_particle",
  "minecraft:eyeofender_death_explode_particle",
  "minecraft:knockback_roar_particle",
  "minecraft:breeze_wind_explosion_emitter",
  "minecraft:wind_explosion_emitter",
  "minecraft:camera_shoot_explosion",
]);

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
 * Returns true if a single-expression Molang scalar or finite number can be
 * safely embedded inside a ternary expression without multi-statement syntax.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function extractSingleExpr(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.includes(";") || RETURN_WORD_REGEX.test(trimmed)) {
      return null;
    }
    return trimmed;
  }
  return null;
}

/**
 * Returns true when an event property (`creation_event`, `expiration_event`, or `timeline`)
 * is declared with a non-empty value.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function hasDeclaredEvent(value) {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value === "string") {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (typeof value === "object") {
    return Object.keys(value).length > 0;
  }
  return Boolean(value);
}

/**
 * Generates a creation-time probabilistic Molang expression for small integer
 * instant bursts (`n === 1` or `n === 2`) achieving exact expected `ratio` retention.
 *
 * @param {number} n
 * @param {number} [ratio=PARTICLE_KEEP_RATIO]
 * @returns {string | null}
 */
export function probabilisticSmallInstant(n, ratio = PARTICLE_KEEP_RATIO) {
  if (!Number.isInteger(n) || (n !== 1 && n !== 2)) {
    return null;
  }
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return null;
  }
  const prob = n === 1
    ? Number(Math.min(1, ratio).toFixed(2))
    : Number(Math.min(1, 2 * ratio).toFixed(2));
  return `math.random(0, 1) < ${prob} ? 1 : 0`;
}

/**
 * Gates a `minecraft:emitter_rate_manual` particle's `max_lifetime` once at
 * particle creation so `(1 - ratio)` of spawned particles expire immediately at
 * `EARLY_EXPIRE_LIFETIME` (0.0001 > 0, preventing divide-by-zero NaN) and renders
 * those culled particles at size 0x0 on frame 0 (zero 1-frame flash).
 *
 * Never adds `expiration_expression` (zero per-frame overhead on surviving particles)
 * and skips emitters that declare `creation_event`, `expiration_event`, or `timeline`.
 *
 * @param {Record<string, any>} components
 * @param {number} [ratio=PARTICLE_KEEP_RATIO]
 * @returns {{ changed: boolean, sizeGuarded: boolean }}
 */
export function gateManualLifetime(components, ratio = PARTICLE_KEEP_RATIO) {
  if (!components || typeof components !== "object" || Array.isArray(components)) {
    return { changed: false, sizeGuarded: false };
  }

  const particleLifetimeComp = components["minecraft:particle_lifetime_expression"];
  if (
    !particleLifetimeComp ||
    typeof particleLifetimeComp !== "object" ||
    Array.isArray(particleLifetimeComp) ||
    !("max_lifetime" in particleLifetimeComp)
  ) {
    return { changed: false, sizeGuarded: false };
  }

  const baseExpr = extractSingleExpr(particleLifetimeComp.max_lifetime);
  if (baseExpr === null) {
    return { changed: false, sizeGuarded: false };
  }

  const lifetimeEvents = components["minecraft:particle_lifetime_events"];
  if (lifetimeEvents && typeof lifetimeEvents === "object" && !Array.isArray(lifetimeEvents)) {
    if (
      hasDeclaredEvent(lifetimeEvents.creation_event) ||
      hasDeclaredEvent(lifetimeEvents.expiration_event) ||
      hasDeclaredEvent(lifetimeEvents.timeline)
    ) {
      return { changed: false, sizeGuarded: false };
    }
  }

  const prob = Number(Math.min(1, Math.max(0, ratio)).toFixed(2));
  particleLifetimeComp.max_lifetime = `math.random(0, 1) < ${prob} ? (${baseExpr}) : ${EARLY_EXPIRE_LIFETIME}`;

  let sizeGuarded = false;
  const billboard = components["minecraft:particle_appearance_billboard"];
  if (
    billboard &&
    typeof billboard === "object" &&
    !Array.isArray(billboard) &&
    Array.isArray(billboard.size) &&
    billboard.size.length === 2
  ) {
    const sx = extractSingleExpr(billboard.size[0]);
    const sy = extractSingleExpr(billboard.size[1]);
    if (sx !== null && sy !== null) {
      billboard.size = [
        `variable.particle_lifetime <= ${EARLY_EXPIRE_THRESHOLD} ? 0 : (${sx})`,
        `variable.particle_lifetime <= ${EARLY_EXPIRE_THRESHOLD} ? 0 : (${sy})`,
      ];
      sizeGuarded = true;
    }
  }

  return { changed: true, sizeGuarded };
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
 * Deep-clones a vanilla particle document and reduces emitted particle count to
 * `ratio` (default 30% = 70% fewer particles) across instant, steady, and manual
 * emitters while stripping non-contact-expiring bounce/slide collisions.
 * Never mutates UV, flipbook, tinting, lighting, motion, shape, material, or texture.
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

  const identifier = doc?.particle_effect?.description?.identifier;
  const isPreservedCue =
    typeof identifier === "string" && PRESERVED_SINGLE_CUE_IDS.has(identifier);

  let changed = false;
  let collisionStripped = false;
  const scaledFields = [];

  // 1. Instant emitter: probabilistic emission for 1/2-particle clutter, scale >= 3 / Molang
  const instant = comps["minecraft:emitter_rate_instant"];
  if (instant && typeof instant === "object" && !Array.isArray(instant) && "num_particles" in instant) {
    const rawNum = parseNumericLiteral(instant.num_particles);
    if ((rawNum === 1 || rawNum === 2) && !isPreservedCue) {
      const probExpr = probabilisticSmallInstant(rawNum, ratio);
      if (probExpr !== null) {
        instant.num_particles = probExpr;
        changed = true;
        scaledFields.push("minecraft:emitter_rate_instant.num_particles");
      }
    } else {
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

  // 3. Manual emitter: scale max_particles AND gate creation-time max_lifetime
  const manual = comps["minecraft:emitter_rate_manual"];
  if (manual && typeof manual === "object" && !Array.isArray(manual)) {
    if ("max_particles" in manual) {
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

    if (!isPreservedCue) {
      const gateRes = gateManualLifetime(comps, ratio);
      if (gateRes.changed) {
        changed = true;
        scaledFields.push("minecraft:particle_lifetime_expression.max_lifetime");
        if (gateRes.sizeGuarded) {
          scaledFields.push("minecraft:particle_appearance_billboard.size");
        }
      }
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

/**
 * Pure flipbook animation throttler for Mojang's official `flipbook_textures.json`.
 * Scales every entry's `ticks_per_frame` by `multiplier` (default 2.5x), clamped to
 * `[2, maxTicks]` while preserving all other fields untouched.
 *
 * @param {Array<Record<string, any>>} flipbooks
 * @param {number} [multiplier=2.5]
 * @param {number} [maxTicks=60]
 * @returns {Array<Record<string, any>>}
 */
export function scaleFlipbookTextures(flipbooks, multiplier = 2.5, maxTicks = 60) {
  if (!Array.isArray(flipbooks)) {
    throw new TypeError("scaleFlipbookTextures expects an array of flipbook entries");
  }
  return flipbooks.map((entry) => {
    const cloned = structuredClone(entry);
    const baseTicks = entry?.ticks_per_frame ?? 1;
    cloned.ticks_per_frame = Math.min(maxTicks, Math.max(2, Math.round(baseTicks * multiplier)));
    return cloned;
  });
}
