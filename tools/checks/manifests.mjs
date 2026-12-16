import fs from "node:fs";
import path from "node:path";
import { parseJsonc } from "../lib/jsonc.mjs";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const VALID_MODULE_TYPES = new Set([
  "resources",
  "data",
  "client_data",
  "interface",
  "world_template",
  "script",
  "skin_pack",
]);

function isIntTriple(value) {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((n) => typeof n === "number" && Number.isInteger(n) && n >= 0)
  );
}

function isSemver(value) {
  return typeof value === "string" && SEMVER_REGEX.test(value);
}

/**
 * Validates and normalizes a version field according to manifest format_version.
 *
 * @param {unknown} value
 * @param {number} formatVersion
 * @param {boolean} [allowSemverInV2=false]
 * @returns {{ ok: boolean, canonical: string | null, reason?: string }}
 */
function parseVersion(value, formatVersion, allowSemverInV2 = false) {
  if (formatVersion === 2) {
    if (isIntTriple(value)) {
      return { ok: true, canonical: value.join(".") };
    }
    if (allowSemverInV2 && isSemver(value)) {
      return { ok: true, canonical: value };
    }
    return {
      ok: false,
      canonical: null,
      reason: allowSemverInV2
        ? "expected [major, minor, patch] integer array or SemVer string"
        : "expected [major, minor, patch] integer array for format_version 2",
    };
  }

  if (formatVersion === 3) {
    if (isSemver(value)) {
      return { ok: true, canonical: value };
    }
    return {
      ok: false,
      canonical: null,
      reason: "expected SemVer string for format_version 3",
    };
  }

  return { ok: false, canonical: null, reason: `unsupported format_version ${formatVersion}` };
}

/**
 * Recursively discovers all directories containing a manifest.json under packsDir.
 * Cleanly ignores empty container folders (such as packs/optimized/).
 *
 * @param {string} packsDir
 * @returns {string[]} sorted array of absolute paths to manifest.json files
 */
export function discoverManifests(packsDir) {
  const manifests = [];
  if (!fs.existsSync(packsDir)) {
    return manifests;
  }

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    const hasManifest = entries.some((e) => e.isFile() && e.name === "manifest.json");
    if (hasManifest) {
      manifests.push(path.join(dir, "manifest.json"));
      // Do not descend inside a pack directory looking for nested packs
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith(".")) {
        walk(path.join(dir, entry.name));
      }
    }
  }

  walk(packsDir);
  return manifests;
}

/**
 * Parses a Bedrock .lang file into a key->value Map.
 *
 * @param {string} content
 * @returns {Map<string, string>}
 */
function parseLangFile(content) {
  const map = new Map();
  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    // Bedrock .lang supports inline trailing `## comment`
    let val = line.slice(eqIndex + 1);
    const commentIdx = val.indexOf("\t#");
    if (commentIdx !== -1) {
      val = val.slice(0, commentIdx);
    }
    const doubleHashIdx = val.indexOf("##");
    if (doubleHashIdx !== -1) {
      val = val.slice(0, doubleHashIdx);
    }
    map.set(key, val.trim());
  }
  return map;
}

/**
 * Validates all pack manifests and localization files under packsDir.
 *
 * @param {string} packsDir
 * @returns {{ ok: boolean, errors: string[], packs: Array<object>, filesChecked: number }}
 */
