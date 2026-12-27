import type { Layer } from "./model.ts";
import { paintColor } from "./paint-css.ts";
import {
  automaticLineHeightCss,
  isUnderlineVisible,
  visibleUnderlinePaint,
  webFontFor,
  webFonts,
  type GoogleFamily,
  type TextUnderline,
  type Typography,
} from "./typography.ts";

/** Underline declarations. Absent details keep the browser default. */
type UnderlineCss = {
  textDecorationColor?: string;
  textDecorationThickness?: string;
  textUnderlineOffset?: string;
  textDecorationStyle?: NonNullable<TextUnderline["style"]>;
};

type TypeCss = UnderlineCss & {
  readonly fontFamily: string;
  readonly fontWeight: number;
  readonly fontStyle: "italic" | "normal";
  readonly letterSpacing: string | number;
  readonly lineHeight: string;
  readonly textAlign: Typography["align"];
  readonly textTransform: Typography["transform"];
  readonly textDecoration: Typography["decoration"];
  fontOpticalSizing?: NonNullable<Typography["opticalSizing"]>;
  fontVariationSettings?: string;
  fontFeatureSettings?: string;
};

function formatVariationSettings(style: Typography): string | undefined {
  if (style.axes === undefined) return undefined;

  const entries = Object.entries(style.axes)
    .filter(([tag]) => tag !== "wght" && !(tag === "opsz" && style.opticalSizing !== "none"))
    .toSorted(([a], [b]) => a.localeCompare(b));

  if (entries.length === 0) return undefined;

  return entries
    .map(([tag, value]) => '"' + tag + '" ' + String(Number(value.toFixed(4))))
    .join(", ");
}

function formatFeatureSettings(style: Typography): string | undefined {
  if (style.features === undefined) return undefined;
  const entries = Object.entries(style.features).toSorted(([a], [b]) => a.localeCompare(b));

  if (entries.length === 0) return undefined;

  return entries.map(([tag, value]) => '"' + tag + '" ' + String(value)).join(", ");
}

/** Underline details, which only apply while the text is underlined and not hidden. */
export function underlineCss(style: Typography, underlined: boolean): UnderlineCss {
  if (!underlined || style.underline === undefined || style.underline.enabled === false) return {};
  const { thickness, offset, style: lineStyle } = style.underline;
  const paint = visibleUnderlinePaint(style.underline);
  const result: UnderlineCss = {};

  if (paint !== undefined) result.textDecorationColor = paintColor(paint);

  if (thickness !== undefined)
    result.textDecorationThickness = String(Number(thickness.toFixed(4))) + "px";

  if (offset !== undefined) result.textUnderlineOffset = String(Number(offset.toFixed(4))) + "px";

  if (lineStyle !== undefined) result.textDecorationStyle = lineStyle;

  return result;
}

/** The editor, measurement span and displayed label use identical font metrics. */
export function typeCss(
  style: Typography,
  fontFamily: (family: Typography["family"]) => string,
  runs?: Layer["runs"],
): TypeCss {
  const tracking = Number.parseFloat(style.letterSpacing);
  const hasRuns = (runs?.length ?? 0) > 0;
  const variation = formatVariationSettings(style);
  const features = formatFeatureSettings(style);

  const visibleDecoration: Typography["decoration"] =
    style.decoration === "underline" && style.underline?.enabled === false
      ? "none"
      : style.decoration;

  const result: TypeCss = {
    fontFamily: fontFamily(style.family),
    fontWeight: style.weight,
    fontStyle: style.italic === true ? "italic" : "normal",
    letterSpacing: style.letterSpacing.endsWith("%") ? String(tracking / 100) + "em" : tracking,
    lineHeight: style.lineHeight === "auto" ? automaticLineHeightCss : style.lineHeight,
    textAlign: style.align,
    textTransform: style.transform,
    textDecoration: hasRuns ? "none" : visibleDecoration,
  };

  if (!hasRuns) Object.assign(result, underlineCss(style, isUnderlineVisible(style)));

  if (style.opticalSizing !== undefined) result.fontOpticalSizing = style.opticalSizing;

  if (variation !== undefined) result.fontVariationSettings = variation;

  if (features !== undefined) result.fontFeatureSettings = features;

  return result;
}

/** CSS stack for every family that needs no Google Fonts catalog or installed-font lookup. */
export function fontStack(family: Exclude<Typography["family"], GoogleFamily>): string {
  if (family.startsWith("local:")) return '"' + family + '", sans-serif';
  const face = webFontFor(family);

  return face === undefined ? family : webFonts[face].stack;
}
