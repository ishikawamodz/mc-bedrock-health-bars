import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseJsonc } from "./lib/jsonc.mjs";
import { assertValidUtf8Text } from "./lib/textHygiene.mjs";
import { checkManifests } from "./checks/manifests.mjs";
import { checkScripts } from "./checks/scripts.mjs";
import { checkXref } from "./checks/xref.mjs";
import { packagePacks } from "./package.mjs";

const JSON_EXTENSIONS = new Set([".json", ".jsonc", ".material"]);

/**
 * Recursively validates all JSON, JSONC, and .material files under packsDir.
 *
 * @param {string} packsDir
 * @returns {{ ok: boolean, errors: string[], filesChecked: number }}
 */
export function checkJsoncFiles(packsDir) {
  const errors = [];
  const files = [];

  if (fs.existsSync(packsDir)) {
    function walk(dir) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const entry of entries) {
        if (entry.name.startsWith(".")) {
          continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile() && JSON_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
          files.push(full);
        }
      }
    }
    walk(packsDir);
  }

  for (const filePath of files) {
    try {
      const content = assertValidUtf8Text(filePath);
      parseJsonc(content, filePath);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    filesChecked: files.length,
  };
}

/**
 * Recursively discovers all *.test.mjs files under testsDir (ignoring dotfiles/dotdirs).
 *
 * @param {string} testsDir
 * @returns {string[]} sorted array of absolute paths to *.test.mjs files
 */
export function discoverTestFiles(testsDir) {
  const testFiles = [];
  if (!fs.existsSync(testsDir)) {
    return testFiles;
  }

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".test.mjs")) {
        testFiles.push(fullPath);
      }
    }
  }

  walk(testsDir);
  testFiles.sort();
  return testFiles;
}

/**
 * Runs the built-in Node test suite under testsDir.
 *
 * @param {string} rootDir
 * @param {string} testsDir
 * @returns {{ ok: boolean, errors: string[], summary: string, output: string }}
 */
