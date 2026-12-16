import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { packBillboardGlyphSlots } from "../packs/heartbar/bp/scripts/core/billboardLogic.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const BP_ENTITY_PATH = path.join(REPO_ROOT, "packs/heartbar/bp/entities/ishihb/health_billboard.json");
const RP_ENTITY_PATH = path.join(REPO_ROOT, "packs/heartbar/rp/entity/ishihb/health_billboard.entity.json");
const RP_GEO_PATH = path.join(REPO_ROOT, "packs/heartbar/rp/models/entity/ishihb/health_billboard.geo.json");
const RP_RC_PATH = path.join(
  REPO_ROOT,
  "packs/heartbar/rp/render_controllers/ishihb/health_billboard.render_controllers.json",
);
const RP_GLYPH_DIR = path.join(REPO_ROOT, "packs/heartbar/rp/textures/ishihb");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function decodeRgbaPng(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length >= 33, `${filePath}: PNG too short`);
  assert.ok(buf.subarray(0, 8).equals(PNG_SIGNATURE), `${filePath}: invalid PNG signature`);

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  let sawIend = false;

  let offset = 8;
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    assert.ok(dataEnd + 4 <= buf.length, `${filePath}: truncated chunk ${type}`);
    const data = buf.subarray(dataStart, dataEnd);

    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      sawIend = true;
      break;
    }
    offset = dataEnd + 4;
  }

  assert.equal(sawIend, true, `${filePath}: missing IEND`);
  assert.equal(bitDepth, 8, `${filePath}: expected 8-bit`);
  assert.equal(colorType, 6, `${filePath}: expected RGBA (colorType 6)`);

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * 4;
  assert.equal(inflated.length, (stride + 1) * height, `${filePath}: unexpected inflated length`);

  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    assert.equal(inflated[y * (stride + 1)], 0, `${filePath}: expected filter type 0`);
    inflated.copy(rgba, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1));
  }
  return { width, height, rgba };
}

function evaluateClientMolang(scripts, props, distanceFromCamera) {
  const v = {};
  const q = {
    property: (name) => props[name] ?? 0,
    distance_from_camera: distanceFromCamera,
  };
  const math = {
    clamp: (val, min, max) => Math.min(max, Math.max(min, val)),
    floor: (val) => Math.floor(val),
    mod: (a, b) => a % b,
  };

  const runLines = (lines) => {
    for (const raw of lines) {
      const expr = raw.trim().replace(/;$/, "");
      // Molang boolean comparisons produce 1/0 numerically; JS booleans coerce cleanly in assertions
      const fn = new Function("v", "q", "math", `${expr};`);
      fn(v, q, math);
    }
  };

  runLines(scripts.initialize);
  runLines(scripts.pre_animation);
  return v;
}

