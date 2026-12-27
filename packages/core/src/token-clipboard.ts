import { Effect, Option, Schema } from "effect";
import { parseOpaqueCssColor } from "./color-input.ts";
import {
  themeTokenCssPrefix,
  themeTokenValue,
  tokenValue,
  type ColorTokenId,
  type NumberVariableId,
  type ThemeModeId,
  type ThemeToken,
  type ThemeTokenId,
  type ThemeTokenKind,
  type TypographyToken,
  type TypographyTokenId,
} from "./model.ts";
import { isDesign, type DesignFile } from "./pages.ts";
import { mergeTheme } from "./theme-transfer.ts";
import type { TokenRef } from "./token-batch.ts";
import {
  CopiedToken,
  maxTokenCount,
  maxTokenNameChars,
  readTokenComment,
  splitTokenComment,
  writeTokenComment,
  type CopiedTokens,
} from "./token-comment.ts";
import { setTokenValues } from "./tokens.ts";
import type { FreshId } from "./unique-names.ts";
import {
  fontFamilyFor,
  genericFontFamilies,
  isLineHeight,
  isTypeMetric,
  plainFamilyName,
  Typography,
} from "./typography.ts";

/** Maximum UTF-16 code units accepted for pasted CSS without its token comment. */
export const maxCssTokenPasteChars = 256 * 1024;

/** Maximum number of tokens in one copy, and of CSS custom properties accepted in one paste. */
export const maxCssTokenPasteCount = maxTokenCount;

/** Tailwind files have a few blocks. Reading stops here, before empty ones can add up. */
const maxCssBlocks = 256;

/** Reason categories returned when rejecting a CSS token paste. */
export const cssTokenPasteErrorCodes = [
  "NotTokenCss",
  "TooLarge",
  "TooMany",
  "Hostile",
  "UnknownType",
  "InvalidSyntax",
  "InvalidValue",
  "NoTokens",
  "NoMatches",
] as const;

export type CssTokenPasteErrorCode = (typeof cssTokenPasteErrorCodes)[number];

/** Typed error returned when pasted CSS token text is rejected or cannot be applied. */
export class CssTokenPasteError extends Schema.TaggedError<
  CssTokenPasteError,
  { readonly brand: unique symbol }
>()("CssTokenPasteError", {
  code: Schema.Literals(cssTokenPasteErrorCodes),
  reason: Schema.String,
}) {}

/** Kind discriminator for parsed Tailwind CSS 4 variables (plus Draftroom number variables). */
export type CssTokenKind = "color" | ThemeTokenKind | "number";

/** One validated token parsed from pasted CSS variable declarations. */
export type ParsedCssToken =
  | { readonly kind: "color"; readonly name: string; readonly value: string }
  | {
      readonly kind:
        | "opacity"
        | "radius"
        | "spacing"
        | "container"
        | "breakpoint"
        | "fontWeight"
        | "fontSize";
      readonly name: string;
      readonly value: number;
    }
  | { readonly kind: "fontFamily"; readonly name: string; readonly value: Typography["family"] }
  | { readonly kind: "lineHeight" | "letterSpacing"; readonly name: string; readonly value: string }
  | { readonly kind: "number"; readonly name: string; readonly value: number };

/** Result of pasting CSS tokens as new tokens into a document. */
export type CssTokenPasteResult = {
  readonly design: DesignFile;
  readonly added: number;
  readonly renamed: number;
  /** Fonts that Draftroom cannot use, such as `cursive`. */
  readonly skipped: number;
  readonly created: readonly TokenRef[];
};

/** Result of pasting CSS token values over selected tokens of matching types. */
export type CssTokenPasteOverResult = {
  readonly design: DesignFile;
  readonly updated: number;
  readonly skipped: number;
  /** Why tokens were skipped: they follow another token, nothing of their type was pasted, or too few values were. */
  readonly reasons: { readonly alias: number; readonly type: number; readonly value: number };
};

const prefixEntries: readonly (readonly [string, CssTokenKind])[] = [
  ["--font-weight-", "fontWeight"],
  ["--breakpoint-", "breakpoint"],
  ["--container-", "container"],
  ["--tracking-", "letterSpacing"],
  ["--spacing-", "spacing"],
  ["--opacity-", "opacity"],
  ["--leading-", "lineHeight"],
  ["--radius-", "radius"],
  ["--number-", "number"],
  ["--color-", "color"],
  ["--font-", "fontFamily"],
  ["--text-", "fontSize"],
];

