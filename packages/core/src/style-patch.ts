import { Effect, Option, Predicate, Schema, Struct } from "effect";
import { borderInsets } from "./borders.ts";
import { Color } from "./color.ts";
import { expandedCorners, parseRadius } from "./corners.ts";
import { parseOpaqueCssColor, type ParsedCssColor } from "./color-input.ts";
import {
  orderedFills,
  parseBackgroundBlendMode,
  primaryIndex,
  solidFromGradient,
} from "./fill-css.ts";
import { blurFilter, parseFilterCss, type FilterTarget, type LayerFilter } from "./filters.ts";
import { parseGradientCss } from "./gradient-css.ts";
import type { Patch } from "./index.ts";
import { setLayoutAlign, type RowAlign } from "./layout.ts";
import type { BlendMode, Border, BorderEdge, FillPaint, Layer } from "./model.ts";
import {
  normalizeOtherStyleProperty,
  OtherStyles,
  parseOtherStyleDeclaration,
  splitTopLevel,
} from "./other-styles.ts";
import { outlineOf, outlineStyles, parseOutlineShorthand, type Outline } from "./outline.ts";
import { strokeOf } from "./paints.ts";
import { fixedDimensions } from "./resize.ts";
import { parseShadowCss, splitDropShadows, type Shadow } from "./shadows.ts";
import { lineBreakPatch, type TextLayout } from "./text-layout.ts";
import { parseLayerTransformCss } from "./transforms.ts";
import {
  FontAxes,
  FontFeatures,
  genericFontFamilies,
  googleFamilyOf,
  isLineHeight,
  LocalFamily,
  typographyOf,
  underlineBounds,
  underlineStyles,
  webFontFor,
  type TextUnderline,
  type Typography,
} from "./typography.ts";

/** Failure returned when an MCP style payload is empty, unsupported, or violates layer constraints. */
export class InvalidStyle extends Schema.TaggedError<
  InvalidStyle,
  { readonly brand: unique symbol }
>()("InvalidStyle", { property: Schema.String }) {}

type StyleProperty =
  | "width"
  | "height"
  | "left"
  | "top"
  | "fontSize"
  | "opacity"
  | "backgroundColor"
  | "color"
  | "transform"
  | "fontFamily"
  | "fontWeight"
  | "fontStyle"
  | "fontOpticalSizing"
  | "fontVariationSettings"
  | "fontFeatureSettings"
  | "textDecoration"
  | "textDecorationColor"
  | "textDecorationThickness"
  | "textUnderlineOffset"
  | "textDecorationStyle"
  | "lineHeight"
  | "alignContent"
  | "alignItems";

type StyleValue = string | number;

const styleProperties: ReadonlyMap<string, StyleProperty> = new Map([
  ["width", "width"],
  ["height", "height"],
  ["left", "left"],
  ["top", "top"],
  ["fontSize", "fontSize"],
  ["font-size", "fontSize"],
  ["opacity", "opacity"],
  ["backgroundColor", "backgroundColor"],
  ["background-color", "backgroundColor"],
  ["color", "color"],
  ["fontFamily", "fontFamily"],
  ["font-family", "fontFamily"],
  ["fontWeight", "fontWeight"],
  ["font-weight", "fontWeight"],
  ["transform", "transform"],
  ["fontStyle", "fontStyle"],
  ["font-style", "fontStyle"],
  ["fontOpticalSizing", "fontOpticalSizing"],
  ["font-optical-sizing", "fontOpticalSizing"],
  ["fontVariationSettings", "fontVariationSettings"],
  ["font-variation-settings", "fontVariationSettings"],
  ["fontFeatureSettings", "fontFeatureSettings"],
  ["font-feature-settings", "fontFeatureSettings"],
  ["textDecoration", "textDecoration"],
  ["text-decoration", "textDecoration"],
  ["textDecorationLine", "textDecoration"],
  ["text-decoration-line", "textDecoration"],
  ["textDecorationColor", "textDecorationColor"],
  ["text-decoration-color", "textDecorationColor"],
  ["textDecorationThickness", "textDecorationThickness"],
  ["text-decoration-thickness", "textDecorationThickness"],
  ["textUnderlineOffset", "textUnderlineOffset"],
  ["text-underline-offset", "textUnderlineOffset"],
  ["textDecorationStyle", "textDecorationStyle"],
  ["text-decoration-style", "textDecorationStyle"],
  ["lineHeight", "lineHeight"],
  ["line-height", "lineHeight"],
  ["alignContent", "alignContent"],
  ["align-content", "alignContent"],
  ["alignItems", "alignItems"],
  ["align-items", "alignItems"],
]);

type Corner = keyof Exclude<Layer["radius"], number>;

