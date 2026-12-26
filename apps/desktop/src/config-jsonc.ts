import { Effect, Option, Schema } from "effect";

const isJsonObject = Schema.is(Schema.JsonObject);

const isJsonArray = Schema.is(Schema.Array(Schema.Json));

/** Typed failure raised when a JSON/JSONC agent config file cannot be parsed or edited safely. */
export class ConfigParseError extends Schema.TaggedError<
  ConfigParseError,
  { readonly brand: unique symbol }
>()("ConfigParseError", {
  message: Schema.String,
}) {}

type JsonProperty = {
  readonly key: string;
  readonly keyStart: number;
  readonly keyEnd: number;
  readonly valueStart: number;
  readonly valueEnd: number;
  readonly value: JsonNode;
  readonly commaOffset: number | null;
};

type JsonObjectNode = {
  readonly kind: "object";
  readonly start: number;
  readonly end: number;
  readonly properties: readonly JsonProperty[];
};

type JsonArrayNode = {
  readonly kind: "array";
  readonly start: number;
  readonly end: number;
  readonly items: readonly JsonNode[];
};

type JsonPrimitiveNode =
  | {
      readonly kind: "string";
      readonly start: number;
      readonly end: number;
      readonly value: string;
    }
  | {
      readonly kind: "number";
      readonly start: number;
      readonly end: number;
      readonly value: number;
    }
  | {
      readonly kind: "boolean";
      readonly start: number;
      readonly end: number;
      readonly value: boolean;
    }
  | { readonly kind: "null"; readonly start: number; readonly end: number; readonly value: null };

type JsonNode = JsonObjectNode | JsonArrayNode | JsonPrimitiveNode;

type JsoncOptions = {
  readonly allowComments: boolean;
};

type ParserState = {
  readonly source: string;
  readonly allowComments: boolean;
  index: number;
};

function failParse(message: string): ConfigParseError {
  return new ConfigParseError({ message });
}

function skipWhitespaceAndComments(state: ParserState): ConfigParseError | null {
  const { source, allowComments } = state;

  while (state.index < source.length) {
    const ch = source[state.index];

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      state.index += 1;
      continue;
    }

    if (ch === "/" && source[state.index + 1] === "/") {
      if (!allowComments) return failParse("Comments are not valid in strict JSON.");
      state.index += 2;

      while (state.index < source.length && source[state.index] !== "\n") {
        state.index += 1;
      }

      continue;
    }

    if (ch === "/" && source[state.index + 1] === "*") {
      if (!allowComments) return failParse("Comments are not valid in strict JSON.");
      state.index += 2;
      const end = source.indexOf("*/", state.index);

      if (end === -1) return failParse("Unterminated block comment in config file.");
      state.index = end + 2;
      continue;
    }

    break;
  }

  return null;
}

const decodeJsonString = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String));

const decodeJsonNumber = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Finite));

function parseString(
  state: ParserState,
): { node: JsonPrimitiveNode } | { error: ConfigParseError } {
  const { source } = state;
  const start = state.index;

  if (source[state.index] !== '"') return { error: failParse("Expected string literal.") };
  state.index += 1;

  while (state.index < source.length) {
    const ch = source[state.index];

    if (ch === "\\") {
      state.index += 2;
      continue;
    }

    if (ch === '"') {
      state.index += 1;
      const raw = source.slice(start, state.index);
      const decoded = decodeJsonString(raw);

      if (Option.isNone(decoded)) {
        return { error: failParse("Invalid string escape sequence in config file.") };
      }

      return { node: { kind: "string", start, end: state.index, value: decoded.value } };
    }

    const code = ch?.codePointAt(0) ?? 0;

    if (code < 0x20) return { error: failParse("Unescaped control character in JSON string.") };
    state.index += 1;
  }

  return { error: failParse("Unterminated string literal in config file.") };
}

function parseNumber(
  state: ParserState,
): { node: JsonPrimitiveNode } | { error: ConfigParseError } {
  const { source } = state;
  const start = state.index;
  const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(start));

  if (match === null) return { error: failParse("Invalid number literal in config file.") };
  const raw = match[0];
  const decoded = decodeJsonNumber(raw);

  if (Option.isNone(decoded)) return { error: failParse("Out-of-range number in config file.") };
  state.index = start + raw.length;

  return { node: { kind: "number", start, end: state.index, value: decoded.value } };
}