const cssFontWeightKeywords = new Map<string, number>([
  ["thin", 100],
  ["extralight", 200],
  ["light", 300],
  ["normal", 400],
  ["medium", 500],
  ["semibold", 600],
  ["bold", 700],
  ["extrabold", 800],
  ["black", 900],
]);

const hostileMarkers = [
  "<script",
  "</script",
  "javascript:",
  "vbscript:",
  "data:text/html",
  "expression(",
  "@import",
] as const;

const isValidFontFamily = Schema.is(Typography.fields.family);

const decodeCopiedToken = Schema.decodeUnknownOption(CopiedToken);

/** Room for a prefix and a number after the longest name. */
const maxSlugChars = maxTokenNameChars - 20;

function cssSlug(name: string): string {
  const lower = name.trim().toLowerCase();
  let out = "";
  let prevDash = false;

  for (let i = 0; i < lower.length; i += 1) {
    const ch = lower.charCodeAt(i);

    const safe = (ch >= 97 && ch <= 122) || (ch >= 48 && ch <= 57) || ch === 45 || ch === 95;

    if (safe) {
      out += lower[i] ?? "";
      prevDash = ch === 45;
    } else if (!prevDash && out.length > 0) {
      out += "-";
      prevDash = true;
    }
  }

  let start = 0;
  let end = out.length;

  while (start < end && out.charCodeAt(start) === 45) start += 1;

  while (end > start && out.charCodeAt(end - 1) === 45) end -= 1;

  out = out.slice(start, Math.min(end, start + maxSlugChars));

  return out === "" ? "token" : out;
}

/** A font called `weight-…` would read as a font weight. */
function fontSlug(name: string): string {
  const slug = cssSlug(name);

  return /^weight(?:-|$)/.test(slug) ? "family-" + slug : slug;
}

function formatCssFontFamily(family: Typography["family"]): string {
  if (genericFontFamilies.some((generic) => generic === family)) return family;
  const plain = plainFamilyName(family);

  return /^[a-z][a-z0-9-]*$/i.test(plain) ? plain : '"' + plain + '"';
}

/** Digits without an exponent, which letter spacing cannot have. */
const plainDecimal = new Intl.NumberFormat("en-US", {
  useGrouping: false,
  maximumSignificantDigits: 12,
});

function formatCssTracking(value: string): string {
  if (value.endsWith("%")) return plainDecimal.format(Number.parseFloat(value) / 100) + "em";

  return value.endsWith("px") ? value : value + "px";
}

function formatCssLeading(value: string): string {
  return value === "auto" ? "normal" : value;
}

function formatCssThemeValue(token: ThemeToken, modeId?: ThemeModeId): string {
  switch (token.kind) {
    case "opacity":
      return String(tokenValue(token, modeId)) + "%";
    case "radius":
    case "spacing":
    case "container":
    case "breakpoint":
    case "fontSize":
      return String(tokenValue(token, modeId)) + "px";
    case "fontWeight":
      return String(tokenValue(token, modeId));
    case "fontFamily":
      return formatCssFontFamily(tokenValue(token, modeId));
    case "lineHeight":
      return formatCssLeading(tokenValue(token, modeId));
    case "letterSpacing":
      return formatCssTracking(tokenValue(token, modeId));
  }

  return token satisfies never;
}

/** The CSS properties of a token, without the name that they share. */
function cssProperties(
  { family, token }: CopiedToken,
  modeId?: ThemeModeId,
): readonly (readonly [prefix: string, value: string])[] {
  if (family === "color") return [["--color-", tokenValue(token, modeId)]];

  if (family === "number") return [["--number-", String(tokenValue(token, modeId)) + "px"]];

  if (family === "theme")
    return [["--" + themeTokenCssPrefix[token.kind] + "-", formatCssThemeValue(token, modeId)]];
  const { fontSize, typography } = tokenValue(token, modeId);

  return [
    ["--font-", formatCssFontFamily(typography.family)],
    ["--font-weight-", String(typography.weight)],
    ["--text-", String(fontSize) + "px"],
    ["--leading-", formatCssLeading(typography.lineHeight)],
    ["--tracking-", formatCssTracking(typography.letterSpacing)],
  ];
}