const radiusProperties: ReadonlyMap<string, Corner | "all"> = new Map([
  ["borderRadius", "all"],
  ["border-radius", "all"],
  ["borderTopLeftRadius", "topLeft"],
  ["border-top-left-radius", "topLeft"],
  ["borderTopRightRadius", "topRight"],
  ["border-top-right-radius", "topRight"],
  ["borderBottomRightRadius", "bottomRight"],
  ["border-bottom-right-radius", "bottomRight"],
  ["borderBottomLeftRadius", "bottomLeft"],
  ["border-bottom-left-radius", "bottomLeft"],
]);

type OutlineProperty =
  | "outline"
  | "outlineWidth"
  | "outlineStyle"
  | "outlineColor"
  | "outlineOffset";

const outlineProperties: ReadonlyMap<string, OutlineProperty> = new Map([
  ["outline", "outline"],
  ["outlineWidth", "outlineWidth"],
  ["outline-width", "outlineWidth"],
  ["outlineStyle", "outlineStyle"],
  ["outline-style", "outlineStyle"],
  ["outlineColor", "outlineColor"],
  ["outline-color", "outlineColor"],
  ["outlineOffset", "outlineOffset"],
  ["outline-offset", "outlineOffset"],
]);

type FilterInput = { readonly target: FilterTarget; readonly legacyBlur: boolean };

const filterProperties: ReadonlyMap<string, FilterInput> = new Map([
  ["filter", { target: "layer", legacyBlur: false }],
  ["backdropFilter", { target: "backdrop", legacyBlur: false }],
  ["backdrop-filter", { target: "backdrop", legacyBlur: false }],
  ["WebkitBackdropFilter", { target: "backdrop", legacyBlur: false }],
  ["-webkit-backdrop-filter", { target: "backdrop", legacyBlur: false }],
  ["blur", { target: "layer", legacyBlur: true }],
  ["backdropBlur", { target: "backdrop", legacyBlur: true }],
]);

type ShadowProperty = "boxShadow" | "dropShadow";

const boxShadowNames: ReadonlySet<string> = new Set(["boxShadow", "box-shadow"]);

const backgroundImageNames: ReadonlySet<string> = new Set(["backgroundImage", "background-image"]);

const backgroundBlendModeNames: ReadonlySet<string> = new Set([
  "backgroundBlendMode",
  "background-blend-mode",
]);

type BorderSideTarget = "all" | "top" | "right" | "bottom" | "left";

const borderProperties: ReadonlyMap<string, BorderSideTarget> = new Map([
  ["border", "all"],
  ["borderTop", "top"],
  ["border-top", "top"],
  ["borderRight", "right"],
  ["border-right", "right"],
  ["borderBottom", "bottom"],
  ["border-bottom", "bottom"],
  ["borderLeft", "left"],
  ["border-left", "left"],
]);

const wrapValues: ReadonlyMap<string, NonNullable<TextLayout["textWrap"]>> = new Map([
  ["wrap", "normal"],
  ["nowrap", "none"],
  ["pretty", "pretty"],
  ["balance", "balance"],
]);

const wordBreakValues: ReadonlyMap<string, boolean> = new Map([
  ["normal", false],
  ["keep-all", true],
]);

const alignContentValues: ReadonlyMap<string, NonNullable<TextLayout["verticalAlign"]>> = new Map([
  ["normal", "top"],
  ["start", "top"],
  ["top", "top"],
  ["center", "middle"],
  ["safe center", "middle"],
  ["middle", "middle"],
  ["end", "bottom"],
  ["safe end", "bottom"],
  ["bottom", "bottom"],
]);

const alignItemsValues: ReadonlyMap<string, RowAlign> = new Map([
  ["start", "start"],
  ["flex-start", "start"],
  ["center", "center"],
  ["end", "end"],
  ["flex-end", "end"],
  ["baseline", "baseline"],
  ["first baseline", "baseline"],
  ["last baseline", "last baseline"],
]);

const pixelPattern = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))px$/i;

const decimalPattern = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

const isColor = Schema.is(Color);

const isOtherStyles = Schema.is(OtherStyles);

const isLocalFamily = Schema.is(LocalFamily);

const decodeAxes = Schema.decodeUnknownOption(FontAxes);

const decodeFeatures = Schema.decodeUnknownOption(FontFeatures);

const genericSet = new Set<string>(genericFontFamilies);

const underlineStyleSet = new Set<string>(underlineStyles);

const weightPattern = /^[1-9]\d*$/;

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function parsePixel(value: StyleValue): number | undefined {
  if (Predicate.isNumber(value)) return Number.isFinite(value) ? normalizeZero(value) : undefined;
  const match = pixelPattern.exec(value.trim());

  if (match?.[1] === undefined) return undefined;
  const parsed = Number.parseFloat(match[1]);

  return Number.isFinite(parsed) ? normalizeZero(parsed) : undefined;
}

function parseOpacity(value: StyleValue): number | undefined {
  let parsed: number;

  if (Predicate.isNumber(value)) {
    parsed = value;
  } else {
    const trimmed = value.trim();

    if (!decimalPattern.test(trimmed)) return undefined;
    parsed = Number.parseFloat(trimmed);
  }

  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return undefined;

  return normalizeZero(parsed);
}

