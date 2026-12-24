import { isTypeMetric, type Typography } from "@draftroom/core";

/** Resolved text paint and typography inherited or declared on an HTML element. */
export interface ImportedType {
  readonly fill: string;
  readonly fontSize: number;
  readonly bold: boolean;
  readonly typography: Typography;
}

const defaultFontSize = 16;

const defaultLineHeight = "1.2";

const defaultType: ImportedType = {
  fill: "#22222a",
  fontSize: defaultFontSize,
  bold: false,
  typography: {
    family: "Inter Variable",
    weight: 400,
    italic: false,
    lineHeight: defaultLineHeight,
    letterSpacing: "0px",
    align: "left",
    transform: "none",
    decoration: "none",
    overflow: "visible",
    lines: 2,
  },
};

// CSS declarations are already parsed. Normalize their colors with the browser’s CSS parser.
let colorContext: OffscreenCanvasRenderingContext2D | null = null;

export function cssColor(value: string, alpha: "ignore" | "opaque" = "ignore"): string | undefined {
  if (value === "" || value === "transparent" || value === "currentcolor") return undefined;
  colorContext ??= new OffscreenCanvas(1, 1).getContext("2d");

  if (colorContext === null) return undefined;
  colorContext.fillStyle = "transparent";
  colorContext.fillStyle = value;
  const normalized = colorContext.fillStyle;

  if (/^#[0-9a-f]{6}$/.test(normalized)) return normalized;

  if (normalized === "rgba(0, 0, 0, 0)") return undefined;
  colorContext.clearRect(0, 0, 1, 1);
  colorContext.fillRect(0, 0, 1, 1);
  const pixel = colorContext.getImageData(0, 0, 1, 1).data;

  if (pixel[3] === 0 || (alpha === "opaque" && pixel[3] !== 255)) return undefined;

  return (
    "#" + Array.from(pixel.slice(0, 3), (channel) => channel.toString(16).padStart(2, "0")).join("")
  );
}

const fontFamilies: ReadonlyMap<string, Typography["family"]> = new Map([
  ["inter variable", "Inter Variable"],
  ["inter", "Inter Variable"],
  ["inter var", "Inter Variable"],
  ["system-ui", "system-ui"],
  ["-apple-system", "system-ui"],
  ["blinkmacsystemfont", "system-ui"],
  ["sans-serif", "sans-serif"],
  ["arial", "sans-serif"],
  ["helvetica", "sans-serif"],
  ["serif", "serif"],
  ["times new roman", "serif"],
  ["georgia", "serif"],
  ["monospace", "monospace"],
  ["courier new", "monospace"],
  ["menlo", "monospace"],
]);

const fontSizeKeywords: ReadonlyMap<string, number> = new Map([
  ["xx-small", 9],
  ["x-small", 10],
  ["small", 13],
  ["medium", defaultFontSize],
  ["large", 18],
  ["x-large", 24],
  ["xx-large", 32],
  ["xxx-large", 48],
]);

const textAlignments: ReadonlyMap<string, Typography["align"]> = new Map([
  ["left", "left"],
  ["start", "left"],
  ["center", "center"],
  ["right", "right"],
  ["end", "right"],
  ["justify", "justify"],
  ["justify-all", "justify"],
]);

const textTransforms: ReadonlyMap<string, Typography["transform"]> = new Map([
  ["none", "none"],
  ["uppercase", "uppercase"],
  ["lowercase", "lowercase"],
  ["capitalize", "capitalize"],
]);

const decimalPattern = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

function cleanNumber(value: number) {
  const rounded = Number(value.toFixed(6));

  return Object.is(rounded, -0) ? 0 : rounded;
}

function formatNumber(value: number) {
  return String(cleanNumber(value));
}

function parseNumber(raw: string) {
  if (!decimalPattern.test(raw)) return undefined;
  const value = Number.parseFloat(raw);

  return Number.isFinite(value) ? value : undefined;
}

function parseFamily(raw: string): Typography["family"] | undefined {
  if (raw === "") return undefined;

  for (const part of raw.split(",")) {
    const normalized = part
      .trim()
      .replace(/^["']|["']$/g, "")
      .toLowerCase();

    const matched = fontFamilies.get(normalized);

    if (matched !== undefined) return matched;
  }

  return undefined;
}

function parseWeight(raw: string, inherited: number) {
  const value = raw.trim().toLowerCase();

  if (value === "") return inherited;

  if (value === "normal") return 400;

  if (value === "bold") return 700;

  if (value === "bolder") return inherited < 350 ? 400 : inherited < 550 ? 700 : 900;

  if (value === "lighter") return inherited < 550 ? 100 : inherited < 750 ? 400 : 700;
  const number = parseNumber(value);

  if (number === undefined || number < 1 || number > 1000) return inherited;

  return Math.min(1000, Math.max(1, Math.round(number)));
}

function parseItalic(raw: string, inherited: boolean) {
  if (raw === "normal") return false;

  if (raw === "italic" || raw.startsWith("oblique")) return true;

  return inherited;
}

function lengthInPixels(raw: string, em: number) {
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(px|em|rem|%|pt)$/.exec(raw);

  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  const n = Number(match[1]);

  switch (match[2]) {
    case "px":
      return n;
    case "em":
      return n * em;
    case "rem":
      return n * defaultFontSize;
    case "%":
      return (n * em) / 100;
    case "pt":
      return (n * 96) / 72;
    default:
      return undefined;
  }
}

function parseFontSize(value: string, inherited: number) {
  if (value === "smaller") return cleanNumber(inherited / 1.2);

  if (value === "larger") return cleanNumber(inherited * 1.2);
  const size = fontSizeKeywords.get(value) ?? lengthInPixels(value, inherited);

  if (size === undefined || !Number.isFinite(size) || size <= 0) return inherited;

  return size;
}

function metric(
  key: "lineHeight" | "letterSpacing",
  value: string,
  fontSize: number,
  inherited: string,
) {
  if (value === "normal") return key === "lineHeight" ? defaultLineHeight : "0px";

  if (isTypeMetric(key, value)) return value;
  const tracking = key === "letterSpacing" && /^[-+\d.]+em$/.test(value);
  const pixels = lengthInPixels(value, tracking ? 100 : fontSize);

  if (pixels === undefined) return inherited;
  const result = formatNumber(pixels) + (tracking ? "%" : "px");

  return isTypeMetric(key, result) ? result : inherited;
}

function parseDecoration(
  style: CSSStyleDeclaration,
  inherited: Typography["decoration"],
): Typography["decoration"] {
  const line = style.textDecorationLine.trim();
  const value = (line !== "" ? line : style.textDecoration.trim()).toLowerCase();

  if (value === "") return inherited;
  const tokens = value.split(/\s+/);

  for (const token of tokens) {
    if (token === "underline" || token === "line-through") return token;
  }

  return tokens.includes("none") ? "none" : inherited;
}

function parseTruncation(
  style: CSSStyleDeclaration,
  inherited: Typography,
): Pick<Typography, "overflow" | "lines"> {
  const lines = Number(
    style.getPropertyValue("-webkit-line-clamp") || style.getPropertyValue("line-clamp"),
  );

  if (Number.isInteger(lines) && lines > 0)
    return { overflow: "clamp", lines: Math.min(1000, lines) };
  const visible = style.overflow === "visible";

  if (!visible && style.textOverflow === "ellipsis")
    return { overflow: "ellipsis", lines: inherited.lines };

  if ([style.overflowX, style.overflowY].some((value) => value === "hidden" || value === "clip"))
    return { overflow: "clip", lines: inherited.lines };

  return { overflow: visible ? "visible" : inherited.overflow, lines: inherited.lines };
}

/**
 * Convert detached inline CSS typography declarations into validated Draftroom text properties.
 *
 * Omitted or unsupported declarations inherit from `inherited`, defaulting to Inter Variable 16px,
 * weight 400, `#22222a`, line-height `1.2`, and letter-spacing `0px`.
 */
export function importedType(style: CSSStyleDeclaration, inherited?: ImportedType): ImportedType {
  const base = inherited ?? defaultType;
  const fill = cssColor(style.color) ?? base.fill;
  const fontSize = parseFontSize(style.fontSize, base.fontSize);
  const family = parseFamily(style.fontFamily) ?? base.typography.family;
  const weight = parseWeight(style.fontWeight, base.typography.weight);
  const italic = parseItalic(style.fontStyle, base.typography.italic === true);
  const lineHeight = metric("lineHeight", style.lineHeight, fontSize, base.typography.lineHeight);

  const letterSpacing = metric(
    "letterSpacing",
    style.letterSpacing,
    fontSize,
    base.typography.letterSpacing,
  );

  const align = textAlignments.get(style.textAlign.trim().toLowerCase()) ?? base.typography.align;

  const transform =
    textTransforms.get(style.textTransform.trim().toLowerCase()) ?? base.typography.transform;

  const decoration = parseDecoration(style, base.typography.decoration);
  const { overflow, lines } = parseTruncation(style, base.typography);

  return {
    fill,
    fontSize,
    bold: weight >= 700,
    typography: {
      family,
      weight,
      italic,
      lineHeight,
      letterSpacing,
      align,
      transform,
      decoration,
      overflow,
      lines,
    },
  };
}
