import { Effect, Option, Schema, Struct } from "effect";
import { parseOpaqueCssColor } from "./color-input.ts";
import {
  ColorTokenId,
  NumberVariableId,
  ThemeToken,
  ThemeTokenId,
  themeTokenCssPrefix,
  themeTokenValue,
  tokenValue,
  type ColorToken,
  type NumberVariable,
  type ThemeModeId,
  type ThemeTokenKind,
  type TypographyToken,
} from "./model.ts";
import { changeColorToken, changeNumberVariable, changeThemeToken } from "./tokens.ts";
import type { TokenRef } from "./token-batch.ts";
import {
  fontFamilyFor,
  isLineHeight,
  isTypeMetric,
  plainFamilyName,
  Typography,
} from "./typography.ts";
import type { DesignFile } from "./pages.ts";

/** Maximum UTF-16 code units accepted for a pasted CSS token payload. */
export const maxCssTokenPasteChars = 256 * 1024;

/** Maximum number of CSS custom properties accepted in one paste. */
export const maxCssTokenPasteCount = 2000;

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
  readonly created: readonly TokenRef[];
};

/** Result of pasting CSS token values over selected tokens of matching types. */
export type CssTokenPasteOverResult = {
  readonly design: DesignFile;
  readonly updated: number;
  readonly skipped: number;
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
  "behavior:",
  "-moz-binding",
] as const;

const isValidFontFamily = Schema.is(Typography.fields.family);

const decodeThemeToken = Schema.decodeUnknownOption(ThemeToken);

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

  return start < end ? out.slice(start, end) : "token";
}

function formatCssFontFamily(family: Typography["family"]): string {
  const plain = plainFamilyName(family);

  if (plain === "sans-serif" || plain === "serif" || plain === "monospace" || plain === "system-ui")
    return plain;

  return plain.includes(" ") ? '"' + plain + '"' : plain;
}

function formatCssThemeValue(token: ThemeToken, modeId?: ThemeModeId): string {
  const resolved = themeTokenValue(token, modeId);

  switch (token.kind) {
    case "opacity":
      return String(resolved) + "%";
    case "radius":
    case "spacing":
    case "container":
    case "breakpoint":
    case "fontSize":
      return String(resolved) + "px";
    case "fontWeight":
      return String(resolved);
    case "fontFamily":
      return formatCssFontFamily(
        token.overrides?.find((entry) => entry.modeId === modeId)?.value ?? token.value,
      );
    case "lineHeight": {
      const value = token.overrides?.find((entry) => entry.modeId === modeId)?.value ?? token.value;

      return value === "auto" ? "normal" : value;
    }

    case "letterSpacing": {
      const value = token.overrides?.find((entry) => entry.modeId === modeId)?.value ?? token.value;

      if (value.endsWith("%")) {
        const em = Number((Number.parseFloat(value) / 100).toFixed(6));

        return String(em) + "em";
      }

      return value.endsWith("px") ? value : value + "px";
    }
  }

  return token satisfies never;
}

function formatTypographyLines(token: TypographyToken, modeId?: ThemeModeId): readonly string[] {
  const resolved = tokenValue(token, modeId);
  const slug = cssSlug(token.name);

  const tracking = resolved.typography.letterSpacing.endsWith("%")
    ? String(Number((Number.parseFloat(resolved.typography.letterSpacing) / 100).toFixed(6))) + "em"
    : resolved.typography.letterSpacing.endsWith("px")
      ? resolved.typography.letterSpacing
      : resolved.typography.letterSpacing + "px";

  const leading =
    resolved.typography.lineHeight === "auto" ? "normal" : resolved.typography.lineHeight;

  return [
    "--font-" + slug + ": " + formatCssFontFamily(resolved.typography.family) + ";",
    "--font-weight-" + slug + ": " + String(resolved.typography.weight) + ";",
    "--text-" + slug + ": " + String(resolved.fontSize) + "px;",
    "--leading-" + slug + ": " + leading + ";",
    "--tracking-" + slug + ": " + tracking + ";",
  ];
}

/**
 * Format selected tokens as Tailwind CSS 4 custom property declarations (`--color-*`, `--radius-*`,
 * etc.), preserving the order in `refs`.
 */
