import { HEALTH_MARKER } from "./healthFormat.js";

export const ORIG_NAME_PROPERTY = "ishihb:orig_name";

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
 * Resolves the authoritative base name for a mob without clobbering mid-hover anvil
 * renames and without forcing LevelDB writes for unnamed mobs.
 *
 * @param {unknown} currentTag
 * @param {unknown} storedOrigName
 * @returns {{ baseName: string, shouldPersist: boolean, persistedValue: string | undefined }}
 */
export function resolveMobBaseName(currentTag, storedOrigName) {
  const normalizedCurrent = typeof currentTag === "string" ? currentTag : "";

  if (!hasHealthLine(normalizedCurrent)) {
    const baseName = normalizedCurrent;
    return {
      baseName,
      shouldPersist: baseName !== "",
      persistedValue: baseName || undefined,
    };
  }

  const stripped = stripHealthLine(normalizedCurrent);
  const normalizedStored = typeof storedOrigName === "string" ? stripHealthLine(storedOrigName) : "";
  const baseName = stripped || normalizedStored;

  return {
    baseName,
    shouldPersist: baseName !== "",
    persistedValue: baseName || undefined,
  };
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

/**
 * Composes a mob's native nameTag, placing any custom anvil name above the
 * HeartBar health line or restoring the clean baseName when healthLine is empty.
 *
 * @param {{ baseName?: unknown, healthLine?: string }} params
 * @returns {string}
 */
export function composeMobNameTag({ baseName = "", healthLine = "" } = {}) {
  const cleanBase = typeof baseName === "string" ? baseName : "";
  if (!healthLine) {
    return cleanBase;
  }
  if (cleanBase) {
    return `${cleanBase}\n${healthLine}`;
  }
  return healthLine;
}
