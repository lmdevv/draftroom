import { Effect, Option, Schema } from "effect";
import { ConfigParseError } from "./config-jsonc.ts";

/** Decoded Codex stdio MCP server table entry (`[mcp_servers.<name>]`). */
export type TomlStdioEntry = {
  readonly command: string;
  readonly args: readonly string[];
};

type TomlAssignment = {
  readonly keyPath: readonly string[];
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly valueStart: number;
  readonly valueEnd: number;
  readonly value: TomlValue;
};

type TomlSection = {
  readonly headerPath: readonly string[];
  readonly isArrayTable: boolean;
  readonly headerStart: number;
  readonly sectionEnd: number;
  readonly assignments: TomlAssignment[];
};

type TomlValue =
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "array"; readonly items: readonly TomlValue[] }
  | { readonly kind: "inline-table"; readonly keys: readonly string[] }
  | { readonly kind: "other" };

type LineInfo = {
  readonly start: number;
  readonly end: number;
  readonly text: string;
};

const decodeJsonString = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String));

function parseFail(message: string): ConfigParseError {
  return new ConfigParseError({ message });
}

function splitLinesWithOffsets(source: string): LineInfo[] {
  const lines: LineInfo[] = [];
  let offset = 0;

  while (offset <= source.length) {
    const nl = source.indexOf("\n", offset);

    if (nl === -1) {
      lines.push({ start: offset, end: source.length, text: source.slice(offset) });
      break;
    }

    lines.push({ start: offset, end: nl + 1, text: source.slice(offset, nl + 1) });
    offset = nl + 1;

    if (offset === source.length) break;
  }

  return lines;
}

function skipInlineSpace(source: string, index: number): number {
  let pos = index;

  while (pos < source.length && (source[pos] === " " || source[pos] === "\t")) pos += 1;

  return pos;
}

function skipMultilineSpaceAndComments(source: string, index: number): number {
  let pos = index;

  while (pos < source.length) {
    const ch = source[pos];

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      pos += 1;
      continue;
    }

    if (ch === "#") {
      while (pos < source.length && source[pos] !== "\n") pos += 1;
      continue;
    }

    break;
  }

  return pos;
}

function parseBasicString(
  source: string,
  start: number,
): { value: string; end: number } | { error: ConfigParseError } {
  if (source.startsWith('"""', start)) {
    let pos = start + 3;

    if (source[pos] === "\r" && source[pos + 1] === "\n") pos += 2;
    else if (source[pos] === "\n") pos += 1;
    let out = "";

    while (pos < source.length) {
      if (source.startsWith('"""', pos)) {
        return { value: out, end: pos + 3 };
      }

      if (source[pos] === "\\") {
        const next = source[pos + 1];

        if (next === undefined) return { error: parseFail("Unterminated escape in TOML string.") };

        if (next === "\n" || (next === "\r" && source[pos + 2] === "\n")) {
          pos += next === "\r" ? 3 : 2;

          while (
            pos < source.length &&
            (source[pos] === " " ||
              source[pos] === "\t" ||
              source[pos] === "\r" ||
              source[pos] === "\n")
          ) {
            pos += 1;
          }

          continue;
        }

        out += next;
        pos += 2;
        continue;
      }

      out += source[pos] ?? "";
      pos += 1;
    }

    return { error: parseFail("Unterminated multiline TOML string.") };
  }

  let pos = start + 1;

  while (pos < source.length) {
    const ch = source[pos];

    if (ch === "\\") {
      pos += 2;
      continue;
    }

    if (ch === '"') {
      const raw = source.slice(start, pos + 1);
      const decoded = decodeJsonString(raw);

      if (Option.isNone(decoded)) {
        return { error: parseFail("Invalid escape sequence in TOML basic string.") };
      }

      return { value: decoded.value, end: pos + 1 };
    }

    if (ch === "\n" || ch === "\r") {
      return { error: parseFail("Unterminated TOML basic string.") };
    }

    pos += 1;
  }

  return { error: parseFail("Unterminated TOML basic string.") };
}