/** Write one declaration per line. A property that is taken already gets a number. */
function cssDeclarations(tokens: readonly CopiedToken[], modeId?: ThemeModeId): readonly string[] {
  const used = new Set<string>();
  const lastSuffix = new Map<string, number>();

  return tokens.flatMap((item) => {
    const properties = cssProperties(item, modeId);
    const isFont = properties[0]?.[0] === "--font-";
    const slug = isFont ? fontSlug(item.token.name) : cssSlug(item.token.name);
    const key = String(properties[0]?.[0]) + slug;
    let suffix = lastSuffix.get(key) ?? 1;
    let name = slug;

    while (properties.some(([prefix]) => used.has(prefix + name))) {
      suffix += 1;
      name = slug + "-" + String(suffix);
    }

    lastSuffix.set(key, suffix);

    return properties.map(([prefix, value]) => {
      used.add(prefix + name);

      return prefix + name + ": " + value;
    });
  });
}

/** Look up the selected tokens in the order of `refs`. */
function copiedTokens(file: DesignFile, refs: readonly TokenRef[]): readonly CopiedToken[] {
  const colors = new Map((file.colorTokens ?? []).map((item) => [item.id, item]));
  const typed = new Map((file.themeTokens ?? []).map((item) => [item.id, item]));
  const types = new Map((file.typographyTokens ?? []).map((item) => [item.id, item]));
  const numbers = new Map((file.numberVariables ?? []).map((item) => [item.id, item]));

  return refs.flatMap((ref): readonly CopiedToken[] => {
    if (ref.family === "color") {
      const token = colors.get(ref.id);

      return token === undefined ? [] : [{ family: ref.family, token }];
    }

    if (ref.family === "theme") {
      const token = typed.get(ref.id);

      return token === undefined ? [] : [{ family: ref.family, token }];
    }

    if (ref.family === "number") {
      const token = numbers.get(ref.id);

      return token === undefined ? [] : [{ family: ref.family, token }];
    }

    const token = types.get(ref.id);

    return token === undefined ? [] : [{ family: ref.family, token }];
  });
}

/**
 * Format selected tokens as Tailwind CSS 4 custom property declarations (`--color-*`, `--radius-*`,
 * etc.), preserving the order in `refs`. A comment after them has what the lines cannot say: exact
 * names, complete type styles, aliases and the values of other modes.
 */
export function formatTokensCss(
  file: DesignFile,
  refs: readonly TokenRef[],
  modeId?: ThemeModeId,
): string {
  const tokens = copiedTokens(file, refs);

  if (tokens.length === 0) return "";
  const lines = cssDeclarations(tokens, modeId).map((line) => line + ";");

  const named = new Set(
    tokens.flatMap(({ token }) => (token.overrides ?? []).map((entry) => entry.modeId)),
  );

  const comment = writeTokenComment({
    modes: (file.themeModes ?? []).filter((mode) => named.has(mode.id)),
    shown: modeId !== undefined && named.has(modeId) ? modeId : null,
    tokens,
  });

  return [...lines, ...(comment === undefined ? [] : [comment])].join("\n");
}

function isIdentChar(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 45 ||
    code === 95
  );
}

function isSpaceChar(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);

    if (
      (code >= 0 && code <= 8) ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127
    )
      return true;
  }

  return false;
}

/** Linear-time comment stripper. Returns undefined on unclosed block comment. */
function stripCssComments(input: string): string | undefined {
  let result = "";
  let i = 0;
  let quote = 0;

  while (i < input.length) {
    const code = input.charCodeAt(i);

    if (quote !== 0) {
      result += input[i] ?? "";

      if (code === 92 && i + 1 < input.length) {
        result += input[i + 1] ?? "";
        i += 2;
        continue;
      }

      if (code === quote) quote = 0;
      i += 1;
      continue;
    }

    if (code === 34 || code === 39) {
      quote = code;
      result += input[i] ?? "";
      i += 1;
      continue;
    }

    if (code === 47 && i + 1 < input.length && input.charCodeAt(i + 1) === 42) {
      const end = input.indexOf("*/", i + 2);

      if (end === -1) return undefined;
      result += " ";
      i = end + 2;
      continue;
    }

    result += input[i] ?? "";
    i += 1;
  }

  return result;
}

function looksLikeBlockHeader(trimmed: string): boolean {
  const lower = trimmed.toLowerCase();

  if (lower.startsWith(":root")) {
    let i = 5;

    while (i < lower.length && isSpaceChar(lower.charCodeAt(i))) i += 1;

    return lower.charCodeAt(i) === 123; // '{'
  }

  if (lower.startsWith("@theme")) {
    const nextCode = lower.charCodeAt(6);

    if (nextCode !== 123 && !isSpaceChar(nextCode)) return false;

    const brace = lower.indexOf("{");

    if (brace === -1) return false;
    const modifiers = lower.slice(6, brace).trim();

    if (modifiers === "") return true;

    for (const word of modifiers.split(/\s+/)) {
      if (word !== "default" && word !== "inline" && word !== "static" && word !== "reference")
        return false;
    }

    return true;
  }

  return false;
}

