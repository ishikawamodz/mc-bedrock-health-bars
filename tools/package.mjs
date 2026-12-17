import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { discoverManifests, extractVersionTriple } from "./checks/manifests.mjs";
import { parseJsonc } from "./lib/jsonc.mjs";
import { assertValidUtf8Text } from "./lib/textHygiene.mjs";
import {
  collectDirectoryEntries,
  isJunkEntry,
  listZipEntries,
  readZipEntries,
  writeZipFile,
} from "./lib/zip.mjs";

/**
 * Formats a paired BP+RP `.mcaddon` archive filename using the BP SemVer version.
 *
 * @param {string} slug
 * @param {string} bpVersionString
 * @returns {string}
 */
export function formatMcaddonFilename(slug, bpVersionString) {
  return `${slug}-v${bpVersionString}.mcaddon`;
}

/**
 * Formats a standalone `.mcpack` archive filename using the pack's SemVer version.
 *
 * @param {string} slug
 * @param {string} versionString
 * @returns {string}
 */
export function formatMcpackFilename(slug, versionString) {
  return `${slug}-v${versionString}.mcpack`;
}

/**
 * Formats an inner pack folder name inside a paired `.mcaddon` archive.
 *
 * @param {string} slug
 * @param {"bp" | "rp"} role
 * @param {string} versionString
 * @returns {string}
 */
export function formatInnerPackFolder(slug, role, versionString) {
  return `${slug}_${role}-v${versionString}`;
}

/**
 * Reads a pack directory's `manifest.json` and returns its `major.minor.patch` version string.
 *
 * @param {string} packDir
 * @returns {string}
 */
function readPackVersionString(packDir) {
  const manifestPath = path.join(packDir, "manifest.json");
  const raw = assertValidUtf8Text(manifestPath);
  const manifest = parseJsonc(raw, manifestPath);
  const triple = extractVersionTriple(manifest?.header?.version);
  if (!triple) {
    throw new Error(
      `${manifestPath}: invalid or missing header.version "${String(manifest?.header?.version)}"`,
    );
  }
  return triple.join(".");
}

/**
 * Reads back a generated .mcpack or .mcaddon archive and verifies its ZIP
 * integrity (CRC-32 + decompression), root geometry, POSIX paths, and absence of junk.
 *
 * @param {string} archivePath
 * @param {"mcpack" | "mcaddon"} expectedKind
 * @param {string[]} [expectedManifestPaths]
 * @returns {{ ok: boolean, errors: string[], entryCount: number, bytes: number }}
 */
export function verifyArchive(archivePath, expectedKind, expectedManifestPaths = []) {
  const errors = [];
  let entryCount = 0;
  let bytes = 0;

  try {
    const buf = fs.readFileSync(archivePath);
    bytes = buf.length;
    const listed = listZipEntries(buf);
    entryCount = listed.length;

    if (listed.length === 0) {
      errors.push(`${archivePath}: archive is empty`);
    }

    const names = new Set();
    for (const entry of listed) {
      names.add(entry.name);
      if (entry.name.includes("\\")) {
        errors.push(`${archivePath}: entry "${entry.name}" contains Windows backslash`);
      }
      if (isJunkEntry(entry.name)) {
        errors.push(`${archivePath}: archive contains excluded junk entry "${entry.name}"`);
      }
    }

    if (expectedKind === "mcpack") {
      if (!names.has("manifest.json")) {
        errors.push(`${archivePath}: .mcpack must contain "manifest.json" strictly at ZIP root`);
      }
    } else if (expectedKind === "mcaddon") {
      if (names.has("manifest.json")) {
        errors.push(`${archivePath}: .mcaddon must not have a root-level "manifest.json"`);
      }
      for (const expectedManifest of expectedManifestPaths) {
        if (!names.has(expectedManifest)) {
          errors.push(`${archivePath}: .mcaddon missing expected "${expectedManifest}"`);
        }
      }
    }

    // Full decompression + CRC-32 verification of every entry
    const extracted = readZipEntries(buf);
    if (extracted.size !== listed.length) {
      errors.push(
        `${archivePath}: extracted entry count (${extracted.size}) does not match central directory (${listed.length})`,
      );
    }
  } catch (err) {
    errors.push(`${archivePath}: archive readback failed (${err instanceof Error ? err.message : String(err)})`);
  }

  return {
    ok: errors.length === 0,
    errors,
    entryCount,
    bytes,
  };
}

/**
 * Discovers all valid packs under packsDir, packages them into distDir as
 * versioned .mcpack and .mcaddon archives, and verifies every generated archive via readback.
 *
 * @param {string} packsDir
 * @param {string} distDir
 * @returns {{ ok: boolean, errors: string[], artifacts: Array<{ file: string, kind: string, entries: number, bytes: number }> }}
 */