function parsePaint(value: StyleValue): string | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim();

  if (isColor(trimmed)) return trimmed.startsWith("#") ? trimmed.toLowerCase() : trimmed;

  if (/^(?:oklch|oklab|lch|lab)\(/i.test(trimmed)) return parseOpaqueCssColor(trimmed);

  return undefined;
}

function parseFontFamily(value: StyleValue): Typography["family"] | undefined {
  if (Predicate.isNumber(value)) return undefined;

  const trimmed = value
    .trim()
    .replace(/^(['"])(.*)\1$/, "$2")
    .trim();

  if (trimmed === "") return undefined;

  const web = webFontFor(trimmed);

  if (web !== undefined) return web;

  const lower = trimmed.toLowerCase();

  for (const generic of genericFontFamilies) {
    if (generic === lower && genericSet.has(lower)) return generic;
  }

  if (isLocalFamily(trimmed)) return trimmed;

  return googleFamilyOf(trimmed);
}

function parseFontWeight(value: StyleValue): number | undefined {
  if (Predicate.isNumber(value))
    return Number.isInteger(value) && value >= 1 && value <= 1000 ? value : undefined;
  const trimmed = value.trim().toLowerCase();

  if (trimmed === "normal") return 400;

  if (trimmed === "bold") return 700;

  if (!weightPattern.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);

  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 1000 ? parsed : undefined;
}

function parseFontStyle(value: StyleValue): boolean | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim().toLowerCase();

  if (trimmed === "normal") return false;

  if (trimmed === "italic") return true;

  return undefined;
}

/** Bare numbers are multiples of the font size, as in CSS. */
function parseLineHeight(value: StyleValue): string | undefined {
  const text = String(value).trim().toLowerCase();
  const lineHeight = text === "normal" ? "auto" : text;

  return isLineHeight(lineHeight) ? lineHeight : undefined;
}

/** Text settings with their own layer field. Other values stay in the extra CSS. */
function textLayoutPatch(
  layer: Layer,
  property: string,
  value: StyleValue,
): Pick<Layer, "textWrap" | "keepWords" | "verticalAlign" | "otherStyles"> | undefined {
  if (layer.kind !== "Text" || Predicate.isNumber(value)) return undefined;
  const text = value.trim().toLowerCase();

  if (property === "text-wrap") {
    const textWrap = wrapValues.get(text);

    return textWrap === undefined ? undefined : lineBreakPatch(layer, { textWrap });
  }

  if (property === "word-break") {
    const keepWords = wordBreakValues.get(text);

    return keepWords === undefined ? undefined : lineBreakPatch(layer, { keepWords });
  }

  const verticalAlign =
    property === "vertical-align" && ["top", "middle", "bottom"].includes(text)
      ? alignContentValues.get(text)
      : undefined;

  return verticalAlign === undefined ? undefined : { verticalAlign };
}

/** Extra CSS wins over a setting it repeats, so return that setting to its default. */
function defaultLineBreaks(layer: Layer, property: string): Pick<Layer, "textWrap" | "keepWords"> {
  if (property === "text-wrap" && layer.textWrap !== undefined) return { textWrap: "normal" };

  return property === "word-break" && layer.keepWords !== undefined ? { keepWords: false } : {};
}

function parseOpticalSizing(value: StyleValue): "auto" | "none" | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim().toLowerCase();

  if (trimmed === "auto" || trimmed === "none") return trimmed;

  return undefined;
}

function parseVariationSettings(
  value: StyleValue,
): { readonly kind: "clear" } | { readonly kind: "set"; readonly axes: FontAxes } | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim();

  if (trimmed.toLowerCase() === "normal") return { kind: "clear" };

  if (trimmed === "") return undefined;

  const record: Record<string, number> = {};

  for (const part of trimmed.split(",")) {
    const match = /^\s*["']([^"']{4})["']\s+([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*$/.exec(part);

    if (match?.[1] === undefined || match[2] === undefined) return undefined;
    const num = Number.parseFloat(match[2]);

    if (!Number.isFinite(num)) return undefined;
    record[match[1]] = normalizeZero(num);
  }

  if (Object.keys(record).length === 0) return undefined;

  const decoded = decodeAxes(record);

  return Option.isSome(decoded) ? { kind: "set", axes: decoded.value } : undefined;
}

function parseFeatureSettings(
  value: StyleValue,
):
  | { readonly kind: "clear" }
  | { readonly kind: "set"; readonly features: FontFeatures }
  | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim();

  if (trimmed.toLowerCase() === "normal") return { kind: "clear" };

  if (trimmed === "") return undefined;

  const record: Record<string, number> = {};

  for (const part of trimmed.split(",")) {
    const match = /^\s*["']([^"']{4})["'](?:\s+(on|off|\d+))?\s*$/i.exec(part);

    if (match?.[1] === undefined) return undefined;
    const rawVal = match[2]?.toLowerCase();

    const num =
      rawVal === undefined || rawVal === "on"
        ? 1
        : rawVal === "off"
          ? 0
          : Number.parseInt(rawVal, 10);

    if (!Number.isInteger(num)) return undefined;
    record[match[1]] = num;
  }

  if (Object.keys(record).length === 0) return undefined;

  const decoded = decodeFeatures(record);

  return Option.isSome(decoded) ? { kind: "set", features: decoded.value } : undefined;
}

function parseDecorationLine(value: StyleValue): Typography["decoration"] | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim().toLowerCase();

  if (trimmed === "none" || trimmed === "underline" || trimmed === "line-through") return trimmed;

  return undefined;
}