function cssTokenPrefix(property: string) {
  const lower = property.toLowerCase();

  return prefixEntries.find(([prefix]) => lower.startsWith(prefix));
}

/** Command line help has lines such as `--verbose: …` too, so one of the names must be known. */
function hasKnownDeclaration(text: string): boolean {
  return text.split(/[;\n]/).some((piece) => {
    const line = piece.trim();

    return looksLikeDeclarationStart(line) && cssTokenPrefix(line) !== undefined;
  });
}

function looksLikeDeclarationStart(trimmed: string): boolean {
  if (!trimmed.startsWith("--")) return false;
  let i = 2;

  while (i < trimmed.length && isIdentChar(trimmed.charCodeAt(i))) i += 1;

  if (i === 2) return false;

  while (i < trimmed.length && isSpaceChar(trimmed.charCodeAt(i))) i += 1;

  return trimmed.charCodeAt(i) === 58; // ':'
}

/**
 * Quickly decide whether pasted plain text is intended as CSS tokens (bare `--color-name: value;`
 * lines or `:root` / `@theme` blocks) rather than ordinary text that happens to look similar.
 */
export function classifyCssTokenPaste(text: string): "tokens" | "hostile" | "not-tokens" {
  const { css } = splitTokenComment(text);
  const isLong = css.length > maxCssTokenPasteChars;
  const stripped = isLong ? undefined : stripCssComments(css);

  if (stripped === undefined) {
    const head = css.slice(0, 512).trimStart();

    return /^(?::root|@theme)/i.test(head) ||
      (looksLikeDeclarationStart(head) && hasKnownDeclaration(head))
      ? "hostile"
      : "not-tokens";
  }

  const trimmed = stripped.trim();

  return looksLikeBlockHeader(trimmed) ||
    (looksLikeDeclarationStart(trimmed) && hasKnownDeclaration(trimmed))
    ? "tokens"
    : "not-tokens";
}

const activeContentReason = "Refused pasted tokens: active or scripted content is not allowed.";

/** True when the word at `index` ends the name of a custom property. */
function isPropertyName(css: string, index: number): boolean {
  let start = index;

  while (start > 0 && index - start < maxTokenNameChars && isIdentChar(css.charCodeAt(start - 1)))
    start -= 1;

  return start < index && css.startsWith("--", start);
}

function detectHostileContent(stripped: string): string | undefined {
  if (hasControlChars(stripped))
    return "Refused pasted tokens: control characters are not allowed.";

  if (stripped.includes("\\"))
    return "Refused pasted tokens: CSS escape sequences are not allowed.";

  const lower = stripped.toLowerCase();

  for (const marker of hostileMarkers) {
    let at = lower.indexOf(marker);

    while (at !== -1) {
      // `--color-javascript: #ff0` is a name, not a script.
      if (!isPropertyName(lower, at)) return activeContentReason;
      at = lower.indexOf(marker, at + marker.length);
    }
  }

  // Linear scan for `url(` even with whitespace between `url` and `(`.
  let idx = lower.indexOf("url");

  while (idx !== -1) {
    const before = idx === 0 ? 32 : lower.charCodeAt(idx - 1);

    if (!isIdentChar(before)) {
      let after = idx + 3;

      while (after < lower.length && isSpaceChar(lower.charCodeAt(after))) after += 1;

      if (lower.charCodeAt(after) === 40)
        return "Refused pasted tokens: url() values are not allowed.";
    }

    idx = lower.indexOf("url", idx + 3);
  }

  return undefined;
}

function refuse(code: CssTokenPasteErrorCode, reason: string): CssTokenPasteError {
  return new CssTokenPasteError({ code, reason });
}

/** Extract declaration bodies from one or more `:root { ... }` or `@theme ... { ... }` blocks. */
const blockBodies = Effect.fn("tokens.cssBlocks")(function* (
  css: string,
): Effect.fn.Return<readonly string[], CssTokenPasteError> {
  const bodies: string[] = [];
  let pos = 0;

  while (pos < css.length) {
    const open = css.indexOf("{", pos);
    const close = css.indexOf("}", open + 1);
    const body = css.slice(open + 1, close);

    // Nested blocks such as `@keyframes` or nested selectors have no tokens.
    if (
      open === -1 ||
      close === -1 ||
      body.includes("{") ||
      !looksLikeBlockHeader(css.slice(pos, open + 1).trim())
    )
      return yield* refuse("InvalidSyntax", "Refused pasted tokens: malformed CSS block.");

    if (bodies.length === maxCssBlocks)
      return yield* refuse(
        "TooMany",
        "Refused pasted tokens: more than " + String(maxCssBlocks) + " CSS blocks in one paste.",
      );
    bodies.push(body);
    pos = close + 1;

    while (pos < css.length && isSpaceChar(css.charCodeAt(pos))) pos += 1;
  }

  return bodies;
});