function parseObject(state: ParserState): { node: JsonObjectNode } | { error: ConfigParseError } {
  const { source, allowComments } = state;
  const start = state.index;
  state.index += 1;

  const wsErr = skipWhitespaceAndComments(state);

  if (wsErr !== null) return { error: wsErr };

  const properties: JsonProperty[] = [];

  if (source[state.index] === "}") {
    state.index += 1;

    return { node: { kind: "object", start, end: state.index, properties } };
  }

  while (state.index < source.length) {
    const keyResult = parseString(state);

    if ("error" in keyResult) return keyResult;

    const keyNode = keyResult.node;

    if (keyNode.kind !== "string") return { error: failParse("Expected object property name.") };

    const preColonErr = skipWhitespaceAndComments(state);

    if (preColonErr !== null) return { error: preColonErr };

    if (source[state.index] !== ":") {
      return { error: failParse("Expected ':' after object key.") };
    }

    state.index += 1;

    const preValErr = skipWhitespaceAndComments(state);

    if (preValErr !== null) return { error: preValErr };

    const valResult = parseValue(state);

    if ("error" in valResult) return valResult;

    const postValErr = skipWhitespaceAndComments(state);

    if (postValErr !== null) return { error: postValErr };

    let commaOffset: number | null = null;

    if (source[state.index] === ",") {
      commaOffset = state.index;
      state.index += 1;
      const postCommaErr = skipWhitespaceAndComments(state);

      if (postCommaErr !== null) return { error: postCommaErr };

      properties.push({
        key: keyNode.value,
        keyStart: keyNode.start,
        keyEnd: keyNode.end,
        valueStart: valResult.node.start,
        valueEnd: valResult.node.end,
        value: valResult.node,
        commaOffset,
      });

      if (source[state.index] === "}") {
        if (!allowComments)
          return { error: failParse("Trailing comma is not valid in strict JSON.") };
        state.index += 1;

        return { node: { kind: "object", start, end: state.index, properties } };
      }

      continue;
    }

    properties.push({
      key: keyNode.value,
      keyStart: keyNode.start,
      keyEnd: keyNode.end,
      valueStart: valResult.node.start,
      valueEnd: valResult.node.end,
      value: valResult.node,
      commaOffset,
    });

    if (source[state.index] === "}") {
      state.index += 1;

      return { node: { kind: "object", start, end: state.index, properties } };
    }

    return { error: failParse("Expected ',' or '}' in JSON object.") };
  }

  return { error: failParse("Unterminated JSON object in config file.") };
}

function parseArray(state: ParserState): { node: JsonArrayNode } | { error: ConfigParseError } {
  const { source, allowComments } = state;
  const start = state.index;
  state.index += 1;

  const wsErr = skipWhitespaceAndComments(state);

  if (wsErr !== null) return { error: wsErr };

  const items: JsonNode[] = [];

  if (source[state.index] === "]") {
    state.index += 1;

    return { node: { kind: "array", start, end: state.index, items } };
  }

  while (state.index < source.length) {
    const valResult = parseValue(state);

    if ("error" in valResult) return valResult;
    items.push(valResult.node);

    const postErr = skipWhitespaceAndComments(state);

    if (postErr !== null) return { error: postErr };

    if (source[state.index] === ",") {
      state.index += 1;
      const afterCommaErr = skipWhitespaceAndComments(state);

      if (afterCommaErr !== null) return { error: afterCommaErr };

      if (source[state.index] === "]") {
        if (!allowComments)
          return { error: failParse("Trailing comma is not valid in strict JSON.") };
        state.index += 1;

        return { node: { kind: "array", start, end: state.index, items } };
      }

      continue;
    }

    if (source[state.index] === "]") {
      state.index += 1;

      return { node: { kind: "array", start, end: state.index, items } };
    }

    return { error: failParse("Expected ',' or ']' in JSON array.") };
  }

  return { error: failParse("Unterminated JSON array in config file.") };
}

function parseValue(state: ParserState): { node: JsonNode } | { error: ConfigParseError } {
  const { source } = state;
  const ch = source[state.index];

  if (ch === "{") return parseObject(state);

  if (ch === "[") return parseArray(state);

  if (ch === '"') return parseString(state);

  if (ch === "-" || (ch !== undefined && ch >= "0" && ch <= "9")) return parseNumber(state);

  if (source.startsWith("true", state.index)) {
    const start = state.index;
    state.index += 4;

    return { node: { kind: "boolean", start, end: state.index, value: true } };
  }

  if (source.startsWith("false", state.index)) {
    const start = state.index;
    state.index += 5;

    return { node: { kind: "boolean", start, end: state.index, value: false } };
  }

  if (source.startsWith("null", state.index)) {
    const start = state.index;
    state.index += 4;

    return { node: { kind: "null", start, end: state.index, value: null } };
  }

  return { error: failParse("Unexpected token in config file.") };
}

