import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GLYPH_E8_PATH = path.resolve(__dirname, "../../packs/heartbar/rp/font/glyph_E8.png");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function decodeRgbaPng(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.ok(buf.length >= 33, "PNG file too short");
  assert.ok(buf.subarray(0, 8).equals(PNG_SIGNATURE), "invalid PNG signature");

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
    assert.ok(dataEnd + 4 <= buf.length, `truncated PNG chunk ${type}`);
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

  assert.equal(sawIend, true, "missing IEND chunk");
  assert.equal(bitDepth, 8, "expected 8-bit PNG");
  assert.equal(colorType, 6, "expected RGBA PNG (colorType 6)");

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * 4;
  assert.equal(inflated.length, (stride + 1) * height, "unexpected inflated PNG scanline byte length");

  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const filterType = inflated[y * (stride + 1)];
    assert.equal(filterType, 0, `expected PNG filter type 0 on row ${y}`);
    inflated.copy(rgba, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1));
  }

  return { width, height, bitDepth, colorType, rgba };
}

function getPixelHex(rgba, width, x, y) {
  const off = (y * width + x) * 4;
  const r = rgba[off];
  const g = rgba[off + 1];
  const b = rgba[off + 2];
  const a = rgba[off + 3];
  const hex =
    "#" +
    [r, g, b]
      .map((v) => v.toString(16).padStart(2, "0").toUpperCase())
      .join("");
  return { r, g, b, a, hex };
}

describe("glyph_E8.png PUA heart atlas", () => {
  it("is a valid 256x256 RGBA PNG with crisp heart pixels in cell (0,0) and 255 transparent cells", () => {
    const { width, height, bitDepth, colorType, rgba } = decodeRgbaPng(GLYPH_E8_PATH);

    assert.equal(width, 256);
    assert.equal(height, 256);
    assert.equal(bitDepth, 8);
    assert.equal(colorType, 6);

    const seenColors = new Set();
    let opaqueCount = 0;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const px = getPixelHex(rgba, width, x, y);

        // All other 255 cells (outside 16x16 cell (0,0)) must be 100% transparent
        if (x >= 16 || y >= 16) {
          assert.equal(px.a, 0, `expected transparent pixel outside cell (0,0) at (${x}, ${y})`);
          continue;
        }

        // Outer margin of cell (0,0): x < 2 || x > 12 || y < 3 || y > 12 must be transparent (no mipmap bleed)
        if (x < 2 || x > 12 || y < 3 || y > 12) {
          assert.equal(px.a, 0, `expected transparent margin pixel in cell (0,0) at (${x}, ${y})`);
          continue;
        }

        if (px.a > 0) {
          assert.equal(px.a, 255, `heart pixel at (${x}, ${y}) should be fully opaque`);
          opaqueCount += 1;
          seenColors.add(px.hex);
        }
      }
    }

    assert.ok(opaqueCount >= 50, `expected substantial opaque heart sprite, got ${opaqueCount} pixels`);
    assert.ok(seenColors.has("#1A0404"), "missing dark outline (#1A0404)");
    assert.ok(seenColors.has("#FF1A1A"), "missing bright red core (#FF1A1A)");
    assert.ok(seenColors.has("#B80000"), "missing darker red shading (#B80000)");
    assert.ok(
      seenColors.has("#FFFFFF") || seenColors.has("#FF9999"),
      "missing specular highlight (#FFFFFF / #FF9999)",
    );
  });
});