export function formatTokensCss(
  file: DesignFile,
  refs: readonly TokenRef[],
  modeId?: ThemeModeId,
): string {
  const colors = new Map((file.colorTokens ?? []).map((item) => [item.id, item]));
  const typed = new Map((file.themeTokens ?? []).map((item) => [item.id, item]));
  const types = new Map((file.typographyTokens ?? []).map((item) => [item.id, item]));
  const numbers = new Map((file.numberVariables ?? []).map((item) => [item.id, item]));
  const lines: string[] = [];

  for (const ref of refs) {
    if (ref.family === "color") {
      const token = colors.get(ref.id);

      if (token !== undefined) {
        lines.push("--color-" + cssSlug(token.name) + ": " + tokenValue(token, modeId) + ";");
      }
    } else if (ref.family === "theme") {
      const token = typed.get(ref.id);

      if (token !== undefined) {
        lines.push(
          "--" +
            themeTokenCssPrefix[token.kind] +
            "-" +
            cssSlug(token.name) +
            ": " +
            formatCssThemeValue(token, modeId) +
            ";",
        );
      }
    } else if (ref.family === "number") {
      const token = numbers.get(ref.id);

      if (token !== undefined) {
        lines.push(
          "--number-" + cssSlug(token.name) + ": " + String(tokenValue(token, modeId)) + "px;",
        );
      }
    } else {
      const token = types.get(ref.id);

      if (token !== undefined) lines.push(...formatTypographyLines(token, modeId));
    }
  }

  return lines.join("\n");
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

function looksLikeDeclarationStart(trimmed: string): boolean {
  if (!trimmed.startsWith("--")) return false;
  let i = 2;

  while (i < trimmed.length && isIdentChar(trimmed.charCodeAt(i))) i += 1;

  if (i === 2) return false;

  while (i < trimmed.length && isSpaceChar(trimmed.charCodeAt(i))) i += 1;

  return trimmed.charCodeAt(i) === 58; // ':'
}

/**
 * Quickly decide whether pasted plain text is intended as CSS tokens (bare `--name: value;` lines
 * or `:root` / `@theme` blocks) rather than ordinary prose that happens to mention a variable.
 */
export function classifyCssTokenPaste(text: string): "tokens" | "hostile" | "not-tokens" {
  const trimmedHead = text.slice(0, 512).trimStart();

  if (trimmedHead === "") return "not-tokens";

  if (text.length > maxCssTokenPasteChars) {
    const lowerHead = trimmedHead.toLowerCase();

    if (
      lowerHead.startsWith(":root") ||
      lowerHead.startsWith("@theme") ||
      looksLikeDeclarationStart(trimmedHead)
    )
      return "hostile";

    return "not-tokens";
  }

  const stripped = stripCssComments(text);

  if (stripped === undefined) {
    const lowerHead = trimmedHead.toLowerCase();

    return lowerHead.startsWith(":root") ||
      lowerHead.startsWith("@theme") ||
      lowerHead.startsWith("--")
      ? "hostile"
      : "not-tokens";
  }

  const trimmed = stripped.trim();

  if (trimmed === "") return "not-tokens";

  if (looksLikeBlockHeader(trimmed) || looksLikeDeclarationStart(trimmed)) return "tokens";

  return "not-tokens";
}

function detectHostileContent(stripped: string): string | undefined {
  if (hasControlChars(stripped))
    return "Refused pasted tokens: control characters are not allowed.";

  if (stripped.includes("\\"))
    return "Refused pasted tokens: CSS escape sequences are not allowed.";

  const lower = stripped.toLowerCase();

  for (const marker of hostileMarkers) {
    if (lower.includes(marker))
      return "Refused pasted tokens: active or scripted content is not allowed.";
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

/** Extract declaration bodies from one or more `:root { ... }` or `@theme ... { ... }` blocks. */
function extractBlockBodies(trimmed: string): readonly string[] | undefined {
  const bodies: string[] = [];
  let pos = 0;

  while (pos < trimmed.length) {
    while (pos < trimmed.length && isSpaceChar(trimmed.charCodeAt(pos))) pos += 1;

    if (pos >= trimmed.length) break;
    const rest = trimmed.slice(pos);

    if (!looksLikeBlockHeader(rest)) return undefined;
    const open = trimmed.indexOf("{", pos);

    if (open === -1) return undefined;
    const close = trimmed.indexOf("}", open + 1);

    if (close === -1) return undefined;
    const body = trimmed.slice(open + 1, close);

    // Reject nested blocks such as `@keyframes` or nested selectors.
    if (body.includes("{")) return undefined;
    bodies.push(body);
    pos = close + 1;
  }

  return bodies;
}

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
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) return undefined;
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

    return String(Number((em * 100).toFixed(4))) + "%";
  }

  return isTypeMetric("letterSpacing", trimmed) ? trimmed : undefined;
}

