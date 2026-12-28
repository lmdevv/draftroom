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
import { GridAutoTracks, GridTracks } from "./grid.ts";
import type { Patch } from "./index.ts";
import { isFillEnabled } from "./svg-group.ts";
import { setLayoutAlign, setLayoutDirection, type FrameLayout, type RowAlign } from "./layout.ts";
import {
  borderStyles,
  lowestGap,
  type BlendMode,
  type Border,
  type BorderEdge,
  type ColorTokenId,
  type FillPaint,
  type GridDefinition,
  type Layer,
  type TextStroke,
  type TextStrokeOrder,
} from "./model.ts";
import {
  expandOtherStyleShorthand,
  marginProperties,
  omitOtherStyles,
  otherStyleShorthands,
} from "./item-styles.ts";
import {
  isZeroCssLength,
  layerLengthContext,
  settleCssLengths,
  type CssLengthContext,
} from "./css-length.ts";
import { addTranslateCss, placementShift, splitTransformCss } from "./css-translate.ts";
import {
  itemStyleProperties,
  normalizeOtherStyleProperty,
  normalizeOtherStylesDisabled,
  OtherStyles,
  parseOtherStyleDeclaration,
  splitTopLevel,
} from "./other-styles.ts";
import { flowAxis } from "./layer-style.ts";
import { outlineOf, outlineStyles, parseOutlineShorthand, type Outline } from "./outline.ts";
import { strokeOf } from "./paints.ts";
import {
  fixedDimensions,
  fixedSizing,
  parentContentBox,
  relativeSizing,
  sizingLimits,
} from "./resize.ts";
import { parseShadowCss, splitDropShadows, type Shadow } from "./shadows.ts";
import { axisFields, stretchShares, withShares, type PinAxis } from "./stretch.ts";
import { lineBreakPatch, type TextLayout } from "./text-layout.ts";
import {
  FontAxes,
  FontFeatures,
  fontFamilyFor,
  isLineHeight,
  typographyOf,
  underlineBounds,
  underlineStyles,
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
  | "right"
  | "top"
  | "bottom"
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
  | "textStroke"
  | "textStrokeWidth"
  | "textStrokeColor"
  | "paintOrder";

type StyleValue = string | number;

const styleProperties: ReadonlyMap<string, StyleProperty> = new Map([
  ["width", "width"],
  ["height", "height"],
  ["left", "left"],
  ["right", "right"],
  ["top", "top"],
  ["bottom", "bottom"],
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
  ["WebkitTextStroke", "textStroke"],
  ["webkitTextStroke", "textStroke"],
  ["-webkit-text-stroke", "textStroke"],
  ["WebkitTextStrokeWidth", "textStrokeWidth"],
  ["webkitTextStrokeWidth", "textStrokeWidth"],
  ["-webkit-text-stroke-width", "textStrokeWidth"],
  ["WebkitTextStrokeColor", "textStrokeColor"],
  ["webkitTextStrokeColor", "textStrokeColor"],
  ["-webkit-text-stroke-color", "textStrokeColor"],
  ["paintOrder", "paintOrder"],
  ["paint-order", "paintOrder"],
  ["lineHeight", "lineHeight"],
  ["line-height", "lineHeight"],
  ["alignContent", "alignContent"],
  ["align-content", "alignContent"],
]);

type SizeLimitProperty = "min-width" | "max-width" | "min-height" | "max-height";

const sizeLimitProperties: ReadonlyMap<string, SizeLimitProperty> = new Map([
  ["minWidth", "min-width"],
  ["min-width", "min-width"],
  ["maxWidth", "max-width"],
  ["max-width", "max-width"],
  ["minHeight", "min-height"],
  ["min-height", "min-height"],
  ["maxHeight", "max-height"],
  ["max-height", "max-height"],
]);

const numericPxOtherProperties: ReadonlySet<string> = new Set([
  ...marginProperties,
  "flex-basis",
  "translate",
  "perspective",
]);

/** A placement style with its relative lengths in pixels, so that every screen shows the same. */
function settledPlacement(
  property: string,
  value: StyleValue,
  lengths: CssLengthContext,
): StyleValue {
  if (!Predicate.isString(value)) return value;
  const name = normalizeOtherStyleProperty(property);

  return name !== undefined && (itemStyleProperties.has(name) || otherStyleShorthands.has(name))
    ? settleCssLengths(value, lengths)
    : value;
}

function setOtherStyleEntry(layer: Layer, patch: Patch, property: string, value: string): boolean {
  const next = {
    ...(patch.otherStyles ?? layer.otherStyles),
    [property]: value,
  };

  if (!isOtherStyles(next)) return false;
  const currentDisabled = patch.otherStylesDisabled ?? layer.otherStylesDisabled;

  const nextDisabled =
    currentDisabled === undefined
      ? undefined
      : currentDisabled.filter((entry) => entry !== property);

  Object.assign(patch, {
    otherStyles: next,
    ...(currentDisabled !== undefined &&
      nextDisabled !== undefined &&
      nextDisabled.length !== currentDisabled.length && {
        otherStylesDisabled: nextDisabled,
      }),
  });

  return true;
}

function removeOtherStyleKeys(layer: Layer, patch: Patch, keys: ReadonlySet<string>): boolean {
  const next = omitOtherStyles({ ...layer, ...patch }, keys);
  Object.assign(patch, next);

  return next !== undefined;
}

type BorderProperty =
  | "border"
  | "borderWidth"
  | "borderStyle"
  | "borderColor"
  | "borderPlacement"
  | "borderTop"
  | "borderRight"
  | "borderBottom"
  | "borderLeft";

const borderProperties: ReadonlyMap<string, BorderProperty> = new Map([
  ["border", "border"],
  ["borderWidth", "borderWidth"],
  ["border-width", "borderWidth"],
  ["borderStyle", "borderStyle"],
  ["border-style", "borderStyle"],
  ["borderColor", "borderColor"],
  ["border-color", "borderColor"],
  ["borderPlacement", "borderPlacement"],
  ["border-placement", "borderPlacement"],
  ["borderTop", "borderTop"],
  ["border-top", "borderTop"],
  ["borderRight", "borderRight"],
  ["border-right", "borderRight"],
  ["borderBottom", "borderBottom"],
  ["border-bottom", "borderBottom"],
  ["borderLeft", "borderLeft"],
  ["border-left", "borderLeft"],
]);

type LayoutProperty =
  | "display"
  | "flexDirection"
  | "flexWrap"
  | "padding"
  | "paddingBlock"
  | "paddingInline"
  | "paddingTop"
  | "paddingRight"
  | "paddingBottom"
  | "paddingLeft"
  | "gap"
  | "rowGap"
  | "columnGap"
  | "alignItems"
  | "justifyContent"
  | "alignContent"
  | "gridTemplateColumns"
  | "gridTemplateRows"
  | "gridAutoFlow"
  | "gridAutoColumns"
  | "gridAutoRows";

const layoutProperties: ReadonlyMap<string, LayoutProperty> = new Map([
  ["display", "display"],
  ["flexDirection", "flexDirection"],
  ["flex-direction", "flexDirection"],
  ["flexWrap", "flexWrap"],
  ["flex-wrap", "flexWrap"],
  ["padding", "padding"],
  ["paddingBlock", "paddingBlock"],
  ["padding-block", "paddingBlock"],
  ["paddingInline", "paddingInline"],
  ["padding-inline", "paddingInline"],
  ["paddingTop", "paddingTop"],
  ["padding-top", "paddingTop"],
  ["paddingRight", "paddingRight"],
  ["padding-right", "paddingRight"],
  ["paddingBottom", "paddingBottom"],
  ["padding-bottom", "paddingBottom"],
  ["paddingLeft", "paddingLeft"],
  ["padding-left", "paddingLeft"],
  ["gap", "gap"],
  ["rowGap", "rowGap"],
  ["row-gap", "rowGap"],
  ["columnGap", "columnGap"],
  ["column-gap", "columnGap"],
  ["alignItems", "alignItems"],
  ["align-items", "alignItems"],
  ["justifyContent", "justifyContent"],
  ["justify-content", "justifyContent"],
  ["gridTemplateColumns", "gridTemplateColumns"],
  ["grid-template-columns", "gridTemplateColumns"],
  ["gridTemplateRows", "gridTemplateRows"],
  ["grid-template-rows", "gridTemplateRows"],
  ["gridAutoFlow", "gridAutoFlow"],
  ["grid-auto-flow", "gridAutoFlow"],
  ["gridAutoColumns", "gridAutoColumns"],
  ["grid-auto-columns", "gridAutoColumns"],
  ["gridAutoRows", "gridAutoRows"],
  ["grid-auto-rows", "gridAutoRows"],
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

type JustifyValue = FrameLayout["justify"];

const justifyValues: ReadonlyMap<string, JustifyValue> = new Map([
  ["start", "start"],
  ["flex-start", "start"],
  ["center", "center"],
  ["end", "end"],
  ["flex-end", "end"],
  ["space-between", "space-between"],
]);

type PackingValue = NonNullable<FrameLayout["wrap"]>["align"];

const packingValues: ReadonlyMap<string, PackingValue> = new Map([
  ["start", "start"],
  ["flex-start", "start"],
  ["center", "center"],
  ["end", "end"],
  ["flex-end", "end"],
  ["stretch", "stretch"],
  ["space-between", "space-between"],
  ["space-around", "space-around"],
  ["space-evenly", "space-evenly"],
]);

const gridAutoFlowValues: ReadonlyMap<string, (typeof GridDefinition.Type)["autoFlow"]> = new Map([
  ["row", "row"],
  ["column", "column"],
  ["dense", "dense"],
  ["row dense", "row dense"],
  ["column dense", "column dense"],
]);

const borderPlacements: ReadonlySet<NonNullable<Border["placement"]>> = new Set([
  "inside",
  "center",
  "outside",
]);

const isGridTracks = Schema.is(GridTracks);

const isGridAutoTracks = Schema.is(GridAutoTracks);

const defaultFreeLayout: FrameLayout = {
  direction: "free",
  gap: 0,
  padding: 0,
  align: "start",
  justify: "start",
};

const pixelPattern = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))px$/i;

const percentPattern = /^(\d+(?:\.\d+)?|\.\d+)%$/;

const signedPercentPattern = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))%$/;