function parseUnderlineStyle(value: StyleValue): (typeof underlineStyles)[number] | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim().toLowerCase();

  for (const item of underlineStyles) {
    if (item === trimmed && underlineStyleSet.has(trimmed)) return item;
  }

  return undefined;
}

function updateUnderline(
  current: Typography,
  updater: (underline: TextUnderline) => TextUnderline,
): Patch {
  const next = updater(current.underline ?? {});
  const base = Struct.omit(current, ["underline"]);

  return {
    typography: Object.keys(next).length > 0 ? { ...base, underline: next } : base,
  };
}

function propertyPatch(layer: Layer, key: StyleProperty, value: StyleValue): Patch | undefined {
  if (key === "color" || key === "backgroundColor") {
    if ((key === "color") !== (layer.kind === "Text") || layer.group === true) return undefined;
    const fill = parsePaint(value);

    if (fill === undefined) return undefined;

    return layer.fillEnabled === false ? { fill, fillEnabled: true } : { fill };
  }

  if (key === "opacity") {
    const opacity = parseOpacity(value);

    return opacity === undefined ? undefined : { opacity };
  }

  if (key === "fontFamily") {
    const family = parseFontFamily(value);

    if (layer.kind !== "Text" || family === undefined) return undefined;

    return { typography: { ...typographyOf(layer), family } };
  }

  if (key === "fontWeight") {
    const weight = parseFontWeight(value);

    if (layer.kind !== "Text" || weight === undefined) return undefined;

    return { bold: weight >= 700, typography: { ...typographyOf(layer), weight } };
  }

  if (key === "transform") {
    if (Predicate.isNumber(value)) return undefined;
    const parsed = parseLayerTransformCss(value);

    return parsed === undefined
      ? undefined
      : { rotation: parsed.rotation, flipX: parsed.flipX, flipY: parsed.flipY };
  }

  if (key === "fontStyle") {
    const italic = parseFontStyle(value);

    if (layer.kind !== "Text" || italic === undefined) return undefined;

    return { typography: { ...typographyOf(layer), italic } };
  }

  if (key === "fontOpticalSizing") {
    const opticalSizing = parseOpticalSizing(value);

    if (layer.kind !== "Text" || opticalSizing === undefined) return undefined;

    return { typography: { ...typographyOf(layer), opticalSizing } };
  }

  if (key === "fontVariationSettings") {
    const parsed = parseVariationSettings(value);

    if (layer.kind !== "Text" || parsed === undefined) return undefined;
    const current = typographyOf(layer);
    const base = Struct.omit(current, ["axes"]);

    return {
      typography: parsed.kind === "clear" ? base : { ...base, axes: parsed.axes },
    };
  }

  if (key === "fontFeatureSettings") {
    const parsed = parseFeatureSettings(value);

    if (layer.kind !== "Text" || parsed === undefined) return undefined;
    const current = typographyOf(layer);
    const base = Struct.omit(current, ["features"]);

    return {
      typography: parsed.kind === "clear" ? base : { ...base, features: parsed.features },
    };
  }

  if (key === "textDecoration") {
    const decoration = parseDecorationLine(value);

    if (layer.kind !== "Text" || decoration === undefined) return undefined;

    return { typography: { ...typographyOf(layer), decoration } };
  }

  if (key === "textDecorationColor") {
    if (layer.kind !== "Text" || Predicate.isNumber(value)) return undefined;
    const trimmed = value.trim().toLowerCase();

    if (trimmed === "auto" || trimmed === "currentcolor") {
      return updateUnderline(typographyOf(layer), (u) => Struct.omit(u, ["color"]));
    }

    const color = parsePaint(value);

    if (color === undefined) return undefined;

    return updateUnderline(typographyOf(layer), (u) => ({ ...u, color }));
  }

  if (key === "textDecorationThickness") {
    if (layer.kind !== "Text") return undefined;

    if (Predicate.isString(value) && value.trim().toLowerCase() === "auto") {
      return updateUnderline(typographyOf(layer), (u) => Struct.omit(u, ["thickness"]));
    }

    const px = parsePixel(value);

    if (px === undefined || px < underlineBounds.thicknessMin || px > underlineBounds.thicknessMax)
      return undefined;

    return updateUnderline(typographyOf(layer), (u) => ({ ...u, thickness: px }));
  }

  if (key === "textUnderlineOffset") {
    if (layer.kind !== "Text") return undefined;

    if (Predicate.isString(value) && value.trim().toLowerCase() === "auto") {
      return updateUnderline(typographyOf(layer), (u) => Struct.omit(u, ["offset"]));
    }

    const px = parsePixel(value);

    if (px === undefined || px < underlineBounds.offsetMin || px > underlineBounds.offsetMax)
      return undefined;

    return updateUnderline(typographyOf(layer), (u) => ({ ...u, offset: px }));
  }

  if (key === "textDecorationStyle") {
    const style = parseUnderlineStyle(value);

    if (layer.kind !== "Text" || style === undefined) return undefined;

    return updateUnderline(typographyOf(layer), (u) => ({ ...u, style }));
  }

  if (key === "lineHeight") {
    const lineHeight = parseLineHeight(value);

    if (layer.kind !== "Text" || lineHeight === undefined) return undefined;

    return { typography: { ...typographyOf(layer), lineHeight } };
  }

  if (key === "alignContent") {
    const verticalAlign = alignContentValues.get(String(value).trim().toLowerCase());

    return layer.kind !== "Text" || verticalAlign === undefined ? undefined : { verticalAlign };
  }

  if (key === "alignItems") {
    if (
      layer.kind !== "Frame" ||
      layer.group === true ||
      layer.layout === undefined ||
      Predicate.isNumber(value)
    )
      return undefined;
    const align = alignItemsValues.get(value.trim().toLowerCase().replace(/\s+/g, " "));

    if (align === undefined) return undefined;
    const next = setLayoutAlign(layer.layout, align);

    return next === undefined ? undefined : { layout: next };
  }

  const px = parsePixel(value);

  if (px === undefined) return undefined;

  switch (key) {
    case "width":
      return px > 0 ? fixedDimensions(layer, px, undefined) : undefined;
    case "height":
      return px > 0 ? fixedDimensions(layer, undefined, px) : undefined;
    case "left":
      return { x: px };
    case "top":
      return { y: px };
    case "fontSize":
      return layer.kind === "Text" && px > 0 ? { fontSize: px } : undefined;
  }

  return key satisfies never;
}

