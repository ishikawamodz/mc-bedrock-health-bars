import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../tools/lib/jsonc.mjs";
import { shouldStripCollision } from "../../tools/lib/particleScaler.mjs";
import {
  VANILLA_MATERIALS,
  VIRTUAL_PARTICLE_TEXTURES,
  validateMolangExpression,
  validatePngFile,
} from "../../tools/checks/xref.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const BP_DIR = path.join(REPO_ROOT, "packs/reduced-visuals/bp");
const RP_DIR = path.join(REPO_ROOT, "packs/reduced-visuals/rp");

const REQUIRED_LEAF_PNGS = [
  "textures/blocks/azalea_leaves.png",
  "textures/blocks/azalea_leaves_flowers.png",
  "textures/blocks/cherry_leaves.png",
  "textures/blocks/leaves_acacia.png",
  "textures/blocks/leaves_big_oak.png",
  "textures/blocks/leaves_birch.png",
  "textures/blocks/leaves_jungle.png",
  "textures/blocks/leaves_oak.png",
  "textures/blocks/leaves_spruce.png",
  "textures/blocks/mangrove_leaves.png",
  "textures/blocks/pale_oak_leaves.png",
  "textures/blocks/red_poplar_leaves.png",
  "textures/blocks/orange_poplar_leaves.png",
  "textures/blocks/yellow_poplar_leaves.png",
];

const FORBIDDEN_RP_PATHS = [
  "shaders",
  "materials",
  "entity",
  "attachables",
  "animations",
  "models",
  "fogs",
  "subpacks",
  "biomes_client.json",
  "sounds.json",
  "contents.json",
  "textures/blocks/grass_side_snowed.png",
  "textures/terrain_texture.json",
  "textures/particle",
  "textures/environment",
  "textures/particle/particles.png",
  "textures/particle/campfire_smoke.png",
  "textures/environment/rain_splash.png",
  "textures/environment/weather.png",
];

const FORBIDDEN_BP_SCRIPTS = [
  "scripts/modules/controlPanel.js",
  "scripts/modules/entityGuard.js",
  "scripts/modules/projectileCleanup.js",
  "scripts/modules/monitor.js",
];

function walkFiles(dir, ext) {
  const out = [];
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile() && entry.name.endsWith(ext)) out.push(full);
    }
  }
  visit(dir);
  out.sort();
  return out;
}

