import {
  cieLabToOklch,
  displayP3,
  oklch,
  oklabToOklch,
  type Color,
  type ColorNotation,
} from "./color.ts";
import { namedCssColors } from "./named-colors.ts";
import type { ColorTokenId } from "./token-ids.ts";

/** Parsed CSS color with its opaque document paint, separate [0, 1] alpha channel, and optional color token ID. */
export type ParsedCssColor = {
  readonly color: Color;
  readonly opacity: number;
  readonly colorToken?: ColorTokenId;
};

/** Lookup returning a color token's branded ID and mode-resolved color, or undefined if absent. */
export type ColorTokenLookup = (
  id: string,
) => { readonly id: ColorTokenId; readonly color: Color } | undefined;

// The fallback can be a function such as `color(display-p3 1 0 0)`, so one pair of parentheses may
// sit inside. No part can match the same text in two ways, which keeps long input fast.
const tokenVarPattern = /^var\(\s*--color-([a-z0-9-]+)\s*(?:,([^()]*(?:\([^()]*\)[^()]*)?))?\)$/i;

const tokenMixPattern =
  /^color-mix\(\s*in\s+[a-z0-9-]+\s*,\s*var\(\s*--color-([a-z0-9-]+)\s*(?:,([^()]*(?:\([^()]*\)[^()]*)?))?\)\s+([0-9.]+)%\s*,\s*transparent\s*\)$/i;

/** A color that a CSS variable gives, as Draftroom writes it. */
export type TokenColorReference = {
  readonly id: string;
  readonly fallback: string | undefined;
  readonly opacity: number;
};

/** Read `var(--color-<id>[, fallback])` or `color-mix(..., var(--color-<id>[, fallback]) <pct>%, transparent)`. */
export function readTokenColorReference(value: string): TokenColorReference | undefined {
  const trimmed = value.trim();
  const mix = tokenMixPattern.exec(trimmed);

  if (mix?.[1] !== undefined && mix[3] !== undefined) {
    const pct = Number.parseFloat(mix[3]);

    return Number.isFinite(pct) && pct >= 0 && pct <= 100
      ? { id: mix[1], fallback: mix[2]?.trim(), opacity: pct / 100 }
      : undefined;
  }

  const direct = tokenVarPattern.exec(trimmed);

  return direct?.[1] === undefined
    ? undefined
    : { id: direct[1], fallback: direct[2]?.trim(), opacity: 1 };
}

/** Parse a color that names a color token of the document. The token decides the color, not the fallback. */
export function parseTokenColor(
  value: string,
  lookup: ColorTokenLookup,
): ParsedCssColor | undefined {
  const reference = readTokenColorReference(value);
  const found = reference === undefined ? undefined : lookup(reference.id);

  return reference === undefined || found === undefined
    ? undefined
    : { color: found.color, opacity: reference.opacity, colorToken: found.id };
}

const numberToken = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;

function byteHex(channel: number): string {
  return Math.round(Math.max(0, Math.min(255, channel)))
    .toString(16)
    .padStart(2, "0");
}

function rgbHex(r: number, g: number, b: number): Color {
  return "#" + byteHex(r) + byteHex(g) + byteHex(b);
}

function parseNumber(token: string): number | undefined {
  if (!numberToken.test(token)) return undefined;
  const value = Number(token);

  return Number.isFinite(value) ? value : undefined;
}

function parseAlpha(token: string | undefined): number | undefined {
  if (token === undefined) return 1;
  const lower = token.toLowerCase();

  if (lower === "none") return 0;

  if (lower.endsWith("%")) {
    const pct = parseNumber(lower.slice(0, -1));

    return pct !== undefined && pct >= 0 && pct <= 100 ? pct / 100 : undefined;
  }

  const value = parseNumber(lower);

  return value !== undefined && value >= 0 && value <= 1 ? value : undefined;
}

function parseAngle(token: string): number | undefined {
  const lower = token.toLowerCase();

  if (lower === "none") return 0;

  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/i.exec(lower);

  if (match?.[1] === undefined) return undefined;
  const raw = Number(match[1]);

  if (!Number.isFinite(raw)) return undefined;

  switch (match[2]) {
    case undefined:
    case "deg":
      return raw;
    case "rad":
      return (raw * 180) / Math.PI;
    case "grad":
      return raw * 0.9;
    case "turn":
      return raw * 360;
    default:
      return undefined;
  }
}

function parseUnitOrPercent(token: string, percentScale: number): number | undefined {
  const lower = token.toLowerCase();

  if (lower === "none") return 0;

  if (lower.endsWith("%")) {
    const pct = parseNumber(lower.slice(0, -1));

    return pct !== undefined ? (pct / 100) * percentScale : undefined;
  }

  return parseNumber(lower);
}