function parseSingleDeclaration(
  declaration: string,
): Effect.Effect<ParsedCssToken, CssTokenPasteError> {
  const colon = declaration.indexOf(":");

  if (colon === -1) {
    return Effect.fail(
      new CssTokenPasteError({
        code: "InvalidSyntax",
        reason: "Refused pasted tokens: invalid CSS variable syntax.",
      }),
    );
  }

  const prop = declaration.slice(0, colon).trim();
  const rawValue = declaration.slice(colon + 1).trim();

  if (!prop.startsWith("--") || prop.length <= 2 || rawValue === "") {
    return Effect.fail(
      new CssTokenPasteError({
        code: "InvalidSyntax",
        reason: "Refused pasted tokens: invalid CSS variable declaration.",
      }),
    );
  }

  for (let i = 2; i < prop.length; i += 1) {
    if (!isIdentChar(prop.charCodeAt(i))) {
      return Effect.fail(
        new CssTokenPasteError({
          code: "InvalidSyntax",
          reason: "Refused pasted tokens: invalid variable name " + prop + ".",
        }),
      );
    }
  }

  const lowerProp = prop.toLowerCase();
  let matchedPrefix: string | undefined;
  let matchedKind: CssTokenKind | undefined;

  for (const [prefix, kind] of prefixEntries) {
    if (lowerProp.startsWith(prefix)) {
      matchedPrefix = prefix;
      matchedKind = kind;
      break;
    }
  }

  if (matchedPrefix === undefined || matchedKind === undefined) {
    return Effect.fail(
      new CssTokenPasteError({
        code: "UnknownType",
        reason: "Refused pasted tokens: unknown token type " + prop + ".",
      }),
    );
  }

  const name = prop.slice(matchedPrefix.length).trim();

  if (name === "" || name.length > 120) {
    return Effect.fail(
      new CssTokenPasteError({
        code: "InvalidSyntax",
        reason: "Refused pasted tokens: missing token name in " + prop + ".",
      }),
    );
  }

  if (matchedKind === "color") {
    const color = parseOpaqueCssColor(rawValue);

    if (color === undefined) {
      return Effect.fail(
        new CssTokenPasteError({
          code: "InvalidValue",
          reason: "Refused pasted tokens: invalid color value for " + prop + ".",
        }),
      );
    }

    return Effect.succeed({ kind: "color", name, value: color });
  }

  if (matchedKind === "opacity") {
    const opacity = parseOpacityPercent(rawValue);

    if (opacity === undefined) {
      return Effect.fail(
        new CssTokenPasteError({
          code: "InvalidValue",
          reason: "Refused pasted tokens: invalid opacity value for " + prop + ".",
        }),
      );
    }

    return Effect.succeed({ kind: "opacity", name, value: opacity });
  }

  if (matchedKind === "radius" || matchedKind === "spacing" || matchedKind === "number") {
    const px = parseLengthPx(rawValue);

    if (px === undefined || px < 0) {
      return Effect.fail(
        new CssTokenPasteError({
          code: "InvalidValue",
          reason: "Refused pasted tokens: invalid pixel value for " + prop + ".",
        }),
      );
    }

    return Effect.succeed({ kind: matchedKind, name, value: px });
  }

  if (matchedKind === "container" || matchedKind === "breakpoint" || matchedKind === "fontSize") {
    const px = parseLengthPx(rawValue);

    if (px === undefined || px <= 0) {
      return Effect.fail(
        new CssTokenPasteError({
          code: "InvalidValue",
          reason: "Refused pasted tokens: value for " + prop + " must be greater than zero.",
        }),
      );
    }

    return Effect.succeed({ kind: matchedKind, name, value: px });
  }

  if (matchedKind === "fontWeight") {
    const weight = parseFontWeightValue(rawValue);

    if (weight === undefined) {
      return Effect.fail(
        new CssTokenPasteError({
          code: "InvalidValue",
          reason: "Refused pasted tokens: invalid font weight for " + prop + ".",
        }),
      );
    }

    return Effect.succeed({ kind: "fontWeight", name, value: weight });
  }

  if (matchedKind === "fontFamily") {
    const family = parseFontFamilyValue(rawValue);

    if (family === undefined) {
      return Effect.fail(
        new CssTokenPasteError({
          code: "InvalidValue",
          reason: "Refused pasted tokens: invalid font family for " + prop + ".",
        }),
      );
    }

    return Effect.succeed({ kind: "fontFamily", name, value: family });
  }

  if (matchedKind === "lineHeight") {
    const leading = parseLineHeightValue(rawValue);

    if (leading === undefined) {
      return Effect.fail(
        new CssTokenPasteError({
          code: "InvalidValue",
          reason: "Refused pasted tokens: invalid line height for " + prop + ".",
        }),
      );
    }

    return Effect.succeed({ kind: "lineHeight", name, value: leading });
  }

  const tracking = parseLetterSpacingValue(rawValue);

  if (tracking === undefined) {
    return Effect.fail(
      new CssTokenPasteError({
        code: "InvalidValue",
        reason: "Refused pasted tokens: invalid letter spacing for " + prop + ".",
      }),
    );
  }

  return Effect.succeed({ kind: "letterSpacing", name, value: tracking });
}

