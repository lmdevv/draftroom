import {
  FontAxes,
  FontFeatures,
  TextUnderline,
  colorSpaceOf,
  googleFamilyOf,
  isTypeMetric,
  parseOtherStyleDeclaration,
  underlineBounds,
  underlineStyles,
  type Layer,
  type TextLayout,
  type Typography,
  type WebSnapshotStyle,
} from "@draftroom/core";
import { fontNames, round } from "@draftroom/page-snapshot";
import { Option, Schema } from "effect";
import { lookupGoogleFont, type GoogleFontCatalog } from "./google-fonts-catalog.ts";
import { importColor, importStroke } from "./import-paint.ts";
import { webFontFor } from "./web-fonts.ts";

const fontFamilies: ReadonlyMap<string, Typography["family"]> = new Map([
  ["inter var", "Inter Variable"],
  ["inter", "Inter Variable"],
  ["source serif 4", "Source Serif 4 Variable"],
  ["jetbrains mono", "JetBrains Mono Variable"],
  ["paper mono", "Paper Mono"],
  ["system-ui", "system-ui"],
  ["-apple-system", "system-ui"],
  ["blinkmacsystemfont", "system-ui"],
  ["sans-serif", "sans-serif"],
  ["arial", "sans-serif"],
  ["helvetica", "sans-serif"],
  ["serif", "serif"],
  ["times new roman", "serif"],
  ["georgia", "serif"],
  ["ui-sans-serif", "sans-serif"],
  ["ui-serif", "serif"],
  ["ui-monospace", "monospace"],
  ["monospace", "monospace"],
  ["courier new", "monospace"],
  ["menlo", "monospace"],
]);

/** Names that Chromium computes for the alignment of table heads. */
const textAlignments: ReadonlyMap<string, Typography["align"]> = new Map([
  ["left", "left"],
  ["start", "left"],
  ["center", "center"],
  ["right", "right"],
  ["end", "right"],
  ["justify", "justify"],
  ["-webkit-left", "left"],
  ["-webkit-center", "center"],
  ["-webkit-right", "right"],
  ["justify-all", "justify"],
]);

const textTransforms: ReadonlyMap<string, Typography["transform"]> = new Map([
  ["none", "none"],
  ["uppercase", "uppercase"],
  ["lowercase", "lowercase"],
  ["capitalize", "capitalize"],
]);

/** Size of a CSS value in pixels, or nothing for any other unit. */
export function pixels(value: string): number | undefined {
  const trimmed = value.trim();

  if (trimmed === "0") return 0;

  if (!/^-?(?:\d+\.?\d*|\.\d+)px$/.test(trimmed)) return undefined;
  const n = Number.parseFloat(trimmed);

  return Number.isFinite(n) ? n : undefined;
}

/** A size that cannot be negative, such as a padding or a gap. */
export function nonNegativePixels(value: string): number {
  const n = pixels(value);

  return n !== undefined && n > 0 ? round(n) : 0;
}

/**
 * Font of a layer for a CSS font list. A name that Draftroom does not know leads to the next one,
 * so no name from a page is ever requested from Google.
 */
function snapshotFamily(
  stack: string,
  catalog: GoogleFontCatalog | undefined,
): Typography["family"] {
  for (const name of fontNames(stack)) {
    const lower = name.toLowerCase();
    const known = webFontFor(lower) ?? fontFamilies.get(lower);

    if (known !== undefined) return known;
    const google = catalog === undefined ? undefined : lookupGoogleFont(catalog, name);

    const family = google === undefined ? undefined : googleFamilyOf(google.family);

    if (family !== undefined) return family;
  }

  return "sans-serif";
}

const decodeAxes = Schema.decodeUnknownOption(FontAxes);

const decodeFeatures = Schema.decodeUnknownOption(FontFeatures);

const decodeUnderline = Schema.decodeUnknownOption(TextUnderline);

const underlineStyleSet = new Set<string>(underlineStyles);

function parseSnapshotOpticalSizing(raw: string | undefined): Typography["opticalSizing"] {
  const value = raw?.trim().toLowerCase();

  return value === "auto" || value === "none" ? value : undefined;
}