function parseFilterUpdate(
  raw: StyleValue,
  input: FilterInput,
): readonly LayerFilter[] | undefined {
  if (input.legacyBlur) {
    const px = parsePixel(raw);

    if (px === undefined || px < 0) return undefined;

    return px > 0 ? [blurFilter(px, input.target, true)] : [];
  }

  if (Predicate.isNumber(raw)) return undefined;
  const parsed = parseFilterCss(raw, input.target);

  if (parsed === undefined || parsed.unsupported) return undefined;

  return parsed.filters;
}

type ParsedShadows = Partial<Record<ShadowProperty, readonly Shadow[]>>;

/**
 * Combine `box-shadow` and leading `drop-shadow()` updates into one shadow stack.
 *
 * As in CSS, `box-shadow` replaces inner and box shadows, and `filter` replaces drop shadows. A
 * layer paints one type of outer shadow, so new ones of the other type replace the current ones.
 */
function shadowPatch(
  layer: Layer,
  { boxShadow, dropShadow }: ParsedShadows,
): Pick<Layer, "shadows" | "shadowType"> | undefined {
  const current = layer.shadows ?? [];
  const inner = (boxShadow ?? current).filter((shadow) => shadow.inset);
  const outerBox = boxShadow?.filter((shadow) => !shadow.inset) ?? [];

  if (dropShadow !== undefined && dropShadow.length > 0)
    return outerBox.length > 0
      ? undefined
      : { shadows: [...dropShadow, ...inner], shadowType: "drop" };

  if (outerBox.length > 0 && boxShadow !== undefined)
    return { shadows: boxShadow, shadowType: "box" };

  if (layer.shadowType !== "drop") return boxShadow === undefined ? {} : { shadows: boxShadow };
  const drops = dropShadow ?? current.filter((shadow) => !shadow.inset);

  return { shadows: [...drops, ...inner] };
}

function withBlendMode(paint: FillPaint, mode: BlendMode): FillPaint {
  const base = Struct.omit(paint, ["fillBlendMode"]);

  return mode === "normal" ? base : { ...base, fillBlendMode: mode };
}

function emptyEdge(color: string): BorderEdge {
  return { width: 0, color };
}

type ExpandedBorderSides = {
  readonly top: BorderEdge;
  readonly right: BorderEdge;
  readonly bottom: BorderEdge;
  readonly left: BorderEdge;
  readonly placement?: Border["placement"];
};