function parseLiteralString(
  source: string,
  start: number,
): { value: string; end: number } | { error: ConfigParseError } {
  if (source.startsWith("'''", start)) {
    let pos = start + 3;

    if (source[pos] === "\r" && source[pos + 1] === "\n") pos += 2;
    else if (source[pos] === "\n") pos += 1;
    const end = source.indexOf("'''", pos);

    if (end === -1) return { error: parseFail("Unterminated multiline TOML literal string.") };

    return { value: source.slice(pos, end), end: end + 3 };
  }

  const nl = source.indexOf("\n", start + 1);
  const close = source.indexOf("'", start + 1);

  if (close === -1 || (nl !== -1 && close > nl)) {
    return { error: parseFail("Unterminated TOML literal string.") };
  }

  return { value: source.slice(start + 1, close), end: close + 1 };
}

function parseKeySegment(
  source: string,
  start: number,
): { key: string; end: number } | { error: ConfigParseError } {
  const pos = skipInlineSpace(source, start);
  const ch = source[pos];

  if (ch === '"') {
    const parsed = parseBasicString(source, pos);

    if ("error" in parsed) return parsed;

    return { key: parsed.value, end: parsed.end };
  }

  if (ch === "'") {
    const parsed = parseLiteralString(source, pos);

    if ("error" in parsed) return parsed;

    return { key: parsed.value, end: parsed.end };
  }

  const match = /^[A-Za-z0-9_-]+/.exec(source.slice(pos));

  if (match === null) return { error: parseFail("Invalid TOML key.") };

  return { key: match[0], end: pos + match[0].length };
}

function parseDottedKey(
  source: string,
  start: number,
): { path: string[]; end: number } | { error: ConfigParseError } {
  const path: string[] = [];
  let pos = start;

  for (;;) {
    const seg = parseKeySegment(source, pos);

    if ("error" in seg) return seg;
    path.push(seg.key);
    pos = skipInlineSpace(source, seg.end);

    if (source[pos] === ".") {
      pos += 1;
      continue;
    }

    return { path, end: pos };
  }
}