export function runUnitTests(rootDir, testsDir) {
  const testFiles = discoverTestFiles(testsDir);

  if (testFiles.length === 0) {
    return {
      ok: false,
      errors: [`No *.test.mjs files found under ${testsDir}`],
      summary: "0/0 passed",
      output: "",
    };
  }

  const proc = spawnSync(process.execPath, ["--test", ...testFiles], {
    cwd: rootDir,
    encoding: "utf8",
  });

  const combined = `${proc.stdout ?? ""}${proc.stderr ?? ""}`;
  const passMatch = combined.match(/# pass\s+(\d+)/);
  const failMatch = combined.match(/# fail\s+(\d+)/);
  const skipMatch = combined.match(/# skipped\s+(\d+)/);
  const testsMatch = combined.match(/# tests\s+(\d+)/);

  const total = testsMatch ? Number(testsMatch[1]) : 0;
  const passed = passMatch ? Number(passMatch[1]) : 0;
  const failed = failMatch ? Number(failMatch[1]) : 0;
  const skipped = skipMatch ? Number(skipMatch[1]) : 0;

  const errors = [];
  if (proc.status !== 0) {
    errors.push(`Unit tests exited with status ${proc.status}:\n${combined.trim()}`);
  } else if (total === 0) {
    errors.push("No unit tests were executed");
  } else if (skipped > 0) {
    errors.push(`${skipped} test(s) were skipped (zero skipped tests allowed)`);
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: `${passed}/${total} passed, ${failed} failed, ${skipped} skipped`,
    output: combined,
  };
}

/**
 * Formats and prints the 6-stage verification table.
 *
 * @param {Array<{ stage: string, ok: boolean, detail: string }>} rows
 */
function printSummaryTable(rows) {
  const stageWidth = Math.max(28, ...rows.map((r) => r.stage.length)) + 2;
  const statusWidth = 8;
  const header = `${"Stage".padEnd(stageWidth)}${"Status".padEnd(statusWidth)}Details`;
  const divider = "-".repeat(header.length + 24);

  console.log("");
  console.log("Bedrock 26.70 Verification Gate Summary");
  console.log(divider);
  console.log(header);
  console.log(divider);
  for (const row of rows) {
    const status = row.ok ? "PASS" : "FAIL";
    console.log(`${row.stage.padEnd(stageWidth)}${status.padEnd(statusWidth)}${row.detail}`);
  }
  console.log(divider);
}

/**
 * Runs all 6 verification stages in order.
 *
 * @param {string} rootDir
 * @returns {boolean}
 */
export function runVerifyGate(rootDir) {
  const packsDir = path.join(rootDir, "packs");
  const testsDir = path.join(rootDir, "tests");
  const distDir = path.join(rootDir, "dist");

  const rows = [];
  const allErrors = [];

  // Stage 1: Strict JSON/JSONC validation
  const s1 = checkJsoncFiles(packsDir);
  rows.push({
    stage: "1. JSON / JSONC Syntax",
    ok: s1.ok,
    detail: `${s1.filesChecked} file(s) checked, ${s1.errors.length} error(s)`,
  });
  if (!s1.ok) allErrors.push(...s1.errors);

  // Stage 2: Manifest & localization integrity
  const s2 = checkManifests(packsDir);
  rows.push({
    stage: "2. Manifests & Localization",
    ok: s2.ok,
    detail: `${s2.filesChecked} manifest(s) checked, ${s2.errors.length} error(s)`,
  });
  if (!s2.ok) allErrors.push(...s2.errors);

  // Stage 3: Script ESM syntax & imports
  const s3 = checkScripts(packsDir);
  rows.push({
    stage: "3. Script ESM & Imports",
    ok: s3.ok,
    detail: `${s3.filesChecked} script(s) checked, ${s3.errors.length} error(s)`,
  });
  if (!s3.ok) allErrors.push(...s3.errors);

  // Stage 4: RP/BP cross-reference, PNG headers, Molang & vanilla-collision
  const s4 = checkXref(packsDir);
  rows.push({
    stage: "4. XRef, PNG & Molang",
    ok: s4.ok,
    detail: `${s4.pngsChecked} PNG(s), ${s4.filesChecked} asset file(s) checked, ${s4.errors.length} error(s)`,
  });
  if (!s4.ok) allErrors.push(...s4.errors);

  // Stage 5: Unit test suite
  const s5 = runUnitTests(rootDir, testsDir);
  rows.push({
    stage: "5. Unit Test Suite",
    ok: s5.ok,
    detail: s5.summary,
  });
  if (!s5.ok) allErrors.push(...s5.errors);

  // Stage 6: Packaging & ZIP root geometry verification
  const s6 = packagePacks(packsDir, distDir);
  const artifactSummary = s6.artifacts
    .map((a) => `${path.basename(a.file)} (${a.entries} entries)`)
    .join(", ");
  rows.push({
    stage: "6. Packaging & ZIP Readback",
    ok: s6.ok,
    detail: `${s6.artifacts.length} artifact(s) verified${artifactSummary ? `: ${artifactSummary}` : ""}`,
  });
  if (!s6.ok) allErrors.push(...s6.errors);

  printSummaryTable(rows);

  if (allErrors.length > 0) {
    console.error("\nVerification failures:");
    for (const err of allErrors) {
      console.error(`  - ${err}`);
    }
    return false;
  }

  console.log("\nAll 6 verification stages passed.");
  return true;
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  if (process.argv.includes("--tests-only")) {
    const testsDir = path.join(rootDir, "tests");
    const res = runUnitTests(rootDir, testsDir);
    if (res.output) {
      process.stdout.write(res.output);
    }
    if (!res.ok) {
      for (const err of res.errors) {
        if (!res.output || !err.includes(res.output.trim())) {
          console.error(err);
        }
      }
      process.exit(1);
    }
    process.exit(0);
  }

  const passed = runVerifyGate(rootDir);
  if (!passed) {
    process.exit(1);
  }
}
