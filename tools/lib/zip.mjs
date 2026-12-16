import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

const UTF8_FLAG = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

// Fixed deterministic DOS timestamp: 2026-01-01 00:00:00
const FIXED_DOS_TIME = 0x0000;
const FIXED_DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

const JUNK_SEGMENTS = new Set([".DS_Store", "Thumbs.db", ".git", "__MACOSX", ".gitkeep"]);

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

/**
 * Computes standard IEEE 802.3 CRC-32 checksum for a Buffer/Uint8Array.
 *
 * @param {Buffer | Uint8Array} data
 * @returns {number}
 */
export function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Checks whether a POSIX archive path references an excluded OS/VCS/backup/doc junk file.
 *
 * @param {string} posixPath
 * @returns {boolean}
 */
export function isJunkEntry(posixPath) {
  const segments = posixPath.split("/");
  return segments.some((seg) => {
    if (JUNK_SEGMENTS.has(seg)) {
      return true;
    }
    const lower = seg.toLowerCase();
    return lower.endsWith(".bak") || lower === "readme.md";
  });
}

/**
 * Validates and normalizes an archive entry name.
 *
 * @param {string} name
 * @returns {string}
 */
function assertValidEntryName(name) {
  if (typeof name !== "string" || name.length === 0) {
    throw new Error("ZIP entry name must be a non-empty string");
  }
  if (name.includes("\\")) {
    throw new Error(`ZIP entry name contains Windows backslash: ${name}`);
  }
  if (name.startsWith("/") || name.endsWith("/")) {
    throw new Error(`ZIP entry name must be a relative file path: ${name}`);
  }
  const parts = name.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) {
    throw new Error(`ZIP entry name contains invalid path segment: ${name}`);
  }
  if (isJunkEntry(name)) {
    throw new Error(`ZIP entry name is an excluded junk file: ${name}`);
  }
  return name;
}

/**
 * Recursively collects all non-junk files under rootDir as ZIP entries.
 *
 * @param {string} rootDir
 * @param {string} [prefix=""]
 * @returns {Array<{ name: string, data: Buffer }>}
 */
export function collectDirectoryEntries(rootDir, prefix = "") {
  const entries = [];
  const normalizedPrefix = prefix ? prefix.replace(/^\/+|\/+$/g, "") : "";
  if (normalizedPrefix.includes("\\")) {
    throw new Error(`ZIP prefix must use POSIX slashes: ${prefix}`);
  }

  function walk(currentDir, relParts) {
    const dirItems = fs.readdirSync(currentDir, { withFileTypes: true });
    dirItems.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const item of dirItems) {
      if (isJunkEntry(item.name)) {
        continue;
      }
      const fullPath = path.join(currentDir, item.name);
      const nextParts = [...relParts, item.name];
      if (item.isDirectory()) {
        walk(fullPath, nextParts);
      } else if (item.isFile()) {
        const entryName = normalizedPrefix
          ? `${normalizedPrefix}/${nextParts.join("/")}`
          : nextParts.join("/");
        entries.push({
          name: entryName,
          data: fs.readFileSync(fullPath),
        });
      }
    }
  }

  walk(rootDir, []);
  return entries;
}

/**
 * Creates a deterministic, standards-compliant ZIP archive Buffer using pure Node zlib.
 * Uses raw DEFLATE (method 8) via `deflateRawSync`, falling back to STORE (method 0)
 * when deflation is not smaller.
 *
 * @param {Array<{ name: string, data: Buffer | Uint8Array | string }>} entries
 * @returns {Buffer}
 */
