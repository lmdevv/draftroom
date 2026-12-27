import {
  colorSpaceOf,
  colorToOklab,
  colorToOklchChannels,
  displayP3,
  oklabToDisplayP3Channels,
  oklabToOklch,
  oklabToSrgbChannels,
  oklch,
  oklchChannelsToOklab,
  parseColor,
  srgbChannelsOf,
  srgbHexFromChannels,
  toDisplayP3,
  type Channels,
  type Color,
} from "./color.ts";
import type { GradientMix, GradientStop } from "./model.ts";

/** Sampled color and opacity along a gradient line. */
export type SampledStop = {
  readonly color: Color;
  readonly opacity: number;
};

/** Positioned stop without a color hint, ready for SVG `<stop>` serialization. */
export type SvgGradientStop = {
  readonly position: number;
  readonly color: Color;
  readonly opacity: number;
};

const HINT_EPSILON = 1e-6;

const CHROMA_EPSILON = 1e-6;

const SVG_CHANNEL_TOLERANCE = 1;

const SVG_MAX_DEPTH = 10;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Evaluate the CSS Images 4 color transition hint curve.
 *
 * Maps a normalized position `positionFraction` in `[0, 1]` through a normalized hint
 * `hintFraction` in `[0, 1]` to the color interpolation factor in `[0, 1]`.
 */
export function hintFactor(positionFraction: number, hintFraction: number): number {
  if (positionFraction <= 0) return 0;

  if (positionFraction >= 1) return 1;

  if (hintFraction <= 0) return 1;

  if (hintFraction >= 1) return 0;

  if (Math.abs(hintFraction - 0.5) <= 1e-9) return positionFraction;

  return positionFraction ** (Math.log(0.5) / Math.log(hintFraction));
}

function interpolateShorterHue(h0: number, c0: number, h1: number, c1: number, t: number): number {
  if (c0 < CHROMA_EPSILON && c1 < CHROMA_EPSILON) return 0;

  if (c0 < CHROMA_EPSILON) return h1;

  if (c1 < CHROMA_EPSILON) return h0;

  let delta = h1 - h0;

  if (delta > 180) delta -= 360;
  else if (delta < -180) delta += 360;

  return (((h0 + delta * t) % 360) + 360) % 360;
}

function formatFromOklab(lab: Channels, left: Color, right: Color): Color {
  const leftSpace = colorSpaceOf(left);
  const rightSpace = colorSpaceOf(right);

  if (leftSpace === "oklch" || rightSpace === "oklch") return oklabToOklch(lab);

  if (leftSpace === "display-p3" || rightSpace === "display-p3")
    return displayP3(oklabToDisplayP3Channels(lab));

  return srgbHexFromChannels(oklabToSrgbChannels(lab));
}

function formatFromOklch(lch: Channels, left: Color, right: Color): Color {
  const leftSpace = colorSpaceOf(left);
  const rightSpace = colorSpaceOf(right);

  if (leftSpace === "oklch" || rightSpace === "oklch") return oklch(lch);

  const lab = oklchChannelsToOklab(lch);

  if (leftSpace === "display-p3" || rightSpace === "display-p3")
    return displayP3(oklabToDisplayP3Channels(lab));

  return srgbHexFromChannels(oklabToSrgbChannels(lab));
}

/**
 * Interpolate two gradient stops at an eased interpolation factor `factor` in `[0, 1]`.
 *
 * Uses CSS Color 4 alpha premultiplication for rectangular coordinates and keeps OKLCH hue
 * unpremultiplied with shorter-arc interpolation and powerless-hue carry-forward.
 */