function splitDeclarations(body: string): readonly string[] {
  const items: string[] = [];
  let start = 0;
  let quote = 0;
  let parenDepth = 0;

  for (let i = 0; i < body.length; i += 1) {
    const code = body.charCodeAt(i);

    if (quote !== 0) {
      if (code === quote) quote = 0;
      continue;
    }

    if (code === 34 || code === 39) {
      quote = code;
      continue;
    }

    if (code === 40) parenDepth += 1;
    else if (code === 41 && parenDepth > 0) parenDepth -= 1;
    else if (code === 59 && parenDepth === 0) {
      const piece = body.slice(start, i).trim();

      if (piece !== "") items.push(piece);
      start = i + 1;
    }
  }

  const tail = body.slice(start).trim();

  if (tail !== "") items.push(tail);

  return items;
}

function parseFiniteNumber(raw: string): number | undefined {
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return undefined;
  const value = Number(raw);

  return Number.isFinite(value) ? value : undefined;
}

function parseLengthPx(raw: string): number | undefined {
  const trimmed = raw.trim().toLowerCase();

  if (trimmed === "0") return 0;

  if (trimmed.endsWith("px")) return parseFiniteNumber(trimmed.slice(0, -2));

  if (trimmed.endsWith("rem")) {
    const rem = parseFiniteNumber(trimmed.slice(0, -3));

    return rem === undefined ? undefined : Number((rem * 16).toFixed(4));
  }

  return undefined;
}

function parseOpacityPercent(raw: string): number | undefined {
  const trimmed = raw.trim();

  if (trimmed.endsWith("%")) {
    const pct = parseFiniteNumber(trimmed.slice(0, -1));

    return pct !== undefined && pct >= 0 && pct <= 100 ? pct : undefined;
  }

  const ratio = parseFiniteNumber(trimmed);

  if (ratio === undefined || ratio < 0 || ratio > 1) return undefined;

  return Number((ratio * 100).toFixed(4));
}

function parseFontWeightValue(raw: string): number | undefined {
  const lower = raw.trim().toLowerCase();
  const keyword = cssFontWeightKeywords.get(lower);

  if (keyword !== undefined) return keyword;
  const parsed = parseFiniteNumber(lower);

  if (parsed === undefined || !Number.isInteger(parsed) || parsed < 1 || parsed > 1000)
    return undefined;

  return parsed;
}

function parseFontFamilyValue(raw: string): Typography["family"] | undefined {
  const parts = raw.split(",");

  for (const part of parts) {
    const candidate = fontFamilyFor(part);

    if (candidate !== undefined && isValidFontFamily(candidate)) return candidate;
  }

  return undefined;
}

function parseLineHeightValue(raw: string): string | undefined {
  const trimmed = raw.trim().toLowerCase();

  if (trimmed === "auto" || trimmed === "normal") return "auto";

  if (trimmed.endsWith("rem")) {
    const rem = parseFiniteNumber(trimmed.slice(0, -3));

    if (rem === undefined || rem <= 0) return undefined;

    return String(Number((rem * 16).toFixed(4))) + "px";
  }

  return isLineHeight(trimmed) ? trimmed : undefined;
}

function parseLetterSpacingValue(raw: string): string | undefined {
  const trimmed = raw.trim().toLowerCase();

  if (trimmed === "0") return "0%";

  if (trimmed.endsWith("em") && !trimmed.endsWith("rem")) {
    const em = parseFiniteNumber(trimmed.slice(0, -2));

    if (em === undefined) return undefined;

    return plainDecimal.format(em * 100) + "%";
  }

  return isTypeMetric("letterSpacing", trimmed) ? trimmed : undefined;
}

