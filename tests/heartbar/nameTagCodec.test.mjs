import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HEART_GLYPH } from "../../packs/heartbar/bp/scripts/core/healthFormat.js";
import {
  composePlayerNameTag,
  hasHealthLine,
  stripHealthLine,
} from "../../packs/heartbar/bp/scripts/core/nameTagCodec.js";

const SAMPLE_LINE = `\u00a7r${HEART_GLYPH} \u00a7f20/20`;

describe("nameTagCodec", () => {
  it("detects health line markers accurately via hasHealthLine", () => {
    assert.equal(hasHealthLine(SAMPLE_LINE), true);
    assert.equal(hasHealthLine(`MOO\n${SAMPLE_LINE}`), true);
    assert.equal(hasHealthLine("MOO"), false);
    assert.equal(hasHealthLine(""), false);
    assert.equal(hasHealthLine(undefined), false);
  });

  it("strips standalone, appended, and duplicate health lines while preserving multi-line custom names", () => {
    assert.equal(stripHealthLine(SAMPLE_LINE), "");
    assert.equal(stripHealthLine(`MOO\n${SAMPLE_LINE}`), "MOO");
    assert.equal(stripHealthLine(`[VIP] Zaijan\nGuild Leader\n${SAMPLE_LINE}`), "[VIP] Zaijan\nGuild Leader");
    assert.equal(
      stripHealthLine(`MOO\n${SAMPLE_LINE}\n\u00a7r${HEART_GLYPH} \u00a7f15/20`),
      "MOO",
    );
    assert.equal(stripHealthLine("Plain Name"), "Plain Name");
    assert.equal(stripHealthLine(""), "");
    assert.equal(stripHealthLine(null), "");
  });

  it("composes and strips player nameTags while preserving rank prefixes and handling empty currentTag", () => {
    // Rank prefix preserved when adding health line
    const tagged = composePlayerNameTag({
      currentTag: "[VIP] Zaijan",
      playerName: "Zaijan",
      healthLine: SAMPLE_LINE,
    });
    assert.equal(tagged, `[VIP] Zaijan\n${SAMPLE_LINE}`);

    // Updating health line does not duplicate
    const updated = composePlayerNameTag({
      currentTag: tagged,
      playerName: "Zaijan",
      healthLine: `\u00a7r${HEART_GLYPH} \u00a7f14/20`,
    });
    assert.equal(updated, `[VIP] Zaijan\n\u00a7r${HEART_GLYPH} \u00a7f14/20`);

    // Stripping on crouch restores rank prefix cleanly
    const crouched = composePlayerNameTag({
      currentTag: updated,
      playerName: "Zaijan",
      healthLine: "",
    });
    assert.equal(crouched, "[VIP] Zaijan");

    // Fallback to playerName when currentTag is empty
    assert.equal(
      composePlayerNameTag({ currentTag: "", playerName: "Alex", healthLine: SAMPLE_LINE }),
      `Alex\n${SAMPLE_LINE}`,
    );
    assert.equal(
      composePlayerNameTag({ currentTag: "", playerName: "Alex", healthLine: "" }),
      "Alex",
    );
  });
});