export function checkManifests(packsDir) {
  const errors = [];
  const manifestPaths = discoverManifests(packsDir);
  const packs = [];
  const uuidRegistry = new Map(); // uuid -> description of first occurrence
  const headerByUuid = new Map(); // header uuid -> pack info

  function registerUuid(uuid, label, manifestPath) {
    if (typeof uuid !== "string" || !UUID_REGEX.test(uuid)) {
      errors.push(
        `${manifestPath}: ${label} "${String(uuid)}" is not a valid lowercase RFC-4122 UUID`,
      );
      return false;
    }
    if (uuidRegistry.has(uuid)) {
      errors.push(
        `${manifestPath}: duplicate UUID "${uuid}" in ${label} (already used by ${uuidRegistry.get(uuid)})`,
      );
      return false;
    }
    uuidRegistry.set(uuid, `${manifestPath} (${label})`);
    return true;
  }

  for (const manifestPath of manifestPaths) {
    const packDir = path.dirname(manifestPath);
    const relPackPath = path.relative(packsDir, packDir).split(path.sep).join("/");
    const isHeartbar = relPackPath === "heartbar" || relPackPath.startsWith("heartbar/");

    let manifest;
    try {
      const raw = fs.readFileSync(manifestPath, "utf8");
      manifest = parseJsonc(raw, manifestPath);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      continue;
    }

    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
      errors.push(`${manifestPath}: manifest root must be a JSON object`);
      continue;
    }

    const fmt = manifest.format_version;
    if (fmt !== 2 && fmt !== 3) {
      errors.push(`${manifestPath}: unsupported format_version "${String(fmt)}" (expected 2 or 3)`);
      continue;
    }

    const header = manifest.header;
    if (!header || typeof header !== "object" || Array.isArray(header)) {
      errors.push(`${manifestPath}: missing or invalid "header" object`);
      continue;
    }

    if (typeof header.name !== "string" || header.name.trim().length === 0) {
      errors.push(`${manifestPath}: header.name must be a non-empty string`);
    }
    if (typeof header.description !== "string" || header.description.trim().length === 0) {
      errors.push(`${manifestPath}: header.description must be a non-empty string`);
    }

    const headerUuidValid = registerUuid(header.uuid, "header.uuid", manifestPath);

    const headerVer = parseVersion(header.version, fmt, false);
    if (!headerVer.ok) {
      errors.push(`${manifestPath}: invalid header.version (${headerVer.reason})`);
    }

    if (header.min_engine_version !== undefined) {
      const minVer = parseVersion(header.min_engine_version, fmt, false);
      if (!minVer.ok) {
        errors.push(`${manifestPath}: invalid header.min_engine_version (${minVer.reason})`);
      }
    } else if (fmt === 2) {
      errors.push(`${manifestPath}: header.min_engine_version is required for format_version 2`);
    }

    const modules = manifest.modules;
    const moduleTypes = new Set();
    if (!Array.isArray(modules) || modules.length === 0) {
      errors.push(`${manifestPath}: "modules" must be a non-empty array`);
    } else {
      for (let i = 0; i < modules.length; i++) {
        const mod = modules[i];
        if (!mod || typeof mod !== "object" || Array.isArray(mod)) {
          errors.push(`${manifestPath}: modules[${i}] must be an object`);
          continue;
        }
        if (typeof mod.type !== "string" || !VALID_MODULE_TYPES.has(mod.type)) {
          errors.push(`${manifestPath}: modules[${i}].type "${String(mod.type)}" is invalid`);
        } else {
          moduleTypes.add(mod.type);
        }

        registerUuid(mod.uuid, `modules[${i}].uuid`, manifestPath);

        const modVer = parseVersion(mod.version, fmt, false);
        if (!modVer.ok) {
          errors.push(`${manifestPath}: invalid modules[${i}].version (${modVer.reason})`);
        }

        if (mod.type === "script") {
          if (mod.language !== undefined && mod.language !== "javascript") {
            errors.push(
              `${manifestPath}: modules[${i}].language must be "javascript" (got "${String(mod.language)}")`,
            );
          }
          if (typeof mod.entry !== "string" || mod.entry.trim().length === 0) {
            errors.push(`${manifestPath}: script module modules[${i}] must define a non-empty "entry"`);
          } else {
            const entryPath = path.resolve(packDir, mod.entry);
            if (!fs.existsSync(entryPath) || !fs.statSync(entryPath).isFile()) {
              errors.push(
                `${manifestPath}: script module entry "${mod.entry}" does not exist (${entryPath})`,
              );
            }
          }
        }
      }
    }

    const isRp = moduleTypes.has("resources");
    const isBp = moduleTypes.has("data") || moduleTypes.has("script");

    // First-party HeartBar RP rules (Vibrant Visuals PBR capability, no pack_scope)
    if (isHeartbar && isRp) {
      if (!Array.isArray(manifest.capabilities) || !manifest.capabilities.includes("pbr")) {
        errors.push(
          `${manifestPath}: HeartBar RP manifest must include top-level "capabilities": ["pbr"]`,
        );
      }
      if ("pack_scope" in header || "pack_scope" in manifest) {
        errors.push(`${manifestPath}: HeartBar RP manifest must not include "pack_scope"`);
      }
    }

    // Localization verification whenever header.name or header.description uses pack.* keys
    const requiredLangKeys = [];
    if (typeof header.name === "string" && header.name.startsWith("pack.")) {
      requiredLangKeys.push(header.name);
    }
    if (typeof header.description === "string" && header.description.startsWith("pack.")) {
      requiredLangKeys.push(header.description);
    }

    if (requiredLangKeys.length > 0) {
      const languagesJsonPath = path.join(packDir, "texts", "languages.json");
      const enUsLangPath = path.join(packDir, "texts", "en_US.lang");

      if (!fs.existsSync(languagesJsonPath)) {
        errors.push(`${manifestPath}: missing localization file ${languagesJsonPath}`);
      } else {
        try {
          const langs = parseJsonc(fs.readFileSync(languagesJsonPath, "utf8"), languagesJsonPath);
          if (!Array.isArray(langs) || !langs.includes("en_US")) {
            errors.push(`${languagesJsonPath}: must be a JSON array containing "en_US"`);
          }
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }

      if (!fs.existsSync(enUsLangPath)) {
        errors.push(`${manifestPath}: missing localization file ${enUsLangPath}`);
      } else {
        const langMap = parseLangFile(fs.readFileSync(enUsLangPath, "utf8"));
        for (const key of requiredLangKeys) {
          const val = langMap.get(key);
          if (!val || val.length === 0) {
            errors.push(`${enUsLangPath}: missing or empty localization key "${key}"`);
          }
        }
      }
    }

    // Parse dependencies (first pass syntax/format; second pass cross-pack resolution)
    const parsedDeps = [];
    if (manifest.dependencies !== undefined) {
      if (!Array.isArray(manifest.dependencies)) {
        errors.push(`${manifestPath}: "dependencies" must be an array`);
      } else {
        for (let i = 0; i < manifest.dependencies.length; i++) {
          const dep = manifest.dependencies[i];
          if (!dep || typeof dep !== "object" || Array.isArray(dep)) {
            errors.push(`${manifestPath}: dependencies[${i}] must be an object`);
            continue;
          }

          const hasModuleName = typeof dep.module_name === "string" && dep.module_name.length > 0;
          const hasUuid = typeof dep.uuid === "string" && dep.uuid.length > 0;

          if (!hasModuleName && !hasUuid) {
            errors.push(
              `${manifestPath}: dependencies[${i}] must specify either "module_name" or "uuid"`,
            );
            continue;
          }

          if (hasModuleName) {
            // Explicitly allow SemVer string version on module_name dependencies in BOTH v2 and v3
            const depVer = parseVersion(dep.version, fmt, true);
            if (!depVer.ok) {
              errors.push(
                `${manifestPath}: invalid dependencies[${i}].version for module "${dep.module_name}" (${depVer.reason})`,
              );
            } else if (isHeartbar && depVer.canonical && depVer.canonical.includes("-beta")) {
              errors.push(
                `${manifestPath}: HeartBar must not depend on beta module version "${depVer.canonical}"`,
              );
            }
            parsedDeps.push({ kind: "module", moduleName: dep.module_name, version: depVer.canonical });
          } else if (hasUuid) {
            if (!UUID_REGEX.test(dep.uuid)) {
              errors.push(
                `${manifestPath}: dependencies[${i}].uuid "${dep.uuid}" is not a valid lowercase RFC-4122 UUID`,
              );
            }
            const depVer = parseVersion(dep.version, fmt, false);
            if (!depVer.ok) {
              errors.push(
                `${manifestPath}: invalid dependencies[${i}].version for UUID "${dep.uuid}" (${depVer.reason})`,
              );
            }
            parsedDeps.push({ kind: "uuid", uuid: dep.uuid, version: depVer.canonical });
          }
        }
      }
    }

    const packInfo = {
      manifestPath,
      packDir,
      relPackPath,
      parentDir: path.dirname(packDir),
      folderName: path.basename(packDir),
      isHeartbar,
      isBp,
      isRp,
      formatVersion: fmt,
      headerUuid: headerUuidValid ? header.uuid : null,
      versionCanonical: headerVer.canonical,
      dependencies: parsedDeps,
      manifest,
    };

    packs.push(packInfo);
    if (packInfo.headerUuid) {
      headerByUuid.set(packInfo.headerUuid, packInfo);
    }
  }

  // Second pass: BP <-> RP dependency UUID & version parity
  const packsByParent = new Map();
  for (const pack of packs) {
    if (!packsByParent.has(pack.parentDir)) {
      packsByParent.set(pack.parentDir, []);
    }
    packsByParent.get(pack.parentDir).push(pack);

    for (const dep of pack.dependencies) {
      if (dep.kind !== "uuid") {
        continue;
      }
      const target = headerByUuid.get(dep.uuid);
      if (!target) {
        errors.push(
          `${pack.manifestPath}: dependency UUID "${dep.uuid}" does not match any pack header UUID in workspace`,
        );
        continue;
      }
      if (dep.version && target.versionCanonical && dep.version !== target.versionCanonical) {
        errors.push(
          `${pack.manifestPath}: dependency version mismatch for "${dep.uuid}" (declared ${dep.version}, target ${target.manifestPath} is ${target.versionCanonical})`,
        );
      }
    }
  }

  // Verify sibling bp/ + rp/ pairs link properly
  for (const siblings of packsByParent.values()) {
    const bp = siblings.find((p) => p.folderName === "bp" && p.isBp);
    const rp = siblings.find((p) => p.folderName === "rp" && p.isRp);
    if (bp && rp && rp.headerUuid) {
      const rpDep = bp.dependencies.find((d) => d.kind === "uuid" && d.uuid === rp.headerUuid);
      if (!rpDep) {
        errors.push(
          `${bp.manifestPath}: sibling BP must declare dependency on sibling RP UUID "${rp.headerUuid}"`,
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    packs,
    filesChecked: manifestPaths.length,
  };
}