/**
 * Parse untrusted pasted CSS variable declarations, `:root { ... }`, or `@theme { ... }` blocks
 * in linear time with strict size, count, and safety checks.
 */
export const parseCssTokens = Effect.fn("tokens.parseCss")(function* (
  raw: string,
): Effect.fn.Return<readonly ParsedCssToken[], CssTokenPasteError> {
  if (raw.length > maxCssTokenPasteChars) {
    return yield* new CssTokenPasteError({
      code: "TooLarge",
      reason: "Refused pasted tokens: text exceeds the 256 KB limit.",
    });
  }

  const stripped = stripCssComments(raw);

  if (stripped === undefined) {
    return yield* new CssTokenPasteError({
      code: "InvalidSyntax",
      reason: "Refused pasted tokens: unclosed CSS comment.",
    });
  }

  const trimmed = stripped.trim();

  if (trimmed === "") {
    return yield* new CssTokenPasteError({
      code: "NotTokenCss",
      reason: "Clipboard does not contain CSS tokens.",
    });
  }

  const hostile = detectHostileContent(stripped);

  if (hostile !== undefined) {
    return yield* new CssTokenPasteError({ code: "Hostile", reason: hostile });
  }

  let bodies: readonly string[];

  if (looksLikeBlockHeader(trimmed)) {
    const extracted = extractBlockBodies(trimmed);

    if (extracted === undefined) {
      return yield* new CssTokenPasteError({
        code: "InvalidSyntax",
        reason: "Refused pasted tokens: malformed CSS block.",
      });
    }

    bodies = extracted;
  } else if (looksLikeDeclarationStart(trimmed)) {
    if (trimmed.includes("{") || trimmed.includes("}")) {
      return yield* new CssTokenPasteError({
        code: "InvalidSyntax",
        reason: "Refused pasted tokens: unexpected braces in CSS declarations.",
      });
    }

    bodies = [trimmed];
  } else {
    return yield* new CssTokenPasteError({
      code: "NotTokenCss",
      reason: "Clipboard does not contain CSS tokens.",
    });
  }

  const declarations: string[] = [];

  for (const body of bodies) {
    for (const entry of splitDeclarations(body)) {
      declarations.push(entry);

      if (declarations.length > maxCssTokenPasteCount) {
        return yield* new CssTokenPasteError({
          code: "TooMany",
          reason:
            "Refused pasted tokens: more than " +
            String(maxCssTokenPasteCount) +
            " tokens in one paste.",
        });
      }
    }
  }

  if (declarations.length === 0) {
    return yield* new CssTokenPasteError({
      code: "NoTokens",
      reason: "No CSS tokens found to paste.",
    });
  }

  const parsed: ParsedCssToken[] = [];

  for (const declaration of declarations) {
    parsed.push(yield* parseSingleDeclaration(declaration));
  }

  return parsed;
});