function parseTomlValue(
  source: string,
  start: number,
): { value: TomlValue; end: number } | { error: ConfigParseError } {
  const pos = skipInlineSpace(source, start);
  const ch = source[pos];

  if (ch === undefined || ch === "\n" || ch === "\r" || ch === "#") {
    return { error: parseFail("Missing TOML value after '='.") };
  }

  if (ch === '"') {
    const parsed = parseBasicString(source, pos);

    if ("error" in parsed) return parsed;

    return { value: { kind: "string", value: parsed.value }, end: parsed.end };
  }

  if (ch === "'") {
    const parsed = parseLiteralString(source, pos);

    if ("error" in parsed) return parsed;

    return { value: { kind: "string", value: parsed.value }, end: parsed.end };
  }

  if (ch === "[") {
    let cursor = skipMultilineSpaceAndComments(source, pos + 1);
    const items: TomlValue[] = [];

    if (source[cursor] === "]") {
      return { value: { kind: "array", items }, end: cursor + 1 };
    }

    while (cursor < source.length) {
      const item = parseTomlValue(source, cursor);

      if ("error" in item) return item;
      items.push(item.value);
      cursor = skipMultilineSpaceAndComments(source, item.end);

      if (source[cursor] === ",") {
        cursor = skipMultilineSpaceAndComments(source, cursor + 1);

        if (source[cursor] === "]") {
          return { value: { kind: "array", items }, end: cursor + 1 };
        }

        continue;
      }

      if (source[cursor] === "]") {
        return { value: { kind: "array", items }, end: cursor + 1 };
      }

      return { error: parseFail("Expected ',' or ']' in TOML array.") };
    }

    return { error: parseFail("Unterminated TOML array.") };
  }

  if (ch === "{") {
    let cursor = skipInlineSpace(source, pos + 1);
    const keys: string[] = [];

    if (source[cursor] === "}") {
      return { value: { kind: "inline-table", keys }, end: cursor + 1 };
    }

    while (cursor < source.length) {
      const key = parseDottedKey(source, cursor);

      if ("error" in key) return key;
      keys.push(key.path.join("."));
      cursor = skipInlineSpace(source, key.end);

      if (source[cursor] !== "=") {
        return { error: parseFail("Expected '=' inside TOML inline table.") };
      }

      const val = parseTomlValue(source, cursor + 1);

      if ("error" in val) return val;
      cursor = skipInlineSpace(source, val.end);

      if (source[cursor] === ",") {
        cursor = skipInlineSpace(source, cursor + 1);
        continue;
      }

      if (source[cursor] === "}") {
        return { value: { kind: "inline-table", keys }, end: cursor + 1 };
      }

      return { error: parseFail("Expected ',' or '}' in TOML inline table.") };
    }

    return { error: parseFail("Unterminated TOML inline table.") };
  }

  // Bare scalar (boolean, number, date/time).
  let cursor = pos;

  while (
    cursor < source.length &&
    source[cursor] !== "\n" &&
    source[cursor] !== "\r" &&
    source[cursor] !== "#" &&
    source[cursor] !== "," &&
    source[cursor] !== "]" &&
    source[cursor] !== "}"
  ) {
    cursor += 1;
  }

  const token = source.slice(pos, cursor).trim();

  if (token.length === 0) return { error: parseFail("Empty TOML value.") };

  const validScalar =
    token === "true" ||
    token === "false" ||
    /^[+-]?(?:0x[0-9a-fA-F_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?|inf|nan)$/.test(
      token,
    ) ||
    /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(token) ||
    /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(token);

  if (!validScalar) return { error: parseFail("Unrecognized TOML value: " + token) };

  return { value: { kind: "other" }, end: pos + token.length };
}

function consumeTrailingCommentOrEol(
  source: string,
  index: number,
): { end: number } | { error: ConfigParseError } {
  const pos = skipInlineSpace(source, index);

  if (pos >= source.length) return { end: pos };

  if (source[pos] === "#") {
    const nl = source.indexOf("\n", pos);

    return { end: nl === -1 ? source.length : nl + 1 };
  }

  if (source[pos] === "\r" && source[pos + 1] === "\n") return { end: pos + 2 };

  if (source[pos] === "\n") return { end: pos + 1 };

  return { error: parseFail("Unexpected trailing tokens on TOML line.") };
}

function parseTomlDocument(
  source: string,
): Effect.Effect<readonly TomlSection[], ConfigParseError> {
  const sections: TomlSection[] = [
    {
      headerPath: [],
      isArrayTable: false,
      headerStart: 0,
      sectionEnd: source.length,
      assignments: [],
    },
  ];

  const seenStandardTables = new Set<string>();
  let pos = 0;

  while (pos < source.length) {
    const lineStart = pos;
    pos = skipInlineSpace(source, pos);

    if (pos >= source.length) break;

    const ch = source[pos];

    if (ch === "\r" && source[pos + 1] === "\n") {
      pos += 2;
      continue;
    }

    if (ch === "\n") {
      pos += 1;
      continue;
    }

    if (ch === "#") {
      const nl = source.indexOf("\n", pos);
      pos = nl === -1 ? source.length : nl + 1;
      continue;
    }

    if (ch === "[") {
      const isArrayTable = source[pos + 1] === "[";
      const keyResult = parseDottedKey(source, pos + (isArrayTable ? 2 : 1));

      if ("error" in keyResult) return Effect.fail(keyResult.error);

      let cursor = skipInlineSpace(source, keyResult.end);

      if (isArrayTable) {
        if (!source.startsWith("]]", cursor)) {
          return Effect.fail(parseFail("Expected ']]' to close TOML array table header."));
        }

        cursor += 2;
      } else {
        if (source[cursor] !== "]") {
          return Effect.fail(parseFail("Expected ']' to close TOML table header."));
        }

        cursor += 1;
      }

      const tail = consumeTrailingCommentOrEol(source, cursor);

      if ("error" in tail) return Effect.fail(tail.error);

      const headerKey = keyResult.path.join(".");

      if (!isArrayTable) {
        if (seenStandardTables.has(headerKey)) {
          return Effect.fail(parseFail("Duplicate TOML table [" + headerKey + "]."));
        }

        seenStandardTables.add(headerKey);
      }

      const previous = sections.at(-1);

      if (previous !== undefined) {
        sections[sections.length - 1] = { ...previous, sectionEnd: lineStart };
      }

      sections.push({
        headerPath: keyResult.path,
        isArrayTable,
        headerStart: lineStart,
        sectionEnd: source.length,
        assignments: [],
      });

      pos = tail.end;
      continue;
    }

    const keyResult = parseDottedKey(source, pos);

    if ("error" in keyResult) return Effect.fail(keyResult.error);

    let cursor = skipInlineSpace(source, keyResult.end);

    if (source[cursor] !== "=") {
      return Effect.fail(parseFail("Expected '=' after TOML key."));
    }

    const valueStart = skipInlineSpace(source, cursor + 1);
    const valResult = parseTomlValue(source, valueStart);

    if ("error" in valResult) return Effect.fail(valResult.error);

    const tail = consumeTrailingCommentOrEol(source, valResult.end);

    if ("error" in tail) return Effect.fail(tail.error);

    const active = sections.at(-1);

    if (active !== undefined) {
      const fullKey = keyResult.path.join(".");

      if (active.assignments.some((item) => item.keyPath.join(".") === fullKey)) {
        return Effect.fail(parseFail("Duplicate TOML key '" + fullKey + "'."));
      }

      active.assignments.push({
        keyPath: keyResult.path,
        lineStart,
        lineEnd: tail.end,
        valueStart,
        valueEnd: valResult.end,
        value: valResult.value,
      });
    }

    pos = tail.end;
  }

  return Effect.succeed(sections);
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((part, index) => part === b[index]);
}

function checkConflictingMcpServerDefinition(
  sections: readonly TomlSection[],
  serverName: string,
): ConfigParseError | null {
  for (const section of sections) {
    if (section.headerPath.length === 0) {
      for (const assign of section.assignments) {
        if (assign.keyPath[0] === "mcp_servers") {
          return parseFail(
            "Unsupported top-level 'mcp_servers' key syntax in config.toml; edit manually to avoid overwriting it.",
          );
        }
      }
    }

    if (samePath(section.headerPath, ["mcp_servers"])) {
      for (const assign of section.assignments) {
        if (assign.keyPath[0] === serverName) {
          return parseFail(
            "Unsupported inline or dotted 'mcp_servers." +
              serverName +
              "' definition in config.toml; edit manually to avoid overwriting it.",
          );
        }
      }
    }

    if (samePath(section.headerPath, ["mcp_servers", serverName]) && section.isArrayTable) {
      return parseFail("Expected [mcp_servers." + serverName + "] table, found array table.");
    }
  }

  return null;
}

function decodeArgsArray(value: TomlValue): readonly string[] | null {
  if (value.kind !== "array") return null;
  const out: string[] = [];

  for (const item of value.items) {
    if (item.kind !== "string") return null;
    out.push(item.value);
  }

  return out;
}

function formatTomlString(value: string): string {
  return JSON.stringify(value);
}

function formatTomlArgs(args: readonly string[]): string {
  return "[" + args.map(formatTomlString).join(", ") + "]";
}

function formatTomlTableSnippet(
  serverName: string,
  entry: TomlStdioEntry,
  eol: "\r\n" | "\n",
): string {
  return [
    "[mcp_servers." + serverName + "]",
    "command = " + formatTomlString(entry.command),
    "args = " + formatTomlArgs(entry.args),
  ].join(eol);
}

/** Read `[mcp_servers.<serverName>]` from a Codex `config.toml` file. */
export const readTomlMcpServer = Effect.fn("config.toml.read")(function* (
  source: string,
  serverName: string,
) {
  const sections = yield* parseTomlDocument(source);
  const conflict = checkConflictingMcpServerDefinition(sections, serverName);

  if (conflict !== null) return yield* conflict;

  const target = sections.find((section) =>
    samePath(section.headerPath, ["mcp_servers", serverName]),
  );

  if (target === undefined) return Option.none<TomlStdioEntry>();

  const commandAssign = target.assignments.find((item) => samePath(item.keyPath, ["command"]));
  const argsAssign = target.assignments.find((item) => samePath(item.keyPath, ["args"]));

  if (commandAssign === undefined || commandAssign.value.kind !== "string") {
    return Option.some<TomlStdioEntry>({ command: "", args: [] });
  }

  const args = argsAssign === undefined ? [] : (decodeArgsArray(argsAssign.value) ?? []);

  return Option.some<TomlStdioEntry>({ command: commandAssign.value.value, args });
});

/** Insert or update `[mcp_servers.<serverName>]` in `config.toml`, preserving all comments and other tables. */
export const upsertTomlMcpServer = Effect.fn("config.toml.upsert")(function* (
  source: string | null,
  serverName: string,
  entry: TomlStdioEntry,
) {
  const eol = source !== null && source.includes("\r\n") ? "\r\n" : "\n";
  const snippet = formatTomlTableSnippet(serverName, entry, eol);

  if (source === null || source.trim().length === 0) {
    const created = snippet + eol;
    yield* parseTomlDocument(created);

    return { content: created, snippet, changed: true };
  }

  const sections = yield* parseTomlDocument(source);
  const conflict = checkConflictingMcpServerDefinition(sections, serverName);

  if (conflict !== null) return yield* conflict;

  const target = sections.find((section) =>
    samePath(section.headerPath, ["mcp_servers", serverName]),
  );

  if (target === undefined) {
    const prefix =
      source.endsWith("\n\n") || source.endsWith("\r\n\r\n")
        ? source
        : source.endsWith("\n")
          ? source + eol
          : source + eol + eol;

    const next = prefix + snippet + eol;
    yield* parseTomlDocument(next);

    return { content: next, snippet, changed: true };
  }

  const commandAssign = target.assignments.find((item) => samePath(item.keyPath, ["command"]));
  const argsAssign = target.assignments.find((item) => samePath(item.keyPath, ["args"]));

  const sameCommand =
    commandAssign?.value.kind === "string" && commandAssign.value.value === entry.command;

  const existingArgs = argsAssign === undefined ? null : decodeArgsArray(argsAssign.value);

  const sameArgs =
    existingArgs !== null &&
    existingArgs.length === entry.args.length &&
    existingArgs.every((arg, index) => arg === entry.args[index]);

  if (sameCommand && sameArgs) {
    return { content: source, snippet, changed: false };
  }

  // Apply replacements from highest offset to lowest so earlier offsets remain valid.
  const edits: { readonly start: number; readonly end: number; readonly replacement: string }[] =
    [];

  if (commandAssign !== undefined) {
    edits.push({
      start: commandAssign.valueStart,
      end: commandAssign.valueEnd,
      replacement: formatTomlString(entry.command),
    });
  }

  if (argsAssign !== undefined) {
    edits.push({
      start: argsAssign.valueStart,
      end: argsAssign.valueEnd,
      replacement: formatTomlArgs(entry.args),
    });
  }

  const missingLines: string[] = [];

  if (commandAssign === undefined)
    missingLines.push("command = " + formatTomlString(entry.command));

  if (argsAssign === undefined) missingLines.push("args = " + formatTomlArgs(entry.args));

  if (missingLines.length > 0) {
    const insertAt = target.assignments.at(-1)?.lineEnd ?? target.sectionEnd;
    const needsLeadingNewline = insertAt > 0 && source[insertAt - 1] !== "\n";
    const addition = (needsLeadingNewline ? eol : "") + missingLines.join(eol) + eol;
    edits.push({ start: insertAt, end: insertAt, replacement: addition });
  }

  edits.sort((a, b) => b.start - a.start);
  let next = source;

  for (const edit of edits) {
    next = next.slice(0, edit.start) + edit.replacement + next.slice(edit.end);
  }

  yield* parseTomlDocument(next);

  return { content: next, snippet, changed: true };
});

/** The text to cut for one table. Comments just above the next header belong to that header. */
function removalSpan(source: string, section: TomlSection) {
  let end = section.sectionEnd;
  let trailingCommentStart = section.sectionEnd;

  const sectionLines = splitLinesWithOffsets(source).filter(
    (line) => line.start >= section.headerStart && line.end <= section.sectionEnd,
  );

  for (const line of sectionLines.slice(1).toReversed()) {
    const trimmed = line.text.trim();

    if (trimmed.startsWith("#")) trailingCommentStart = line.start;
    else if (trimmed.length > 0) break;
  }

  if (trailingCommentStart < section.sectionEnd) end = trailingCommentStart;
  let start = section.headerStart;

  if (end === source.length) {
    // Trim one redundant blank line before a removed trailing section.
    const before = source.slice(0, start);

    if (before.endsWith("\r\n\r\n")) start -= 2;
    else if (before.endsWith("\n\n")) start -= 1;
  }

  return { start, end };
}

/**
 * Remove `[mcp_servers.<serverName>]` and its subtables, such as `.env`, from `config.toml`. A
 * leftover subtable would still define the server, without a command. Other tables and comments stay.
 */
export const removeTomlMcpServer = Effect.fn("config.toml.remove")(function* (
  source: string,
  serverName: string,
) {
  const sections = yield* parseTomlDocument(source);
  const conflict = checkConflictingMcpServerDefinition(sections, serverName);

  if (conflict !== null) return yield* conflict;

  const targets = sections.filter((section) =>
    samePath(section.headerPath.slice(0, 2), ["mcp_servers", serverName]),
  );

  if (targets.length === 0) return { content: source, removed: false };
  let next = source;

  // Cut from the end so earlier offsets stay valid.
  for (const target of targets.toReversed()) {
    const { start, end } = removalSpan(source, target);
    next = next.slice(0, start) + next.slice(end);
  }

  yield* parseTomlDocument(next);

  return { content: next, removed: true };
});