function parseDocument(
  source: string,
  options: JsoncOptions,
): Effect.Effect<JsonObjectNode, ConfigParseError> {
  const state: ParserState = { source, allowComments: options.allowComments, index: 0 };
  const leadErr = skipWhitespaceAndComments(state);

  if (leadErr !== null) return Effect.fail(leadErr);

  if (state.index >= source.length) {
    return Effect.fail(failParse("Config file is empty."));
  }

  const root = parseValue(state);

  if ("error" in root) return Effect.fail(root.error);

  const trailErr = skipWhitespaceAndComments(state);

  if (trailErr !== null) return Effect.fail(trailErr);

  if (state.index !== source.length) {
    return Effect.fail(failParse("Unexpected trailing characters in config file."));
  }

  if (root.node.kind !== "object") {
    return Effect.fail(failParse("Expected top-level JSON object in config file."));
  }

  return Effect.succeed(root.node);
}

function jsonNodeToValue(node: JsonNode): Schema.Json {
  if (node.kind === "array") return node.items.map(jsonNodeToValue);

  if (node.kind === "object") {
    const record: Record<string, Schema.Json> = {};

    for (const prop of node.properties) record[prop.key] = jsonNodeToValue(prop.value);

    return record;
  }

  return node.value;
}

function deepJsonEqual(a: Schema.Json, b: Schema.Json): boolean {
  if (a === b) return true;

  if (isJsonArray(a) && isJsonArray(b)) {
    return (
      a.length === b.length &&
      a.every((item, index) => {
        const other = b[index];

        return other !== undefined && deepJsonEqual(item, other);
      })
    );
  }

  if (isJsonObject(a) && isJsonObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);

    if (keysA.length !== keysB.length) return false;

    return keysA.every((key) => {
      const valA = a[key];
      const valB = b[key];

      return (
        Object.prototype.hasOwnProperty.call(b, key) &&
        valA !== undefined &&
        valB !== undefined &&
        deepJsonEqual(valA, valB)
      );
    });
  }

  return false;
}

function detectLineEnding(source: string): "\r\n" | "\n" {
  return source.includes("\r\n") ? "\r\n" : "\n";
}

function detectIndentUnit(source: string): string {
  const lines = source.split(/\r?\n/);

  for (const line of lines) {
    const match = /^([ \t]+)"/.exec(line);

    if (match?.[1] !== undefined && match[1].length > 0) return match[1];
  }

  return "  ";
}

function lineIndentAt(source: string, offset: number): string {
  const lineStart = source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const prefix = source.slice(lineStart, offset);
  const match = /^([ \t]*)/.exec(prefix);

  return match?.[1] ?? "";
}

function formatJsonBlock(
  value: Schema.Json,
  baseIndent: string,
  indentUnit: string,
  eol: "\r\n" | "\n",
): string {
  const rendered = JSON.stringify(value, null, indentUnit);
  const lines = rendered.split("\n");

  return lines.map((line, index) => (index === 0 ? line : baseIndent + line)).join(eol);
}

function wrapNestedObject(keys: readonly string[], leafValue: Schema.Json): Schema.Json {
  let current: Schema.Json = leafValue;

  for (let index = keys.length - 1; index >= 0; index--) {
    const key = keys[index];

    if (key !== undefined) current = { [key]: current };
  }

  return current;
}

function findUniqueProperty(
  node: JsonObjectNode,
  key: string,
): Effect.Effect<Option.Option<JsonProperty>, ConfigParseError> {
  const matches = node.properties.filter((prop) => prop.key === key);

  if (matches.length > 1) {
    return Effect.fail(failParse('Duplicate key "' + key + '" in config file.'));
  }

  const first = matches[0];

  return Effect.succeed(first === undefined ? Option.none() : Option.some(first));
}