describe("Damaged-mob billboard BP & RP assets", () => {
  it("provides 12 valid 16x16 RGBA glyph PNGs with >=2px transparent margins and PBR texture sets", () => {
    const glyphNames = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "slash", "heart"];

    for (const name of glyphNames) {
      const pngPath = path.join(RP_GLYPH_DIR, `glyph_${name}.png`);
      assert.ok(fs.existsSync(pngPath), `missing ${pngPath}`);

      const { width, height, rgba } = decodeRgbaPng(pngPath);
      assert.equal(width, 16, `glyph_${name}.png width`);
      assert.equal(height, 16, `glyph_${name}.png height`);

      let opaqueCount = 0;
      const seenColors = new Set();

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const off = (y * width + x) * 4;
          const r = rgba[off];
          const g = rgba[off + 1];
          const b = rgba[off + 2];
          const a = rgba[off + 3];

          // Strict >= 2px transparent outer margin on all 4 sides (zero mipmap bleed)
          if (x < 2 || x > 13 || y < 2 || y > 13) {
            assert.equal(
              a,
              0,
              `glyph_${name}.png expected transparent margin at (${x},${y}), got alpha ${a}`,
            );
            continue;
          }

          if (a > 0) {
            assert.equal(a, 255, `glyph_${name}.png pixel at (${x},${y}) must be fully opaque`);
            opaqueCount += 1;
            const hex =
              "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
            seenColors.add(hex);
          }
        }
      }

      assert.ok(opaqueCount >= 20, `glyph_${name}.png expected >=20 opaque pixels, got ${opaqueCount}`);
      if (name === "heart") {
        assert.ok(seenColors.has("#1A0404"), "glyph_heart.png missing dark outline #1A0404");
        assert.ok(seenColors.has("#FF1A1A"), "glyph_heart.png missing red core #FF1A1A");
        assert.ok(seenColors.has("#B80000"), "glyph_heart.png missing shading #B80000");
        assert.ok(
          seenColors.has("#FFFFFF") || seenColors.has("#FF9999"),
          "glyph_heart.png missing highlight",
        );
      } else {
        assert.ok(seenColors.has("#FFFFFF"), `glyph_${name}.png missing crisp white core #FFFFFF`);
        assert.ok(seenColors.has("#181818"), `glyph_${name}.png missing dark outline #181818`);
      }

      // Companion PBR texture_set.json
      const tsPath = path.join(RP_GLYPH_DIR, `glyph_${name}.texture_set.json`);
      assert.ok(fs.existsSync(tsPath), `missing ${tsPath}`);
      const ts = JSON.parse(fs.readFileSync(tsPath, "utf8"));
      assert.equal(ts.format_version, "1.16.100");
      assert.equal(ts["minecraft:texture_set"]?.color, `glyph_${name}`);
      assert.deepEqual(ts["minecraft:texture_set"]?.metalness_emissive_roughness, [0, 120, 255]);
    }
  });

  it("defines a 14-bone roll-free geometry with non-s ancestors, north-only single quads, and wide visible bounds", () => {
    const geoDoc = JSON.parse(fs.readFileSync(RP_GEO_PATH, "utf8"));
    const geo = geoDoc["minecraft:geometry"]?.[0];
    assert.ok(geo, "missing minecraft:geometry[0]");
    assert.equal(geo.description.identifier, "geometry.ishihb.health_billboard");
    assert.ok(geo.description.visible_bounds_width >= 4.0);
    assert.ok(Array.isArray(geo.bones) && geo.bones.length <= 16);
    assert.equal(geo.bones.length, 14);

    const ancestorNames = ["root", "billboard_yaw", "billboard_pitch", "center"];
    for (const name of ancestorNames) {
      assert.ok(!name.startsWith("s"), `ancestor bone ${name} must not start with "s"`);
      assert.ok(
        geo.bones.some((b) => b.name === name),
        `missing ancestor bone ${name}`,
      );
    }

    for (let i = 0; i <= 9; i++) {
      const bone = geo.bones.find((b) => b.name === `s${i}`);
      assert.ok(bone, `missing slot bone s${i}`);
      assert.equal(bone.parent, "center");
      assert.equal(bone.cubes.length, 1);
      const cube = bone.cubes[0];
      assert.equal(cube.size[2], 0, `s${i} must be a zero-depth single quad`);
      assert.deepEqual(Object.keys(cube.uv), ["north"], `s${i} must map UV only on north face`);
    }
  });

  it("defines 10 render controllers using s* part_visibility masking (never *) and Geometry.default", () => {
    const rcDoc = JSON.parse(fs.readFileSync(RP_RC_PATH, "utf8"));
    const rcs = rcDoc.render_controllers;
    const expectedIds = [
      "controller.render.ishihb.heart",
      "controller.render.ishihb.slot1",
      "controller.render.ishihb.slot2",
      "controller.render.ishihb.slot3",
      "controller.render.ishihb.slot4",
      "controller.render.ishihb.slot5",
      "controller.render.ishihb.slot6",
      "controller.render.ishihb.slot7",
      "controller.render.ishihb.slot8",
      "controller.render.ishihb.slot9",
    ];
    assert.deepEqual(Object.keys(rcs), expectedIds);

    for (const id of expectedIds) {
      const def = rcs[id];
      assert.equal(def.geometry, "Geometry.default", `${id} must declare Geometry.default`);
      assert.ok(Array.isArray(def.part_visibility), `${id} missing part_visibility`);
      const hasSStarFalse = def.part_visibility.some((entry) => entry["s*"] === false);
      const hasWildcardFalse = def.part_visibility.some((entry) => entry["*"] === false);
      assert.equal(hasSStarFalse, true, `${id} must mask slots with { "s*": false }`);
      assert.equal(hasWildcardFalse, false, `${id} must NEVER use { "*": false }`);
    }
  });

  it("defines a ghost-proof BP entity with zero persistence, inanimate family, breaths solids, and alternating TTL timers", () => {
    const bpDoc = JSON.parse(fs.readFileSync(BP_ENTITY_PATH, "utf8"));
    const ent = bpDoc["minecraft:entity"];
    assert.equal(ent.description.identifier, "ishihb:health_billboard");
    assert.equal(ent.description.is_spawnable, false);
    assert.equal(ent.description.is_summonable, true);
    assert.equal(ent.description.is_experimental, false);
    assert.equal(ent.description.properties["ishihb:hp"].default, 0);
    assert.equal(ent.description.properties["ishihb:hp"].client_sync, true);
    assert.equal(ent.description.properties["ishihb:max_hp"].default, 20);
    assert.equal(ent.description.properties["ishihb:max_hp"].client_sync, true);

    const rawText = fs.readFileSync(BP_ENTITY_PATH, "utf8");
    assert.ok(!rawText.includes("minecraft:persistent"), "billboard must NEVER be persistent");
    assert.ok(!rawText.includes("minecraft:nameable"), "billboard must NEVER be nameable");

    assert.ok(ent.components["minecraft:type_family"].family.includes("inanimate"));
    assert.equal(ent.components["minecraft:breathable"].breathes_solids, true);

    assert.equal(ent.component_groups["ishihb:ttl_a"]["minecraft:timer"].time_down_event.event, "ishihb:expire");
    assert.equal(ent.component_groups["ishihb:ttl_b"]["minecraft:timer"].time_down_event.event, "ishihb:expire");
    assert.ok("minecraft:instant_despawn" in ent.component_groups["ishihb:despawn_now"]);
    assert.ok(ent.events["ishihb:expire"].add.component_groups.includes("ishihb:despawn_now"));
  });

  it("evaluates RP client entity Molang pre_animation identically to packBillboardGlyphSlots and enforces 64-block cutoff", () => {
    const rawText = fs.readFileSync(RP_ENTITY_PATH, "utf8");
    assert.ok(!rawText.includes("%"), "RP client entity Molang must contain zero % operators");
    assert.ok(rawText.includes("math.mod"), "RP client entity Molang must use math.mod");
    assert.ok(rawText.includes("64.0"), "RP client entity Molang must enforce 64.0 distance cutoff");

    const rpDoc = JSON.parse(rawText);
    const desc = rpDoc["minecraft:client_entity"].description;
    assert.equal(desc.materials.default, "entity_alphatest");
    assert.ok(
      desc.scripts.initialize.some((line) => line.includes("v.visible")),
      "initialize must zero-init v.visible",
    );

    const pairs = [
      [1, 1],
      [9, 100],
      [14, 20],
      [85, 100],
      [499, 500],
      [9, 9999],
      [9998, 9999],
      [0, 20],
    ];

    for (const [hp, maxHp] of pairs) {
      const expected = packBillboardGlyphSlots(hp, maxHp);
      const v = evaluateClientMolang(desc.scripts, { "ishihb:hp": hp, "ishihb:max_hp": maxHp }, 12.0);
      assert.equal(Boolean(v.visible), expected.visible, `Molang visible mismatch for ${hp}/${maxHp}`);
      assert.equal(Boolean(v.in_range), true, `Molang in_range should be true at 12.0 blocks`);
      assert.equal(v.len, expected.len, `Molang len mismatch for ${hp}/${maxHp}`);
      assert.ok(
        Math.abs(v.center_x - expected.centerX) < 1e-9,
        `Molang center_x mismatch for ${hp}/${maxHp}`,
      );

      if (expected.visible) {
        const molangSlots = [v.c1, v.c2, v.c3, v.c4, v.c5, v.c6, v.c7, v.c8, v.c9].slice(0, v.len);
        assert.deepEqual(molangSlots, expected.slots, `Molang slots mismatch for ${hp}/${maxHp}`);
      }
    }

    // Verify exact 64.0 vs 64.01 camera distance cutoff
    const at64 = evaluateClientMolang(desc.scripts, { "ishihb:hp": 10, "ishihb:max_hp": 20 }, 64.0);
    const past64 = evaluateClientMolang(desc.scripts, { "ishihb:hp": 10, "ishihb:max_hp": 20 }, 64.01);
    assert.equal(Boolean(at64.in_range), true);
    assert.equal(Boolean(past64.in_range), false);
  });
});