/** Succeeds with nothing for a font that Draftroom cannot use. */
function parseSingleDeclaration(
  declaration: string,
): Effect.Effect<ParsedCssToken | undefined, CssTokenPasteError> {
  const colon = declaration.indexOf(":");

  if (colon === -1) {
    return Effect.fail(
      refuse("InvalidSyntax", "Refused pasted tokens: invalid CSS variable syntax."),
    );
  }

  const prop = declaration.slice(0, colon).trim();
  const rawValue = declaration.slice(colon + 1).trim();

  if (!prop.startsWith("--") || prop.length <= 2 || rawValue === "") {
    return Effect.fail(
      refuse("InvalidSyntax", "Refused pasted tokens: invalid CSS variable declaration."),
    );
  }

  for (let i = 2; i < prop.length; i += 1) {
    if (!isIdentChar(prop.charCodeAt(i))) {
      return Effect.fail(
        refuse("InvalidSyntax", "Refused pasted tokens: invalid variable name " + prop + "."),
      );
    }
  }

  const [matchedPrefix, matchedKind] = cssTokenPrefix(prop) ?? [];

  if (matchedPrefix === undefined || matchedKind === undefined) {
    return Effect.fail(
      refuse("UnknownType", "Refused pasted tokens: unknown token type " + prop + "."),
    );
  }

  const name = prop.slice(matchedPrefix.length).trim();

  if (name === "" || name.length > maxTokenNameChars) {
    return Effect.fail(
      refuse("InvalidSyntax", "Refused pasted tokens: missing token name in " + prop + "."),
    );
  }

  if (matchedKind === "color") {
    const color = parseOpaqueCssColor(rawValue);

    if (color === undefined) {
      return Effect.fail(
        refuse("InvalidValue", "Refused pasted tokens: invalid color value for " + prop + "."),
      );
    }

    return Effect.succeed({ kind: "color", name, value: color });
  }

  if (matchedKind === "opacity") {
    const opacity = parseOpacityPercent(rawValue);

    if (opacity === undefined) {
      return Effect.fail(
        refuse("InvalidValue", "Refused pasted tokens: invalid opacity value for " + prop + "."),
      );
    }

    return Effect.succeed({ kind: "opacity", name, value: opacity });
  }

  if (matchedKind === "radius" || matchedKind === "spacing" || matchedKind === "number") {
    const px = parseLengthPx(rawValue);

    if (px === undefined || px < 0) {
      return Effect.fail(
        refuse("InvalidValue", "Refused pasted tokens: invalid pixel value for " + prop + "."),
      );
    }

    return Effect.succeed({ kind: matchedKind, name, value: px });
  }

  if (matchedKind === "container" || matchedKind === "breakpoint" || matchedKind === "fontSize") {
    const px = parseLengthPx(rawValue);

    if (px === undefined || px <= 0) {
      return Effect.fail(
        refuse(
          "InvalidValue",
          "Refused pasted tokens: value for " + prop + " must be greater than zero.",
        ),
      );
    }

    return Effect.succeed({ kind: matchedKind, name, value: px });
  }

  if (matchedKind === "fontWeight") {
    const weight = parseFontWeightValue(rawValue);

    if (weight === undefined) {
      return Effect.fail(
        refuse("InvalidValue", "Refused pasted tokens: invalid font weight for " + prop + "."),
      );
    }

    return Effect.succeed({ kind: "fontWeight", name, value: weight });
  }

  if (matchedKind === "fontFamily") {
    const family = parseFontFamilyValue(rawValue);

    return Effect.succeed(
      family === undefined ? undefined : { kind: "fontFamily", name, value: family },
    );
  }

  if (matchedKind === "lineHeight") {
    const leading = parseLineHeightValue(rawValue);

    if (leading === undefined) {
      return Effect.fail(
        refuse("InvalidValue", "Refused pasted tokens: invalid line height for " + prop + "."),
      );
    }

    return Effect.succeed({ kind: "lineHeight", name, value: leading });
  }

  const tracking = parseLetterSpacingValue(rawValue);

  if (tracking === undefined) {
    return Effect.fail(
      refuse("InvalidValue", "Refused pasted tokens: invalid letter spacing for " + prop + "."),
    );
  }

  return Effect.succeed({ kind: "letterSpacing", name, value: tracking });
}

/** Split CSS without comments into its declarations. */
const readDeclarations = Effect.fn("tokens.cssDeclarations")(function* (
  stripped: string,
): Effect.fn.Return<readonly string[], CssTokenPasteError> {
  const trimmed = stripped.trim();

  if (looksLikeBlockHeader(trimmed))
    return (yield* blockBodies(trimmed)).flatMap(splitDeclarations);

  if (!looksLikeDeclarationStart(trimmed))
    return yield* refuse("NotTokenCss", "Clipboard does not contain CSS tokens.");

  if (trimmed.includes("{") || trimmed.includes("}"))
    return yield* refuse(
      "InvalidSyntax",
      "Refused pasted tokens: unexpected braces in CSS declarations.",
    );

  return splitDeclarations(trimmed);
});