/** Read the value at `path` inside a JSON/JSONC object without modifying the file. */
export const readJsoncEntry = Effect.fn("config.jsonc.read")(function* (
  source: string,
  path: readonly string[],
  options: JsoncOptions,
) {
  const root = yield* parseDocument(source, options);
  let current: JsonObjectNode = root;

  for (let index = 0; index < path.length; index++) {
    const segment = path[index];

    if (segment === undefined) break;
    const found = yield* findUniqueProperty(current, segment);

    if (Option.isNone(found)) return Option.none<Schema.Json>();

    if (index === path.length - 1) return Option.some(jsonNodeToValue(found.value.value));

    if (found.value.value.kind !== "object") {
      return yield* failParse('Expected an object at "' + segment + '" in config file.');
    }

    current = found.value.value;
  }

  return Option.none<Schema.Json>();
});

/** Insert or update a single entry at `path` while preserving all comments and surrounding formatting. */
export const upsertJsoncEntry = Effect.fn("config.jsonc.upsert")(function* (
  source: string | null,
  path: readonly string[],
  value: Schema.JsonObject,
  options: JsoncOptions,
) {
  if (path.length === 0) return yield* failParse("Config key path cannot be empty.");

  if (source === null || source.trim().length === 0) {
    const created = JSON.stringify(wrapNestedObject(path, value), null, 2) + "\n";
    yield* parseDocument(created, options);

    return {
      content: created,
      snippet: created.trimEnd(),
      changed: true,
    };
  }

  const root = yield* parseDocument(source, options);
  const eol = detectLineEnding(source);
  const indentUnit = detectIndentUnit(source);
  let current: JsonObjectNode = root;
  let depth = 0;

  while (depth < path.length - 1) {
    const segment = path[depth];

    if (segment === undefined) break;
    const found = yield* findUniqueProperty(current, segment);

    if (Option.isNone(found)) break;

    if (found.value.value.kind !== "object") {
      return yield* failParse('Expected an object at "' + segment + '" in config file.');
    }

    current = found.value.value;
    depth += 1;
  }

  const targetKey = path[depth];

  if (targetKey === undefined) return yield* failParse("Missing config key.");
  const remainingKeys = path.slice(depth + 1);
  const insertedValue = wrapNestedObject(remainingKeys, value);
  const existingProp = yield* findUniqueProperty(current, targetKey);

  if (Option.isSome(existingProp)) {
    const currentVal = jsonNodeToValue(existingProp.value.value);

    if (deepJsonEqual(currentVal, insertedValue)) {
      return {
        content: source,
        snippet:
          JSON.stringify(targetKey) + ": " + formatJsonBlock(insertedValue, "", indentUnit, eol),
        changed: false,
      };
    }

    const propIndent = lineIndentAt(source, existingProp.value.keyStart);
    const formattedValue = formatJsonBlock(insertedValue, propIndent, indentUnit, eol);

    const next =
      source.slice(0, existingProp.value.valueStart) +
      formattedValue +
      source.slice(existingProp.value.valueEnd);

    yield* parseDocument(next, options);

    return {
      content: next,
      snippet:
        JSON.stringify(targetKey) + ": " + formatJsonBlock(insertedValue, "", indentUnit, eol),
      changed: true,
    };
  }

  const objectIndent = lineIndentAt(source, current.start);
  const lastProp = current.properties.at(-1);

  const childIndent =
    lastProp !== undefined ? lineIndentAt(source, lastProp.keyStart) : objectIndent + indentUnit;

  const formattedProperty =
    childIndent +
    JSON.stringify(targetKey) +
    ": " +
    formatJsonBlock(insertedValue, childIndent, indentUnit, eol);

  let next: string;

  if (lastProp === undefined) {
    const inner = source.slice(current.start + 1, current.end - 1);

    if (inner.trim().length === 0) {
      next =
        source.slice(0, current.start + 1) +
        eol +
        formattedProperty +
        eol +
        objectIndent +
        source.slice(current.end - 1);
    } else {
      const insertAt = current.end - 1;
      const beforeClose = source.slice(0, insertAt).replace(/[ \t]*$/, "");
      const needsLeadingNewline = !beforeClose.endsWith("\n");

      next =
        beforeClose +
        (needsLeadingNewline ? eol : "") +
        formattedProperty +
        eol +
        objectIndent +
        source.slice(insertAt);
    }
  } else {
    const closeBraceOffset = current.end - 1;
    const hasTrailingComma = lastProp.commaOffset !== null;
    const beforeClose = source.slice(0, closeBraceOffset);
    const trimmedRight = beforeClose.replace(/[ \t]*$/, "");
    const trailingLineBreak = trimmedRight.endsWith("\n");

    if (hasTrailingComma) {
      next =
        trimmedRight +
        (trailingLineBreak ? "" : eol) +
        formattedProperty +
        "," +
        eol +
        objectIndent +
        source.slice(closeBraceOffset);
    } else {
      const withComma =
        source.slice(0, lastProp.valueEnd) +
        "," +
        source.slice(lastProp.valueEnd, closeBraceOffset);

      const trimmedWithComma = withComma.replace(/[ \t]*$/, "");
      const needsNewline = !trimmedWithComma.endsWith("\n");

      next =
        trimmedWithComma +
        (needsNewline ? eol : "") +
        formattedProperty +
        eol +
        objectIndent +
        source.slice(closeBraceOffset);
    }
  }

  yield* parseDocument(next, options);

  return {
    content: next,
    snippet: JSON.stringify(targetKey) + ": " + formatJsonBlock(insertedValue, "", indentUnit, eol),
    changed: true,
  };
});

