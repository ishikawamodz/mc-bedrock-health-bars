import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJsonc } from "../tools/lib/jsonc.mjs";
import {
  createZipBuffer,
  listZipEntries,
  readZipEntries,
  writeZipFile,
} from "../tools/lib/zip.mjs";
import { checkManifests } from "../tools/checks/manifests.mjs";
import { checkScripts } from "../tools/checks/scripts.mjs";
import { checkXref } from "../tools/checks/xref.mjs";
import { packagePacks, verifyArchive } from "../tools/package.mjs";

function makeTempDir(prefix = "mc-verify-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(root, relPath, content) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

function createValidPng(width = 4, height = 4) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

function buildValidV2Heartbar(packsDir) {
  const bpHeaderUuid = crypto.randomUUID();
  const bpDataUuid = crypto.randomUUID();
  const bpScriptUuid = crypto.randomUUID();
  const rpHeaderUuid = crypto.randomUUID();
  const rpResUuid = crypto.randomUUID();

  writeFile(
    packsDir,
    "heartbar/bp/manifest.json",
    JSON.stringify(
      {
        format_version: 2,
        header: {
          name: "pack.name",
          description: "pack.description",
          uuid: bpHeaderUuid,
          version: [0, 1, 0],
          min_engine_version: [1, 21, 90],
        },
        modules: [
          { type: "data", uuid: bpDataUuid, version: [0, 1, 0] },
          {
            type: "script",
            language: "javascript",
            uuid: bpScriptUuid,
            entry: "scripts/main.js",
            version: [0, 1, 0],
          },
        ],
        dependencies: [
          { module_name: "@minecraft/server", version: "2.0.0" },
          { uuid: rpHeaderUuid, version: [0, 1, 0] },
        ],
      },
      null,
      2,
    ),
  );
  writeFile(packsDir, "heartbar/bp/texts/languages.json", '["en_US"]\n');
  writeFile(packsDir, "heartbar/bp/texts/en_US.lang", "pack.name=HeartBar BP\npack.description=Test BP\n");
  writeFile(packsDir, "heartbar/bp/pack_icon.png", createValidPng(16, 16));
  writeFile(
    packsDir,
    "heartbar/bp/scripts/helper.js",
    'export function ping() { return "https://example.com // not a comment"; }\n',
  );
  writeFile(
    packsDir,
    "heartbar/bp/scripts/main.js",
    [
      "// Commented out: import 'bad-module'; require('fs');",
      'import { world } from "@minecraft/server";',
      'import { ping } from "./helper.js";',
      "world.afterEvents.worldLoad.subscribe(() => { void ping(); });",
      "",
    ].join("\n"),
  );

  writeFile(
    packsDir,
    "heartbar/rp/manifest.json",
    JSON.stringify(
      {
        format_version: 2,
        header: {
          name: "pack.name",
          description: "pack.description",
          uuid: rpHeaderUuid,
          version: [0, 1, 0],
          min_engine_version: [1, 21, 90],
        },
        modules: [{ type: "resources", uuid: rpResUuid, version: [0, 1, 0] }],
        capabilities: ["pbr"],
      },
      null,
      2,
    ),
  );
  writeFile(packsDir, "heartbar/rp/texts/languages.json", '["en_US"]\n');
  writeFile(packsDir, "heartbar/rp/texts/en_US.lang", "pack.name=HeartBar RP\npack.description=Test RP\n");
  writeFile(packsDir, "heartbar/rp/pack_icon.png", createValidPng(16, 16));

  return { bpHeaderUuid, bpDataUuid, bpScriptUuid, rpHeaderUuid, rpResUuid };
}

describe("JSONC parser", () => {
  it("strips line and block comments without corrupting URLs or escaped quotes", () => {
    const input = [
      "{",
      '  // line comment',
      '  "url": "https://example.com/a//b/*c*/",',
      '  "escaped": "hello \\"world\\" // keep",',
      "  /* multi-line",
      "     comment */",
      '  "ok": true',
      "}",
    ].join("\n");
    const parsed = parseJsonc(input, "sample.jsonc");
    assert.deepEqual(parsed, {
      url: "https://example.com/a//b/*c*/",
      escaped: 'hello "world" // keep',
      ok: true,
    });
  });

  it("rejects malformed JSON and preserves exact line number after multi-line comments", () => {
    const input = [
      "{",
      "  /*",
      "   * line 3",
      "   * line 4",
      "   */",
      '  "a": 1,',
      '  "broken": @@@',
      "}",
    ].join("\n");

    assert.throws(
      () => parseJsonc(input, "broken.jsonc"),
      (err) => {
        assert.match(err.message, /broken\.jsonc:7:/);
        return true;
      },
    );
  });

  it("rejects trailing commas with accurate filePath:line:col", () => {
    const input = [
      "{",
      "  /* comment line 2",
      "     comment line 3 */",
      '  "items": [1, 2,],',
      "}",
    ].join("\n");

    assert.throws(
      () => parseJsonc(input, "trailing.json"),
      (err) => {
        assert.match(err.message, /trailing\.json:4:17:.*Trailing comma/i);
        return true;
      },
    );
  });
});

describe("Manifest verifier", () => {
  it("passes valid format_version 2 with @minecraft/server SemVer string AND format_version 3", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);

      // Add a format_version 3 third-party RP under packs/optimized/
      writeFile(
        packsDir,
        "optimized/thirdparty_v3/manifest.json",
        JSON.stringify(
          {
            format_version: 3,
            header: {
              name: "Third Party V3 Pack",
              description: "Format version 3 SemVer pack",
              uuid: crypto.randomUUID(),
              version: "1.2.3",
              min_engine_version: "1.21.90",
            },
            modules: [
              {
                type: "resources",
                uuid: crypto.randomUUID(),
                version: "1.2.3",
              },
            ],
            dependencies: [
              {
                module_name: "@minecraft/server",
                version: "2.0.0",
              },
            ],
          },
          null,
          2,
        ),
      );

      // Add an empty container folder to ensure it is cleanly ignored
      fs.mkdirSync(path.join(packsDir, "optimized", "empty_dir"), { recursive: true });

      const res = checkManifests(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
      assert.equal(res.filesChecked, 3);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches duplicate UUIDs across packs", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      const ids = buildValidV2Heartbar(packsDir);
      const rpManifestPath = path.join(packsDir, "heartbar/rp/manifest.json");
      const rpManifest = JSON.parse(fs.readFileSync(rpManifestPath, "utf8"));
      rpManifest.modules[0].uuid = ids.bpDataUuid;
      fs.writeFileSync(rpManifestPath, JSON.stringify(rpManifest, null, 2));

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /duplicate UUID/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches BP <-> RP dependency version mismatch", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      const bpManifestPath = path.join(packsDir, "heartbar/bp/manifest.json");
      const bpManifest = JSON.parse(fs.readFileSync(bpManifestPath, "utf8"));
      bpManifest.dependencies[1].version = [0, 2, 0];
      fs.writeFileSync(bpManifestPath, JSON.stringify(bpManifest, null, 2));

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /version mismatch/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches missing localization keys in en_US.lang", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/texts/en_US.lang", "pack.name=HeartBar RP\n");

      const res = checkManifests(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /pack\.description/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Script ESM & import verifier", () => {
  it("passes valid ESM scripts even in external /tmp fixture without package.json", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      const res = checkScripts(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
      assert.equal(res.filesChecked, 2);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches broken relative JS imports", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/bp/scripts/main.js",
        'import { missing } from "./does_not_exist.js";\nvoid missing;\n',
      );
      const res = checkScripts(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /broken relative import/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches disallowed bare imports and protocol imports", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/bp/scripts/main.js",
        'import _ from "lodash";\nimport fs from "node:fs";\nvoid _;\nvoid fs;\n',
      );
      const res = checkScripts(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /disallowed bare import "lodash"/i.test(e)));
      assert.ok(res.errors.some((e) => /protocol import "node:fs"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches CommonJS require() usage", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/bp/scripts/main.js",
        'const x = require("./helper.js");\nvoid x;\n',
      );
      const res = checkScripts(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /require\(\)/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Cross-reference, PNG, Molang & vanilla-override verifier", () => {
  it("resolves extensionless RP textures (.png and .tga), custom material inheritance, and valid Molang", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);

      writeFile(packsDir, "heartbar/rp/textures/heartbar/bar.png", createValidPng(8, 8));
      writeFile(packsDir, "heartbar/rp/textures/heartbar/alt.tga", Buffer.alloc(32));
      writeFile(
        packsDir,
        "heartbar/rp/textures/textures_list.json",
        JSON.stringify(["textures/heartbar/bar", "textures/heartbar/alt"]),
      );
      writeFile(
        packsDir,
        "heartbar/rp/materials/entity.material",
        JSON.stringify({
          materials: {
            version: "1.0.0",
            "heartbar_billboard:entity_alphatest": {
              "+states": ["DisableCulling"],
            },
          },
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/models/entity/billboard.geo.json",
        JSON.stringify({
          format_version: "1.12.0",
          "minecraft:geometry": [
            {
              description: { identifier: "geometry.heartbar.billboard" },
              bones: [],
            },
          ],
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/render_controllers/billboard.render_controllers.json",
        JSON.stringify({
          format_version: "1.8.0",
          render_controllers: {
            "controller.render.heartbar_billboard": {
              geometry: "Geometry.default",
              materials: [{ "*": "Material.default" }],
              textures: ["Texture.default"],
              part_visibility: [{ "*": "query.distance_from_camera <= 64.0" }],
            },
          },
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/entity/billboard.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:billboard",
              materials: { default: "heartbar_billboard" },
              textures: { default: "textures/heartbar/bar", alt: "textures/heartbar/alt" },
              geometry: { default: "geometry.heartbar.billboard" },
              render_controllers: [
                { "controller.render.heartbar_billboard": "query.distance_from_camera <= 64.0" },
              ],
            },
          },
        }),
      );

      const res = checkXref(packsDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches missing RP texture reference", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/rp/entity/billboard.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:billboard",
              textures: { default: "textures/heartbar/missing_tex" },
            },
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /missing asset "textures\/heartbar\/missing_tex"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches broken Molang parentheses", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/rp/render_controllers/bad.render_controllers.json",
        JSON.stringify({
          format_version: "1.8.0",
          render_controllers: {
            "controller.render.bad": {
              part_visibility: [{ "*": "(query.distance_from_camera <= 64.0" }],
            },
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /invalid Molang/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches vanilla player.json override inside packs/heartbar/", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/bp/entities/player.json",
        JSON.stringify({
          format_version: "1.21.0",
          "minecraft:entity": { description: { identifier: "minecraft:player" } },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /vanilla player override/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches invalid PNG headers and truncated PNG stubs", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/pack_icon.png", Buffer.alloc(64, 0x41));
      writeFile(packsDir, "heartbar/bp/pack_icon.png", Buffer.from("short"));

      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /invalid PNG magic signature/i.test(e)));
      assert.ok(res.errors.some((e) => /file too short/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("accepts PUA font pages (glyph_E0..glyph_F8) and rejects vanilla font overrides in packs/heartbar/rp/", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/font/glyph_E8.png", createValidPng(256, 256));
      writeFile(packsDir, "heartbar/rp/font/glyph_E0.png", createValidPng(256, 256));
      writeFile(packsDir, "heartbar/rp/font/glyph_F8.png", createValidPng(256, 256));

      const okRes = checkXref(packsDir);
      assert.equal(okRes.ok, true, okRes.errors.join("\n"));

      writeFile(packsDir, "heartbar/rp/font/glyph_00.png", createValidPng(256, 256));
      writeFile(packsDir, "heartbar/rp/font/default8.png", createValidPng(128, 128));

      const badRes = checkXref(packsDir);
      assert.equal(badRes.ok, false);
      assert.ok(badRes.errors.some((e) => /vanilla font override "font\/glyph_00\.png"/i.test(e)));
      assert.ok(badRes.errors.some((e) => /vanilla font override "font\/default8\.png"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches missing RP animation reference in packs/heartbar/", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/rp/entity/billboard.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:billboard",
              animations: { face: "animation.ishihb.does_not_exist" },
            },
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /undefined animation "animation\.ishihb\.does_not_exist"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches broken texture_set.json color reference", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/rp/textures/ishihb/glyph_0.texture_set.json",
        JSON.stringify({
          format_version: "1.16.100",
          "minecraft:texture_set": {
            color: "glyph_missing",
            metalness_emissive_roughness: [0, 120, 255],
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /texture_set color "glyph_missing" references missing texture/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches entity texture missing from textures/textures_list.json", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/textures/ishihb/a.png", createValidPng(8, 8));
      writeFile(packsDir, "heartbar/rp/textures/ishihb/b.png", createValidPng(8, 8));
      writeFile(
        packsDir,
        "heartbar/rp/textures/textures_list.json",
        JSON.stringify(["textures/ishihb/a"]),
      );
      writeFile(
        packsDir,
        "heartbar/rp/entity/billboard.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:billboard",
              textures: { a: "textures/ishihb/a", b: "textures/ishihb/b" },
            },
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /entity texture "b".*not listed in textures\/textures_list\.json/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("catches undefined Texture.<key> token inside a render controller referenced by an entity", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/textures/ishihb/ok.png", createValidPng(8, 8));
      writeFile(
        packsDir,
        "heartbar/rp/models/entity/b.geo.json",
        JSON.stringify({
          format_version: "1.12.0",
          "minecraft:geometry": [{ description: { identifier: "geometry.ishihb.b" }, bones: [] }],
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/render_controllers/b.render_controllers.json",
        JSON.stringify({
          format_version: "1.10.0",
          render_controllers: {
            "controller.render.ishihb.b": {
              geometry: "Geometry.default",
              materials: [{ "*": "Material.default" }],
              textures: ["Texture.missing"],
            },
          },
        }),
      );
      writeFile(
        packsDir,
        "heartbar/rp/entity/b.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:b",
              materials: { default: "entity_alphatest" },
              textures: { ok: "textures/ishihb/ok" },
              geometry: { default: "geometry.ishihb.b" },
              render_controllers: ["controller.render.ishihb.b"],
            },
          },
        }),
      );
      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(res.errors.some((e) => /undefined entity texture "Texture\.missing"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("rejects illegal % modulo operator in Molang while allowing '%' inside single-quoted literals", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(
        packsDir,
        "heartbar/rp/entity/quoted.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:quoted",
              scripts: {
                pre_animation: ["v.tag = q.property('ishihb:hp') == 100 ? '100%' : '0%';"],
              },
            },
          },
        }),
      );
      const okRes = checkXref(packsDir);
      assert.equal(okRes.ok, true, okRes.errors.join("\n"));

      writeFile(
        packsDir,
        "heartbar/rp/entity/badmod.entity.json",
        JSON.stringify({
          format_version: "1.10.0",
          "minecraft:client_entity": {
            description: {
              identifier: "ishihb:badmod",
              scripts: {
                pre_animation: ["v.ones = v.hp % 10;"],
              },
            },
          },
        }),
      );
      const badRes = checkXref(packsDir);
      assert.equal(badRes.ok, false);
      assert.ok(badRes.errors.some((e) => /illegal modulo operator "%"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Pure-Node ZIP & packager verification", () => {
  it("performs byte-for-byte round-trip ZIP decompression for DEFLATE and STORE entries", () => {
    const compressible = Buffer.from("hello bedrock ".repeat(200), "utf8");
    const tiny = Buffer.from([1, 2, 3, 4]);
    const binary = createValidPng(8, 8);

    const zipBuf = createZipBuffer([
      { name: "manifest.json", data: compressible },
      { name: "tiny.bin", data: tiny },
      { name: "pack_icon.png", data: binary },
    ]);

    const listed = listZipEntries(zipBuf);
    assert.equal(listed.length, 3);
    const manifestMeta = listed.find((e) => e.name === "manifest.json");
    const tinyMeta = listed.find((e) => e.name === "tiny.bin");
    assert.equal(manifestMeta?.method, 8, "compressible payload should use DEFLATE (8)");
    assert.equal(tinyMeta?.method, 0, "tiny payload should fall back to STORE (0)");

    const extracted = readZipEntries(zipBuf);
    assert.deepEqual(extracted.get("manifest.json"), compressible);
    assert.deepEqual(extracted.get("tiny.bin"), tiny);
    assert.deepEqual(extracted.get("pack_icon.png"), binary);
  });

  it("catches bad ZIP root geometry on .mcpack and .mcaddon", () => {
    const tmp = makeTempDir();
    try {
      const badMcpack = path.join(tmp, "bad.mcpack");
      writeZipFile(badMcpack, [{ name: "nested/manifest.json", data: "{}" }]);
      const res1 = verifyArchive(badMcpack, "mcpack", ["manifest.json"]);
      assert.equal(res1.ok, false);
      assert.ok(res1.errors.some((e) => /manifest\.json.*strictly at ZIP root/i.test(e)));

      const badMcaddon = path.join(tmp, "bad.mcaddon");
      writeZipFile(badMcaddon, [{ name: "manifest.json", data: "{}" }]);
      const res2 = verifyArchive(badMcaddon, "mcaddon", ["hb_bp/manifest.json", "hb_rp/manifest.json"]);
      assert.equal(res2.ok, false);
      assert.ok(res2.errors.some((e) => /must not have a root-level "manifest\.json"/i.test(e)));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("packages paired bp/rp into .mcpack + .mcaddon and verifies exact contents", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      const distDir = path.join(tmp, "dist");
      buildValidV2Heartbar(packsDir);
      // Drop OS junk file inside pack to ensure packager excludes it
      writeFile(packsDir, "heartbar/bp/.DS_Store", "junk");

      const res = packagePacks(packsDir, distDir);
      assert.equal(res.ok, true, res.errors.join("\n"));
      assert.equal(res.artifacts.length, 3);

      const addonEntries = readZipEntries(path.join(distDir, "heartbar.mcaddon"));
      assert.ok(addonEntries.has("heartbar_bp/manifest.json"));
      assert.ok(addonEntries.has("heartbar_rp/manifest.json"));
      assert.ok(!addonEntries.has("heartbar_bp/.DS_Store"));
      assert.deepEqual(
        addonEntries.get("heartbar_bp/pack_icon.png"),
        fs.readFileSync(path.join(packsDir, "heartbar/bp/pack_icon.png")),
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Particle texture_list XRef & Markdown UTF-8 hygiene", () => {
  it("catches a particle texture missing from textures/textures_list.json", () => {
    const tmp = makeTempDir();
    try {
      const packsDir = path.join(tmp, "packs");
      buildValidV2Heartbar(packsDir);
      writeFile(packsDir, "heartbar/rp/textures/ishihb/listed.png", createValidPng(8, 8));
      writeFile(packsDir, "heartbar/rp/textures/ishihb/unlisted.png", createValidPng(8, 8));
      writeFile(
        packsDir,
        "heartbar/rp/textures/textures_list.json",
        JSON.stringify(["textures/ishihb/listed"]),
      );
      writeFile(
        packsDir,
        "heartbar/rp/particles/ishihb/test.particle.json",
        JSON.stringify({
          format_version: "1.10.0",
          particle_effect: {
            description: {
              identifier: "ishihb:test_delta",
              basic_render_parameters: {
                material: "particles_alpha",
                texture: "textures/ishihb/unlisted",
              },
            },
            components: {},
          },
        }),
      );

      const res = checkXref(packsDir);
      assert.equal(res.ok, false);
      assert.ok(
        res.errors.some((e) => /particle texture "textures\/ishihb\/unlisted".*not listed in textures\/textures_list\.json/i.test(e)),
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("ensures repo Markdown docs are valid UTF-8 with zero NUL or control bytes", () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (const rel of ["README.md", "CLAUDE.md", "GEMINI.md", "PROGRESS.md"]) {
      const fullPath = path.join(repoRoot, rel);
      const raw = fs.readFileSync(fullPath);
      const text = decoder.decode(raw);
      assert.ok(text.length > 0, `${rel} must not be empty`);
      for (let i = 0; i < raw.length; i++) {
        const byte = raw[i];
        const allowedControl = byte === 0x09 || byte === 0x0a || byte === 0x0d;
        assert.ok(
          byte >= 0x20 || allowedControl,
          `${rel} contains disallowed control/NUL byte 0x${byte.toString(16).padStart(2, "0")} at offset ${i}`,
        );
      }
    }
  });
});

