import { HEALTH_MARKER } from "./healthFormat.js";

/**
 * Checks whether a nameTag string currently contains a HeartBar health line marker.
 *
 * @param {unknown} tag
 * @returns {boolean}
 */
export function hasHealthLine(tag) {
  return typeof tag === "string" && tag.includes(HEALTH_MARKER);
}

/**
 * Deterministically removes any appended or standalone health line containing the
 * HeartBar marker while preserving multi-line custom names/prefixes.
 *
 * @param {unknown} tag
 * @returns {string}
 */
export function stripHealthLine(tag) {
  if (typeof tag !== "string" || tag.length === 0) {
    return "";
  }
  if (!tag.includes(HEALTH_MARKER)) {
    return tag;
  }
  return tag
    .split(/\r?\n/)
    .filter((line) => !line.includes(HEALTH_MARKER))
    .join("\n");
}

/**
 * Composes a player's native nameTag, preserving custom/rank prefixes while
 * appending or stripping the HeartBar health line cleanly.
 *
 * @param {{ currentTag?: unknown, playerName?: unknown, healthLine?: string }} params
 * @returns {string}
 */
export function composePlayerNameTag({ currentTag = "", playerName = "", healthLine = "" } = {}) {
  const fallbackName = typeof playerName === "string" ? playerName : "";
  const baseName = stripHealthLine(currentTag) || fallbackName || "";
  if (healthLine) {
    return `${baseName}\n${healthLine}`;
  }
  return baseName;
}
