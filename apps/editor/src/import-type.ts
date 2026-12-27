import { Option, Schema } from "effect";
import {
  colorSpaceOf,
  FontAxes,
  FontFeatures,
  isTypeMetric,
  TextUnderline,
  underlineBounds,
  underlineStyles,
  type Layer,
  type TextStrokeOrder,
  type Typography,
} from "@draftroom/core";
import { webFontFor } from "./web-fonts.ts";
import { resolveCssPixels } from "./css-pixels.ts";
import { importColor, importStroke } from "./import-paint.ts";

type ConcretePaint =
  | { readonly kind: "solid"; readonly color: string; readonly opacity: number }
  | { readonly kind: "transparent" };

type InheritedPaint = ConcretePaint | { readonly kind: "currentColor" };

interface InheritedTextPaint {
  readonly color: ConcretePaint;
  readonly fill: InheritedPaint;
  readonly strokeColor: InheritedPaint;
  readonly strokeWidth: number;
  readonly strokeOrder: TextStrokeOrder;
}

/** Resolved text paint and typography inherited or declared on an HTML element. */
export interface ImportedType {
  /** Fallback color for `border-color: currentcolor` and solid paint swaps. */
  readonly fill: string;
  readonly fontSize: number;
  readonly bold: boolean;
  readonly typography: Typography;
  /** Inherited CSS text paint state resolved into native layer fields by {@link textProperties}. */
  readonly paint: InheritedTextPaint;
}

const defaultFill = "#22222a";

const defaultFontSize = 16;

const defaultLineHeight = "1.2";

const defaultColor: ConcretePaint = { kind: "solid", color: defaultFill, opacity: 1 };

const currentColorPaint: InheritedPaint = { kind: "currentColor" };

const defaultType: ImportedType = {
  fill: defaultFill,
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
  paint: {
    color: defaultColor,
    fill: currentColorPaint,
    strokeColor: currentColorPaint,
    strokeWidth: 0,
    strokeOrder: "above",
  },
};

function parseCssPaint(value: string): ConcretePaint | undefined {
  const paint = importColor(value);

  if (!paint) return undefined;

  return paint.opacity === 0 && colorSpaceOf(paint.color) === "srgb"
    ? { kind: "transparent" }
    : { kind: "solid", ...paint };
}

