import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../../tools/lib/jsonc.mjs";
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
  "biomes_client.json",
  "sounds.json",
  "contents.json",
  "textures/blocks/grass_side_snowed.png",
  "textures/terrain_texture.json",
];

const FORBIDDEN_BLOCK_KEYS = [
  "grass",
  "grass_path",
  "mycelium",
  "warped_nylium",
  "crimson_nylium",
  "podzol",
  "fire",
  "soul_fire",
];

describe("reduced-visuals manifests, icons & clean RP layout", () => {
  it("preserves exact BP/RP UUIDs, versions, PBR capability, and zero bloat files", () => {
    const bpManifest = parseJsonc(fs.readFileSync(path.join(BP_DIR, "manifest.json"), "utf8"), "bp/manifest.json");
    assert.equal(bpManifest.header.uuid, "20d19cbc-5ae2-4eab-8053-a08cd9a689d3");
    assert.deepEqual(bpManifest.header.version, [1, 2, 1]);
    assert.deepEqual(bpManifest.header.min_engine_version, [1, 21, 120]);
    assert.equal(bpManifest.modules[0].uuid, "2ab2d270-3196-4082-90de-6522e75bb2ed");
    assert.deepEqual(bpManifest.modules[0].version, [1, 2, 1]);
    assert.deepEqual(bpManifest.dependencies, [
      { module_name: "@minecraft/server", version: "2.1.0" },
      { module_name: "@minecraft/server-ui", version: "2.0.0" },
      { uuid: "d94c08d0-020c-4110-b5f3-73de83ca8047", version: [10, 3, 1] },
    ]);
    assert.equal(fs.existsSync(path.join(BP_DIR, "README.md")), false);
    assert.equal(validatePngFile(path.join(BP_DIR, "pack_icon.png")).ok, true);

    const rpManifest = parseJsonc(fs.readFileSync(path.join(RP_DIR, "manifest.json"), "utf8"), "rp/manifest.json");
    assert.equal(rpManifest.header.uuid, "d94c08d0-020c-4110-b5f3-73de83ca8047");
    assert.deepEqual(rpManifest.header.version, [10, 3, 1]);
    assert.deepEqual(rpManifest.header.min_engine_version, [1, 21, 120]);
    assert.equal(rpManifest.modules[0].uuid, "4ebef8a4-c6c1-40d2-bd50-cfed65e8ab7b");
    assert.deepEqual(rpManifest.modules[0].version, [10, 3, 1]);
    assert.deepEqual(rpManifest.capabilities, ["pbr"]);
    assert.equal("pack_scope" in rpManifest, false);
    assert.equal("pack_scope" in rpManifest.header, false);
    assert.equal("dependencies" in rpManifest, false);
    assert.equal(validatePngFile(path.join(RP_DIR, "pack_icon.png")).ok, true);
  });

  it("drops all broken, dead, non-FPS RP directories/files and omits Better-Grass/fire overrides", () => {
    for (const rel of FORBIDDEN_RP_PATHS) {
      assert.equal(fs.existsSync(path.join(RP_DIR, rel)), false, `RP must NOT contain ${rel}`);
    }

    const blocksJsonPath = path.join(RP_DIR, "blocks.json");
    if (fs.existsSync(blocksJsonPath)) {
      const blocks = parseJsonc(fs.readFileSync(blocksJsonPath, "utf8"), blocksJsonPath);
      for (const key of FORBIDDEN_BLOCK_KEYS) {
        assert.equal(key in blocks, false, `blocks.json must NOT contain "${key}"`);
      }
    }
  });

  it("bundles all 14 opaque fast leaf PNGs, environment/particle PNGs, textures_list.json, and valid flipbook_textures.json", () => {
    const expectedTextures = [
      ...REQUIRED_LEAF_PNGS,
      "textures/environment/rain_splash.png",
      "textures/environment/weather.png",
      "textures/particle/campfire_smoke.png",
      "textures/particle/particles.png",
    ];
    for (const rel of expectedTextures) {
      const full = path.join(RP_DIR, rel);
      assert.equal(fs.existsSync(full), true, `Missing required texture ${rel}`);
      const pngCheck = validatePngFile(full);
      assert.equal(pngCheck.ok, true, pngCheck.error);
    }

    const texListPath = path.join(RP_DIR, "textures/textures_list.json");
    const texList = parseJsonc(fs.readFileSync(texListPath, "utf8"), texListPath);
    const expectedSorted = expectedTextures.map((t) => t.replace(/\.png$/, "")).sort();
    assert.deepEqual(texList, expectedSorted);

    const flipbookPath = path.join(RP_DIR, "textures/flipbook_textures.json");
    const flipbook = parseJsonc(fs.readFileSync(flipbookPath, "utf8"), flipbookPath);
    assert.equal(Array.isArray(flipbook), true);
    assert.equal(flipbook.length, 14);
    for (const entry of flipbook) {
      assert.equal(typeof entry.flipbook_texture, "string");
      assert.equal(typeof entry.atlas_tile, "string");
      assert.ok(entry.ticks_per_frame >= 3);
    }
  });

  it("ensures all 191 migrated particles (including 26.50/26.70 poplar & sulfur particles) have unique IDs, zero motion_collision, valid material/texture, and valid Molang", () => {
    const particlesDir = path.join(RP_DIR, "particles");
    const files = fs.readdirSync(particlesDir).filter((f) => f.endsWith(".json")).sort();
    assert.equal(files.length, 191);

    const requiredRestored = [
      "geyser_base.json",
      "geyser_plume.json",
      "geyser_poof.json",
      "noxious_gas_particle.json",
      "orange_poplar_leaves_particle.json",
      "red_poplar_leaves_particle.json",
      "sulfur_bubble_particle.json",
      "sulfur_cube_particle.json",
      "yellow_poplar_leaves_particle.json",
    ];
    for (const reqFile of requiredRestored) {
      assert.equal(files.includes(reqFile), true, `Missing restored 26.50/26.70 particle ${reqFile}`);
    }

    const seenIds = new Set();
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

    const vanillaParticleTexRe = /^\/?textures\/particle\/[a-z0-9_/-]+(?:\.(?:png|tga))?$/i;

    for (const file of files) {
      const full = path.join(particlesDir, file);
      const parsed = parseJsonc(fs.readFileSync(full, "utf8"), full);
      const desc = parsed?.particle_effect?.description;
      const id = desc?.identifier;
      assert.equal(typeof id, "string", `${file}: missing particle identifier`);
      assert.equal(seenIds.has(id), false, `${file}: duplicate particle identifier "${id}"`);
      seenIds.add(id);

      const components = parsed?.particle_effect?.components ?? {};
      assert.equal(
        "minecraft:particle_motion_collision" in components,
        false,
        `${file}: must NOT contain minecraft:particle_motion_collision`,
      );

      const brp = desc?.basic_render_parameters ?? {};
      assert.equal(VANILLA_MATERIALS.has(brp.material), true, `${file}: invalid material "${brp.material}"`);

      if (!VIRTUAL_PARTICLE_TEXTURES.has(brp.texture)) {
        const normalized = String(brp.texture ?? "").replace(/^\/+/, "").replace(/\.(?:png|tga)$/i, "");
        const localExists = fs.existsSync(path.join(RP_DIR, `${normalized}.png`));
        if (localExists) {
          assert.equal(texList.has(normalized), true, `${file}: local texture "${brp.texture}" not in textures_list.json`);
        } else {
          assert.equal(
            vanillaParticleTexRe.test(String(brp.texture ?? "")),
            true,
            `${file}: unbundled texture "${brp.texture}" must be a valid vanilla textures/particle/* path`,
          );
        }
      }

      assertValidMolang(parsed, file);
    }
  });
});
