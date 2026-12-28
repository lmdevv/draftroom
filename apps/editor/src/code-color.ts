import {
  colorSpaceOf,
  dropShadows,
  formatCssColor,
  formatFilterCss,
  gradientMixOf,
  isSizedRadial,
  visibleOutline,
  type Color,
  type ColorTokenId,
  type Gradient,
  type Layer,
} from "@draftroom/core";

const EPSILON = 1e-6;

function cleanPercent(value: number): string {
  const rounded = Number(value.toFixed(4));

  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/**
 * Format a document color for idiomatic React/Tailwind output: uppercase `#RRGGBB` or `#RRGGBBAA`
 * for sRGB paints, and preserved wide-gamut CSS syntax for Display P3 and OKLCH.
 */
export function formatExportColor(color: Color, opacity = 1): string {
  const clamped = Math.max(0, Math.min(1, opacity));

  if (colorSpaceOf(color) === "srgb") {
    const hex = color.toUpperCase();

    if (Math.abs(clamped - 1) < EPSILON) return hex;

    const alpha = Math.round(clamped * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();

    return hex + alpha;
  }

  return formatCssColor(color, clamped);
}

type ColorLink = {
  readonly token: ColorTokenId | undefined;
  readonly opacity: number;
  /** Variable that drives the opacity. */
  readonly alpha: string | undefined;
};

/** Format a color with the variables that drive it, each with its present value as a fallback. */
export function exportLinkedColor(color: Color, { token, opacity, alpha }: ColorLink): string {
  if (token === undefined && alpha === undefined) return formatExportColor(color, opacity);
  const plain = formatExportColor(color, 1);
  const paint = token === undefined ? plain : "var(--color-" + token + ", " + plain + ")";
  const clamped = Math.max(0, Math.min(1, opacity));

  if (alpha === undefined && Math.abs(clamped - 1) < EPSILON) return paint;

  return (
    "color-mix(in " +
    colorSpaceOf(color) +
    ", " +
    paint +
    " " +
    (alpha ?? cleanPercent(clamped * 100) + "%") +
    ", transparent)"
  );
}

/**
 * The space to state in a gradient, if any.
 *
 * Browsers mix a gradient in OKLAB as soon as one stop is not a plain sRGB color, and `color-mix()`
 * never is. The canvas shows such a stop as a plain color, so the code names the space it mixes in.
 */
function statedMix({ stops, mix }: Gradient, opacity: number): string | undefined {
  if (mix !== undefined) return mix;

  const mixesColor = stops.some(
    (stop) => stop.colorToken !== undefined && stop.opacity * opacity < 1 - EPSILON,
  );

  return mixesColor ? (gradientMixOf(stops, mix) ?? "srgb") : undefined;
}

/** Format where a gradient with linked stops runs, up to its first stop. */
export function linkedGradientGeometry(gradient: Gradient, opacity: number): string {
  const space = statedMix(gradient, opacity);
  const mix = space === undefined ? "" : " in " + space;

  if (gradient.kind === "linear") return String(gradient.angle) + "deg" + mix;
  const center = " at " + String(gradient.x) + "% " + String(gradient.y) + "%";

  if (gradient.kind === "conic") return "from " + String(gradient.angle) + "deg" + center + mix;

  const size = isSizedRadial(gradient)
    ? "ellipse " + String(gradient.radius.x) + "% " + String(gradient.radius.y) + "%"
    : gradient.contour;

  return size + center + mix;
}

/** Format a gradient paint using uppercase `#RRGGBB` / `#RRGGBBAA` stops, CSS variables for linked stops, and exact canvas geometry. */
export function exportGradientCss(gradient: Gradient, opacity = 1): string {
  const items: string[] = [linkedGradientGeometry(gradient, opacity)];

  for (let index = 0; index < gradient.stops.length; index++) {
    const stop = gradient.stops[index];

    if (stop === undefined) continue;
    items.push(
      exportLinkedColor(stop.color, {
        token: stop.colorToken,
        opacity: stop.opacity * opacity,
        alpha: undefined,
      }) +
        " " +
        String(stop.position) +
        "%",
    );
    const next = gradient.stops[index + 1];

    if (stop.hint !== undefined && next !== undefined) {
      const middle = (stop.position + next.position) / 2;

      if (Math.abs(stop.hint - middle) > EPSILON) items.push(String(stop.hint) + "%");
    }
  }

  return gradient.kind + "-gradient(" + items.join(", ") + ")";
}

/** Format visible box shadows with `#RRGGBBAA` or CSS variable colors and omitted zero spread. */
export function exportShadowCss(
  shadows: Layer["shadows"],
  shadowType: Layer["shadowType"],
): string | undefined {
  const list = (shadowType === "drop" ? shadows?.filter((s) => s.inset) : shadows)?.filter(
    (s) => s.visible,
  );

  if (list === undefined || list.length === 0) return undefined;

  return list
    .map((shadow) => {
      const lengths =
        shadow.spread === 0
          ? [shadow.x, shadow.y, shadow.blur]
          : [shadow.x, shadow.y, shadow.blur, shadow.spread];

      return (
        exportLinkedColor(shadow.color, {
          token: shadow.colorToken,
          opacity: shadow.opacity,
          alpha: undefined,
        }) +
        " " +
        lengths.map((value) => String(value) + "px").join(" ") +
        (shadow.inset ? " inset" : "")
      );
    })
    .join(", ");
}

/** Format layer `filter` combining drop shadows and ordered layer filters. */
export function exportLayerFilterCss(
  layer: Pick<Layer, "shadows" | "shadowType" | "filters">,
): string | undefined {
  const drops = dropShadows(layer).map(
    (shadow) =>
      "drop-shadow(" +
      exportLinkedColor(shadow.color, {
        token: shadow.colorToken,
        opacity: shadow.opacity,
        alpha: undefined,
      }) +
      " " +
      [shadow.x, shadow.y, shadow.blur].map((value) => String(value) + "px").join(" ") +
      ")",
  );

  const dropCss = drops.length > 0 ? drops.join(" ") : undefined;
  const filterCss = formatFilterCss(layer.filters, "layer");
  const parts = [dropCss, filterCss].filter((value): value is string => value !== undefined);

  return parts.length === 0 ? undefined : parts.join(" ");
}

/** Formatted outline declarations emitted for idiomatic React/Tailwind export. */
export type ExportedOutlineCss = {
  readonly outline?: string;
  readonly outlineOffset?: string;
};

/** Format visible outline declarations with uppercase hex or CSS variable color. */
export function exportOutlineCss(outline: Layer["outline"]): ExportedOutlineCss {
  const line = visibleOutline(outline);

  if (line === undefined) return {};

  const value =
    String(line.width) +
    "px " +
    (line.style ?? "solid") +
    " " +
    exportLinkedColor(line.color, {
      token: line.colorToken,
      opacity: line.opacity ?? 1,
      alpha: undefined,
    });

  const offset = line.offset ?? 0;

  return offset === 0
    ? { outline: value }
    : { outline: value, outlineOffset: String(offset) + "px" };
}