function allocateName(preferred: string, usedLower: Set<string>) {
  if (!usedLower.has(preferred.toLowerCase())) {
    usedLower.add(preferred.toLowerCase());

    return { name: preferred, renamed: false };
  }

  let suffix = 2;
  let candidate = preferred + " " + String(suffix);

  while (usedLower.has(candidate.toLowerCase())) {
    suffix += 1;
    candidate = preferred + " " + String(suffix);
  }

  usedLower.add(candidate.toLowerCase());

  return { name: candidate, renamed: true };
}

function allocateId<Id extends string>(
  preferred: string,
  used: Set<string>,
  make: (raw: string) => Id,
): Id {
  const base = cssSlug(preferred);

  if (!used.has(base)) {
    used.add(base);

    return make(base);
  }

  let suffix = 2;
  let candidate = base + "-" + String(suffix);

  while (used.has(candidate)) {
    suffix += 1;
    candidate = base + "-" + String(suffix);
  }

  used.add(candidate);

  return make(candidate);
}

/**
 * Parse pasted CSS variable text and add all tokens to `file` in one atomic update.
 * Colliding names receive a unique numeric suffix (`name 2`, `name 3`, ...).
 */
export const pasteCssTokens = Effect.fn("tokens.pasteCss")(function* (
  file: DesignFile,
  text: string,
): Effect.fn.Return<CssTokenPasteResult, CssTokenPasteError> {
  const parsed = yield* parseCssTokens(text);

  const nextColors: ColorToken[] = [...(file.colorTokens ?? [])];
  const nextTyped: ThemeToken[] = [...(file.themeTokens ?? [])];
  const nextNumbers: NumberVariable[] = [...(file.numberVariables ?? [])];

  const colorIds = new Set<string>(nextColors.map((item) => item.id));
  const colorNames = new Set<string>(nextColors.map((item) => item.name.toLowerCase()));

  const numberIds = new Set<string>(nextNumbers.map((item) => item.id));
  const numberNames = new Set<string>(nextNumbers.map((item) => item.name.toLowerCase()));

  const typedIds = new Set<string>(nextTyped.map((item) => item.id));
  const typedNames = new Map<ThemeTokenKind, Set<string>>();

  for (const item of nextTyped) {
    let bucket = typedNames.get(item.kind);

    if (bucket === undefined) {
      bucket = new Set<string>();
      typedNames.set(item.kind, bucket);
    }

    bucket.add(item.name.toLowerCase());
  }

  const created: TokenRef[] = [];
  let renamed = 0;

  for (const token of parsed) {
    if (token.kind === "color") {
      const placed = allocateName(token.name, colorNames);

      if (placed.renamed) renamed += 1;
      const id = allocateId(placed.name, colorIds, (raw) => ColorTokenId.make(raw));
      nextColors.push({ id, name: placed.name, value: token.value });
      created.push({ family: "color", id });
    } else if (token.kind === "number") {
      const placed = allocateName(token.name, numberNames);

      if (placed.renamed) renamed += 1;
      const id = allocateId(placed.name, numberIds, (raw) => NumberVariableId.make(raw));
      nextNumbers.push({ id, name: placed.name, value: token.value });
      created.push({ family: "number", id });
    } else {
      let bucket = typedNames.get(token.kind);

      if (bucket === undefined) {
        bucket = new Set<string>();
        typedNames.set(token.kind, bucket);
      }

      const placed = allocateName(token.name, bucket);

      if (placed.renamed) renamed += 1;

      const id = allocateId(token.kind + "-" + placed.name, typedIds, (raw) =>
        ThemeTokenId.make(raw),
      );

      const built = Option.getOrUndefined(
        decodeThemeToken({ id, kind: token.kind, name: placed.name, value: token.value }),
      );

      if (built === undefined) {
        return yield* new CssTokenPasteError({
          code: "InvalidValue",
          reason: "Refused pasted tokens: invalid value for " + token.name + ".",
        });
      }

      nextTyped.push(built);
      created.push({ family: "theme", kind: token.kind, id });
    }
  }

  const design: DesignFile = {
    ...Struct.omit(file, ["colorTokens", "themeTokens", "numberVariables"]),
    ...(nextColors.length > 0 && { colorTokens: nextColors }),
    ...(nextTyped.length > 0 && { themeTokens: nextTyped }),
    ...(nextNumbers.length > 0 && { numberVariables: nextNumbers }),
  };

  return { design, added: created.length, renamed, created };
});