const readCss = Effect.fn("tokens.readCss")(function* (
  css: string,
): Effect.fn.Return<
  { readonly tokens: readonly ParsedCssToken[]; readonly skipped: number },
  CssTokenPasteError
> {
  if (css.length > maxCssTokenPasteChars)
    return yield* refuse("TooLarge", "Refused pasted tokens: text exceeds the 256 KB limit.");

  const stripped = stripCssComments(css);

  if (stripped === undefined)
    return yield* refuse("InvalidSyntax", "Refused pasted tokens: unclosed CSS comment.");

  const hostile = detectHostileContent(stripped);

  if (hostile !== undefined) return yield* refuse("Hostile", hostile);

  const declarations = yield* readDeclarations(stripped);

  if (declarations.length > maxCssTokenPasteCount)
    return yield* refuse(
      "TooMany",
      "Refused pasted tokens: more than " + String(maxCssTokenPasteCount) + " tokens in one paste.",
    );

  const tokens: ParsedCssToken[] = [];

  for (const declaration of declarations) {
    const token = yield* parseSingleDeclaration(declaration);

    if (token !== undefined) tokens.push(token);
  }

  if (tokens.length === 0)
    return yield* refuse(
      "NoTokens",
      declarations.length === 0
        ? "No CSS tokens found to paste."
        : "Draftroom cannot use the pasted fonts.",
    );

  return { tokens, skipped: declarations.length - tokens.length };
});

/**
 * Parse untrusted pasted CSS variable declarations, `:root { ... }`, or `@theme { ... }` blocks
 * in linear time with strict size, count, and safety checks.
 */
export const parseCssTokens = Effect.fn("tokens.parseCss")(function* (
  raw: string,
): Effect.fn.Return<readonly ParsedCssToken[], CssTokenPasteError> {
  return (yield* readCss(splitTokenComment(raw).css)).tokens;
});

/** Read the token comment when it says the same as the CSS lines. Edited lines win over it. */
const readCopied = Effect.fn("tokens.readCopied")(function* (text: string) {
  const { css, json } = splitTokenComment(text);
  const copied = json === undefined ? undefined : readTokenComment(json);

  if (copied === undefined) return undefined;
  const written = cssDeclarations(copied.tokens, copied.shown ?? undefined);

  // The lines are as long as they must be, plus indentation and a block around them.
  if (css.length > maxCssTokenPasteChars + 2 * written.join("\n").length) return undefined;

  const visible = yield* readDeclarations(stripCssComments(css) ?? "").pipe(
    Effect.orElseSucceed((): readonly string[] => []),
  );

  return visible.length === written.length &&
    visible.every((line, index) => line === written[index])
    ? copied
    : undefined;
});

/** Give plain CSS tokens the same shape as copied ones. Their IDs only count within the paste. */
const tokensOfCss = Effect.fn("tokens.ofCss")(function* (parsed: readonly ParsedCssToken[]) {
  const tokens: CopiedToken[] = [];

  for (const [index, { kind, name, value }] of parsed.entries()) {
    const id = "css-" + String(index);

    const token = Option.getOrUndefined(
      decodeCopiedToken(
        kind === "color" || kind === "number"
          ? { family: kind, token: { id, name, value } }
          : { family: "theme", token: { id, kind, name, value } },
      ),
    );

    if (token === undefined)
      return yield* refuse(
        "InvalidValue",
        "Refused pasted tokens: invalid value for " + name + ".",
      );
    tokens.push(token);
  }

  return tokens;
});

/** Read pasted text: the complete tokens of a Draftroom copy, or what plain CSS says. */
const readPaste = Effect.fn("tokens.readPaste")(function* (
  text: string,
): Effect.fn.Return<CopiedTokens & { readonly skipped: number }, CssTokenPasteError> {
  const copied = yield* readCopied(text);

  if (copied !== undefined) return { ...copied, skipped: 0 };
  const { tokens, skipped } = yield* readCss(splitTokenComment(text).css);

  return { modes: [], shown: null, tokens: yield* tokensOfCss(tokens), skipped };
});

/** True when pasting this text brings every copied token back exactly. Cut depends on it. */
export function isCompleteTokenCss(css: string): boolean {
  return Effect.runSync(readCopied(css)) !== undefined;
}

/**
 * Parse pasted CSS variable text and add all tokens to `file` in one atomic update.
 * Colliding names receive a unique numeric suffix (`name 2`, `name 3`, ...). `fresh` makes the IDs.
 */