function splitModernArgs(body: string): {
  readonly channels: readonly string[];
  readonly alpha: string | undefined;
} | null {
  const slashParts = body.split("/");

  if (slashParts.length > 2) return null;
  const left = slashParts[0]?.trim() ?? "";
  const right = slashParts[1]?.trim();

  if (left === "" || (slashParts.length === 2 && (right === undefined || right === "")))
    return null;

  const channels = left.split(/\s+/);

  return { channels, alpha: right };
}

function parseHexColor(lower: string, allowBareHex: boolean): ParsedCssColor | undefined {
  const raw =
    allowBareHex && /^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(lower) ? "#" + lower : lower;

  if (/^#[0-9a-f]{6}$/.test(raw)) return { color: raw, opacity: 1 };

  if (/^#[0-9a-f]{3}$/.test(raw)) {
    const r = raw.charAt(1);
    const g = raw.charAt(2);
    const b = raw.charAt(3);

    return { color: "#" + r + r + g + g + b + b, opacity: 1 };
  }

  if (/^#[0-9a-f]{8}$/.test(raw)) {
    const alpha = Number.parseInt(raw.slice(7, 9), 16) / 255;

    return { color: raw.slice(0, 7), opacity: alpha };
  }

  if (/^#[0-9a-f]{4}$/.test(raw)) {
    const r = raw.charAt(1);
    const g = raw.charAt(2);
    const b = raw.charAt(3);
    const a = raw.charAt(4);

    return {
      color: "#" + r + r + g + g + b + b,
      opacity: Number.parseInt(a + a, 16) / 255,
    };
  }

  return undefined;
}

function parseRgbChannel(token: string): number | undefined {
  const lower = token.toLowerCase();

  if (lower === "none") return 0;

  if (lower.endsWith("%")) {
    const pct = parseNumber(lower.slice(0, -1));

    return pct !== undefined && pct >= 0 && pct <= 100 ? (pct / 100) * 255 : undefined;
  }

  const value = parseNumber(lower);

  return value !== undefined && value >= 0 && value <= 255 ? value : undefined;
}

function parseRgbFunction(body: string): ParsedCssColor | undefined {
  if (body.includes(",")) {
    if (body.includes("/")) return undefined;
    const parts = body.split(",").map((part) => part.trim());

    if (parts.length !== 3 && parts.length !== 4) return undefined;
    const r = parseRgbChannel(parts[0] ?? "");
    const g = parseRgbChannel(parts[1] ?? "");
    const b = parseRgbChannel(parts[2] ?? "");
    const opacity = parseAlpha(parts[3]);

    if (r === undefined || g === undefined || b === undefined || opacity === undefined)
      return undefined;

    return { color: rgbHex(r, g, b), opacity };
  }

  const modern = splitModernArgs(body);

  if (!modern || modern.channels.length !== 3) return undefined;
  const r = parseRgbChannel(modern.channels[0] ?? "");
  const g = parseRgbChannel(modern.channels[1] ?? "");
  const b = parseRgbChannel(modern.channels[2] ?? "");
  const opacity = parseAlpha(modern.alpha);

  if (r === undefined || g === undefined || b === undefined || opacity === undefined)
    return undefined;

  return { color: rgbHex(r, g, b), opacity };
}

function hslToSrgb(h: number, s: number, l: number): Color {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;

  let r = 0,
    g = 0,
    b = 0;

  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  return rgbHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

function parseHslFunction(body: string): ParsedCssColor | undefined {
  let parts: readonly string[];
  let alphaToken: string | undefined;

  if (body.includes(",")) {
    if (body.includes("/")) return undefined;
    const raw = body.split(",").map((part) => part.trim());

    if (raw.length !== 3 && raw.length !== 4) return undefined;
    parts = raw.slice(0, 3);
    alphaToken = raw[3];
  } else {
    const modern = splitModernArgs(body);

    if (!modern || modern.channels.length !== 3) return undefined;
    parts = modern.channels;
    alphaToken = modern.alpha;
  }

  const h = parseAngle(parts[0] ?? "");
  const s = parseUnitOrPercent(parts[1] ?? "", 100);
  const l = parseUnitOrPercent(parts[2] ?? "", 100);
  const opacity = parseAlpha(alphaToken);

  if (
    h === undefined ||
    s === undefined ||
    l === undefined ||
    opacity === undefined ||
    s < 0 ||
    s > 100 ||
    l < 0 ||
    l > 100
  )
    return undefined;

  return { color: hslToSrgb(h, s / 100, l / 100), opacity };
}

function parseColorFunction(body: string): ParsedCssColor | undefined {
  const modern = splitModernArgs(body);

  if (!modern || modern.channels.length !== 4) return undefined;
  const space = modern.channels[0]?.toLowerCase();

  if (space !== "display-p3") return undefined;
  const r = parseUnitOrPercent(modern.channels[1] ?? "", 1);
  const g = parseUnitOrPercent(modern.channels[2] ?? "", 1);
  const b = parseUnitOrPercent(modern.channels[3] ?? "", 1);
  const opacity = parseAlpha(modern.alpha);

  if (
    r === undefined ||
    g === undefined ||
    b === undefined ||
    opacity === undefined ||
    r < 0 ||
    r > 1 ||
    g < 0 ||
    g > 1 ||
    b < 0 ||
    b > 1
  )
    return undefined;

  return { color: displayP3([r, g, b]), opacity };
}

function parseOklchFunction(body: string): ParsedCssColor | undefined {
  const modern = splitModernArgs(body);

  if (!modern || modern.channels.length !== 3) return undefined;
  const l = parseUnitOrPercent(modern.channels[0] ?? "", 1);
  const c = parseUnitOrPercent(modern.channels[1] ?? "", 0.4);
  const h = parseAngle(modern.channels[2] ?? "");
  const opacity = parseAlpha(modern.alpha);

  if (
    l === undefined ||
    c === undefined ||
    h === undefined ||
    opacity === undefined ||
    l < 0 ||
    l > 1 ||
    c < 0 ||
    c > 1
  )
    return undefined;

  return { color: oklch([l, c, h]), opacity };
}

function parseOklabFunction(body: string): ParsedCssColor | undefined {
  const modern = splitModernArgs(body);

  if (!modern || modern.channels.length !== 3) return undefined;
  const l = parseUnitOrPercent(modern.channels[0] ?? "", 1);
  const a = parseUnitOrPercent(modern.channels[1] ?? "", 0.4);
  const b = parseUnitOrPercent(modern.channels[2] ?? "", 0.4);
  const opacity = parseAlpha(modern.alpha);

  if (
    l === undefined ||
    a === undefined ||
    b === undefined ||
    opacity === undefined ||
    l < 0 ||
    l > 1 ||
    Math.hypot(a, b) > 1
  )
    return undefined;

  return { color: oklabToOklch([l, a, b]), opacity };
}

function parseLabFunction(body: string): ParsedCssColor | undefined {
  const modern = splitModernArgs(body);

  if (!modern || modern.channels.length !== 3) return undefined;
  const l = parseUnitOrPercent(modern.channels[0] ?? "", 100);
  const a = parseUnitOrPercent(modern.channels[1] ?? "", 125);
  const b = parseUnitOrPercent(modern.channels[2] ?? "", 125);
  const opacity = parseAlpha(modern.alpha);

  if (
    l === undefined ||
    a === undefined ||
    b === undefined ||
    opacity === undefined ||
    l < 0 ||
    l > 100
  )
    return undefined;

  return { color: cieLabToOklch([l, a, b]), opacity };
}

function parseLchFunction(body: string): ParsedCssColor | undefined {
  const modern = splitModernArgs(body);

  if (!modern || modern.channels.length !== 3) return undefined;
  const l = parseUnitOrPercent(modern.channels[0] ?? "", 100);
  const c = parseUnitOrPercent(modern.channels[1] ?? "", 150);
  const h = parseAngle(modern.channels[2] ?? "");
  const opacity = parseAlpha(modern.alpha);

  if (
    l === undefined ||
    c === undefined ||
    h === undefined ||
    opacity === undefined ||
    l < 0 ||
    l > 100 ||
    c < 0
  )
    return undefined;

  const rad = (h * Math.PI) / 180;

  return { color: cieLabToOklch([l, c * Math.cos(rad), c * Math.sin(rad)]), opacity };
}

/** Strip surrounding CSS declaration syntax, trailing punctuation, quotes and extra whitespace. */
function unwrapLooseColor(input: string): string {
  let text = input.trim();
  let strippedProperty = false;

  for (let step = 0; step < 6; step++) {
    const before = text;
    text = text.trim();

    if (
      text.length >= 2 &&
      ((text.startsWith('"') && text.endsWith('"')) ||
        (text.startsWith("'") && text.endsWith("'")) ||
        (text.startsWith("`") && text.endsWith("`")))
    ) {
      text = text.slice(1, -1).trim();
    }

    text = text.replace(/[\s;,]+$/, "").trim();
    text = text.replace(/\s*!important\s*$/i, "").trim();
    text = text.replace(/[\s;,]+$/, "").trim();

    if (!strippedProperty) {
      const property = /^(?:--[a-z0-9_-]+|[a-z][a-z0-9_-]*)\s*:\s*/i.exec(text);

      if (property !== null) {
        text = text.slice(property[0].length).trim();
        strippedProperty = true;
      }
    }

    if (text === before) break;
  }

  return text.replace(/^([a-z-]+)\s+\(/i, "$1(");
}

/**
 * Parse a CSS Color 4 string (hex, named CSS color, rgb/rgba, hsl/hsla, Display P3,
 * OKLCH, OKLab, CIE LCH or CIE Lab) without losing wide-gamut coordinates.
 */
export function parseCssColor(
  input: string,
  options?: { readonly allowBareHex?: boolean; readonly loose?: boolean },
): ParsedCssColor | undefined {
  const trimmed = options?.loose === true ? unwrapLooseColor(input) : input.trim();

  if (trimmed === "") return undefined;
  const lower = trimmed.toLowerCase();

  if (lower === "transparent") return { color: "#000000", opacity: 0 };

  const named = namedCssColors.get(lower);

  if (named !== undefined) return { color: named, opacity: 1 };

  if (lower.startsWith("#") || options?.allowBareHex === true) {
    const hex = parseHexColor(lower, options?.allowBareHex === true);

    if (hex !== undefined) return hex;
  }

  const fnMatch = /^([a-z-]+)\(([^()]*)\)$/.exec(lower);

  if (fnMatch?.[1] === undefined || fnMatch[2] === undefined) return undefined;
  const name = fnMatch[1];
  const body = fnMatch[2].trim();

  if (body === "") return undefined;

  switch (name) {
    case "rgb":
    case "rgba":
      return parseRgbFunction(body);
    case "hsl":
    case "hsla":
      return parseHslFunction(body);
    case "color":
      return parseColorFunction(body);
    case "oklch":
      return parseOklchFunction(body);
    case "oklab":
      return parseOklabFunction(body);
    case "lab":
      return parseLabFunction(body);
    case "lch":
      return parseLchFunction(body);
    default:
      return undefined;
  }
}

/** Parse an opaque CSS color for paint fields whose alpha is edited separately. */
export function parseOpaqueCssColor(
  input: string,
  options?: { readonly allowBareHex?: boolean; readonly loose?: boolean },
): Color | undefined {
  const parsed = parseCssColor(input, options);

  if (parsed === undefined || parsed.opacity !== 1) return undefined;

  return parsed.color;
}

/** A color picker entry. The opacity is left out when the text does not name one. */
type NotationEntry = { readonly color: Color; readonly opacity?: number };

/**
 * Parse a compact color picker entry such as `9543E7 / 50%`, `57% 0.234 302° / 50%`,
 * `270° 77% 58% / 50%`, `149 67 231 / 50%`, `0.543 0.281 0.873 / 50%`, or any standard CSS color.
 * Preserves `fallbackOpacity` when no alpha is written.
 */
export function parseColorNotation(
  input: string,
  notation: ColorNotation | "p3",
  fallbackOpacity = 1,
  options?: { readonly loose?: boolean },
): ParsedCssColor | undefined {
  const cleaned = options?.loose === true ? unwrapLooseColor(input) : input;
  const entry = parseNotation(cleaned, notation);

  return entry && { color: entry.color, opacity: entry.opacity ?? fallbackOpacity };
}

function plain(text: string): string {
  return text.trim().toLowerCase().replace(/^#/, "").replaceAll(/\s+/g, " ");
}

function splitOpacity(input: string) {
  const slash = input.lastIndexOf("/");

  return slash < 0
    ? { color: plain(input), opacity: undefined }
    : { color: plain(input.slice(0, slash)), opacity: plain(input.slice(slash + 1)) };
}

/**
 * Read what an entry changes about a color, compared with the text that its field showed.
 *
 * The shown text is rounded, so a part that still reads the same is left out instead of being saved
 * with the rounding. Returns undefined when the entry is not a color.
 */
export function readColorEdit(
  input: string,
  shown: string,
  notation: ColorNotation | "p3",
  options?: { readonly loose?: boolean },
): Partial<ParsedCssColor> | undefined {
  const cleaned = options?.loose === true ? unwrapLooseColor(input) : input;
  const written = splitOpacity(cleaned);
  const before = splitOpacity(shown);
  const sameOpacity = written.opacity === undefined || written.opacity === before.opacity;

  if (written.color === before.color) {
    if (sameOpacity) return {};
    const opacity = parseAlpha(written.opacity);

    return opacity === undefined ? undefined : { opacity };
  }

  return parseNotation(
    sameOpacity && written.opacity !== undefined
      ? cleaned.slice(0, cleaned.lastIndexOf("/"))
      : cleaned,
    notation,
  );
}

function parseNotation(input: string, notation: ColorNotation | "p3"): NotationEntry | undefined {
  const trimmed = input.trim();

  if (trimmed === "") return undefined;

  // Full CSS Color 4 syntax (with or without embedded alpha).
  const direct = parseCssColor(trimmed, { allowBareHex: true });

  if (direct !== undefined) {
    const hasExplicitAlpha =
      trimmed.includes("/") ||
      /^#?(?:[0-9a-f]{4}|[0-9a-f]{8})$/i.test(trimmed) ||
      /^(?:rgba|hsla)\([^)]*,[^)]*,[^)]*,/i.test(trimmed) ||
      trimmed.toLowerCase() === "transparent";

    return hasExplicitAlpha ? direct : { color: direct.color };
  }

  // Split optional trailing "/ 50%" opacity from bare shorthand notation.
  const slashIndex = trimmed.lastIndexOf("/");
  const colorPart = slashIndex >= 0 ? trimmed.slice(0, slashIndex).trim() : trimmed;
  const alphaPart = slashIndex >= 0 ? trimmed.slice(slashIndex + 1).trim() : undefined;

  if (colorPart === "" || (slashIndex >= 0 && (alphaPart === undefined || alphaPart === "")))
    return undefined;

  const opacity = alphaPart === undefined ? undefined : parseAlpha(alphaPart);

  if (alphaPart !== undefined && opacity === undefined) return undefined;
  const alpha = opacity === undefined ? {} : { opacity };

  // Try CSS color on the left side (e.g. "9543E7 / 50%" or "#9543e7 / 50%" or "tomato / 50%").
  const leftCss = parseCssColor(colorPart, { allowBareHex: true });

  if (leftCss !== undefined && leftCss.opacity === 1) return { color: leftCss.color, ...alpha };

  // Bare 3-token shorthand matching OKLCH, HSL, RGB, or Display P3.
  const tokens = colorPart
    .replaceAll("°", "deg")
    .split(/[\s,]+/)
    .filter(Boolean);

  if (tokens.length !== 3) return undefined;
  const [t0 = "", t1 = "", t2 = ""] = tokens;

  const asOklch = () => parseOklchFunction([t0, t1, t2].join(" "));
  const asHsl = () => parseHslFunction([t0, t1, t2].join(" "));
  const asRgb = () => parseRgbFunction([t0, t1, t2].join(" "));
  const asP3 = () => parseColorFunction(["display-p3", t0, t1, t2].join(" "));

  let parsers: readonly (() => ParsedCssColor | undefined)[];

  switch (notation) {
    case "oklch":
      parsers = [asOklch, asHsl, asP3, asRgb];
      break;
    case "hsl":
      parsers = [asHsl, asOklch, asRgb, asP3];
      break;
    case "p3":
      parsers = [asP3, asOklch, asRgb, asHsl];
      break;
    case "hex":
    case "rgb":
      parsers = [asRgb, asHsl, asOklch, asP3];
      break;
  }

  for (const attempt of parsers) {
    const parsed = attempt();

    if (parsed !== undefined) return { color: parsed.color, ...alpha };
  }

  return undefined;
}

const systemColors: ReadonlySet<string> = new Set([
  "accentcolor",
  "accentcolortext",
  "activetext",
  "buttonborder",
  "buttonface",
  "buttontext",
  "canvas",
  "canvastext",
  "field",
  "fieldtext",
  "graytext",
  "highlight",
  "highlighttext",
  "linktext",
  "mark",
  "marktext",
  "selecteditem",
  "selecteditemtext",
  "visitedtext",
]);

const colorFunction =
  /(?:^|[\s,])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\((?:[^()]|\([^()]*\))*\)/g;

/**
 * Whether a CSS value contains a color that {@link parseCssColor} leaves to a browser: a system
 * color, or a function such as `hwb()`, `color-mix()` or one with out-of-range channels.
 */
export function needsColorEngine(value: string): boolean {
  const lower = value.trim().toLowerCase();

  if (lower.split(/[\s,()/]+/).some((word) => systemColors.has(word))) return true;

  return Array.from(lower.matchAll(colorFunction)).some(
    ([color]) => parseCssColor(color.replace(/^[\s,]/, "")) === undefined,
  );
}