export function packagePacks(packsDir, distDir) {
  const errors = [];
  const artifacts = [];

  if (fs.existsSync(distDir)) {
    for (const entry of fs.readdirSync(distDir, { withFileTypes: true })) {
      if (
        entry.isFile() &&
        (entry.name.endsWith(".mcpack") ||
          entry.name.endsWith(".mcaddon") ||
          entry.name === "SHA256SUMS.txt" ||
          entry.name === "RELEASE_NOTES.md")
      ) {
        fs.unlinkSync(path.join(distDir, entry.name));
      }
    }
  }

  const manifestPaths = discoverManifests(packsDir);

  if (manifestPaths.length === 0) {
    return { ok: true, errors, artifacts };
  }

  fs.mkdirSync(distDir, { recursive: true });

  // Group discovered pack directories by parent directory
  const byParent = new Map();
  for (const manifestPath of manifestPaths) {
    const packDir = path.dirname(manifestPath);
    const parentDir = path.dirname(packDir);
    if (!byParent.has(parentDir)) {
      byParent.set(parentDir, []);
    }
    byParent.get(parentDir).push(packDir);
  }

  const sortedParents = [...byParent.keys()].sort();

  for (const parentDir of sortedParents) {
    const packDirs = byParent.get(parentDir).sort();
    const bpDir = packDirs.find((d) => path.basename(d) === "bp");
    const rpDir = packDirs.find((d) => path.basename(d) === "rp");
    const parentName = path.basename(parentDir);

    if (bpDir && rpDir) {
      // Paired BP + RP addon -> single unified <slug>-v<bpVer>.mcaddon archive
      let bpVer;
      let rpVer;
      try {
        bpVer = readPackVersionString(bpDir);
        rpVer = readPackVersionString(rpDir);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
        continue;
      }

      const bpFolder = formatInnerPackFolder(parentName, "bp", bpVer);
      const rpFolder = formatInnerPackFolder(parentName, "rp", rpVer);
      const addonOut = path.join(distDir, formatMcaddonFilename(parentName, bpVer));
      const addonEntries = [
        ...collectDirectoryEntries(bpDir, bpFolder),
        ...collectDirectoryEntries(rpDir, rpFolder),
      ];
      writeZipFile(addonOut, addonEntries);

      const check = verifyArchive(addonOut, "mcaddon", [
        `${bpFolder}/manifest.json`,
        `${rpFolder}/manifest.json`,
      ]);
      if (!check.ok) {
        errors.push(...check.errors);
      }
      artifacts.push({
        file: addonOut,
        kind: "mcaddon",
        entries: check.entryCount,
        bytes: check.bytes,
      });

      // Package any other standalone sibling packs in the same parent if present
      for (const extraDir of packDirs) {
        if (extraDir === bpDir || extraDir === rpDir) {
          continue;
        }
        let extraVer;
        try {
          extraVer = readPackVersionString(extraDir);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
          continue;
        }
        const extraName = path.basename(extraDir);
        const extraOut = path.join(
          distDir,
          formatMcpackFilename(`${parentName}-${extraName}`, extraVer),
        );
        writeZipFile(extraOut, collectDirectoryEntries(extraDir, ""));
        const extraCheck = verifyArchive(extraOut, "mcpack", ["manifest.json"]);
        if (!extraCheck.ok) {
          errors.push(...extraCheck.errors);
        }
        artifacts.push({
          file: extraOut,
          kind: "mcpack",
          entries: extraCheck.entryCount,
          bytes: extraCheck.bytes,
        });
      }
    } else {
      // Standalone single-pack directories (manifest.json strictly at ZIP root)
      for (const packDir of packDirs) {
        let packVer;
        try {
          packVer = readPackVersionString(packDir);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
          continue;
        }
        const folderName = path.basename(packDir);
        const isGenericRole = folderName === "bp" || folderName === "rp";
        let baseName;
        if (path.resolve(parentDir) === path.resolve(packsDir)) {
          baseName = folderName;
        } else if (packDirs.length === 1 && isGenericRole) {
          baseName = parentName;
        } else {
          baseName = `${parentName}-${folderName}`;
        }
        const outPath = path.join(distDir, formatMcpackFilename(baseName, packVer));

        writeZipFile(outPath, collectDirectoryEntries(packDir, ""));
        const check = verifyArchive(outPath, "mcpack", ["manifest.json"]);
        if (!check.ok) {
          errors.push(...check.errors);
        }
        artifacts.push({
          file: outPath,
          kind: "mcpack",
          entries: check.entryCount,
          bytes: check.bytes,
        });
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    artifacts,
  };
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const packsDir = path.join(rootDir, "packs");
  const distDir = path.join(rootDir, "dist");

  const result = packagePacks(packsDir, distDir);
  for (const art of result.artifacts) {
    const rel = path.relative(rootDir, art.file);
    console.log(`[package] ${rel} (${art.entries} entries, ${art.bytes} bytes)`);
  }
  if (!result.ok) {
    for (const err of result.errors) {
      console.error(`[package] ERROR: ${err}`);
    }
    process.exit(1);
  }
}