function expandBorderSides(current: Border | undefined): ExpandedBorderSides {
  if (current === undefined) {
    const blank = emptyEdge("#000000");

    return { top: blank, right: blank, bottom: blank, left: blank };
  }

  const top: BorderEdge = Struct.pick(current, ["width", "color", "opacity", "style", "visible"]);
  const uniform = Struct.omit(top, ["visible"]);

  return {
    top,
    right: current.sides?.right ?? uniform,
    bottom: current.sides?.bottom ?? uniform,
    left: current.sides?.left ?? uniform,
    ...(current.placement !== undefined && { placement: current.placement }),
  };
}

function updateBorderSide(
  current: Border | undefined,
  side: Exclude<BorderSideTarget, "all">,
  parsed: Outline | null,
): Border {
  const expanded = expandBorderSides(current);
  const existing = expanded[side];

  const nextEdge: BorderEdge =
    parsed === null
      ? existing.width > 0
        ? { ...existing, visible: false }
        : { ...Struct.omit(existing, ["visible"]), width: 0 }
      : Struct.omit(parsed, ["enabled"]);

  const edges = { ...expanded, [side]: nextEdge };

  return {
    ...edges.top,
    enabled: parsed === null ? (current?.enabled ?? true) : true,
    ...(expanded.placement !== undefined && { placement: expanded.placement }),
    sides: { right: edges.right, bottom: edges.bottom, left: edges.left },
  };
}

/**
 * Translate an `update_styles` payload into a layer patch.
 *
 * The whole update fails if any property is invalid or two names address the same field.
 *
 * @param parseColor - Reads outline colors. Other paints accept only document color syntax.
 */