export const pasteCssTokens = Effect.fn("tokens.pasteCss")(function* (
  file: DesignFile,
  text: string,
  fresh: FreshId,
): Effect.fn.Return<CssTokenPasteResult, CssTokenPasteError> {
  const { modes, tokens, skipped } = yield* readPaste(text);

  const merged = mergeTheme(
    file,
    {
      themeModes: modes,
      colorTokens: tokens.flatMap((item) => (item.family === "color" ? [item.token] : [])),
      numberVariables: tokens.flatMap((item) => (item.family === "number" ? [item.token] : [])),
      typographyTokens: tokens.flatMap((item) =>
        item.family === "typography" ? [item.token] : [],
      ),
      themeTokens: tokens.flatMap((item) => (item.family === "theme" ? [item.token] : [])),
    },
    fresh,
  );

  const { design, colors, numbers, typography, typed } = merged;

  if (!isDesign(design))
    return yield* refuse("InvalidValue", "Pasted tokens do not fit into this file.");

  const created = tokens.flatMap((item): readonly TokenRef[] => {
    if (item.family === "color") {
      const id = colors.ids.get(item.token.id);

      return id === undefined ? [] : [{ family: item.family, id }];
    }

    if (item.family === "number") {
      const id = numbers.ids.get(item.token.id);

      return id === undefined ? [] : [{ family: item.family, id }];
    }

    if (item.family === "typography") {
      const id = typography.ids.get(item.token.id);

      return id === undefined ? [] : [{ family: item.family, id }];
    }

    const id = typed.ids.get(item.token.id);

    return id === undefined ? [] : [{ family: item.family, kind: item.token.kind, id }];
  });

  return {
    design,
    added: created.length,
    renamed: colors.renamed + numbers.renamed + typography.renamed + typed.renamed,
    skipped,
    created,
  };
});

function refKind(ref: TokenRef): CssTokenKind | "typography" {
  return ref.family === "theme" ? ref.kind : ref.family;
}

/**
 * Replace values of selected tokens from pasted CSS tokens wherever the token types match.
 * A single incoming token of a given type updates all selected tokens of that type; multiple
 * incoming tokens pair in order. Respects the active theme mode and propagates to bound layers.
 */
export const pasteOverCssTokens = Effect.fn("tokens.pasteOverCss")(function* (
  file: DesignFile,
  text: string,
  targets: readonly TokenRef[],
  modeId?: ThemeModeId,
): Effect.fn.Return<CssTokenPasteOverResult, CssTokenPasteError> {
  const { shown, tokens } = yield* readPaste(text);

  if (targets.length === 0) return yield* refuse("NoMatches", "Select tokens before pasting over.");

  const sources = Map.groupBy(tokens, ({ family, token }) =>
    family === "theme" ? token.kind : family,
  );

  const colors = new Map<ColorTokenId, string>();
  const types = new Map<TypographyTokenId, TypographyToken["value"]>();
  const numbers = new Map<NumberVariableId, number>();
  const typed = new Map<ThemeTokenId, ThemeToken["value"]>();
  const aliased = new Set<string>();

  for (const { family, token } of copiedTokens(file, targets))
    if (token.alias !== undefined) aliased.add(family + ":" + token.id);

  const position = new Map<string, number>();
  let alias = 0;
  let type = 0;
  let value = 0;

  for (const target of targets) {
    const kind = refKind(target);
    const matching = sources.get(kind) ?? [];
    const index = position.get(kind) ?? 0;
    const source = matching.length === 1 ? matching[0] : matching[index];
    position.set(kind, index + 1);

    if (matching.length === 0) type += 1;
    else if (aliased.has(target.family + ":" + target.id)) alias += 1;
    else if (source === undefined) value += 1;
    else if (target.family === "color" && source.family === "color")
      colors.set(target.id, tokenValue(source.token, shown).toLowerCase());
    else if (target.family === "typography" && source.family === "typography")
      types.set(target.id, tokenValue(source.token, shown));
    else if (target.family === "number" && source.family === "number")
      numbers.set(target.id, tokenValue(source.token, shown));
    else if (target.family === "theme" && source.family === "theme")
      typed.set(target.id, themeTokenValue(source.token, shown ?? undefined));
  }

  if (type === targets.length)
    return yield* refuse("NoMatches", "No selected tokens matched the pasted token types.");

  const { design, updated } = yield* setTokenValues(
    file,
    { colors, types, numbers, typed },
    modeId,
  ).pipe(Effect.mapError(({ reason }) => refuse("InvalidValue", reason)));

  return { design, updated, skipped: alias + type + value, reasons: { alias, type, value } };
});
