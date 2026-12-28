import { Predicate } from "effect";
import {
  automaticLineHeight,
  cssGap,
  numberProperties,
  numberValue,
  overlapPadding,
  themeTokenCssPrefix,
  tokenBindingKind,
  typographyOf,
  type Layer,
  type NumberProperty,
  type ReadGap,
  type TokenBindingProperty,
  type Typography,
} from "@draftroom/core";
import { formatPxNumber } from "./code-tailwind.ts";
import { cssFontFamily } from "./typography.ts";

/** A property of a layer that a theme token or a number variable can drive. */
type LinkedProperty = TokenBindingProperty | NumberProperty;

const numberKeys: ReadonlySet<string> = new Set(numberProperties);

const isNumberKey = (property: LinkedProperty): property is NumberProperty =>
  numberKeys.has(property);

/** A pixel length as copied code writes it. */
export function pxString(value: number): string {
  return formatPxNumber(value) + "px";
}

const percent = (value: number) => formatPxNumber(value * 100) + "%";

/** The font names that copied code lists for a layer. */
export function exportFontStack(family: Typography["family"]): string {
  if (family === "Inter Variable") return '"Inter Variable", system-ui';

  return cssFontFamily(family);
}

/** The line height that copied code writes. An automatic one becomes the pixels it takes. */
export function exportLineHeight({ lineHeight }: Typography, fontSize: number): string {
  return lineHeight === "auto" ? pxString(automaticLineHeight(fontSize)) : lineHeight;
}

/** The letter spacing that copied code writes. A share of the font size becomes `em`. */
export function exportLetterSpacing({ letterSpacing }: Typography): string {
  const amount = Number.parseFloat(letterSpacing);

  if (!Number.isFinite(amount)) return "0px";

  return letterSpacing.endsWith("%") ? formatPxNumber(amount / 100) + "em" : pxString(amount);
}

const optionalPx = (value: number | null | undefined) =>
  value == null ? undefined : pxString(value);

/** What copied code writes for one property when nothing drives it. */
function plainValue(layer: Layer, property: LinkedProperty): string | undefined {
  const type = typographyOf(layer);

  switch (property) {
    case "opacity":
      return percent(layer.opacity);
    case "fillOpacity":
      return percent(layer.fillOpacity ?? 1);
    case "minWidth":
      return optionalPx(layer.widthSizing?.min);
    case "maxWidth":
      return optionalPx(layer.widthSizing?.max);
    case "fontFamily":
      return exportFontStack(type.family);
    case "fontWeight":
      return String(type.weight);
    case "fontSize":
      return pxString(layer.fontSize);
    case "lineHeight":
      return exportLineHeight(type, layer.fontSize);
    case "letterSpacing":
      return exportLetterSpacing(type);
    case "width":
    case "height":
    case "radius":
    case "topLeft":
    case "topRight":
    case "bottomRight":
    case "bottomLeft":
    case "padding":
    case "gap":
    case "lineGap":
      return optionalPx(numberValue(layer, property));
  }

  return property satisfies never;
}

/**
 * The CSS variable of the token that drives a property, with the value of the layer for pages
 * without that token. Undefined when no token drives it.
 */
export function layerVariable(layer: Layer, property: LinkedProperty): string | undefined {
  const typed = property === "height" ? undefined : layer.tokenBindings?.[property];
  const number = isNumberKey(property) ? layer.numberBindings?.[property] : undefined;
  const fallback = plainValue(layer, property);

  if (fallback === undefined) return undefined;

  if (typed !== undefined && property !== "height")
    return (
      "var(--" +
      themeTokenCssPrefix[tokenBindingKind[property]] +
      "-" +
      typed +
      ", " +
      fallback +
      ")"
    );

  return number === undefined ? undefined : "var(--number-" + number + ", " + fallback + ")";
}

/** The gaps of a stack for copied code whose children do not show them: along a line, then between. */
export function writtenGap(stack: Layer): string {
  const { gap = 0, wrap } = stack.layout ?? {};
  const along = layerVariable(stack, "gap") ?? pxString(gap);

  return wrap?.enabled === true
    ? along + "; " + (layerVariable(stack, "lineGap") ?? pxString(wrap.gap))
    : along;
}

/** The variables that drive the gaps of a stack, for the margins that draw a gap below zero. */
export function gapVariable(stack: Layer | undefined): ReadGap | undefined {
  return stack === undefined ? undefined : (property) => layerVariable(stack, property);
}

/** The padding of a frame with its variables, or undefined when none of them drives it. */
export function linkedPadding(layer: Layer): string | undefined {
  const shared = layerVariable(layer, "padding");
  const room = overlapPadding(layer, gapVariable(layer), shared);

  return room === undefined
    ? shared
    : [room.top, room.right, room.bottom, room.left]
        .map((side) => (Predicate.isNumber(side) ? pxString(side) : side))
        .join(" ");
}

/**
 * The CSS `gap` of a frame with its variables, or undefined when none drives it. The margins of the
 * children carry a gap below zero, so it counts as none here.
 */
export function linkedGap(layer: Layer): string | undefined {
  const { layout } = layer;

  if (
    layout === undefined ||
    (layerVariable(layer, "gap") === undefined && layerVariable(layer, "lineGap") === undefined)
  )
    return undefined;

  const drawn = (property: "gap" | "lineGap", value: number) =>
    (value < 0 ? undefined : layerVariable(layer, property)) ?? pxString(cssGap(value));

  const gap = drawn("gap", layout.gap);

  const lines =
    layout.direction === "grid"
      ? layout.grid.rowGap
      : layout.wrap?.enabled === true
        ? layout.wrap.gap
        : undefined;

  if (lines === undefined) return gap;
  const line = drawn("lineGap", lines);

  return layout.direction === "column" ? gap + " " + line : line + " " + gap;
}