function refKind(ref: TokenRef): CssTokenKind | "typography" {
  if (ref.family === "theme") return ref.kind;

  return ref.family;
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
  const parsed = yield* parseCssTokens(text);

  if (targets.length === 0) {
    return yield* new CssTokenPasteError({
      code: "NoMatches",
      reason: "Select tokens before pasting over.",
    });
  }

  const incomingByKind = new Map<CssTokenKind, ParsedCssToken[]>();

  for (const token of parsed) {
    let bucket = incomingByKind.get(token.kind);

    if (bucket === undefined) {
      bucket = [];
      incomingByKind.set(token.kind, bucket);
    }

    bucket.push(token);
  }

  const targetsByKind = new Map<CssTokenKind, TokenRef[]>();

  for (const target of targets) {
    const kind = refKind(target);

    if (kind === "typography") continue;
    let bucket = targetsByKind.get(kind);

    if (bucket === undefined) {
      bucket = [];
      targetsByKind.set(kind, bucket);
    }

    bucket.push(target);
  }

  let current = file;
  let updated = 0;
  let matchedAny = false;
  let skipped = 0;

  for (const [kind, kindTargets] of targetsByKind) {
    const sources = incomingByKind.get(kind);

    if (sources === undefined || sources.length === 0) {
      skipped += kindTargets.length;
      continue;
    }

    for (let i = 0; i < kindTargets.length; i += 1) {
      const target = kindTargets[i];
      const source = sources.length === 1 ? sources[0] : sources[i];

      if (target === undefined || source === undefined) {
        skipped += 1;
        continue;
      }

      matchedAny = true;

      if (target.family === "color" && source.kind === "color") {
        const existing = current.colorTokens?.find((item) => item.id === target.id);

        if (existing === undefined) continue;

        if (existing.alias !== undefined) {
          skipped += 1;
          continue;
        }

        const next = yield* changeColorToken(current, {
          kind: "edit",
          id: existing.id,
          name: existing.name,
          value: source.value,
          ...(modeId !== undefined && { modeId }),
        }).pipe(
          Effect.mapError(
            (error) => new CssTokenPasteError({ code: "InvalidValue", reason: error.reason }),
          ),
        );

        if (next !== current) {
          current = next;
          updated += 1;
        }
      } else if (target.family === "number" && source.kind === "number") {
        const existing = current.numberVariables?.find((item) => item.id === target.id);

        if (existing === undefined) continue;

        if (existing.alias !== undefined) {
          skipped += 1;
          continue;
        }

        const next = yield* changeNumberVariable(current, {
          kind: "edit",
          id: existing.id,
          name: existing.name,
          value: source.value,
          ...(modeId !== undefined && { modeId }),
        }).pipe(
          Effect.mapError(
            (error) => new CssTokenPasteError({ code: "InvalidValue", reason: error.reason }),
          ),
        );

        if (next !== current) {
          current = next;
          updated += 1;
        }
      } else if (target.family === "theme" && source.kind === target.kind) {
        const existing = current.themeTokens?.find((item) => item.id === target.id);

        if (existing === undefined) continue;

        if (existing.alias !== undefined) {
          skipped += 1;
          continue;
        }

        const next = yield* changeThemeToken(current, {
          kind: "edit",
          id: existing.id,
          name: existing.name,
          value: source.value,
          ...(modeId !== undefined && { modeId }),
        }).pipe(
          Effect.mapError(
            (error) => new CssTokenPasteError({ code: "InvalidValue", reason: error.reason }),
          ),
        );

        if (next !== current) {
          current = next;
          updated += 1;
        }
      }
    }
  }

  if (!matchedAny) {
    return yield* new CssTokenPasteError({
      code: "NoMatches",
      reason: "No selected tokens matched the pasted token types.",
    });
  }

  return { design: current, updated, skipped };
});
