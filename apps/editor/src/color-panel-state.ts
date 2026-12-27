import {
  colorSpaceOf,
  colorToOklchChannels,
  HUE_SLIDER_ORIGIN,
  hueFromSliderFraction,
  isOklchInGamut,
  isOutOfSrgbGamut,
  mapOklchToGamut,
  oklch,
  oklchToDisplayP3Color,
  oklchToOkhsv,
  oklchToSrgbHex,
  okhsvToOklch,
  sliderFractionFromHue,
  type Channels,
  type Color,
  type ColorNotation,
  type Gamut,
  type HueChangeRule,
} from "@draftroom/core";

/** Chroma below which a color is gray and has no hue of its own. */
const grayChroma = 1e-6;

/** The hue slider ends just before the red at its top comes back. */
const lastHueFraction = 359.9 / 360;

/** A spot in the color area: saturation from left to right, brightness from bottom to top. */
export type AreaPoint = { readonly s: number; readonly v: number };

/**
 * What the open picker knows beyond the paint itself: numbers that the paint cannot hold, the hue
 * of a gray, and the lightness and chroma that a hue change starts from.
 *
 * It counts only for the paint that it was made with. Any other paint starts afresh.
 */
export type WorkingColor = {
  readonly paint: Color;
  /** Lightness, chroma and hue as they were typed or picked, also outside the gamut. */
  readonly lch: Channels;
  /** The color that every hue change starts from, so that going back to its hue restores it. */
  readonly anchor: Channels;
  readonly area?: { readonly gamut: Gamut; readonly point: AreaPoint };
};

/** How the open picker writes colors. */
export type ColorOutput = {
  /** The open tab. */
  readonly gamut: Gamut;
  readonly notation: ColorNotation;
  /** For settings that hold only a six-digit hex color. */
  readonly hexOnly: boolean;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** The tab that shows a color without changing it. */
export function gamutFor(color: Color, wide: boolean): Gamut {
  if (!wide) return "srgb";
  const space = colorSpaceOf(color);

  return space === "display-p3" || (space === "oklch" && isOutOfSrgbGamut(color))
    ? "display-p3"
    : "srgb";
}

/** The numbers to start from for a paint. A gray keeps the hue that the slider was at. */
export function workingColor(paint: Color, grayHue: number = HUE_SLIDER_ORIGIN): WorkingColor {
  const [l, c, h] = colorToOklchChannels(paint);
  const lch: Channels = [l, c, c <= grayChroma ? grayHue : h];

  return { paint, lch, anchor: lch };
}

/** The kept numbers when they still belong to the paint, and fresh ones otherwise. */
export function workingFor(kept: WorkingColor, paint: Color): WorkingColor {
  return kept.paint.toLowerCase() === paint.toLowerCase() ? kept : workingColor(paint, kept.lch[2]);
}

/** Write a color inside the tab's gamut. A color outside it becomes the closest one that fits. */
function writeColor(lch: Channels, output: ColorOutput): Color {
  const gamut = output.hexOnly ? "srgb" : output.gamut;
  const fitted = mapOklchToGamut(lch, gamut, "closest");

  if (output.hexOnly) return oklchToSrgbHex(fitted);

  if (output.notation === "oklch") return oklch(fitted);

  return gamut === "display-p3" ? oklchToDisplayP3Color(fitted) : oklchToSrgbHex(fitted);
}

/** Keep a color as it was written when the tab can show it and the setting can hold it. */
export function writeExact(color: Color, output: ColorOutput): Color {
  const lch = colorToOklchChannels(color);
  const space = colorSpaceOf(color);
  const wanted = output.hexOnly ? "srgb" : output.notation === "oklch" ? "oklch" : space;

  return space === wanted && isOklchInGamut(lch, output.gamut) ? color : writeColor(lch, output);
}

/** The numbers after new ones were typed or picked, together with the paint they give. */
export function withLch(from: WorkingColor, lch: Channels, output: ColorOutput): WorkingColor {
  const next: Channels = [lch[0], lch[1], lch[1] <= grayChroma ? from.lch[2] : lch[2]];

  return { paint: writeColor(next, output), lch: next, anchor: next };
}

/** Turn the hue by the chosen rule. Back at the hue it started from, the color is as it was. */
export function withHue(
  from: WorkingColor,
  hue: number,
  rule: HueChangeRule,
  output: ColorOutput,
): WorkingColor {
  const [l, c, h] = from.anchor;

  const lch =
    Math.abs(hue - h) < 0.05 ? from.anchor : mapOklchToGamut([l, c, hue], output.gamut, rule);

  // Fitting can remove all chroma, and a gray would lose the hue that was just chosen.
  const turned: Channels = [lch[0], lch[1], lch === from.anchor ? h : hue];

  return { paint: writeColor(turned, output), lch: turned, anchor: from.anchor };
}

/** Where the marker is in the color area. */
export function areaPoint(working: WorkingColor, gamut: Gamut): AreaPoint {
  if (working.area?.gamut === gamut) return working.area.point;
  const { s, v } = oklchToOkhsv(mapOklchToGamut(working.lch, gamut, "closest"), gamut);

  return { s: clamp(s, 0, 1), v: clamp(v, 0, 1) };
}

/** Pick a spot in the color area at the present hue. */
export function withAreaPoint(
  from: WorkingColor,
  { s, v }: AreaPoint,
  output: ColorOutput,
): WorkingColor {
  const point = { s: clamp(s, 0, 1), v: clamp(v, 0, 1) };
  const [l, c] = okhsvToOklch(from.lch[2], point.s, point.v, output.gamut);
  const lch: Channels = [l, c, from.lch[2]];

  return {
    paint: writeColor(lch, output),
    lch,
    anchor: lch,
    area: { gamut: output.gamut, point },
  };
}

/** The hue at a height of the slider, from 0 at the top to 1 at the bottom. */
export function hueAt(fraction: number): number {
  return hueFromSliderFraction(clamp(fraction, 0, lastHueFraction));
}

/** The height of a hue on the slider, from 0 at the top to 1 at the bottom. */
export function hueHeight(hue: number): number {
  return clamp(sliderFractionFromHue(hue), 0, lastHueFraction);
}