export function stylePatch(
  layer: Layer,
  styles: Readonly<Record<string, StyleValue>>,
  parseColor: (value: string) => ParsedCssColor | undefined,
): Effect.Effect<Patch, InvalidStyle> {
  const seen = new Set<StyleProperty>();
  const corners = new Set<Corner | "all">();
  const filterTargetsSeen = new Set<FilterTarget>();
  const outlinePropsSeen = new Set<OutlineProperty>();
  const borderSidesSeen = new Set<BorderSideTarget>();
  const otherPropsSeen = new Set<string>();
  const shadowUpdate: ParsedShadows = {};
  let backgroundImage: { readonly property: string; readonly value: string } | undefined;
  let backgroundBlendMode: { readonly property: string; readonly value: string } | undefined;
  const patch: Patch = {};

  for (const [property, raw] of Object.entries(styles)) {
    if (backgroundImageNames.has(property)) {
      if (layer.group === true || backgroundImage !== undefined || Predicate.isNumber(raw))
        return Effect.fail(new InvalidStyle({ property }));
      backgroundImage = { property, value: raw };
      continue;
    }

    if (backgroundBlendModeNames.has(property)) {
      if (layer.group === true || backgroundBlendMode !== undefined || Predicate.isNumber(raw))
        return Effect.fail(new InvalidStyle({ property }));
      backgroundBlendMode = { property, value: raw };
      continue;
    }

    const borderTarget = borderProperties.get(property);

    if (borderTarget !== undefined) {
      if (
        layer.group === true ||
        Predicate.isNumber(raw) ||
        borderSidesSeen.has("all") ||
        borderSidesSeen.has(borderTarget) ||
        (borderTarget === "all" && borderSidesSeen.size > 0) ||
        (borderTarget !== "all" && layer.kind === "Path")
      )
        return Effect.fail(new InvalidStyle({ property }));

      const parsed = parseOutlineShorthand(raw, parseColor);

      if (parsed === undefined) return Effect.fail(new InvalidStyle({ property }));

      const current = patch.border ?? layer.border;

      if (borderTarget === "all") {
        const base = current ?? strokeOf(layer);

        const next: Border =
          parsed === null
            ? { ...base, enabled: false }
            : {
                ...Struct.omit(parsed, ["enabled"]),
                enabled: true,
                ...(base.placement !== undefined && { placement: base.placement }),
              };

        Object.assign(patch, { border: next });
      } else {
        Object.assign(patch, { border: updateBorderSide(current, borderTarget, parsed) });
      }

      borderSidesSeen.add(borderTarget);
      continue;
    }

    const outlineProp = outlineProperties.get(property);

    if (outlineProp !== undefined) {
      if (layer.group === true || outlinePropsSeen.has(outlineProp))
        return Effect.fail(new InvalidStyle({ property }));
      const current = patch.outline ?? outlineOf(layer.outline);

      if (outlineProp === "outline") {
        if (Predicate.isNumber(raw)) return Effect.fail(new InvalidStyle({ property }));
        const parsed = parseOutlineShorthand(raw, parseColor);

        if (parsed === undefined) return Effect.fail(new InvalidStyle({ property }));

        let next: Outline = parsed ?? { ...current, width: 0, enabled: false };

        if (parsed !== null && current.offset !== undefined && current.offset !== 0)
          next = { ...next, offset: current.offset };

        Object.assign(patch, { outline: next });
      } else if (outlineProp === "outlineWidth") {
        const px = parsePixel(raw);

        if (px === undefined || px < 0) return Effect.fail(new InvalidStyle({ property }));
        Object.assign(patch, { outline: { ...current, width: px, enabled: px > 0 } });
      } else if (outlineProp === "outlineStyle") {
        if (Predicate.isNumber(raw)) return Effect.fail(new InvalidStyle({ property }));
        const lower = raw.trim().toLowerCase();

        if (lower === "none") {
          Object.assign(patch, { outline: { ...current, enabled: false } });
        } else {
          const matched = outlineStyles.find((candidate) => candidate === lower);

          if (matched === undefined) return Effect.fail(new InvalidStyle({ property }));
          Object.assign(patch, { outline: { ...current, style: matched } });
        }
      } else if (outlineProp === "outlineColor") {
        if (Predicate.isNumber(raw)) return Effect.fail(new InvalidStyle({ property }));
        const parsed = parseColor(raw);

        if (parsed === undefined) return Effect.fail(new InvalidStyle({ property }));
        Object.assign(patch, {
          outline: { ...current, color: parsed.color, opacity: parsed.opacity },
        });
      } else {
        const px = parsePixel(raw);

        if (px === undefined) return Effect.fail(new InvalidStyle({ property }));
        Object.assign(patch, { outline: { ...current, offset: px } });
      }

      outlinePropsSeen.add(outlineProp);
      continue;
    }

    if (boxShadowNames.has(property)) {
      const parsed = Predicate.isString(raw) ? parseShadowCss(raw, parseColor) : undefined;

      // A path has no box to outline.
      if (
        parsed === undefined ||
        layer.group === true ||
        shadowUpdate.boxShadow !== undefined ||
        (layer.kind === "Path" && parsed.length > 0)
      )
        return Effect.fail(new InvalidStyle({ property }));
      shadowUpdate.boxShadow = parsed;
      continue;
    }

    const filterInput = filterProperties.get(property);

    if (filterInput !== undefined) {
      if (layer.group === true || filterTargetsSeen.has(filterInput.target))
        return Effect.fail(new InvalidStyle({ property }));
      let value = raw;

      if (property === "filter" && Predicate.isString(raw)) {
        const { shadows, rest } = splitDropShadows(raw);
        const drops = parseShadowCss(shadows, parseColor);

        if (drops === undefined || drops.some((shadow) => shadow.inset || shadow.spread !== 0))
          return Effect.fail(new InvalidStyle({ property }));
        shadowUpdate.dropShadow = drops;
        value = rest;
      }

      const parsed = parseFilterUpdate(value, filterInput);

      if (parsed === undefined) return Effect.fail(new InvalidStyle({ property }));
      const existing = patch.filters ?? layer.filters ?? [];
      const preserved = existing.filter((entry) => entry.target !== filterInput.target);
      Object.assign(patch, { filters: [...preserved, ...parsed] });
      filterTargetsSeen.add(filterInput.target);
      continue;
    }

    const corner = radiusProperties.get(property);

    if (corner !== undefined) {
      const parts = Predicate.isNumber(raw) ? [raw] : raw.trim().split(/\s+/);
      const radius = parseRadius(parts);

      if (
        layer.kind === "Path" ||
        layer.kind === "Ellipse" ||
        layer.kind === "Text" ||
        layer.group === true ||
        corners.has("all") ||
        corners.has(corner) ||
        radius === undefined
      )
        return Effect.fail(new InvalidStyle({ property }));

      if (corner === "all") {
        if (corners.size > 0) return Effect.fail(new InvalidStyle({ property }));
        Object.assign(patch, { radius });
      } else {
        if (parts.length !== 1 || !Predicate.isNumber(radius))
          return Effect.fail(new InvalidStyle({ property }));
        Object.assign(patch, {
          radius: { ...expandedCorners(patch.radius ?? layer.radius), [corner]: radius },
        });
      }

      corners.add(corner);
      continue;
    }

    const key = styleProperties.get(property);

    if (key === undefined) {
      if (layer.group === true) return Effect.fail(new InvalidStyle({ property }));
      const normalized = normalizeOtherStyleProperty(property);

      if (normalized === undefined || otherPropsSeen.has(normalized))
        return Effect.fail(new InvalidStyle({ property }));

      const layout = textLayoutPatch({ ...layer, ...patch }, normalized, raw);

      if (layout !== undefined) {
        Object.assign(patch, layout);
        otherPropsSeen.add(normalized);
        continue;
      }

      if (Predicate.isString(raw) && raw.trim() === "") {
        const current = patch.otherStyles ?? layer.otherStyles;

        if (current === undefined || !(normalized in current))
          return Effect.fail(new InvalidStyle({ property }));
        const next: Record<string, string> = {};

        for (const [k, v] of Object.entries(current)) {
          if (k !== normalized) next[k] = v;
        }

        Object.assign(patch, { otherStyles: next });
        otherPropsSeen.add(normalized);
        continue;
      }

      const parsed = parseOtherStyleDeclaration(property, raw);

      if (parsed === undefined) return Effect.fail(new InvalidStyle({ property }));

      const next = {
        ...(patch.otherStyles ?? layer.otherStyles),
        [parsed.property]: parsed.value,
      };

      if (!isOtherStyles(next)) return Effect.fail(new InvalidStyle({ property }));
      Object.assign(patch, { otherStyles: next, ...defaultLineBreaks(layer, normalized) });
      otherPropsSeen.add(parsed.property);
      continue;
    }

    if (seen.has(key)) return Effect.fail(new InvalidStyle({ property }));
    const change = propertyPatch({ ...layer, ...patch }, key, raw);

    if (change === undefined) return Effect.fail(new InvalidStyle({ property }));
    Object.assign(patch, change);
    seen.add(key);
  }

  let parsedBlendModes: readonly BlendMode[] | undefined;

  if (backgroundBlendMode !== undefined) {
    parsedBlendModes = parseBackgroundBlendMode(backgroundBlendMode.value);

    if (parsedBlendModes === undefined)
      return Effect.fail(new InvalidStyle({ property: backgroundBlendMode.property }));
  }

  if (backgroundImage !== undefined) {
    if (seen.has("backgroundColor") || (layer.kind === "Text" && seen.has("color")))
      return Effect.fail(new InvalidStyle({ property: backgroundImage.property }));
    const effective = { ...layer, ...patch };
    const inset = borderInsets(effective.border);

    const box = {
      width: Math.max(0, effective.width - inset.left - inset.right),
      height: Math.max(0, effective.height - inset.top - inset.bottom),
    };

    const parts = splitTopLevel(backgroundImage.value, ",");

    if (parts === undefined || parts.length === 0)
      return Effect.fail(new InvalidStyle({ property: backgroundImage.property }));

    if (parts.length === 1) {
      const parsed = parseGradientCss(backgroundImage.value, parseColor, box);

      if (parsed === undefined)
        return Effect.fail(new InvalidStyle({ property: backgroundImage.property }));
      const mode = parsedBlendModes?.[0];
      Object.assign(
        patch,
        layer.fillEnabled === false ? { fill: parsed, fillEnabled: true } : { fill: parsed },
      );

      if (mode !== undefined) Object.assign(patch, { fillBlendMode: mode });
    } else {
      const paints: FillPaint[] = [];

      for (const [index, part] of parts.entries()) {
        const parsed = parseGradientCss(part, parseColor, box);

        if (parsed === undefined)
          return Effect.fail(new InvalidStyle({ property: backgroundImage.property }));
        const solid = solidFromGradient(parsed);

        const basePaint: FillPaint =
          solid === undefined
            ? { fill: parsed, fillEnabled: true, fillOpacity: 1 }
            : { fill: solid.color, fillEnabled: true, fillOpacity: solid.opacity };

        const mode = parsedBlendModes?.[index % parsedBlendModes.length] ?? "normal";
        paints.push(withBlendMode(basePaint, mode));
      }

      const [first, ...below] = paints;

      if (first === undefined)
        return Effect.fail(new InvalidStyle({ property: backgroundImage.property }));

      Object.assign(patch, {
        fill: first.fill,
        fillEnabled: first.fillEnabled,
        fillOpacity: first.fillOpacity,
        fillBlendMode: first.fillBlendMode ?? "normal",
        fillStack: { above: [], below },
      });
    }
  } else if (parsedBlendModes !== undefined) {
    const effective = { ...layer, ...patch };
    const rows = orderedFills(effective);
    const primary = primaryIndex(effective);
    let visibleIndex = 0;

    const updated = rows.map((row) => {
      if (!row.fillEnabled) return row;
      const mode = parsedBlendModes[visibleIndex % parsedBlendModes.length] ?? "normal";
      visibleIndex += 1;

      return withBlendMode(row, mode);
    });

    const primaryRow = updated[primary];

    if (primaryRow !== undefined) {
      Object.assign(patch, { fillBlendMode: primaryRow.fillBlendMode ?? "normal" });
    }

    if (effective.fillStack !== undefined) {
      Object.assign(patch, {
        fillStack: { above: updated.slice(0, primary), below: updated.slice(primary + 1) },
      });
    }
  }

  if (shadowUpdate.boxShadow !== undefined || shadowUpdate.dropShadow !== undefined) {
    const shadows = shadowPatch(layer, shadowUpdate);

    if (shadows === undefined) return Effect.fail(new InvalidStyle({ property: "filter" }));
    Object.assign(patch, shadows);
  }

  if (
    seen.size === 0 &&
    corners.size === 0 &&
    backgroundImage === undefined &&
    backgroundBlendMode === undefined &&
    shadowUpdate.boxShadow === undefined &&
    filterTargetsSeen.size === 0 &&
    outlinePropsSeen.size === 0 &&
    borderSidesSeen.size === 0 &&
    otherPropsSeen.size === 0
  )
    return Effect.fail(new InvalidStyle({ property: "styles" }));

  return Effect.succeed(patch);
}