describe("reduced-visuals manifests, icons, pure-vanilla BP 1.3.0 & RP 10.5.0 layout", () => {
  it("preserves exact BP/RP UUIDs, versions (BP 1.3.0, RP 10.5.0), PBR capability, zero server-ui, and zero subpacks", () => {
    const bpManifest = parseJsonc(fs.readFileSync(path.join(BP_DIR, "manifest.json"), "utf8"), "bp/manifest.json");
    assert.equal(bpManifest.header.uuid, "20d19cbc-5ae2-4eab-8053-a08cd9a689d3");
    assert.deepEqual(bpManifest.header.version, [1, 3, 0]);
    assert.deepEqual(bpManifest.header.min_engine_version, [1, 21, 120]);
    assert.equal(bpManifest.modules[0].uuid, "2ab2d270-3196-4082-90de-6522e75bb2ed");
    assert.deepEqual(bpManifest.modules[0].version, [1, 3, 0]);
    assert.deepEqual(bpManifest.dependencies, [
      { module_name: "@minecraft/server", version: "2.0.0" },
      { uuid: "d94c08d0-020c-4110-b5f3-73de83ca8047", version: [10, 5, 0] },
    ]);
    assert.equal(fs.existsSync(path.join(BP_DIR, "README.md")), false);
    assert.equal(validatePngFile(path.join(BP_DIR, "pack_icon.png")).ok, true);

    for (const rel of FORBIDDEN_BP_SCRIPTS) {
      assert.equal(fs.existsSync(path.join(BP_DIR, rel)), false, `BP must NOT contain ${rel}`);
    }

    // All BP scripts must be strictly 7-bit ASCII UTF-8 LF with zero .remove() in xpClumper.js
    const bpScripts = walkFiles(path.join(BP_DIR, "scripts"), ".js");
    assert.equal(bpScripts.length, 6);
    for (const scriptPath of bpScripts) {
      const raw = fs.readFileSync(scriptPath);
      assert.equal(raw.includes(0x0d), false, `${scriptPath}: must use LF line endings`);
      for (let i = 0; i < raw.length; i++) {
        assert.ok(raw[i] <= 0x7f, `${scriptPath}: contains non-ASCII byte 0x${raw[i].toString(16)} at offset ${i}`);
      }
    }
    const xpSrc = fs.readFileSync(path.join(BP_DIR, "scripts/modules/xpClumper.js"), "utf8");
    assert.equal(xpSrc.includes(".remove("), false, "xpClumper.js must NEVER call .remove()");

    const rpManifest = parseJsonc(fs.readFileSync(path.join(RP_DIR, "manifest.json"), "utf8"), "rp/manifest.json");
    assert.equal(rpManifest.header.uuid, "d94c08d0-020c-4110-b5f3-73de83ca8047");
    assert.deepEqual(rpManifest.header.version, [10, 5, 0]);
    assert.deepEqual(rpManifest.header.min_engine_version, [1, 21, 120]);
    assert.equal(rpManifest.modules[0].uuid, "4ebef8a4-c6c1-40d2-bd50-cfed65e8ab7b");
    assert.deepEqual(rpManifest.modules[0].version, [10, 5, 0]);
    assert.deepEqual(rpManifest.capabilities, ["pbr"]);
    assert.equal("pack_scope" in rpManifest, false);
    assert.equal("pack_scope" in rpManifest.header, false);
    assert.equal("subpacks" in rpManifest, false);
    assert.equal("dependencies" in rpManifest, false);
    assert.equal(validatePngFile(path.join(RP_DIR, "pack_icon.png")).ok, true);
  });

  it("drops all dead/non-FPS RP directories and all 4 low-detail particle/weather texture overrides", () => {
    for (const rel of FORBIDDEN_RP_PATHS) {
      assert.equal(fs.existsSync(path.join(RP_DIR, rel)), false, `RP must NOT contain ${rel}`);
    }
  });

  it("bundles all 14 opaque fast leaf PNGs, exact 14-entry sorted textures_list.json, and full scaled 1.26.70.3 flipbook_textures.json", () => {
    for (const rel of REQUIRED_LEAF_PNGS) {
      const full = path.join(RP_DIR, rel);
      assert.equal(fs.existsSync(full), true, `Missing required leaf texture ${rel}`);
      const pngCheck = validatePngFile(full);
      assert.equal(pngCheck.ok, true, pngCheck.error);
    }

    const texListPath = path.join(RP_DIR, "textures/textures_list.json");
    const texList = parseJsonc(fs.readFileSync(texListPath, "utf8"), texListPath);
    const expectedSorted = REQUIRED_LEAF_PNGS.map((t) => t.replace(/\.png$/, "")).sort();
    assert.equal(texList.length, 14);
    assert.deepEqual(texList, expectedSorted);

    const flipbookPath = path.join(RP_DIR, "textures/flipbook_textures.json");
    const flipbook = parseJsonc(fs.readFileSync(flipbookPath, "utf8"), flipbookPath);
    assert.equal(Array.isArray(flipbook), true);
    assert.ok(flipbook.length > 14, `expected full vanilla flipbook list (> 14 entries), got ${flipbook.length}`);
    assert.equal(flipbook.length, 83);
    for (const entry of flipbook) {
      assert.equal(typeof entry.flipbook_texture, "string");
      assert.equal(typeof entry.atlas_tile, "string");
      assert.ok(entry.ticks_per_frame >= 2 && entry.ticks_per_frame <= 60);
    }
  });

  it("ships authentic vanilla 1.26.70.3 70%-reduced particles with manual lifetime gate, zero-flash size guard, probabilistic small instants, and preserved cues", () => {
    const particlesDir = path.join(RP_DIR, "particles");
    const files = walkFiles(particlesDir, ".json");
    assert.equal(files.length, 190);

    const seenIds = new Set();
    const byId = new Map();
    const texList = new Set(
      parseJsonc(fs.readFileSync(path.join(RP_DIR, "textures/textures_list.json"), "utf8"), "textures_list.json"),
    );

    const molangRe = /\b(?:q|query|v|variable|t|temp|c|context|math)\.[a-z_]/i;
    function assertValidMolang(node, file) {
      if (typeof node === "string") {
        if (molangRe.test(node)) {
          const res = validateMolangExpression(node);
          assert.equal(res.ok, true, `${file}: invalid Molang "${node}" (${res.reason})`);
        }
      } else if (Array.isArray(node)) {
        for (const item of node) assertValidMolang(item, file);
      } else if (node && typeof node === "object") {
        for (const val of Object.values(node)) assertValidMolang(val, file);
      }
    }

    const vanillaTexRe = /^\/?textures\/[a-z0-9_/-]+(?:\.(?:png|tga))?$/i;

    for (const full of files) {
      const rel = path.relative(particlesDir, full).split(path.sep).join("/");
      const parsed = parseJsonc(fs.readFileSync(full, "utf8"), full);
      const desc = parsed?.particle_effect?.description;
      const id = desc?.identifier;
      assert.equal(typeof id, "string", `${rel}: missing particle identifier`);
      assert.equal(seenIds.has(id), false, `${rel}: duplicate particle identifier "${id}"`);
      seenIds.add(id);
      byId.set(id, parsed);

      const components = parsed?.particle_effect?.components ?? {};
      if ("minecraft:particle_motion_collision" in components) {
        assert.equal(
          shouldStripCollision(components["minecraft:particle_motion_collision"]),
          false,
          `${rel}: contains strippable bounce/slide minecraft:particle_motion_collision`,
        );
      }

      const brp = desc?.basic_render_parameters ?? {};
      assert.equal(VANILLA_MATERIALS.has(brp.material), true, `${rel}: invalid material "${brp.material}"`);

      if (!VIRTUAL_PARTICLE_TEXTURES.has(brp.texture)) {
        const normalized = String(brp.texture ?? "").replace(/^\/+/, "").replace(/\.(?:png|tga)$/i, "");
        const localExists = fs.existsSync(path.join(RP_DIR, `${normalized}.png`));
        if (localExists) {
          assert.equal(texList.has(normalized), true, `${rel}: local texture "${brp.texture}" not in textures_list.json`);
        } else {
          assert.equal(
            vanillaTexRe.test(String(brp.texture ?? "")),
            true,
            `${rel}: unbundled texture "${brp.texture}" must be a valid vanilla textures/* path`,
          );
        }
      }

      assertValidMolang(parsed, rel);
    }

    // 1. splashpotionspell: 100 -> 30, crisp vanilla size [0.125, 0.125]
    const splash = byId.get("minecraft:splash_spell_emitter");
    assert.ok(splash, "missing minecraft:splash_spell_emitter");
    assert.equal(splash.particle_effect.components["minecraft:emitter_rate_instant"].num_particles, 30);
    assert.deepEqual(splash.particle_effect.components["minecraft:particle_appearance_billboard"].size, [0.125, 0.125]);
    assert.equal(splash.particle_effect.components["minecraft:particle_motion_collision"]?.expire_on_contact, true);

    // 2. basic_flame: manual max_particles 100 -> 30 + creation-time lifetime gate + zero-flash size guard + NO expiration_expression
    const flame = byId.get("minecraft:basic_flame_particle");
    assert.ok(flame, "missing minecraft:basic_flame_particle");
    assert.equal(flame.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 30);
    assert.equal(
      flame.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
      "math.random(0, 1) < 0.3 ? (Math.random(0.6, 2.0)) : 0.0001",
    );
    assert.equal(
      "expiration_expression" in flame.particle_effect.components["minecraft:particle_lifetime_expression"],
      false,
    );
    assert.match(
      String(flame.particle_effect.components["minecraft:particle_appearance_billboard"].size[0]),
      /^variable\.particle_lifetime <= 0\.0002 \? 0 : \(/,
    );

    // 3. biome_tinted_leaves_particle: manual 2000 -> 600 + lifetime gate + zero-flash size guard
    const leaves = byId.get("minecraft:biome_tinted_leaves_particle");
    assert.ok(leaves, "missing minecraft:biome_tinted_leaves_particle");
    assert.equal(leaves.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 600);
    assert.equal(
      leaves.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
      "math.random(0, 1) < 0.3 ? (15) : 0.0001",
    );
    assert.match(
      String(leaves.particle_effect.components["minecraft:particle_appearance_billboard"].size[0]),
      /^variable\.particle_lifetime <= 0\.0002 \? 0 : \(/,
    );

    // 4. explosion_level: small instant 1 -> probabilistic 0.3 + collision stripped
    const explosion = byId.get("minecraft:explosion_particle");
    assert.ok(explosion, "missing minecraft:explosion_particle");
    assert.equal(
      explosion.particle_effect.components["minecraft:emitter_rate_instant"].num_particles,
      "math.random(0, 1) < 0.3 ? 1 : 0",
    );
    assert.equal("minecraft:particle_motion_collision" in explosion.particle_effect.components, false);

    // 5. totem_particle & totem_manual: preserved cues (NOT probabilistically zeroed / NOT lifetime-gated)
    const totem = byId.get("minecraft:totem_particle");
    assert.ok(totem, "missing minecraft:totem_particle");
    assert.equal(totem.particle_effect.components["minecraft:emitter_rate_steady"].max_particles, 14);
    assert.equal(totem.particle_effect.components["minecraft:emitter_rate_steady"].spawn_rate, 96);
    assert.equal(
      totem.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
      "3.0 + Math.random(0.0, 0.6)",
    );

    const totemManual = byId.get("minecraft:totem_manual");
    assert.ok(totemManual, "missing minecraft:totem_manual");
    assert.equal(totemManual.particle_effect.components["minecraft:emitter_rate_manual"].max_particles, 15);
    assert.equal(
      totemManual.particle_effect.components["minecraft:particle_lifetime_expression"].max_lifetime,
      "3.0 + Math.random(0.0, 0.6)",
    );

    // 6. block_destruct & critical_hit_emitter scaled by 0.3
    const blockDestruct = byId.get("minecraft:block_destruct");
    assert.ok(blockDestruct, "missing minecraft:block_destruct");
    assert.match(
      String(blockDestruct.particle_effect.components["minecraft:emitter_rate_instant"].num_particles),
      /0\.3\)/,
    );
    assert.equal("minecraft:particle_motion_collision" in blockDestruct.particle_effect.components, false);

    const crit = byId.get("minecraft:critical_hit_emitter");
    assert.ok(crit, "missing minecraft:critical_hit_emitter");
    assert.equal(crit.particle_effect.components["minecraft:emitter_rate_steady"].spawn_rate, 156);
    assert.match(
      String(crit.particle_effect.components["minecraft:emitter_rate_steady"].max_particles),
      /0\.3\)/,
    );
  });
});