export function interpolateStops(
  left: Pick<GradientStop, "color" | "opacity">,
  right: Pick<GradientStop, "color" | "opacity">,
  factor: number,
  mix?: GradientMix,
): SampledStop {
  const t = Math.max(0, Math.min(1, factor));

  if (t <= 0) return { color: left.color, opacity: left.opacity };

  if (t >= 1) return { color: right.color, opacity: right.opacity };

  const opacity = lerp(left.opacity, right.opacity, t);
  const weight = opacity === 0 ? t : (t * right.opacity) / opacity;

  if (mix === "oklab") {
    const a = colorToOklab(left.color);
    const b = colorToOklab(right.color);

    const lab: Channels = [
      lerp(a[0], b[0], weight),
      lerp(a[1], b[1], weight),
      lerp(a[2], b[2], weight),
    ];

    return { color: formatFromOklab(lab, left.color, right.color), opacity };
  }

  if (mix === "oklch") {
    const [l0, c0, h0] = colorToOklchChannels(left.color);
    const [l1, c1, h1] = colorToOklchChannels(right.color);
    const L = lerp(l0, l1, weight);
    const C = lerp(c0, c1, weight);
    const H = interpolateShorterHue(h0, c0, h1, c1, t);

    return { color: formatFromOklch([L, C, H], left.color, right.color), opacity };
  }

  const leftSpace = colorSpaceOf(left.color);
  const rightSpace = colorSpaceOf(right.color);

  if (leftSpace === "srgb" && rightSpace === "srgb") {
    // Keep exact byte arithmetic at half-step rounding boundaries for legacy sRGB gradients.
    const a = parseColor(left.color).components;
    const b = parseColor(right.color).components;

    const byte = (i: 0 | 1 | 2) =>
      Math.round(lerp(a[i] * 255, b[i] * 255, weight))
        .toString(16)
        .padStart(2, "0");

    return { color: "#" + byte(0) + byte(1) + byte(2), opacity };
  }

  if (leftSpace === "oklch" || rightSpace === "oklch") {
    const [l0, c0, h0] = colorToOklchChannels(left.color);
    const [l1, c1, h1] = colorToOklchChannels(right.color);
    const L = lerp(l0, l1, weight);
    const C = lerp(c0, c1, weight);
    const H = interpolateShorterHue(h0, c0, h1, c1, t);

    return { color: oklch([L, C, H]), opacity };
  }

  const a = parseColor(toDisplayP3(left.color)).components;
  const b = parseColor(toDisplayP3(right.color)).components;

  return {
    color: displayP3([
      lerp(a[0], b[0], weight),
      lerp(a[1], b[1], weight),
      lerp(a[2], b[2], weight),
    ]),
    opacity,
  };
}

/** Sample a single `[left, right]` span at `position` along the gradient line, honoring `left.hint` and `mix`. */
function sampleStopSpan(
  left: GradientStop,
  right: GradientStop,
  position: number,
  mix?: GradientMix,
): SampledStop {
  const span = right.position - left.position;

  if (span <= 0)
    return position <= left.position
      ? { color: left.color, opacity: left.opacity }
      : { color: right.color, opacity: right.opacity };

  const x = (position - left.position) / span;
  const h = left.hint === undefined ? 0.5 : (left.hint - left.position) / span;

  return interpolateStops(left, right, hintFactor(x, h), mix);
}

/** Sample the visible color and opacity at any percentage `position` in `[0, 100]` along a gradient. */
export function sampleGradientAt(
  stops: readonly GradientStop[],
  position: number,
  mix?: GradientMix,
): SampledStop {
  const first = stops[0];

  if (first === undefined) return { color: "#000000", opacity: 1 };

  if (position <= first.position) return { color: first.color, opacity: first.opacity };

  for (let i = 0; i < stops.length - 1; i++) {
    const left = stops[i];
    const right = stops[i + 1];

    if (left === undefined || right === undefined) continue;

    if (position <= right.position) return sampleStopSpan(left, right, position, mix);
  }

  const last = stops.at(-1) ?? first;

  return { color: last.color, opacity: last.opacity };
}

type Rgba = readonly [number, number, number, number];

function toSrgbRgba(sample: SampledStop): Rgba {
  const [r, g, b] = srgbChannelsOf(sample.color);

  return [r, g, b, sample.opacity];
}

function hasActiveHint(left: GradientStop, right: GradientStop): boolean {
  if (left.hint === undefined) return false;
  const middle = (left.position + right.position) / 2;

  return Math.abs(left.hint - middle) > HINT_EPSILON;
}

