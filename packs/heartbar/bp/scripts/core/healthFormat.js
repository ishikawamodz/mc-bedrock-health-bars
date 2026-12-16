export const VANILLA_NAMETAG_MAX_DISTANCE = 64;
export const HEART_GLYPH = "\uE800";
export const HEALTH_MARKER = "\uE800";

const FULL_EPSILON = 1e-4;

/**
 * Normalizes raw floating-point entity health values into display-safe integers.
 * Living damaged entities never display 0/max or max/max.
 *
 * @param {number} current
 * @param {number} max
 * @returns {{ current: number, max: number, isFull: boolean }}
 */
export function formatHealthValue(current, max) {
  if (!Number.isFinite(max) || max <= 0) {
    return { current: 0, max: 0, isFull: true };
  }

  const maxDisplay = Math.max(1, Math.ceil(max));
  const isFull = Number.isFinite(current) && current >= max - FULL_EPSILON;

  let currentDisplay;
  if (!Number.isFinite(current) || current <= 0) {
    currentDisplay = 0;
  } else if (isFull) {
    currentDisplay = maxDisplay;
  } else {
    currentDisplay = Math.min(Math.max(1, Math.ceil(current)), Math.max(1, maxDisplay - 1));
  }

  return {
    current: currentDisplay,
    max: maxDisplay,
    isFull,
  };
}

/**
 * Formats an entity's health display string using a heart glyph and numeric HP.
 *
 * @param {number} current
 * @param {number} max
 * @param {string} [heartGlyph="\u2764"]
 * @returns {string}
 */
export function formatHealthLabel(current, max, heartGlyph = "\u2764") {
  const value = formatHealthValue(current, max);
  if (value.max === 0) {
    return "";
  }
  return `${heartGlyph} ${value.current}/${value.max}`;
}

/**
 * Formats a Bedrock styled health line with the custom RP PUA heart glyph.
 * Leading §r prevents upstream rank/team color codes from tinting the heart PNG;
 * §f renders the numeric HP in crisp white. Returns "" for dead/invalid HP to
 * avoid 0/max death-tick flicker.
 *
 * @param {number} current
 * @param {number} max
 * @returns {string}
 */
export function formatStyledHealthLine(current, max) {
  if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(current) || current <= 0) {
    return "";
  }
  const value = formatHealthValue(current, max);
  if (value.max === 0 || value.current <= 0) {
    return "";
  }
  return `\u00a7r${HEART_GLYPH} \u00a7f${value.current}/${value.max}`;
}
