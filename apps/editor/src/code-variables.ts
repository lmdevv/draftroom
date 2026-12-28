import {
  automaticLineHeight,
  numberProperties,
  numberValue,
  themeTokenCssPrefix,
  tokenBindingKind,
  typographyOf,
  type Layer,
  type LayerId,
  type NumberProperty,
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
function plainValue(
  layer: Layer,
  property: LinkedProperty,
  svgGroups?: ReadonlySet<LayerId>,
): string | undefined {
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
      return optionalPx(numberValue(layer, property, svgGroups));
  }

  return property satisfies never;
}

/**
 * The CSS variable of the token that drives a property, with the value of the layer for pages
 * without that token. Undefined when no token drives it.
 */
export function layerVariable(
  layer: Layer,
  property: LinkedProperty,
  svgGroups?: ReadonlySet<LayerId>,
): string | undefined {
  const typed = property === "height" ? undefined : layer.tokenBindings?.[property];
  const number = isNumberKey(property) ? layer.numberBindings?.[property] : undefined;
  const fallback = plainValue(layer, property, svgGroups);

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