const fontFamilies: ReadonlyMap<string, Typography["family"]> = new Map([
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

    const matched = webFontFor(normalized) ?? fontFamilies.get(normalized);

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

  if (match?.[1] === undefined || match[2] === undefined) {
    return resolveCssPixels(raw, { fontSize: em, rootFontSize: defaultFontSize });
  }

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

const decodeAxes = Schema.decodeUnknownOption(FontAxes);

const decodeFeatures = Schema.decodeUnknownOption(FontFeatures);

const decodeUnderline = Schema.decodeUnknownOption(TextUnderline);

const underlineStyleSet = new Set<string>(underlineStyles);

function parseOpticalSizing(
  raw: string,
  inherited: Typography["opticalSizing"],
): Typography["opticalSizing"] {
  const value = raw.trim().toLowerCase();

  if (value === "auto" || value === "none") return value;

  return inherited;
}

function parseVariationSettings(raw: string, inherited: Typography["axes"]): Typography["axes"] {
  const value = raw.trim();

  if (value === "") return inherited;

  if (value.toLowerCase() === "normal") return undefined;

  const entries: Record<string, number> = {};

  for (const part of value.split(",")) {
    const match = /^\s*["']([^"']{4})["']\s+([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*$/.exec(part);

    if (match?.[1] === undefined || match[2] === undefined) return inherited;
    const num = Number.parseFloat(match[2]);

    if (!Number.isFinite(num)) return inherited;
    entries[match[1]] = num;
  }

  if (Object.keys(entries).length === 0) return inherited;

  return Option.getOrElse(decodeAxes(entries), () => inherited);
}

function parseFeatureSettings(
  raw: string,
  inherited: Typography["features"],
): Typography["features"] {
  const value = raw.trim();

  if (value === "") return inherited;

  if (value.toLowerCase() === "normal") return undefined;

  const entries: Record<string, number> = {};

  for (const part of value.split(",")) {
    const match = /^\s*["']([^"']{4})["'](?:\s+(on|off|\d+))?\s*$/i.exec(part);

    if (match?.[1] === undefined) return inherited;
    const rawVal = match[2]?.toLowerCase();

    const num =
      rawVal === undefined || rawVal === "on"
        ? 1
        : rawVal === "off"
          ? 0
          : Number.parseInt(rawVal, 10);

    if (!Number.isInteger(num)) return inherited;
    entries[match[1]] = num;
  }

  if (Object.keys(entries).length === 0) return inherited;

  return Option.getOrElse(decodeFeatures(entries), () => inherited);
}

function parseUnderline(
  style: CSSStyleDeclaration,
  fontSize: number,
  inherited: Typography["underline"],
): Typography["underline"] {
  const rawColor = style.textDecorationColor.trim();
  const rawThickness = style.textDecorationThickness.trim().toLowerCase();
  const rawOffset = style.textUnderlineOffset.trim().toLowerCase();
  const rawStyle = style.textDecorationStyle.trim().toLowerCase();

  if (rawColor === "" && rawThickness === "" && rawOffset === "" && rawStyle === "") {
    return inherited;
  }

  let color = inherited?.color;
  let opacity = inherited?.opacity;
  let thickness = inherited?.thickness;
  let offset = inherited?.offset;
  let lineStyle = inherited?.style;

  if (rawColor !== "") {
    const lower = rawColor.toLowerCase();

    if (lower === "currentcolor" || lower === "initial" || lower === "auto") {
      color = undefined;
      opacity = undefined;
    } else {
      const paint = parseCssPaint(rawColor);

      if (paint?.kind === "solid") {
        color = paint.color;
        opacity = paint.opacity < 1 ? paint.opacity : undefined;
      }
    }
  }

  if (rawThickness !== "") {
    if (rawThickness === "auto" || rawThickness === "from-font") {
      thickness = undefined;
    } else {
      const px = lengthInPixels(rawThickness, fontSize);

      if (
        px !== undefined &&
        px >= underlineBounds.thicknessMin &&
        px <= underlineBounds.thicknessMax
      ) {
        thickness = cleanNumber(px);
      }
    }
  }

  if (rawOffset !== "") {
    if (rawOffset === "auto") {
      offset = undefined;
    } else {
      const px = lengthInPixels(rawOffset, fontSize);

      if (px !== undefined && px >= underlineBounds.offsetMin && px <= underlineBounds.offsetMax) {
        offset = cleanNumber(px);
      }
    }
  }

  if (rawStyle !== "" && underlineStyleSet.has(rawStyle)) {
    const matched = underlineStyles.find((item) => item === rawStyle);

    if (matched !== undefined) lineStyle = matched;
  }

  const next = {
    ...(color !== undefined && { color }),
    ...(color !== undefined && opacity !== undefined && { opacity }),
    ...(thickness !== undefined && { thickness }),
    ...(offset !== undefined && { offset }),
    ...(lineStyle !== undefined && { style: lineStyle }),
  };

  if (Object.keys(next).length === 0) return undefined;

  return Option.getOrElse(decodeUnderline(next), () => inherited);
}

function parseColor(raw: string, inherited: ConcretePaint): ConcretePaint {
  const value = raw.trim().toLowerCase();

  if (value === "" || value === "inherit" || value === "unset" || value === "currentcolor")
    return inherited;

  if (value === "initial") return defaultColor;

  return parseCssPaint(raw) ?? inherited;
}

function parseInheritedPaint(raw: string, inherited: InheritedPaint): InheritedPaint {
  const value = raw.trim().toLowerCase();

  if (value === "" || value === "inherit" || value === "unset") return inherited;

  if (value === "initial" || value === "currentcolor") return currentColorPaint;

  return parseCssPaint(raw) ?? inherited;
}

function parseStrokeWidth(raw: string, fontSize: number, inherited: number): number {
  const value = raw.trim().toLowerCase();

  if (value === "" || value === "inherit" || value === "unset") return inherited;

  if (value === "initial" || parseNumber(value) === 0) return 0;

  if (value.endsWith("%")) return inherited;
  const pixels = lengthInPixels(value, fontSize);

  if (pixels === undefined || !Number.isFinite(pixels) || pixels < 0) return inherited;

  return cleanNumber(pixels);
}

function parsePaintOrder(raw: string, inherited: TextStrokeOrder): TextStrokeOrder {
  const value = raw.trim().toLowerCase();

  if (value === "" || value === "inherit" || value === "unset") return inherited;

  if (value === "initial" || value === "normal") return "above";
  const tokens = value.split(/\s+/);
  const strokeIndex = tokens.indexOf("stroke");
  const fillIndex = tokens.indexOf("fill");

  if (strokeIndex !== -1 && (fillIndex === -1 || strokeIndex < fillIndex)) return "below";

  if (tokens.some((token) => token === "fill" || token === "markers")) return "above";

  return inherited;
}

function resolvePaint(paint: InheritedPaint, color: ConcretePaint): ConcretePaint {
  return paint.kind === "currentColor" ? color : paint;
}

/**
 * Convert detached inline CSS typography and text paint declarations into validated Draftroom
 * text state.
 *
 * Omitted or unsupported declarations inherit from `inherited`, defaulting to Inter Variable 16px,
 * weight 400, `#22222a`, line-height `1.2`, letter-spacing `0px`, and no text stroke.
 */
export function importedType(style: CSSStyleDeclaration, inherited?: ImportedType): ImportedType {
  const base = inherited ?? defaultType;
  const color = parseColor(style.color, base.paint.color);
  const fill = color.kind === "solid" ? color.color : base.fill;
  const fontSize = parseFontSize(style.fontSize, base.fontSize);
  const textFill = parseInheritedPaint(style.webkitTextFillColor, base.paint.fill);
  const strokeColor = parseInheritedPaint(style.webkitTextStrokeColor, base.paint.strokeColor);

  const strokeWidth = parseStrokeWidth(
    style.webkitTextStrokeWidth,
    fontSize,
    base.paint.strokeWidth,
  );

  const strokeOrder = parsePaintOrder(
    style.getPropertyValue("paint-order"),
    base.paint.strokeOrder,
  );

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

  const opticalSizing = parseOpticalSizing(
    style.getPropertyValue("font-optical-sizing"),
    base.typography.opticalSizing,
  );

  const axes = parseVariationSettings(
    style.getPropertyValue("font-variation-settings"),
    base.typography.axes,
  );

  const features = parseFeatureSettings(
    style.getPropertyValue("font-feature-settings"),
    base.typography.features,
  );

  const underline = parseUnderline(style, fontSize, base.typography.underline);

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
      ...(opticalSizing !== undefined && { opticalSizing }),
      ...(axes !== undefined && { axes }),
      ...(features !== undefined && { features }),
      ...(underline !== undefined && { underline }),
    },
    paint: {
      color,
      fill: textFill,
      strokeColor,
      strokeWidth,
      strokeOrder,
    },
  };
}

type ImportedText = Pick<
  Layer,
  "fill" | "fillOpacity" | "fillEnabled" | "textStroke" | "fontSize" | "bold" | "typography"
>;

/** Keep CSS inheritance state out of the saved layer. */
export function textProperties(type: ImportedType): ImportedText {
  const fillPaint = resolvePaint(type.paint.fill, type.paint.color);
  const strokePaint = resolvePaint(type.paint.strokeColor, type.paint.color);

  let result: ImportedText = {
    fill: fillPaint.kind === "solid" ? fillPaint.color : type.fill,
    typography: type.typography,
    fontSize: type.fontSize,
    bold: type.bold,
  };

  if (fillPaint.kind === "transparent") result = { ...result, fillEnabled: false };

  if (fillPaint.kind === "solid" && fillPaint.opacity !== 1)
    result = { ...result, fillOpacity: fillPaint.opacity };

  if (type.paint.strokeWidth > 0 && strokePaint.kind === "solid") {
    const baseStroke = importStroke(type.paint.strokeWidth, strokePaint);

    result = {
      ...result,
      textStroke:
        type.paint.strokeOrder === "above" ? { ...baseStroke, order: "above" } : baseStroke,
    };
  }

  return result;
}
