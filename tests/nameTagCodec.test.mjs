import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HEART_GLYPH } from "../packs/heartbar/bp/scripts/core/healthFormat.js";
import {
  ORIG_NAME_PROPERTY,
  composeMobNameTag,
  composePlayerNameTag,
  hasHealthLine,
  resolveMobBaseName,
  stripHealthLine,
} from "../packs/heartbar/bp/scripts/core/nameTagCodec.js";

const SAMPLE_LINE = `\u00a7r${HEART_GLYPH} \u00a7f20/20`;

describe("nameTagCodec", () => {
  it("exports ORIG_NAME_PROPERTY === 'ishihb:orig_name'", () => {
    assert.equal(ORIG_NAME_PROPERTY, "ishihb:orig_name");
  });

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

  it("resolves mob base names without clobbering mid-hover anvil renames or writing LevelDB for unnamed mobs", () => {
    // Unnamed mob -> zero LevelDB writes (shouldPersist: false)
    assert.deepEqual(resolveMobBaseName("", undefined), {
      baseName: "",
      shouldPersist: false,
      persistedValue: undefined,
    });

    // Anvil-named mob -> persist original name
    assert.deepEqual(resolveMobBaseName("MOO", undefined), {
      baseName: "MOO",
      shouldPersist: true,
      persistedValue: "MOO",
    });

    // Mid-hover anvil rename: Minecraft replaces nameTag with "BACON" (no marker) -> wins immediately!
    assert.deepEqual(resolveMobBaseName("BACON", "MOO"), {
      baseName: "BACON",
      shouldPersist: true,
      persistedValue: "BACON",
    });

    // Active hovered mob with marker -> preserves name
    assert.deepEqual(resolveMobBaseName(`MOO\n${SAMPLE_LINE}`, "MOO"), {
      baseName: "MOO",
      shouldPersist: true,
      persistedValue: "MOO",
    });

    // Crash recovery when tag has marker and no Dynamic Property
    assert.deepEqual(resolveMobBaseName(`MOO\n${SAMPLE_LINE}`, undefined), {
      baseName: "MOO",
      shouldPersist: true,
      persistedValue: "MOO",
    });

    // Crash recovery for unnamed mob -> zero persistence
    assert.deepEqual(resolveMobBaseName(SAMPLE_LINE, undefined), {
      baseName: "",
      shouldPersist: false,
      persistedValue: undefined,
    });

    // Fallback to storedOrigName when stripped name is empty
    assert.deepEqual(resolveMobBaseName(SAMPLE_LINE, "MOO"), {
      baseName: "MOO",
      shouldPersist: true,
      persistedValue: "MOO",
    });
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

  it("composes mob nameTags for named and unnamed mobs", () => {
    assert.equal(composeMobNameTag({ baseName: "", healthLine: SAMPLE_LINE }), SAMPLE_LINE);
    assert.equal(composeMobNameTag({ baseName: "", healthLine: "" }), "");
    assert.equal(composeMobNameTag({ baseName: "MOO", healthLine: SAMPLE_LINE }), `MOO\n${SAMPLE_LINE}`);
    assert.equal(composeMobNameTag({ baseName: "MOO", healthLine: "" }), "MOO");
  });
});