function parseSnapshotAxes(raw: string | undefined): Typography["axes"] {
  const value = raw?.trim() ?? "";

  if (value === "" || value.toLowerCase() === "normal") return undefined;
  const entries: Record<string, number> = {};

  for (const part of value.split(",")) {
    const match = /^\s*["']([^"']{4})["']\s+([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*$/.exec(part);

    if (match?.[1] === undefined || match[2] === undefined) return undefined;
    const num = Number.parseFloat(match[2]);

    if (!Number.isFinite(num)) return undefined;
    entries[match[1]] = num;
  }

  if (Object.keys(entries).length === 0) return undefined;

  return Option.getOrUndefined(decodeAxes(entries));
}

function parseSnapshotFeatures(style: WebSnapshotStyle): Typography["features"] {
  const entries: Record<string, number> = {};

  const ligatures = (style.fontVariantLigatures ?? "").trim().toLowerCase().split(/\s+/);

  for (const token of ligatures) {
    if (token === "no-common-ligatures") entries["liga"] = 0;
    else if (token === "discretionary-ligatures") entries["dlig"] = 1;
    else if (token === "no-discretionary-ligatures") entries["dlig"] = 0;
    else if (token === "historical-ligatures") entries["hlig"] = 1;
    else if (token === "no-contextual") entries["calt"] = 0;
  }

  const numeric = (style.fontVariantNumeric ?? "").trim().toLowerCase().split(/\s+/);

  for (const token of numeric) {
    if (token === "lining-nums") entries["lnum"] = 1;
    else if (token === "oldstyle-nums") entries["onum"] = 1;
    else if (token === "proportional-nums") entries["pnum"] = 1;
    else if (token === "tabular-nums") entries["tnum"] = 1;
    else if (token === "diagonal-fractions") entries["frac"] = 1;
    else if (token === "stacked-fractions") entries["afrc"] = 1;
    else if (token === "ordinal") entries["ordn"] = 1;
    else if (token === "slashed-zero") entries["zero"] = 1;
  }

  const raw = (style.fontFeatureSettings ?? "").trim();

  if (raw !== "" && raw.toLowerCase() !== "normal") {
    for (const part of raw.split(",")) {
      const match = /^\s*["']([^"']{4})["'](?:\s+(on|off|\d+))?\s*$/i.exec(part);

      if (match?.[1] === undefined) continue;
      const rawVal = match[2]?.toLowerCase();

      const num =
        rawVal === undefined || rawVal === "on"
          ? 1
          : rawVal === "off"
            ? 0
            : Number.parseInt(rawVal, 10);

      if (Number.isInteger(num)) entries[match[1]] = num;
    }
  }

  if (Object.keys(entries).length === 0) return undefined;

  return Option.getOrUndefined(decodeFeatures(entries));
}

function parseSnapshotUnderline(
  style: WebSnapshotStyle,
  textColor: { readonly color: string; readonly opacity: number },
): Typography["underline"] {
  const rawColor = (style.textDecorationColor ?? "").trim();
  const rawStyle = (style.textDecorationStyle ?? "").trim().toLowerCase();
  const rawThickness = (style.textDecorationThickness ?? "").trim().toLowerCase();
  const rawOffset = (style.textUnderlineOffset ?? "").trim().toLowerCase();

  let color: string | undefined;
  let opacity: number | undefined;
  let thickness: number | undefined;
  let offset: number | undefined;
  let lineStyle: NonNullable<Typography["underline"]>["style"];

  if (rawColor !== "") {
    const paint = importColor(rawColor);

    if (
      paint !== undefined &&
      (paint.color !== textColor.color || Math.abs(paint.opacity - textColor.opacity) > 1e-3)
    ) {
      color = paint.color;
      opacity = paint.opacity < 1 ? paint.opacity : undefined;
    }
  }

  if (rawStyle !== "" && rawStyle !== "solid" && underlineStyleSet.has(rawStyle)) {
    const matched = underlineStyles.find((item) => item === rawStyle);

    if (matched !== undefined) lineStyle = matched;
  }

  const thicknessPx = pixels(rawThickness);

  if (
    thicknessPx !== undefined &&
    thicknessPx >= underlineBounds.thicknessMin &&
    thicknessPx <= underlineBounds.thicknessMax
  ) {
    thickness = round(thicknessPx);
  }

  const offsetPx = pixels(rawOffset);

  if (
    offsetPx !== undefined &&
    offsetPx >= underlineBounds.offsetMin &&
    offsetPx <= underlineBounds.offsetMax
  ) {
    offset = round(offsetPx);
  }

  const next = {
    ...(color !== undefined && { color }),
    ...(color !== undefined && opacity !== undefined && { opacity }),
    ...(thickness !== undefined && { thickness }),
    ...(offset !== undefined && { offset }),
    ...(lineStyle !== undefined && { style: lineStyle }),
  };

  if (Object.keys(next).length === 0) return undefined;

  return Option.getOrUndefined(decodeUnderline(next));
}

/** Line breaking that the page set for a text. */
export function snapshotTextLayout(style: WebSnapshotStyle): TextLayout {
  const space = style.whiteSpace;
  const wrap = style.textWrap ?? "";

  const layout: TextLayout =
    space === "nowrap" || space === "pre" || wrap === "nowrap"
      ? { textWrap: "none" }
      : wrap === "pretty" || wrap === "balance"
        ? { textWrap: wrap }
        : {};

  return style.wordBreak === "keep-all" ? { ...layout, keepWords: true } : layout;
}

/** Weight of a font, whether the page names it or numbers it. */
export function parseWeight(raw: string): number {
  const value = raw.trim().toLowerCase();

  if (value === "bold") return 700;

  if (value === "normal" || value === "") return 400;
  const n = Number.parseFloat(value);

  if (!Number.isFinite(n) || n < 1 || n > 1000) return 400;

  return Math.min(1000, Math.max(1, Math.round(n)));
}

/**
 * Type style of a text.
 *
 * @param letters - Measured height of the letters, which is the line height when a page sets none.
 */
export function snapshotType(
  style: WebSnapshotStyle,
  catalog: GoogleFontCatalog | undefined,
  letters?: number,
) {
  const colorPaint = importColor(style.color) ?? { color: "#22222a", opacity: 1 };
  const rawFill = importColor(style.webkitTextFillColor);

  const textFill =
    rawFill !== undefined &&
    (rawFill.color !== colorPaint.color || rawFill.opacity !== colorPaint.opacity)
      ? rawFill
      : colorPaint;

  const fontSizeRaw = pixels(style.fontSize);
  const fontSize = fontSizeRaw !== undefined && fontSizeRaw > 0 ? round(fontSizeRaw) : 16;
  const weight = parseWeight(style.fontWeight);
  const italic = style.fontStyle === "italic" || style.fontStyle.startsWith("oblique");
  const family = snapshotFamily(style.fontFamily, catalog);

  const lineHeightRaw = style.lineHeight.trim();
  const lineHeightPx = pixels(lineHeightRaw);

  const lineHeightCandidate =
    lineHeightRaw === "" || lineHeightRaw === "normal"
      ? letters === undefined
        ? "1.2"
        : String(round(letters)) + "px"
      : lineHeightPx !== undefined && lineHeightPx > 0
        ? String(round(lineHeightPx)) + "px"
        : lineHeightRaw;

  const lineHeight = isTypeMetric("lineHeight", lineHeightCandidate) ? lineHeightCandidate : "1.2";

  const letterSpacingRaw = style.letterSpacing.trim();
  const letterSpacingPx = pixels(letterSpacingRaw);

  const letterSpacingCandidate =
    letterSpacingRaw === "" || letterSpacingRaw === "normal"
      ? "0px"
      : letterSpacingPx !== undefined
        ? String(round(letterSpacingPx)) + "px"
        : letterSpacingRaw;

  const letterSpacing = isTypeMetric("letterSpacing", letterSpacingCandidate)
    ? letterSpacingCandidate
    : "0px";

  const mirrored = style.direction === "rtl";
  const written = style.textAlign.trim().toLowerCase();

  const align =
    mirrored && written === "start"
      ? "right"
      : mirrored && written === "end"
        ? "left"
        : (textAlignments.get(written) ?? "left");

  const transform = textTransforms.get(style.textTransform.trim().toLowerCase()) ?? "none";

  const decorationTokens = style.textDecorationLine.trim().toLowerCase().split(/\s+/);

  const decoration: Typography["decoration"] = decorationTokens.includes("underline")
    ? "underline"
    : decorationTokens.includes("line-through")
      ? "line-through"
      : "none";

  const clampLines = Number(style.lineClamp);
  const isClamped = Number.isInteger(clampLines) && clampLines > 0;

  const hiddenOverflow =
    style.overflow === "hidden" ||
    style.overflow === "clip" ||
    style.overflowX === "hidden" ||
    style.overflowX === "clip" ||
    style.overflowY === "hidden" ||
    style.overflowY === "clip";

  const overflow: Typography["overflow"] = isClamped
    ? "clamp"
    : hiddenOverflow && style.textOverflow === "ellipsis"
      ? "ellipsis"
      : hiddenOverflow
        ? "clip"
        : "visible";

  const lines = isClamped ? Math.min(1000, clampLines) : 2;
  const strokeWidth = nonNegativePixels(style.webkitTextStrokeWidth);
  const strokeColor = importColor(style.webkitTextStrokeColor) ?? colorPaint;

  const opticalSizing = parseSnapshotOpticalSizing(style.fontOpticalSizing);
  const axes = parseSnapshotAxes(style.fontVariationSettings);
  const features = parseSnapshotFeatures(style);

  const underline =
    decoration === "underline" ? parseSnapshotUnderline(style, textFill) : undefined;

  const typography: Typography = {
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
  };

  let fields: Pick<
    Layer,
    "fill" | "fillOpacity" | "fillEnabled" | "textStroke" | "fontSize" | "bold" | "typography"
  > = {
    fill: textFill.color,
    fontSize,
    bold: weight >= 700,
    typography,
  };

  if (textFill.opacity === 0 && colorSpaceOf(textFill.color) === "srgb")
    fields = { ...fields, fillEnabled: false };
  else if (textFill.opacity < 1) fields = { ...fields, fillOpacity: textFill.opacity };

  if (strokeWidth > 0) {
    const paintOrderTokens = (style.paintOrder ?? "").trim().toLowerCase().split(/\s+/);
    const strokeIdx = paintOrderTokens.indexOf("stroke");
    const fillIdx = paintOrderTokens.indexOf("fill");
    const below = strokeIdx !== -1 && (fillIdx === -1 || strokeIdx < fillIdx);
    const baseStroke = importStroke(strokeWidth, strokeColor);

    fields = {
      ...fields,
      textStroke: below ? baseStroke : { ...baseStroke, order: "above" },
    };
  }

  return { current: colorPaint, fontSize, fields };
}

const extraTextStyles = [
  ["textShadow", "text-shadow"],
  ["wordSpacing", "word-spacing"],
  ["textIndent", "text-indent"],
  // The browser draws small capitals itself when a font has none.
  ["fontVariantCaps", "font-variant-caps"],
  ["direction", "direction"],
  ["writingMode", "writing-mode"],
  ["textOrientation", "text-orientation"],
] as const;

const extraBoxStyles = [
  ["clipPath", "clip-path"],
  ["maskImage", "mask-image"],
] as const;

/** CSS that a layer keeps as it is, because it has no control of its own for it. */
export function snapshotExtraStyles(
  style: WebSnapshotStyle,
  kind: "text" | "box",
  omissions: Set<string>,
): Pick<Layer, "otherStyles"> {
  const kept: Record<string, string> = {};

  for (const [name, property] of kind === "text" ? extraTextStyles : extraBoxStyles) {
    const value = style[name];

    if (value === undefined) continue;
    const parsed = parseOtherStyleDeclaration(property, value);

    if (parsed === undefined) omissions.add(property === "text-shadow" ? "text shadows" : property);
    else kept[parsed.property] = parsed.value;
  }

  return Object.keys(kept).length === 0 ? {} : { otherStyles: kept };
}
