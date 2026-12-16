/**
 * Strict JSON / JSONC parser that strips comments while preserving exact
 * newline positions so reported line/column locations match the source file.
 */

/**
 * Computes 1-based line and column for a character offset in text.
 *
 * @param {string} text
 * @param {number} offset
 * @returns {{ line: number, col: number }}
 */
export function offsetToLineCol(text, offset) {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let col = 1;
  for (let i = 0; i < clamped; i++) {
    if (text[i] === "\n") {
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
  }
  return { line, col };
}

/**
 * Replaces `//` and `/* ... *\/` comments with spaces while preserving all `\n`
 * and `\r` characters and leaving string literals untouched.
 *
 * Throws a SyntaxError with line/column info if a block comment is unterminated.
 *
 * @param {string} text
 * @param {string} [filePath="<input>"]
 * @returns {string}
 */
export function stripJsonComments(text, filePath = "<input>") {
  const out = [];
  const len = text.length;
  let i = 0;
  let inString = false;
  let escaped = false;

  if (len > 0 && text.charCodeAt(0) === 0xfeff) {
    out.push(" ");
    i = 1;
  }

  while (i < len) {
    const ch = text[i];

    if (inString) {
      out.push(ch);
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push(ch);
      i += 1;
      continue;
    }

    if (ch === "/" && i + 1 < len && text[i + 1] === "/") {
      out.push(" ", " ");
      i += 2;
      while (i < len && text[i] !== "\n" && text[i] !== "\r") {
        out.push(" ");
        i += 1;
      }
      continue;
    }

    if (ch === "/" && i + 1 < len && text[i + 1] === "*") {
      const startOffset = i;
      out.push(" ", " ");
      i += 2;
      let closed = false;
      while (i < len) {
        if (text[i] === "*" && i + 1 < len && text[i + 1] === "/") {
          out.push(" ", " ");
          i += 2;
          closed = true;
          break;
        }
        if (text[i] === "\n" || text[i] === "\r") {
          out.push(text[i]);
        } else {
          out.push(" ");
        }
        i += 1;
      }
      if (!closed) {
        const { line, col } = offsetToLineCol(text, startOffset);
        throw new SyntaxError(`${filePath}:${line}:${col}: Unterminated block comment`);
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join("");
}

/**
 * Finds the first trailing comma before `]` or `}` outside string literals so
 * trailing commas always report the exact comma line/column.
 *
 * @param {string} stripped
 * @returns {number} offset of trailing comma, or -1 if none
 */
function findTrailingCommaOffset(stripped) {
  const len = stripped.length;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < len; i++) {
    const ch = stripped[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === ",") {
      let j = i + 1;
      while (j < len && /\s/.test(stripped[j])) {
        j += 1;
      }
      if (j < len && (stripped[j] === "}" || stripped[j] === "]")) {
        return i;
      }
    }
  }

  return -1;
}

/**
 * Strict RFC 8259 recursive-descent locator invoked only when `JSON.parse` fails,
 * returning the exact character offset and reason of the syntax error across all Node versions.
 *
 * @param {string} text
 * @returns {{ offset: number, message: string } | null}
 */
function locateJsonSyntaxError(text) {
  const len = text.length;
  let pos = 0;

  function skipWs() {
    while (pos < len) {
      const code = text.charCodeAt(pos);
      if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
        pos += 1;
      } else {
        break;
      }
    }
  }

  function fail(offset, message) {
    throw { offset, message };
  }

  function parseString() {
    const start = pos;
    pos += 1; // opening "
    while (pos < len) {
      const code = text.charCodeAt(pos);
      if (code === 0x22) {
        pos += 1;
        return;
      }
      if (code < 0x20) {
        fail(pos, "Unescaped control character in string");
      }
      if (code === 0x5c) {
        pos += 1;
        if (pos >= len) {
          fail(pos, "Unterminated escape sequence in string");
        }
        const esc = text[pos];
        if (esc === "u") {
          const hex = text.slice(pos + 1, pos + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            fail(pos, "Invalid Unicode escape sequence");
          }
          pos += 5;
        } else if ('"\\/bfnrt'.includes(esc)) {
          pos += 1;
        } else {
          fail(pos, `Invalid escape character "\\${esc}"`);
        }
        continue;
      }
      pos += 1;
    }
    fail(start, "Unterminated string literal");
  }

  function parseNumber() {
    const start = pos;
    if (text[pos] === "-") pos += 1;
    if (pos >= len || text[pos] < "0" || text[pos] > "9") {
      fail(pos, "Invalid number");
    }
    if (text[pos] === "0") {
      pos += 1;
    } else {
      while (pos < len && text[pos] >= "0" && text[pos] <= "9") pos += 1;
    }
    if (text[pos] === ".") {
      pos += 1;
      if (pos >= len || text[pos] < "0" || text[pos] > "9") {
        fail(pos, "Expected digit after decimal point");
      }
      while (pos < len && text[pos] >= "0" && text[pos] <= "9") pos += 1;
    }
    if (text[pos] === "e" || text[pos] === "E") {
      pos += 1;
      if (text[pos] === "+" || text[pos] === "-") pos += 1;
      if (pos >= len || text[pos] < "0" || text[pos] > "9") {
        fail(pos, "Expected digit in exponent");
      }
      while (pos < len && text[pos] >= "0" && text[pos] <= "9") pos += 1;
    }
    if (pos === start) {
      fail(start, "Invalid number");
    }
  }

  function parseArray() {
    pos += 1; // [
    skipWs();
    if (pos >= len) fail(pos, "Unexpected end of JSON input in array");
    if (text[pos] === "]") {
      pos += 1;
      return;
    }
    while (true) {
      parseValue();
      skipWs();
      if (pos >= len) fail(pos, "Unexpected end of JSON input in array");
      if (text[pos] === "]") {
        pos += 1;
        return;
      }
      if (text[pos] !== ",") {
        fail(pos, `Expected "," or "]" in array, found "${text[pos]}"`);
      }
      pos += 1;
      skipWs();
    }
  }

  function parseObject() {
    pos += 1; // {
    skipWs();
    if (pos >= len) fail(pos, "Unexpected end of JSON input in object");
    if (text[pos] === "}") {
      pos += 1;
      return;
    }
    while (true) {
      if (pos >= len || text[pos] !== '"') {
        fail(pos, `Expected property name string, found ${pos < len ? `"${text[pos]}"` : "EOF"}`);
      }
      parseString();
      skipWs();
      if (pos >= len || text[pos] !== ":") {
        fail(pos, `Expected ":" after property name, found ${pos < len ? `"${text[pos]}"` : "EOF"}`);
      }
      pos += 1;
      parseValue();
      skipWs();
      if (pos >= len) fail(pos, "Unexpected end of JSON input in object");
      if (text[pos] === "}") {
        pos += 1;
        return;
      }
      if (text[pos] !== ",") {
        fail(pos, `Expected "," or "}" in object, found "${text[pos]}"`);
      }
      pos += 1;
      skipWs();
    }
  }

  function parseValue() {
    skipWs();
    if (pos >= len) {
      fail(pos, "Unexpected end of JSON input");
    }
    const ch = text[pos];
    if (ch === "{") return parseObject();
    if (ch === "[") return parseArray();
    if (ch === '"') return parseString();
    if (ch === "-" || (ch >= "0" && ch <= "9")) return parseNumber();
    if (text.startsWith("true", pos)) {
      pos += 4;
      return;
    }
    if (text.startsWith("false", pos)) {
      pos += 5;
      return;
    }
    if (text.startsWith("null", pos)) {
      pos += 4;
      return;
    }
    fail(pos, `Unexpected token "${ch}"`);
  }

  try {
    parseValue();
    skipWs();
    if (pos < len) {
      fail(pos, `Unexpected trailing token "${text[pos]}"`);
    }
    return null;
  } catch (err) {
    if (err && typeof err === "object" && "offset" in err && "message" in err) {
      return { offset: Number(err.offset), message: String(err.message) };
    }
    return null;
  }
}

/**
 * Parses JSON or JSONC strictly, rejecting malformed syntax and trailing commas
 * with exact `filePath:line:col` error messages.
 *
 * @param {string} text
 * @param {string} [filePath="<input>"]
 * @returns {unknown}
 */
export function parseJsonc(text, filePath = "<input>") {
  const stripped = stripJsonComments(text, filePath);

  const trailingCommaOffset = findTrailingCommaOffset(stripped);
  if (trailingCommaOffset !== -1) {
    const { line, col } = offsetToLineCol(stripped, trailingCommaOffset);
    throw new SyntaxError(`${filePath}:${line}:${col}: Trailing comma is not allowed`);
  }

  try {
    return JSON.parse(stripped);
  } catch (err) {
    const located = locateJsonSyntaxError(stripped);
    if (located) {
      const { line, col } = offsetToLineCol(stripped, located.offset);
      throw new SyntaxError(`${filePath}:${line}:${col}: ${located.message}`);
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const { line, col } = offsetToLineCol(stripped, stripped.length);
    throw new SyntaxError(`${filePath}:${line}:${col}: ${rawMsg}`);
  }
}