function segmentChannelError(c0: Rgba, c1: Rgba, actual: Rgba, f: number): number {
  const aLin = lerp(c0[3], c1[3], f);
  let maxErr = Math.abs(actual[3] - aLin) * 255;

  for (let i = 0; i < 3; i++) {
    const v0 = c0[i] ?? 0;
    const v1 = c1[i] ?? 0;
    const actualV = actual[i] ?? 0;
    const premulActual = actualV * actual[3];
    const premulLin = lerp(v0 * c0[3], v1 * c1[3], f);
    maxErr = Math.max(maxErr, Math.abs(premulActual - premulLin) * 255);

    if (actual[3] > 1e-4 && aLin > 1e-4) {
      const unpremulLin = premulLin / aLin;
      maxErr = Math.max(maxErr, Math.abs(actualV - unpremulLin) * 255);
    }

    if (c0[3] > 1e-4 && c1[3] > 1e-4) {
      maxErr = Math.max(maxErr, Math.abs(actualV - lerp(v0, v1, f)) * 255);
    }
  }

  return maxErr;
}

function roundPosition(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Expand a gradient's stops into sRGB-linear SVG stops when `mix` or color hints are active.
 *
 * Plain sRGB gradients without hints keep their exact original stops. Spans using OKLAB, OKLCH,
 * or non-midpoint hints are adaptively subdivided so no RGBA channel diverges by more than 1/255.
 */
export function sampleGradientStopsForSvg(
  stops: readonly GradientStop[],
  mix?: GradientMix,
): readonly SvgGradientStop[] {
  const needsSampling =
    mix !== undefined ||
    stops.some((stop, index) => {
      const next = stops[index + 1];

      return next !== undefined && hasActiveHint(stop, next);
    });

  if (!needsSampling) {
    return stops.map(({ position, color, opacity }) => ({ position, color, opacity }));
  }

  const output: SvgGradientStop[] = [];

  for (let index = 0; index < stops.length - 1; index++) {
    const left = stops[index];
    const right = stops[index + 1];

    if (left === undefined || right === undefined) continue;

    if (index === 0)
      output.push({ position: left.position, color: left.color, opacity: left.opacity });

    const span = right.position - left.position;

    if (span <= 0) {
      output.push({ position: right.position, color: right.color, opacity: right.opacity });
      continue;
    }

    const activeHint = hasActiveHint(left, right);

    if (mix === undefined && !activeHint) {
      output.push({ position: right.position, color: right.color, opacity: right.opacity });
      continue;
    }

    if (left.hint !== undefined && Math.abs(left.hint - left.position) <= HINT_EPSILON) {
      output.push({ position: left.position, color: right.color, opacity: right.opacity });
      output.push({ position: right.position, color: right.color, opacity: right.opacity });
      continue;
    }

    if (left.hint !== undefined && Math.abs(left.hint - right.position) <= HINT_EPSILON) {
      output.push({ position: right.position, color: left.color, opacity: left.opacity });
      output.push({ position: right.position, color: right.color, opacity: right.opacity });
      continue;
    }

    const h = left.hint === undefined ? 0.5 : (left.hint - left.position) / span;

    const evalAt = (u: number) => interpolateStops(left, right, hintFactor(u, h), mix);

    const subdivide = (u0: number, c0: Rgba, u1: number, c1: Rgba, depth: number) => {
      const uMid = (u0 + u1) / 2;
      const midSample = evalAt(uMid);
      const cMid = toSrgbRgba(midSample);

      const err = Math.max(
        segmentChannelError(c0, c1, toSrgbRgba(evalAt(lerp(u0, u1, 0.25))), 0.25),
        segmentChannelError(c0, c1, cMid, 0.5),
        segmentChannelError(c0, c1, toSrgbRgba(evalAt(lerp(u0, u1, 0.75))), 0.75),
      );

      if (err <= SVG_CHANNEL_TOLERANCE || depth >= SVG_MAX_DEPTH) return;

      subdivide(u0, c0, uMid, cMid, depth + 1);
      output.push({
        position: roundPosition(left.position + span * uMid),
        color: midSample.color,
        opacity: midSample.opacity,
      });
      subdivide(uMid, cMid, u1, c1, depth + 1);
    };

    subdivide(0, toSrgbRgba(left), 1, toSrgbRgba(right), 0);
    output.push({ position: right.position, color: right.color, opacity: right.opacity });
  }

  return output;
}