type OffsetSpan = {
  readonly start: number;
  readonly end: number;
};

function expandLineDeletion(source: string, start: number, end: number): OffsetSpan {
  const lineStart = source.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const leadingOnlySpace = /^[ \t]*$/.test(source.slice(lineStart, start));
  let lineEnd = end;

  while (lineEnd < source.length && (source[lineEnd] === " " || source[lineEnd] === "\t")) {
    lineEnd += 1;
  }

  let hasTrailingNewline = false;

  if (source[lineEnd] === "\r" && source[lineEnd + 1] === "\n") {
    lineEnd += 2;
    hasTrailingNewline = true;
  } else if (source[lineEnd] === "\n") {
    lineEnd += 1;
    hasTrailingNewline = true;
  }

  if (leadingOnlySpace && hasTrailingNewline) {
    return { start: lineStart, end: lineEnd };
  }

  return { start, end };
}

/** Remove the entry at `path` while preserving every other property, comment, and formatting detail. */
export const removeJsoncEntry = Effect.fn("config.jsonc.remove")(function* (
  source: string,
  path: readonly string[],
  options: JsoncOptions,
) {
  if (path.length === 0) return yield* failParse("Config key path cannot be empty.");
  const root = yield* parseDocument(source, options);
  let current: JsonObjectNode = root;

  for (let index = 0; index < path.length - 1; index++) {
    const segment = path[index];

    if (segment === undefined) break;
    const found = yield* findUniqueProperty(current, segment);

    if (Option.isNone(found)) return { content: source, removed: false };

    if (found.value.value.kind !== "object") {
      return yield* failParse('Expected an object at "' + segment + '" in config file.');
    }

    current = found.value.value;
  }

  const leafKey = path.at(-1);

  if (leafKey === undefined) return { content: source, removed: false };
  const targetFound = yield* findUniqueProperty(current, leafKey);

  if (Option.isNone(targetFound)) return { content: source, removed: false };
  const target = targetFound.value;
  const propIndex = current.properties.indexOf(target);
  const prevProp = propIndex > 0 ? current.properties[propIndex - 1] : undefined;

  const nextProp =
    propIndex >= 0 && propIndex + 1 < current.properties.length
      ? current.properties[propIndex + 1]
      : undefined;

  let next: string;

  if (nextProp !== undefined && target.commaOffset !== null) {
    // Remove this property including its trailing comma.
    const span = expandLineDeletion(source, target.keyStart, target.commaOffset + 1);
    next = source.slice(0, span.start) + source.slice(span.end);
  } else if (prevProp !== undefined && prevProp.commaOffset !== null) {
    // Last property: remove previous property's comma (unless preserving trailing comma style) and this property.
    const rawEnd = target.commaOffset !== null ? target.commaOffset + 1 : target.valueEnd;
    const span = expandLineDeletion(source, target.keyStart, rawEnd);

    if (target.commaOffset !== null) {
      next = source.slice(0, span.start) + source.slice(span.end);
    } else {
      next =
        source.slice(0, prevProp.commaOffset) +
        source.slice(prevProp.commaOffset + 1, span.start) +
        source.slice(span.end);
    }
  } else {
    // Only property in this object.
    const rawEnd = target.commaOffset !== null ? target.commaOffset + 1 : target.valueEnd;
    const span = expandLineDeletion(source, target.keyStart, rawEnd);
    next = source.slice(0, span.start) + source.slice(span.end);
  }

  yield* parseDocument(next, options);

  return { content: next, removed: true };
});