const decimalPattern = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

const isColor = Schema.is(Color);

const isOtherStyles = Schema.is(OtherStyles);

const decodeAxes = Schema.decodeUnknownOption(FontAxes);

const decodeFeatures = Schema.decodeUnknownOption(FontFeatures);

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

function parsePercent(value: StyleValue): number | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const match = percentPattern.exec(value.trim());

  if (match?.[1] === undefined) return undefined;
  const parsed = Number.parseFloat(match[1]);

  return Number.isFinite(parsed) && parsed >= 0 ? normalizeZero(parsed) : undefined;
}

function parseSignedPercent(value: StyleValue): number | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const match = signedPercentPattern.exec(value.trim());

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
  return Predicate.isNumber(value) ? undefined : fontFamilyFor(value);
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

function parsePaintOrderValue(value: StyleValue): TextStrokeOrder | undefined {
  if (Predicate.isNumber(value)) return undefined;
  const trimmed = value.trim().toLowerCase();

  if (trimmed === "normal") return "above";
  const tokens = trimmed.split(/\s+/);

  if (tokens.length === 0 || tokens.length > 3) return undefined;
  const seen = new Set<string>();

  for (const token of tokens) {
    if ((token !== "fill" && token !== "stroke" && token !== "markers") || seen.has(token))
      return undefined;
    seen.add(token);
  }

  const strokeIndex = tokens.indexOf("stroke");
  const fillIndex = tokens.indexOf("fill");

  return strokeIndex !== -1 && (fillIndex === -1 || strokeIndex < fillIndex) ? "below" : "above";
}

function currentTextStroke(layer: Layer): TextStroke {
  return layer.textStroke ?? { width: 0, color: "#000000" };
}

function withTextStrokeOrder(stroke: TextStroke, order: TextStrokeOrder): TextStroke {
  const base = Struct.omit(stroke, ["order"]);

  return order === "above" ? { ...base, order: "above" } : base;
}

function parseTextStrokeShorthand(
  raw: StyleValue,
  fallbackColor: string,
  parseColor: (value: string) => ParsedCssColor | undefined,
):
  | {
      readonly width: number;
      readonly color: string;
      readonly colorToken?: ColorTokenId;
      readonly opacity: number;
    }
  | null
  | undefined {
  if (Predicate.isNumber(raw)) {
    if (!Number.isFinite(raw) || raw < 0) return undefined;

    return raw === 0 ? null : { width: raw, color: fallbackColor, opacity: 1 };
  }

  const trimmed = raw.trim();

  if (trimmed.toLowerCase() === "none" || trimmed === "0" || trimmed === "0px") return null;
  const tokens = splitTopLevel(trimmed, " ");

  if (tokens === undefined || tokens.length === 0 || tokens.length > 2) return undefined;

  let width: number | undefined;
  let color: ParsedCssColor | undefined;

  for (const token of tokens) {
    const px = parsePixel(token);

    if (px !== undefined && width === undefined) {
      if (px < 0) return undefined;
      width = px;
    } else if (color === undefined) {
      color = parseColor(token);

      if (color === undefined) return undefined;
    } else {
      return undefined;
    }
  }

  if (width === undefined) return undefined;

  if (width === 0) return null;

  return {
    width,
    color: color?.color ?? fallbackColor,
    ...(color?.colorToken !== undefined && { colorToken: color.colorToken }),
    opacity: color?.opacity ?? 1,
  };
}

