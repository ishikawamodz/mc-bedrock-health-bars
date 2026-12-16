import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HEALTH_MARKER,
  HEART_GLYPH,
  VANILLA_NAMETAG_MAX_DISTANCE,
  formatHealthLabel,
  formatHealthValue,
  formatStyledHealthLine,
} from "../../packs/heartbar/bp/scripts/core/healthFormat.js";

describe("healthFormat", () => {
  it("exports VANILLA_NAMETAG_MAX_DISTANCE === 64", () => {
    assert.equal(VANILLA_NAMETAG_MAX_DISTANCE, 64);
  });

  it("formats standard full health 20/20", () => {
    assert.deepEqual(formatHealthValue(20, 20), { current: 20, max: 20, isFull: true });
    assert.equal(formatHealthLabel(20, 20), "\u2764 20/20");
  });

  it("formats odd full health 17/17", () => {
    assert.deepEqual(formatHealthValue(17, 17), { current: 17, max: 17, isFull: true });
    assert.equal(formatHealthLabel(17, 17), "\u2764 17/17");
  });

  it("clamps damaged 19.6/20 down to 19/20 with isFull: false", () => {
    assert.deepEqual(formatHealthValue(19.6, 20), { current: 19, max: 20, isFull: false });
    assert.equal(formatHealthLabel(19.6, 20), "\u2764 19/20");
  });

  it("clamps living low HP 0.2/20 up to 1/20 with isFull: false", () => {
    assert.deepEqual(formatHealthValue(0.2, 20), { current: 1, max: 20, isFull: false });
    assert.equal(formatHealthLabel(0.2, 20), "\u2764 1/20");
  });

  it("formats zero health 0/20 as dead/non-full", () => {
    assert.deepEqual(formatHealthValue(0, 20), { current: 0, max: 20, isFull: false });
    assert.equal(formatHealthLabel(0, 20), "\u2764 0/20");
  });

  it("clamps negative health values to 0", () => {
    assert.deepEqual(formatHealthValue(-5, 20), { current: 0, max: 20, isFull: false });
    assert.deepEqual(formatHealthValue(-0.01, 20), { current: 0, max: 20, isFull: false });
    assert.deepEqual(formatHealthValue(-Infinity, 20), { current: 0, max: 20, isFull: false });
    assert.equal(formatHealthLabel(-10, 20), "\u2764 0/20");
  });

  it("clamps overheal 25/20 to 20/20 with isFull: true", () => {
    assert.deepEqual(formatHealthValue(25, 20), { current: 20, max: 20, isFull: true });
    assert.equal(formatHealthLabel(25, 20), "\u2764 20/20");
  });

  it("handles 1/1 full and 0.5/1 damaged edge cases", () => {
    assert.deepEqual(formatHealthValue(1, 1), { current: 1, max: 1, isFull: true });
    assert.equal(formatHealthLabel(1, 1), "\u2764 1/1");

    assert.deepEqual(formatHealthValue(0.5, 1), { current: 1, max: 1, isFull: false });
    assert.equal(formatHealthLabel(0.5, 1), "\u2764 1/1");
  });

  it("handles floating-point full-health epsilon tolerance", () => {
    assert.deepEqual(formatHealthValue(20 - 5e-5, 20), { current: 20, max: 20, isFull: true });
    assert.deepEqual(formatHealthValue(20 - 2e-4, 20), { current: 19, max: 20, isFull: false });
  });

  it("formats boss health pools (85/100 and 500/500)", () => {
    assert.deepEqual(formatHealthValue(85, 100), { current: 85, max: 100, isFull: false });
    assert.equal(formatHealthLabel(85, 100), "\u2764 85/100");

    assert.deepEqual(formatHealthValue(500, 500), { current: 500, max: 500, isFull: true });
    assert.equal(formatHealthLabel(500, 500), "\u2764 500/500");
  });

  it("safely handles NaN, Infinity, and max <= 0", () => {
    assert.deepEqual(formatHealthValue(10, 0), { current: 0, max: 0, isFull: true });
    assert.deepEqual(formatHealthValue(10, -20), { current: 0, max: 0, isFull: true });
    assert.deepEqual(formatHealthValue(10, Number.NaN), { current: 0, max: 0, isFull: true });
    assert.deepEqual(formatHealthValue(10, Infinity), { current: 0, max: 0, isFull: true });
    assert.equal(formatHealthLabel(10, 0), "");
    assert.equal(formatHealthLabel(10, Number.NaN), "");

    assert.deepEqual(formatHealthValue(Number.NaN, 20), { current: 0, max: 20, isFull: false });
    assert.equal(formatHealthLabel(Number.NaN, 20), "\u2764 0/20");
  });

  it("supports custom RP heart glyph formatting", () => {
    assert.equal(formatHealthLabel(17, 17, "\uE100"), "\uE100 17/17");
    assert.equal(formatHealthLabel(85, 100, "[HP]"), "[HP] 85/100");
  });

  it("exports HEART_GLYPH and HEALTH_MARKER as PUA U+E800", () => {
    assert.equal(HEART_GLYPH, "\uE800");
    assert.equal(HEALTH_MARKER, "\uE800");
  });

  it("formats styled PUA health lines with §r prefix and §f white numbers", () => {
    assert.equal(formatStyledHealthLine(20, 20), "\u00a7r\uE800 \u00a7f20/20");
    assert.equal(formatStyledHealthLine(17, 17), "\u00a7r\uE800 \u00a7f17/17");
    assert.equal(formatStyledHealthLine(0.2, 20), "\u00a7r\uE800 \u00a7f1/20");
    assert.equal(formatStyledHealthLine(19.6, 20), "\u00a7r\uE800 \u00a7f19/20");
    assert.equal(formatStyledHealthLine(85, 100), "\u00a7r\uE800 \u00a7f85/100");
    assert.equal(formatStyledHealthLine(25, 20), "\u00a7r\uE800 \u00a7f20/20");
  });

  it("returns empty string from formatStyledHealthLine for dead, negative, or non-finite values", () => {
    assert.equal(formatStyledHealthLine(0, 20), "");
    assert.equal(formatStyledHealthLine(-5, 20), "");
    assert.equal(formatStyledHealthLine(Number.NaN, 20), "");
    assert.equal(formatStyledHealthLine(20, Number.NaN), "");
    assert.equal(formatStyledHealthLine(Infinity, 20), "");
    assert.equal(formatStyledHealthLine(10, 0), "");
    assert.equal(formatStyledHealthLine(10, -10), "");
  });
});
