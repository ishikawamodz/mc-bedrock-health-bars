import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { discoverManifests } from "./checks/manifests.mjs";
import {
  collectDirectoryEntries,
  isJunkEntry,
  listZipEntries,
  readZipEntries,
  writeZipFile,
} from "./lib/zip.mjs";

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
 * .mcpack and .mcaddon archives, and verifies every generated archive via readback.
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
      // Paired BP + RP addon
      const bpEntries = collectDirectoryEntries(bpDir, "");
      const rpEntries = collectDirectoryEntries(rpDir, "");

      const bpOut = path.join(distDir, `${parentName}-bp.mcpack`);
      const rpOut = path.join(distDir, `${parentName}-rp.mcpack`);
      const addonOut = path.join(distDir, `${parentName}.mcaddon`);

      writeZipFile(bpOut, bpEntries);
      writeZipFile(rpOut, rpEntries);

      const addonEntries = [
        ...collectDirectoryEntries(bpDir, `${parentName}_bp`),
        ...collectDirectoryEntries(rpDir, `${parentName}_rp`),
      ];
      writeZipFile(addonOut, addonEntries);

      for (const spec of [
        { file: bpOut, kind: "mcpack", expected: ["manifest.json"] },
        { file: rpOut, kind: "mcpack", expected: ["manifest.json"] },
        {
          file: addonOut,
          kind: "mcaddon",
          expected: [`${parentName}_bp/manifest.json`, `${parentName}_rp/manifest.json`],
        },
      ]) {
        const check = verifyArchive(spec.file, spec.kind, spec.expected);
        if (!check.ok) {
          errors.push(...check.errors);
        }
        artifacts.push({
          file: spec.file,
          kind: spec.kind,
          entries: check.entryCount,
          bytes: check.bytes,
        });
      }

      // Package any other standalone sibling packs in the same parent if present
      for (const extraDir of packDirs) {
        if (extraDir === bpDir || extraDir === rpDir) {
          continue;
        }
        const extraName = path.basename(extraDir);
        const extraOut = path.join(distDir, `${parentName}-${extraName}.mcpack`);
        writeZipFile(extraOut, collectDirectoryEntries(extraDir, ""));
        const check = verifyArchive(extraOut, "mcpack", ["manifest.json"]);
        if (!check.ok) {
          errors.push(...check.errors);
        }
        artifacts.push({
          file: extraOut,
          kind: "mcpack",
          entries: check.entryCount,
          bytes: check.bytes,
        });
      }
    } else {
      // Standalone single-pack directories
      for (const packDir of packDirs) {
        const folderName = path.basename(packDir);
        const isGenericRole = folderName === "bp" || folderName === "rp";
        const baseName =
          isGenericRole && path.resolve(parentDir) !== path.resolve(packsDir)
            ? `${parentName}-${folderName}`
            : folderName;
        const outPath = path.join(distDir, `${baseName}.mcpack`);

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