function propertyPatch(
  layer: Layer,
  key: StyleProperty,
  value: StyleValue,
  parseColor: (value: string) => ParsedCssColor | undefined,
  svgGroup = false,
): Patch | undefined {
  const plainGroup = layer.group === true && !svgGroup;

  if (key === "color" || key === "backgroundColor") {
    if ((key === "color") !== (layer.kind === "Text") || plainGroup) return undefined;
    const fill = parsePaint(value);

    if (fill !== undefined) return !isFillEnabled(layer) ? { fill, fillEnabled: true } : { fill };

    if (!Predicate.isString(value)) return undefined;
    const tokenColor = parseColor(value);

    if (tokenColor?.colorToken === undefined) return undefined;

    return {
      fill: tokenColor.color,
      fillToken: tokenColor.colorToken,
      ...(tokenColor.opacity < 1 && { fillOpacity: tokenColor.opacity }),
      ...(!isFillEnabled(layer) && { fillEnabled: true }),
    };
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
    const parsed = splitTransformCss(value);

    if (parsed === undefined) return undefined;

    if (parsed.translate !== undefined && layer.group === true) return undefined;

    const patch: Patch = {
      rotation: parsed.orthogonal.rotation,
      flipX: parsed.orthogonal.flipX,
      flipY: parsed.orthogonal.flipY,
    };

    if (parsed.translate !== undefined) {
      if (!setOtherStyleEntry(layer, patch, "transform", parsed.translate)) return undefined;
    } else if (layer.otherStyles?.["transform"] !== undefined) {
      removeOtherStyleKeys(layer, patch, new Set(["transform"]));
    }

    return patch;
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
    const current = typographyOf(layer);

    if (decoration === "underline" && current.underline?.enabled === false) {
      const nextUnderline = Struct.omit(current.underline, ["enabled"]);
      const base = Struct.omit(current, ["underline"]);

      return {
        typography:
          Object.keys(nextUnderline).length > 0
            ? { ...base, decoration, underline: nextUnderline }
            : { ...base, decoration },
      };
    }

    return { typography: { ...current, decoration } };
  }

  if (key === "textDecorationColor") {
    if (layer.kind !== "Text" || Predicate.isNumber(value)) return undefined;
    const trimmed = value.trim().toLowerCase();

    if (trimmed === "auto" || trimmed === "currentcolor") {
      return updateUnderline(typographyOf(layer), (u) =>
        Struct.omit(u, ["color", "colorToken", "opacity", "colorEnabled"]),
      );
    }

    const parsed = parseColor(value);

    if (parsed === undefined) return undefined;

    return updateUnderline(typographyOf(layer), (u) => {
      const base = Struct.omit(u, ["colorToken", "opacity", "colorEnabled"]);

      return {
        ...base,
        color: parsed.color,
        ...(parsed.colorToken !== undefined && { colorToken: parsed.colorToken }),
        ...(parsed.opacity < 1 && { opacity: parsed.opacity }),
      };
    });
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

  if (key === "textStroke") {
    if (layer.kind !== "Text") return undefined;
    const current = currentTextStroke(layer);
    const parsed = parseTextStrokeShorthand(value, current.color, parseColor);

    if (parsed === undefined) return undefined;

    if (parsed === null) {
      return { textStroke: { ...current, width: 0, enabled: false } };
    }

    const base = Struct.omit(current, ["colorToken", "opacity", "enabled"]);

    return {
      textStroke: {
        ...base,
        width: parsed.width,
        color: parsed.color,
        ...(parsed.colorToken !== undefined && { colorToken: parsed.colorToken }),
        ...(parsed.opacity < 1 && { opacity: parsed.opacity }),
        enabled: true,
      },
    };
  }

  if (key === "textStrokeWidth") {
    if (layer.kind !== "Text") return undefined;
    const px = parsePixel(value);

    if (px === undefined || px < 0) return undefined;
    const current = currentTextStroke(layer);

    return { textStroke: { ...current, width: px, enabled: px > 0 } };
  }

  if (key === "textStrokeColor") {
    if (layer.kind !== "Text" || Predicate.isNumber(value)) return undefined;
    const parsed = parseColor(value);

    if (parsed === undefined) return undefined;
    const current = currentTextStroke(layer);
    const base = Struct.omit(current, ["colorToken", "opacity"]);

    return {
      textStroke: {
        ...base,
        color: parsed.color,
        ...(parsed.colorToken !== undefined && { colorToken: parsed.colorToken }),
        ...(parsed.opacity < 1 && { opacity: parsed.opacity }),
      },
    };
  }

  if (key === "paintOrder") {
    if (layer.kind !== "Text") return undefined;
    const order = parsePaintOrderValue(value);

    if (order === undefined) return undefined;

    return { textStroke: withTextStrokeOrder(currentTextStroke(layer), order) };
  }

  if (key === "width" || key === "height") {
    const pct = parsePercent(value);

    if (pct !== undefined) {
      if (layer.parent === null) return undefined;
      const pinAxis = key === "width" ? "horizontal" : "vertical";

      const clearedPin =
        layer.pins?.[pinAxis] === "scale"
          ? { pins: { ...layer.pins, [pinAxis]: "start" as const } }
          : undefined;

      const sized =
        key === "width"
          ? { widthSizing: relativeSizing(pct, layer.widthSizing) }
          : { heightSizing: relativeSizing(pct, layer.heightSizing) };

      return clearedPin === undefined ? sized : { ...sized, ...clearedPin };
    }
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
    case "right":
    case "bottom":
      return undefined;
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

function parsePxFrom(value: StyleValue, lowest: number): number | undefined {
  if (Predicate.isNumber(value))
    return Number.isFinite(value) && value >= lowest ? normalizeZero(value) : undefined;
  const trimmed = value.trim();

  if (/^[+-]?0(?:\.0+)?$/.test(trimmed)) return 0;
  const px = parsePixel(trimmed);

  return px !== undefined && px >= lowest ? px : undefined;
}

const parseNonNegativePx = (value: StyleValue) => parsePxFrom(value, 0);

function parsePxList(
  value: StyleValue,
  max: number,
  lowest: number = 0,
): readonly number[] | undefined {
  if (Predicate.isNumber(value)) {
    const px = parsePxFrom(value, lowest);

    return px === undefined ? undefined : [px];
  }

  const parts = value.trim().split(/\s+/);

  if (parts.length === 0 || parts.length > max) return undefined;
  const parsed: number[] = [];

  for (const part of parts) {
    const px = parsePxFrom(part, lowest);

    if (px === undefined) return undefined;
    parsed.push(px);
  }

  return parsed;
}

function parseBorderEdgeShorthand(
  raw: StyleValue,
  parseColor: (value: string) => ParsedCssColor | undefined,
): BorderEdge | null | undefined {
  if (Predicate.isNumber(raw)) return undefined;
  const parsed = parseOutlineShorthand(raw, parseColor);

  if (parsed === undefined || parsed === null) return parsed;

  return {
    width: parsed.width,
    color: parsed.color,
    ...(parsed.colorToken !== undefined && { colorToken: parsed.colorToken }),
    ...(parsed.opacity !== undefined && { opacity: parsed.opacity }),
    ...(parsed.style !== undefined && { style: parsed.style }),
  };
}

const borderSideOf = {
  borderTop: "top",
  borderRight: "right",
  borderBottom: "bottom",
  borderLeft: "left",
} as const;

type BorderSide = "top" | "right" | "bottom" | "left";

type ExpandedBorderSides = {
  readonly top: BorderEdge;
  readonly right: BorderEdge;
  readonly bottom: BorderEdge;
  readonly left: BorderEdge;
  readonly placement?: Border["placement"];
};

function hiddenSide(edge: BorderEdge): BorderEdge {
  return edge.width > 0
    ? { ...edge, visible: false }
    : { ...Struct.omit(edge, ["visible"]), width: 0 };
}

/** All four sides. With `asShown`, the sides of a border that is off are hidden one by one. */
function expandBorderSides(current: Border, asShown: boolean): ExpandedBorderSides {
  const top: BorderEdge = Struct.pick(current, [
    "width",
    "color",
    "colorToken",
    "opacity",
    "style",
    "visible",
  ]);

  const uniform = Struct.omit(top, ["visible"]);
  const hide = asShown && current.enabled === false;
  const side = (edge: BorderEdge) => (hide ? hiddenSide(edge) : edge);

  return {
    top: side(top),
    right: side(current.sides?.right ?? uniform),
    bottom: side(current.sides?.bottom ?? uniform),
    left: side(current.sides?.left ?? uniform),
    ...(current.placement !== undefined && { placement: current.placement }),
  };
}

function updateBorderSide(current: Border, side: BorderSide, parsed: BorderEdge | null): Border {
  // Setting one side turns the border on, which must not bring back the other sides.
  const expanded = expandBorderSides(current, parsed !== null);
  const edges = { ...expanded, [side]: parsed ?? hiddenSide(expanded[side]) };

  return {
    ...edges.top,
    enabled: parsed === null ? (current.enabled ?? true) : true,
    ...(expanded.placement !== undefined && { placement: expanded.placement }),
    sides: { right: edges.right, bottom: edges.bottom, left: edges.left },
  };
}

function applyBorderProperty(
  current: Border,
  prop: BorderProperty,
  raw: StyleValue,
  parseColor: (value: string) => ParsedCssColor | undefined,
): Border | undefined {
  if (prop === "border") {
    const parsed = parseBorderEdgeShorthand(raw, parseColor);

    if (parsed === undefined) return undefined;

    if (parsed === null) return { ...current, enabled: false };

    return {
      ...Struct.pick(current, ["placement"]),
      ...parsed,
      enabled: true,
    };
  }

  if (prop === "borderWidth") {
    const px = parseNonNegativePx(raw);

    if (px === undefined) return undefined;

    return { ...Struct.omit(current, ["sides", "visible"]), width: px, enabled: px > 0 };
  }

  if (prop === "borderStyle") {
    if (Predicate.isNumber(raw)) return undefined;
    const lower = raw.trim().toLowerCase();

    if (lower === "none") return { ...current, enabled: false };
    const style = borderStyles.find((candidate) => candidate === lower);

    if (style === undefined) return undefined;

    return style === "solid"
      ? Struct.omit({ ...current, enabled: true }, ["style"])
      : { ...current, style, enabled: true };
  }

  if (prop === "borderColor") {
    if (Predicate.isNumber(raw)) return undefined;
    const parsed = parseColor(raw);

    if (parsed === undefined) return undefined;

    return {
      ...Struct.omit(current, ["colorToken", "opacity"]),
      color: parsed.color,
      ...(parsed.colorToken !== undefined && { colorToken: parsed.colorToken }),
      ...(parsed.opacity < 1 && { opacity: parsed.opacity }),
    };
  }

  if (prop === "borderPlacement") {
    if (Predicate.isNumber(raw)) return undefined;
    const lower = raw.trim().toLowerCase();
    const placement = [...borderPlacements].find((candidate) => candidate === lower);

    return placement === undefined ? undefined : { ...current, placement };
  }

  const parsed = parseBorderEdgeShorthand(raw, parseColor);

  if (parsed === undefined) return undefined;

  return updateBorderSide(current, borderSideOf[prop], parsed);
}

function setFramePadding(
  layout: FrameLayout,
  top: number,
  right: number,
  bottom: number,
  left: number,
): FrameLayout {
  const uniform = top === right && top === bottom && top === left;

  if (layout.direction === "grid") {
    const base = Struct.omit(layout, ["paddingSides"]);

    return uniform
      ? { ...base, padding: top }
      : { ...base, padding: top, paddingSides: { right, bottom, left } };
  }

  if (layout.direction === "row") {
    const base = Struct.omit(layout, ["paddingSides"]);

    return uniform
      ? { ...base, padding: top }
      : { ...base, padding: top, paddingSides: { right, bottom, left } };
  }

  const base = Struct.omit(layout, ["paddingSides"]);

  return uniform
    ? { ...base, padding: top }
    : { ...base, padding: top, paddingSides: { right, bottom, left } };
}

function applyLayoutUpdates(
  layer: Layer,
  updates: ReadonlyMap<LayoutProperty, { readonly property: string; readonly value: StyleValue }>,
): Effect.Effect<FrameLayout, InvalidStyle> {
  if (layer.kind !== "Frame" || layer.group === true) {
    const first = updates.values().next().value;

    return Effect.fail(new InvalidStyle({ property: first?.property ?? "layout" }));
  }

  let layout: FrameLayout = layer.layout ?? defaultFreeLayout;
  const hasExplicitLayout = layer.layout !== undefined;

  const displayEntry = updates.get("display");
  const directionEntry = updates.get("flexDirection");

  if (displayEntry !== undefined) {
    if (Predicate.isNumber(displayEntry.value))
      return Effect.fail(new InvalidStyle({ property: displayEntry.property }));
    const mode = displayEntry.value.trim().toLowerCase();

    if (mode === "grid") {
      layout = setLayoutDirection(layout, "grid");
    } else if (mode === "flex") {
      if (layout.direction === "free" || layout.direction === "grid") {
        layout = setLayoutDirection(layout, "row");
      }
    } else if (mode === "block") {
      layout = setLayoutDirection(layout, "free");
    } else {
      return Effect.fail(new InvalidStyle({ property: displayEntry.property }));
    }
  }

  if (directionEntry !== undefined) {
    if (Predicate.isNumber(directionEntry.value))
      return Effect.fail(new InvalidStyle({ property: directionEntry.property }));
    const dir = directionEntry.value.trim().toLowerCase();

    if (dir !== "row" && dir !== "column")
      return Effect.fail(new InvalidStyle({ property: directionEntry.property }));
    layout = setLayoutDirection(layout, dir);
  }

  const wrapEntry = updates.get("flexWrap");

  if (wrapEntry !== undefined) {
    if (
      Predicate.isNumber(wrapEntry.value) ||
      (layout.direction !== "row" && layout.direction !== "column")
    )
      return Effect.fail(new InvalidStyle({ property: wrapEntry.property }));
    const mode = wrapEntry.value.trim().toLowerCase();

    if (mode !== "wrap" && mode !== "nowrap")
      return Effect.fail(new InvalidStyle({ property: wrapEntry.property }));

    layout = {
      ...layout,
      wrap: {
        enabled: mode === "wrap",
        gap: layout.wrap?.gap ?? Math.max(0, layout.gap),
        align: layout.wrap?.align ?? "start",
      },
    };
  }

  const gridCols = updates.get("gridTemplateColumns");
  const gridRows = updates.get("gridTemplateRows");
  const gridFlow = updates.get("gridAutoFlow");
  const gridAutoCols = updates.get("gridAutoColumns");
  const gridAutoRows = updates.get("gridAutoRows");

  if (
    gridCols !== undefined ||
    gridRows !== undefined ||
    gridFlow !== undefined ||
    gridAutoCols !== undefined ||
    gridAutoRows !== undefined
  ) {
    if (layout.direction !== "grid") {
      const bad = gridCols ?? gridRows ?? gridFlow ?? gridAutoCols ?? gridAutoRows;

      return Effect.fail(new InvalidStyle({ property: bad?.property ?? "grid" }));
    }

    let grid = layout.grid;

    if (gridCols !== undefined) {
      const normalized = Predicate.isString(gridCols.value)
        ? gridCols.value.trim().replace(/\s+/g, " ")
        : "";

      if (!isGridTracks(normalized))
        return Effect.fail(new InvalidStyle({ property: gridCols.property }));
      grid = { ...grid, columns: normalized };
    }

    if (gridRows !== undefined) {
      const normalized = Predicate.isString(gridRows.value)
        ? gridRows.value.trim().replace(/\s+/g, " ")
        : "";

      if (!isGridTracks(normalized))
        return Effect.fail(new InvalidStyle({ property: gridRows.property }));
      grid = { ...grid, rows: normalized };
    }

    if (gridFlow !== undefined) {
      const flow = Predicate.isString(gridFlow.value)
        ? gridAutoFlowValues.get(gridFlow.value.trim().toLowerCase().replace(/\s+/g, " "))
        : undefined;

      if (flow === undefined) return Effect.fail(new InvalidStyle({ property: gridFlow.property }));
      grid = { ...grid, autoFlow: flow };
    }

    if (gridAutoCols !== undefined) {
      const normalized = Predicate.isString(gridAutoCols.value)
        ? gridAutoCols.value.trim().replace(/\s+/g, " ")
        : "";

      if (!isGridAutoTracks(normalized))
        return Effect.fail(new InvalidStyle({ property: gridAutoCols.property }));
      grid = { ...grid, autoColumns: normalized };
    }

    if (gridAutoRows !== undefined) {
      const normalized = Predicate.isString(gridAutoRows.value)
        ? gridAutoRows.value.trim().replace(/\s+/g, " ")
        : "";

      if (!isGridAutoTracks(normalized))
        return Effect.fail(new InvalidStyle({ property: gridAutoRows.property }));
      grid = { ...grid, autoRows: normalized };
    }

    layout = { ...layout, grid };
  }

  let padTop = layout.padding;
  let padRight = layout.paddingSides?.right ?? layout.padding;
  let padBottom = layout.paddingSides?.bottom ?? layout.padding;
  let padLeft = layout.paddingSides?.left ?? layout.padding;
  let padTouched = false;

  const paddingEntry = updates.get("padding");

  if (paddingEntry !== undefined) {
    const parts = parsePxList(paddingEntry.value, 4);

    if (parts === undefined)
      return Effect.fail(new InvalidStyle({ property: paddingEntry.property }));
    const [p0, p1, p2, p3] = parts;

    if (p0 === undefined) return Effect.fail(new InvalidStyle({ property: paddingEntry.property }));
    padTop = p0;
    padRight = p1 ?? p0;
    padBottom = p2 ?? p0;
    padLeft = p3 ?? p1 ?? p0;
    padTouched = true;
  }

  const paddingBlockEntry = updates.get("paddingBlock");

  if (paddingBlockEntry !== undefined) {
    const parts = parsePxList(paddingBlockEntry.value, 2);

    if (parts === undefined || parts[0] === undefined)
      return Effect.fail(new InvalidStyle({ property: paddingBlockEntry.property }));
    padTop = parts[0];
    padBottom = parts[1] ?? parts[0];
    padTouched = true;
  }

  const paddingInlineEntry = updates.get("paddingInline");

  if (paddingInlineEntry !== undefined) {
    const parts = parsePxList(paddingInlineEntry.value, 2);

    if (parts === undefined || parts[0] === undefined)
      return Effect.fail(new InvalidStyle({ property: paddingInlineEntry.property }));
    padLeft = parts[0];
    padRight = parts[1] ?? parts[0];
    padTouched = true;
  }

  for (const [key, assign] of [
    ["paddingTop", (px: number) => (padTop = px)],
    ["paddingRight", (px: number) => (padRight = px)],
    ["paddingBottom", (px: number) => (padBottom = px)],
    ["paddingLeft", (px: number) => (padLeft = px)],
  ] as const) {
    const entry = updates.get(key);

    if (entry === undefined) continue;
    const px = parseNonNegativePx(entry.value);

    if (px === undefined) return Effect.fail(new InvalidStyle({ property: entry.property }));
    assign(px);
    padTouched = true;
  }

  if (padTouched) layout = setFramePadding(layout, padTop, padRight, padBottom, padLeft);

  // A stack may overlap. A grid cannot, in CSS or on the canvas.
  const lowest = layout.direction === "grid" ? 0 : lowestGap;
  const gapEntry = updates.get("gap");

  if (gapEntry !== undefined) {
    const parts = parsePxList(gapEntry.value, 2, lowest);

    if (parts === undefined || parts[0] === undefined)
      return Effect.fail(new InvalidStyle({ property: gapEntry.property }));
    const rowGapVal = parts[0];
    const colGapVal = parts[1] ?? parts[0];

    if (layout.direction === "grid") {
      layout = { ...layout, gap: colGapVal, grid: { ...layout.grid, rowGap: rowGapVal } };
    } else if (layout.direction === "row") {
      layout =
        parts.length === 2 || layout.wrap !== undefined
          ? {
              ...layout,
              gap: colGapVal,
              wrap: {
                enabled: layout.wrap?.enabled ?? parts.length === 2,
                gap: rowGapVal,
                align: layout.wrap?.align ?? "start",
              },
            }
          : { ...layout, gap: colGapVal };
    } else if (layout.direction === "column") {
      layout =
        parts.length === 2 || layout.wrap !== undefined
          ? {
              ...layout,
              gap: rowGapVal,
              wrap: {
                enabled: layout.wrap?.enabled ?? parts.length === 2,
                gap: colGapVal,
                align: layout.wrap?.align ?? "start",
              },
            }
          : { ...layout, gap: rowGapVal };
    } else {
      layout = { ...layout, gap: rowGapVal };
    }
  }

  const rowGapEntry = updates.get("rowGap");

  if (rowGapEntry !== undefined) {
    const px = parsePxFrom(rowGapEntry.value, lowest);

    if (px === undefined) return Effect.fail(new InvalidStyle({ property: rowGapEntry.property }));

    if (layout.direction === "grid") {
      layout = { ...layout, grid: { ...layout.grid, rowGap: px } };
    } else if (layout.direction === "column") {
      layout = { ...layout, gap: px };
    } else if (layout.direction === "row") {
      layout = {
        ...layout,
        wrap: {
          enabled: layout.wrap?.enabled ?? true,
          gap: px,
          align: layout.wrap?.align ?? "start",
        },
      };
    } else {
      return Effect.fail(new InvalidStyle({ property: rowGapEntry.property }));
    }
  }

  const colGapEntry = updates.get("columnGap");

  if (colGapEntry !== undefined) {
    const px = parsePxFrom(colGapEntry.value, lowest);

    if (px === undefined) return Effect.fail(new InvalidStyle({ property: colGapEntry.property }));

    if (layout.direction === "grid" || layout.direction === "row") {
      layout = { ...layout, gap: px };
    } else if (layout.direction === "column") {
      layout = {
        ...layout,
        wrap: {
          enabled: layout.wrap?.enabled ?? true,
          gap: px,
          align: layout.wrap?.align ?? "start",
        },
      };
    } else {
      return Effect.fail(new InvalidStyle({ property: colGapEntry.property }));
    }
  }

  const alignItemsEntry = updates.get("alignItems");

  if (alignItemsEntry !== undefined) {
    if (
      (!hasExplicitLayout && displayEntry === undefined && directionEntry === undefined) ||
      Predicate.isNumber(alignItemsEntry.value)
    )
      return Effect.fail(new InvalidStyle({ property: alignItemsEntry.property }));

    const align = alignItemsValues.get(
      alignItemsEntry.value.trim().toLowerCase().replace(/\s+/g, " "),
    );

    if (align === undefined)
      return Effect.fail(new InvalidStyle({ property: alignItemsEntry.property }));
    const next = setLayoutAlign(layout, align);

    if (next === undefined)
      return Effect.fail(new InvalidStyle({ property: alignItemsEntry.property }));
    layout = next;
  }

  const justifyEntry = updates.get("justifyContent");

  if (justifyEntry !== undefined) {
    if (Predicate.isNumber(justifyEntry.value) || layout.direction === "free")
      return Effect.fail(new InvalidStyle({ property: justifyEntry.property }));
    const lower = justifyEntry.value.trim().toLowerCase();

    if (layout.direction === "grid") {
      const pack = packingValues.get(lower);

      if (pack === undefined)
        return Effect.fail(new InvalidStyle({ property: justifyEntry.property }));
      layout = { ...layout, grid: { ...layout.grid, packColumns: pack } };
    } else {
      const justify = justifyValues.get(lower);

      if (justify === undefined)
        return Effect.fail(new InvalidStyle({ property: justifyEntry.property }));
      layout = { ...layout, justify };
    }
  }

  const alignContentEntry = updates.get("alignContent");

  if (alignContentEntry !== undefined) {
    if (Predicate.isNumber(alignContentEntry.value))
      return Effect.fail(new InvalidStyle({ property: alignContentEntry.property }));
    const pack = packingValues.get(alignContentEntry.value.trim().toLowerCase());

    if (pack === undefined)
      return Effect.fail(new InvalidStyle({ property: alignContentEntry.property }));

    if (layout.direction === "grid") {
      layout = { ...layout, grid: { ...layout.grid, packRows: pack } };
    } else if (layout.direction === "row" || layout.direction === "column") {
      layout = {
        ...layout,
        wrap: {
          enabled: layout.wrap?.enabled ?? true,
          gap: layout.wrap?.gap ?? Math.max(0, layout.gap),
          align: pack,
        },
      };
    } else {
      return Effect.fail(new InvalidStyle({ property: alignContentEntry.property }));
    }
  }

  return Effect.succeed(layout);
}

type InsetKey = "left" | "right" | "top" | "bottom";

type ScaleInsetEntry = { readonly property: string; readonly value: number };

type ScaleInsets = Partial<Record<InsetKey, ScaleInsetEntry>>;

const defaultPins = { horizontal: "start", vertical: "start" } as const;

function applyScaleInsetAxis(
  layer: Layer,
  parent: Layer | undefined,
  axis: PinAxis,
  startEntry: ScaleInsetEntry | undefined,
  endEntry: ScaleInsetEntry | undefined,
  seen: ReadonlySet<StyleProperty>,
  patch: Patch,
): string | undefined {
  if (startEntry === undefined && endEntry === undefined) return undefined;
  const firstProp = (startEntry ?? endEntry)?.property ?? "left";

  if (layer.parent === null || parent === undefined) return firstProp;
  const lengthKey = axisFields[axis].length;

  if (seen.has(lengthKey)) return firstProp;
  const inner = parentContentBox(parent, false)[lengthKey];

  if (inner <= 0) return firstProp;
  const currentPin = (patch.pins ?? layer.pins)?.[axis];
  const both = startEntry !== undefined && endEntry !== undefined;

  if (!both && currentPin !== "scale") return firstProp;
  const { origin, sizing } = axisFields[axis];
  const kept = stretchShares(layer, axis, inner);

  // A pixel start in the same update replaces the old one. Its share depends on the parent, which
  // the same call can still resize, so the edit itself turns it into one.
  const start = startEntry?.value ?? kept?.start;
  const end = endEntry?.value ?? kept?.end;
  const at = patch[origin];

  if (start === undefined || end === undefined) return firstProp;

  if ((startEntry === undefined && at !== undefined ? (at / inner) * 100 : start) + end >= 100)
    return firstProp;
  const currentSizing = patch[sizing] ?? layer[sizing];

  Object.assign(patch, {
    pins: withShares({ ...(patch.pins ?? layer.pins ?? defaultPins), [axis]: "scale" }, axis, {
      start,
      end,
    }),
  });

  if (currentSizing !== undefined && currentSizing.mode !== "fixed") {
    Object.assign(patch, { [sizing]: fixedSizing(currentSizing) });
  }

  return undefined;
}

function withBlendMode(paint: FillPaint, mode: BlendMode): FillPaint {
  const base = Struct.omit(paint, ["fillBlendMode"]);

  return mode === "normal" ? base : { ...base, fillBlendMode: mode };
}

/**
 * Translate an `update_styles` payload into a layer patch.
 *
 * The whole update fails if any property is invalid or two names address the same field.
 *
 * @param parseColor - Reads outline colors. Other paints accept only document color syntax.
 * @param parent - Immediate parent layer, needed to check percentage insets.
 */
export function stylePatch(
  layer: Layer,
  styles: Readonly<Record<string, StyleValue>>,
  parseColor: (value: string) => ParsedCssColor | undefined,
  parent?: Layer,
  svgGroup = false,
): Effect.Effect<Patch, InvalidStyle> {
  const plainGroup = layer.group === true && !svgGroup;
  const seen = new Set<StyleProperty>();
  const corners = new Set<Corner | "all">();
  const filterTargetsSeen = new Set<FilterTarget>();
  const borderPropsSeen = new Set<BorderProperty>();
  const outlinePropsSeen = new Set<OutlineProperty>();

  const layoutUpdates = new Map<
    LayoutProperty,
    { readonly property: string; readonly value: StyleValue }
  >();

  const otherPropsSeen = new Set<string>();
  const sizeLimitsSeen = new Map<SizeLimitProperty, string>();
  const shadowUpdate: ParsedShadows = {};
  const scaleInsets: ScaleInsets = {};
  let backgroundImage: { readonly property: string; readonly value: string } | undefined;
  let backgroundBlendMode: { readonly property: string; readonly value: string } | undefined;
  const patch: Patch = {};

  const lengths = layerLengthContext(layer);
  let leadingTranslate: string | undefined;

  for (const [property, given] of Object.entries(styles)) {
    const raw = settledPlacement(property, given, lengths);

    if (backgroundImageNames.has(property)) {
      if (plainGroup || backgroundImage !== undefined || Predicate.isNumber(raw))
        return Effect.fail(new InvalidStyle({ property }));
      backgroundImage = { property, value: raw };
      continue;
    }

    if (backgroundBlendModeNames.has(property)) {
      if (plainGroup || backgroundBlendMode !== undefined || Predicate.isNumber(raw))
        return Effect.fail(new InvalidStyle({ property }));
      backgroundBlendMode = { property, value: raw };
      continue;
    }

    const borderProp = borderProperties.get(property);

    if (borderProp !== undefined) {
      const isSide = Object.hasOwn(borderSideOf, borderProp);

      if (
        plainGroup ||
        layer.kind === "Text" ||
        borderPropsSeen.has(borderProp) ||
        (isSide && layer.kind === "Path") ||
        (borderProp === "border" && borderPropsSeen.size > 0)
      )
        return Effect.fail(new InvalidStyle({ property }));
      const current = patch.border ?? strokeOf(layer);
      const next = applyBorderProperty(current, borderProp, raw, parseColor);

      if (next === undefined) return Effect.fail(new InvalidStyle({ property }));
      Object.assign(patch, { border: next });
      borderPropsSeen.add(borderProp);
      continue;
    }

    const layoutProp =
      layer.kind === "Frame" && (property === "alignContent" || property === "align-content")
        ? "alignContent"
        : layoutProperties.get(property);

    if (layoutProp !== undefined) {
      if (layoutUpdates.has(layoutProp)) return Effect.fail(new InvalidStyle({ property }));
      layoutUpdates.set(layoutProp, { property, value: raw });
      continue;
    }

    const outlineProp = outlineProperties.get(property);

    if (outlineProp !== undefined) {
      if (plainGroup || outlinePropsSeen.has(outlineProp))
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
          outline: {
            ...Struct.omit(current, ["colorToken"]),
            color: parsed.color,
            ...(parsed.colorToken !== undefined && { colorToken: parsed.colorToken }),
            opacity: parsed.opacity,
          },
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
        plainGroup ||
        shadowUpdate.boxShadow !== undefined ||
        (layer.kind === "Path" && parsed.length > 0)
      )
        return Effect.fail(new InvalidStyle({ property }));
      shadowUpdate.boxShadow = parsed;
      continue;
    }

    const filterInput = filterProperties.get(property);

    if (filterInput !== undefined) {
      if (plainGroup || filterTargetsSeen.has(filterInput.target))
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
        plainGroup ||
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

    const sizeLimit = sizeLimitProperties.get(property);

    if (sizeLimit !== undefined) {
      if (layer.group === true || sizeLimitsSeen.has(sizeLimit))
        return Effect.fail(new InvalidStyle({ property }));
      const isWidth = sizeLimit === "min-width" || sizeLimit === "max-width";
      const isMin = sizeLimit === "min-width" || sizeLimit === "min-height";
      const sizingField = isWidth ? "widthSizing" : "heightSizing";
      const bound = isMin ? "min" : "max";
      const currentSizing = patch[sizingField] ?? layer[sizingField];
      const lower = Predicate.isString(raw) ? raw.trim().toLowerCase() : "";

      if (
        (Predicate.isString(raw) && raw.trim() === "") ||
        (!isMin && lower === "none") ||
        (isMin && lower === "auto")
      ) {
        if (currentSizing?.[bound] != null) {
          Object.assign(patch, { [sizingField]: sizingLimits(currentSizing, { [bound]: null }) });
        }

        removeOtherStyleKeys(layer, patch, new Set([sizeLimit]));
        sizeLimitsSeen.set(sizeLimit, property);
        continue;
      }

      const px = parsePixel(raw);

      if (px !== undefined && px > 0) {
        Object.assign(patch, { [sizingField]: sizingLimits(currentSizing, { [bound]: px }) });
        removeOtherStyleKeys(layer, patch, new Set([sizeLimit]));
        sizeLimitsSeen.set(sizeLimit, property);
        continue;
      }

      const normalizedRaw =
        Predicate.isNumber(raw) && Number.isFinite(raw) && raw === 0 ? "0px" : raw;

      const parsed = parseOtherStyleDeclaration(sizeLimit, normalizedRaw);

      if (parsed === undefined || !setOtherStyleEntry(layer, patch, parsed.property, parsed.value))
        return Effect.fail(new InvalidStyle({ property }));

      if (currentSizing?.[bound] != null) {
        Object.assign(patch, { [sizingField]: sizingLimits(currentSizing, { [bound]: null }) });
      }

      sizeLimitsSeen.set(sizeLimit, property);
      continue;
    }

    const key = styleProperties.get(property);

    if (key === undefined) {
      if (layer.group === true) return Effect.fail(new InvalidStyle({ property }));
      const normalized = normalizeOtherStyleProperty(property);

      if (normalized === undefined || otherPropsSeen.has(normalized))
        return Effect.fail(new InvalidStyle({ property }));

      const shorthandLonghands = otherStyleShorthands.get(normalized);

      if (shorthandLonghands !== undefined) {
        if (shorthandLonghands.some((longhand) => otherPropsSeen.has(longhand)))
          return Effect.fail(new InvalidStyle({ property }));

        if (Predicate.isString(raw) && raw.trim() === "") {
          if (!removeOtherStyleKeys(layer, patch, new Set(shorthandLonghands)))
            return Effect.fail(new InvalidStyle({ property }));
          otherPropsSeen.add(normalized);
          continue;
        }

        const expanded = expandOtherStyleShorthand(property, raw, { omitZeroMargins: false });

        if (expanded === undefined) return Effect.fail(new InvalidStyle({ property }));
        const nextEntries = new Map(Object.entries(patch.otherStyles ?? layer.otherStyles ?? {}));
        const cleared = new Set<string>();

        for (const [longhand, val] of expanded) {
          if (marginProperties.has(longhand) && isZeroCssLength(val)) {
            nextEntries.delete(longhand);
            cleared.add(longhand);
          } else {
            nextEntries.set(longhand, val);
            cleared.add(longhand);
          }
        }

        const next = Object.fromEntries(nextEntries);

        if (!isOtherStyles(next)) return Effect.fail(new InvalidStyle({ property }));
        const currentDisabled = patch.otherStylesDisabled ?? layer.otherStylesDisabled;

        const remainingDisabled = normalizeOtherStylesDisabled(
          next,
          currentDisabled?.filter((entry) => !cleared.has(entry)),
        );

        Object.assign(patch, {
          otherStyles: next,
          ...(currentDisabled !== undefined && {
            otherStylesDisabled: remainingDisabled ?? [],
          }),
        });
        otherPropsSeen.add(normalized);
        continue;
      }

      const layout = textLayoutPatch({ ...layer, ...patch }, normalized, raw);

      if (layout !== undefined) {
        Object.assign(patch, layout);
        otherPropsSeen.add(normalized);
        continue;
      }

      if (Predicate.isString(raw) && raw.trim() === "") {
        if (!removeOtherStyleKeys(layer, patch, new Set([normalized])))
          return Effect.fail(new InvalidStyle({ property }));
        otherPropsSeen.add(normalized);
        continue;
      }

      const normalizedValue =
        Predicate.isNumber(raw) && Number.isFinite(raw) && numericPxOtherProperties.has(normalized)
          ? String(Object.is(raw, -0) ? 0 : raw) + "px"
          : raw;

      const parsed = parseOtherStyleDeclaration(property, normalizedValue);

      if (parsed === undefined) return Effect.fail(new InvalidStyle({ property }));

      if (!setOtherStyleEntry(layer, patch, parsed.property, parsed.value))
        return Effect.fail(new InvalidStyle({ property }));

      Object.assign(patch, defaultLineBreaks(layer, normalized));
      otherPropsSeen.add(parsed.property);
      continue;
    }

    if (seen.has(key)) return Effect.fail(new InvalidStyle({ property }));

    if (key === "left" || key === "right" || key === "top" || key === "bottom") {
      const pct = parseSignedPercent(raw);

      if (pct !== undefined) {
        scaleInsets[key] = { property, value: pct };
        seen.add(key);
        continue;
      }
    }

    if (key === "transform" && Predicate.isString(raw))
      leadingTranslate = splitTransformCss(raw)?.before;

    const change = propertyPatch({ ...layer, ...patch }, key, raw, parseColor, svgGroup);

    if (change === undefined) return Effect.fail(new InvalidStyle({ property }));
    Object.assign(patch, change);
    seen.add(key);
  }

  if (leadingTranslate !== undefined) {
    const own = otherPropsSeen.has("translate") ? patch.otherStyles?.["translate"] : undefined;
    const sum = own === undefined ? leadingTranslate : addTranslateCss(own, leadingTranslate);

    if (
      layer.group === true ||
      sum === undefined ||
      !setOtherStyleEntry(layer, patch, "translate", sum)
    )
      return Effect.fail(new InvalidStyle({ property: "transform" }));
  }

  if (layer.parent === null || (parent !== undefined && flowAxis(parent, layer) === undefined)) {
    // `left` and `top` place the box before its margins and translations. The layer keeps the result.
    const before = placementShift(layer, parent);
    const after = placementShift({ ...layer, ...patch }, parent);

    if (seen.has("left") && patch.x !== undefined) Object.assign(patch, { x: patch.x + after.x });
    else if (after.x !== before.x) Object.assign(patch, { x: layer.x + after.x - before.x });

    if (seen.has("top") && patch.y !== undefined) Object.assign(patch, { y: patch.y + after.y });
    else if (after.y !== before.y) Object.assign(patch, { y: layer.y + after.y - before.y });
  }

  const badHorizontal = applyScaleInsetAxis(
    layer,
    parent,
    "horizontal",
    scaleInsets.left,
    scaleInsets.right,
    seen,
    patch,
  );

  if (badHorizontal !== undefined)
    return Effect.fail(new InvalidStyle({ property: badHorizontal }));

  const badVertical = applyScaleInsetAxis(
    layer,
    parent,
    "vertical",
    scaleInsets.top,
    scaleInsets.bottom,
    seen,
    patch,
  );

  if (badVertical !== undefined) return Effect.fail(new InvalidStyle({ property: badVertical }));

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
        !isFillEnabled(layer) ? { fill: parsed, fillEnabled: true } : { fill: parsed },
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
            : {
                fill: solid.color,
                ...(solid.colorToken !== undefined && { fillToken: solid.colorToken }),
                fillEnabled: true,
                fillOpacity: solid.opacity,
              };

        const mode = parsedBlendModes?.[index % parsedBlendModes.length] ?? "normal";
        paints.push(withBlendMode(basePaint, mode));
      }

      const [first, ...below] = paints;

      if (first === undefined)
        return Effect.fail(new InvalidStyle({ property: backgroundImage.property }));

      Object.assign(patch, {
        fill: first.fill,
        ...(first.fillToken !== undefined && { fillToken: first.fillToken }),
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

  for (const [sizingField, minKey, maxKey] of [
    ["widthSizing", "min-width", "max-width"],
    ["heightSizing", "min-height", "max-height"],
  ] as const) {
    const resolved = patch[sizingField] ?? layer[sizingField];

    if (resolved?.min != null && resolved.max != null && resolved.min > resolved.max) {
      const badProp = sizeLimitsSeen.get(minKey) ?? sizeLimitsSeen.get(maxKey) ?? minKey;

      return Effect.fail(new InvalidStyle({ property: badProp }));
    }
  }

  if (
    seen.size === 0 &&
    corners.size === 0 &&
    backgroundImage === undefined &&
    backgroundBlendMode === undefined &&
    shadowUpdate.boxShadow === undefined &&
    filterTargetsSeen.size === 0 &&
    borderPropsSeen.size === 0 &&
    outlinePropsSeen.size === 0 &&
    layoutUpdates.size === 0 &&
    sizeLimitsSeen.size === 0 &&
    otherPropsSeen.size === 0
  )
    return Effect.fail(new InvalidStyle({ property: "styles" }));

  if (layoutUpdates.size > 0) {
    return Effect.map(applyLayoutUpdates(layer, layoutUpdates), (resolvedLayout) => ({
      ...patch,
      layout: resolvedLayout,
    }));
  }

  return Effect.succeed(patch);
}
