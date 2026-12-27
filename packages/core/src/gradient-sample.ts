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
 * The space a browser mixes a gradient in.
 *
 * Without a stated space, CSS mixes legacy sRGB colors in sRGB. One wide color moves the whole
 * gradient to OKLAB.
 */
export function gradientMixOf(
  stops: readonly Pick<GradientStop, "color">[],
  mix: GradientMix | undefined,
): GradientMix | undefined {
  return mix ?? (stops.some((stop) => colorSpaceOf(stop.color) !== "srgb") ? "oklab" : undefined);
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
  stated?: GradientMix,
): SampledStop {
  const mix = gradientMixOf([left, right], stated);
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

  // Keep exact byte arithmetic at half-step rounding boundaries for legacy sRGB gradients.
  const a = parseColor(left.color).components;
  const b = parseColor(right.color).components;

  const byte = (i: 0 | 1 | 2) =>
    Math.round(lerp(a[i] * 255, b[i] * 255, weight))
      .toString(16)
      .padStart(2, "0");

  return { color: "#" + byte(0) + byte(1) + byte(2), opacity };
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

/** Sample the visible color and opacity at any percentage `position` along a gradient. */
export function sampleGradientAt(
  stops: readonly GradientStop[],
  position: number,
  stated?: GradientMix,
): SampledStop {
  const mix = gradientMixOf(stops, stated);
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

/**
 * Largest visible difference between the true color and a straight blend of the two ends.
 *
 * SVG blends color and alpha separately. A PDF printed from CSS blends colors weighted by alpha.
 * Checking both keeps one list of stops right for either.
 */
function segmentChannelError(c0: Rgba, c1: Rgba, actual: Rgba, f: number): number {
  const alpha = lerp(c0[3], c1[3], f);
  let error = Math.abs(actual[3] - alpha);

  for (const i of [0, 1, 2] as const) {
    const visible = actual[i] * actual[3];

    error = Math.max(
      error,
      Math.abs(visible - lerp(c0[i], c1[i], f) * alpha),
      Math.abs(visible - lerp(c0[i] * c0[3], c1[i] * c1[3], f)),
    );
  }

  return error * 255;
}

function roundPosition(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** A see-through end has no visible color of its own, so it takes the one the blend runs into. */
const BLEND_EDGE = 1e-9;

/** Whether a plain blend between two sRGB stops already gives the right colors everywhere. */
function blendsPlainly(left: GradientStop, right: GradientStop, mix: GradientMix | undefined) {
  if (hasActiveHint(left, right)) return false;

  if (left.color === right.color) return true;

  return mix === undefined && left.opacity === right.opacity;
}

/**
 * Expand a gradient into stops that need no color space, hint or alpha weighting.
 *
 * SVG and PDF blend sRGB stops in a straight line, with color and alpha apart. Spans where that
 * looks different are divided until no visible channel is off by more than 1/255.
 */
export function flattenGradientStops(
  stops: readonly GradientStop[],
  stated?: GradientMix,
): readonly SvgGradientStop[] {
  const mix = gradientMixOf(stops, stated);
  const output: SvgGradientStop[] = [];

  const push = (position: number, { color, opacity }: SampledStop) => {
    const last = output.at(-1);

    if (last?.position === position && last.color === color && last.opacity === opacity) return;
    output.push({ position, color, opacity });
  };

  for (const [index, left] of stops.entries()) {
    const right = stops[index + 1];

    if (right === undefined) {
      push(left.position, left);
      continue;
    }

    const span = right.position - left.position;

    if (span <= 0 || blendsPlainly(left, right, mix)) {
      push(left.position, left);
      continue;
    }

    const h = left.hint === undefined ? 0.5 : (left.hint - left.position) / span;

    if (h <= HINT_EPSILON || h >= 1 - HINT_EPSILON) {
      const edge = h <= HINT_EPSILON ? left.position : right.position;

      push(left.position, left);
      push(edge, left);
      push(edge, right);
      continue;
    }

    const at = (u: number) => interpolateStops(left, right, hintFactor(u, h), mix);

    const edge = (stop: GradientStop, factor: number): SampledStop =>
      stop.opacity === 0
        ? { color: interpolateStops(left, right, factor, mix).color, opacity: 0 }
        : stop;

    const from = edge(left, BLEND_EDGE);
    const to = edge(right, 1 - BLEND_EDGE);

    const divide = (u0: number, c0: Rgba, u1: number, c1: Rgba, depth: number) => {
      const middle = (u0 + u1) / 2;
      const sample = at(middle);
      const center = toSrgbRgba(sample);

      const error = Math.max(
        segmentChannelError(c0, c1, toSrgbRgba(at(lerp(u0, u1, 0.25))), 0.25),
        segmentChannelError(c0, c1, center, 0.5),
        segmentChannelError(c0, c1, toSrgbRgba(at(lerp(u0, u1, 0.75))), 0.75),
      );

      if (error <= SVG_CHANNEL_TOLERANCE || depth >= SVG_MAX_DEPTH) return;

      divide(u0, c0, middle, center, depth + 1);
      push(roundPosition(left.position + span * middle), sample);
      divide(middle, center, u1, c1, depth + 1);
    };

    push(left.position, from);
    divide(0, toSrgbRgba(from), 1, toSrgbRgba(to), 0);
    push(right.position, to);
  }

  return output;
}

/** Cut flattened stops at 0% and 100%, because SVG pulls offsets outside that range to its ends. */
export function cropStops(stops: readonly SvgGradientStop[]): readonly SvgGradientStop[] {
  const first = stops[0];
  const last = stops.at(-1);

  if (first === undefined || last === undefined) return stops;

  if (first.position >= 0 && last.position <= 100) return stops;

  if (last.position <= 0) return [{ ...last, position: 0 }];

  if (first.position >= 100) return [{ ...first, position: 0 }];

  const cut = (position: number) => {
    const index = stops.findIndex((stop) => stop.position > position);
    const right = stops[index];
    const left = stops[index - 1];

    if (right === undefined || left === undefined) return undefined;
    const t = (position - left.position) / (right.position - left.position);
    const a = srgbChannelsOf(left.color);
    const b = srgbChannelsOf(right.color);

    return {
      position,
      color: srgbHexFromChannels([lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]),
      opacity: lerp(left.opacity, right.opacity, t),
    };
  };

  const start = first.position < 0 ? cut(0) : undefined;
  const end = last.position > 100 ? cut(100) : undefined;

  return [
    ...(start === undefined ? [] : [start]),
    ...stops.filter((stop) => stop.position >= 0 && stop.position <= 100),
    ...(end === undefined ? [] : [end]),
  ];
}