export function createZipBuffer(entries) {
  const seen = new Set();
  const normalized = entries.map((entry) => {
    const name = assertValidEntryName(entry.name);
    if (seen.has(name)) {
      throw new Error(`Duplicate ZIP entry name: ${name}`);
    }
    seen.add(name);
    const data = Buffer.isBuffer(entry.data)
      ? entry.data
      : entry.data instanceof Uint8Array
        ? Buffer.from(entry.data)
        : Buffer.from(String(entry.data), "utf8");
    return { name, data };
  });

  normalized.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of normalized) {
    const nameBuf = Buffer.from(name, "utf8");
    const checksum = crc32(data);
    const deflated = zlib.deflateRawSync(data, { level: 9 });

    const useDeflate = deflated.length < data.length;
    const method = useDeflate ? METHOD_DEFLATE : METHOD_STORE;
    const payload = useDeflate ? deflated : data;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(LOCAL_FILE_HEADER_SIG, 0);
    localHeader.writeUInt16LE(20, 4); // version needed to extract (2.0)
    localHeader.writeUInt16LE(UTF8_FLAG, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(FIXED_DOS_TIME, 10);
    localHeader.writeUInt16LE(FIXED_DOS_DATE, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(CENTRAL_DIR_HEADER_SIG, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // version made by (Unix, 2.0)
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(UTF8_FLAG, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(FIXED_DOS_TIME, 12);
    centralHeader.writeUInt16LE(FIXED_DOS_DATE, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs (regular file)
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirOffset = offset;
  const centralDirBuf = Buffer.concat(centralParts);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir disk
  eocd.writeUInt16LE(normalized.length, 8);
  eocd.writeUInt16LE(normalized.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

/**
 * Writes a ZIP file to disk from entry objects.
 *
 * @param {string} outputPath
 * @param {Array<{ name: string, data: Buffer | Uint8Array | string }>} entries
 * @returns {Buffer}
 */
export function writeZipFile(outputPath, entries) {
  const buf = createZipBuffer(entries);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, buf);
  return buf;
}

/**
 * Locates the End of Central Directory (EOCD) record offset in a ZIP Buffer.
 *
 * @param {Buffer} buf
 * @returns {number}
 */
function findEocdOffset(buf) {
  if (buf.length < 22) {
    throw new Error("Invalid ZIP archive: smaller than minimum EOCD size");
  }
  const minOffset = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        return i;
      }
    }
  }
  throw new Error("Invalid ZIP archive: End of Central Directory record not found");
}

/**
 * Resolves a Buffer or filesystem path to a Buffer.
 *
 * @param {Buffer | string} input
 * @returns {Buffer}
 */
function toBuffer(input) {
  if (Buffer.isBuffer(input)) {
    return input;
  }
  if (typeof input === "string") {
    return fs.readFileSync(input);
  }
  throw new TypeError("Expected a ZIP Buffer or file path");
}

/**
 * Reads and parses the Central Directory of a ZIP archive.
 *
 * @param {Buffer | string} zipInput
 * @returns {Array<{
 *   name: string,
 *   flags: number,
 *   method: number,
 *   dosTime: number,
 *   dosDate: number,
 *   crc32: number,
 *   compressedSize: number,
 *   uncompressedSize: number,
 *   localHeaderOffset: number
 * }>}
 */
export function listZipEntries(zipInput) {
  const buf = toBuffer(zipInput);
  const eocdOffset = findEocdOffset(buf);

  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (cdOffset + cdSize > eocdOffset) {
    throw new Error("Invalid ZIP archive: Central Directory exceeds archive bounds");
  }

  const entries = [];
  let ptr = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let idx = 0; idx < entryCount; idx++) {
    if (ptr + 46 > cdEnd) {
      throw new Error("Invalid ZIP archive: truncated Central Directory header");
    }
    if (buf.readUInt32LE(ptr) !== CENTRAL_DIR_HEADER_SIG) {
      throw new Error(`Invalid ZIP archive: bad Central Directory signature at offset ${ptr}`);
    }

    const flags = buf.readUInt16LE(ptr + 8);
    const method = buf.readUInt16LE(ptr + 10);
    const dosTime = buf.readUInt16LE(ptr + 12);
    const dosDate = buf.readUInt16LE(ptr + 14);
    const entryCrc = buf.readUInt32LE(ptr + 16);
    const compressedSize = buf.readUInt32LE(ptr + 20);
    const uncompressedSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);

    const headerEnd = ptr + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > cdEnd) {
      throw new Error("Invalid ZIP archive: Central Directory entry extends past end");
    }

    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
    entries.push({
      name,
      flags,
      method,
      dosTime,
      dosDate,
      crc32: entryCrc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    ptr = headerEnd;
  }

  return entries;
}

/**
 * Extracts and verifies a single entry from a ZIP Buffer, checking local header,
 * decompression, uncompressed byte length, and CRC-32 integrity.
 *
 * @param {Buffer} buf
 * @param {ReturnType<typeof listZipEntries>[number]} entry
 * @returns {Buffer}
 */
export function extractZipEntry(buf, entry) {
  const offset = entry.localHeaderOffset;
  if (offset + 30 > buf.length) {
    throw new Error(`Invalid ZIP archive: local header out of bounds for ${entry.name}`);
  }
  if (buf.readUInt32LE(offset) !== LOCAL_FILE_HEADER_SIG) {
    throw new Error(`Invalid ZIP archive: bad local header signature for ${entry.name}`);
  }

  const localNameLen = buf.readUInt16LE(offset + 26);
  const localExtraLen = buf.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + entry.compressedSize;

  if (dataEnd > buf.length) {
    throw new Error(`Invalid ZIP archive: compressed payload out of bounds for ${entry.name}`);
  }

  const compressed = buf.subarray(dataStart, dataEnd);
  let output;
  if (entry.method === METHOD_STORE) {
    output = Buffer.from(compressed);
  } else if (entry.method === METHOD_DEFLATE) {
    output = zlib.inflateRawSync(compressed);
  } else {
    throw new Error(`Unsupported ZIP compression method ${entry.method} for ${entry.name}`);
  }

  if (output.length !== entry.uncompressedSize) {
    throw new Error(
      `ZIP size mismatch for ${entry.name}: expected ${entry.uncompressedSize}, got ${output.length}`,
    );
  }

  const actualCrc = crc32(output);
  if (actualCrc !== entry.crc32) {
    throw new Error(
      `ZIP CRC-32 mismatch for ${entry.name}: expected 0x${entry.crc32.toString(16)}, got 0x${actualCrc.toString(16)}`,
    );
  }

  return output;
}

/**
 * Decompresses and verifies every entry in a ZIP archive.
 *
 * @param {Buffer | string} zipInput
 * @returns {Map<string, Buffer>}
 */
export function readZipEntries(zipInput) {
  const buf = toBuffer(zipInput);
  const entries = listZipEntries(buf);
  const result = new Map();
  for (const entry of entries) {
    result.set(entry.name, extractZipEntry(buf, entry));
  }
  return result;
}
