import fs from "node:fs";

const UTF8_FATAL_DECODER = new TextDecoder("utf-8", { fatal: true });

/**
 * Reads a text file as raw bytes, validates strict UTF-8 encoding and rejects
 * NUL (0x00) and disallowed ASCII control bytes (< 0x20 except \t, \n, \r, plus 0x7f DEL).
 *
 * Returns the decoded UTF-8 string when valid; throws an Error with exact byte
 * offset and line/column diagnostics on failure.
 *
 * @param {string} filePath
 * @returns {string}
 */
export function assertValidUtf8Text(filePath) {
  const buf = fs.readFileSync(filePath);

  let text;
  try {
    text = UTF8_FATAL_DECODER.decode(buf);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`${filePath}: invalid UTF-8 encoding (${detail})`);
  }

  let line = 1;
  let col = 1;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0x0a) {
      line += 1;
      col = 1;
      continue;
    }
    if ((b < 0x20 && b !== 0x09 && b !== 0x0d) || b === 0x7f) {
      const hex = `0x${b.toString(16).padStart(2, "0")}`;
      const label = b === 0x00 ? "NUL byte" : b === 0x7f ? "DEL control byte" : "disallowed control byte";
      throw new Error(
        `${filePath}: ${label} (${hex}) at byte offset ${i} (line ${line}, col ${col})`,
      );
    }
    col += 1;
  }

  return text;
}
