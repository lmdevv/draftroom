import { Predicate, Struct } from "effect";
import {
  colorSpaceOf,
  defaultShaderFill,
  fitSrgb,
  gradientMixOf,
  gradientReach,
  hintFactor,
  interpolateStops,
  isGradient,
  isShaderFill,
  isShaderKind,
  isSizedRadial,
  oklch,
  parseColor,
  shaderPrimaryColors,
  toDisplayP3,
  toOklch,
  toSrgbHex,
  type DefaultShaderOptions,
  type Gradient,
  type GradientBox,
  type GradientMix,
  type Layer,
  type RadialRadius,
  type ShaderKind,
} from "@draftroom/core";

import { shaderSampleImage } from "./shader-sample.ts";

export { gradientCss, isGradient, isSizedRadial, type Gradient } from "@draftroom/core";

export type ColorStop = Gradient["stops"][number];

const HINT_EPSILON = 1e-6;

function cleanPercent(value: number): number {
  const rounded = Math.round(value * 10000) / 10000;

  return Object.is(rounded, -0) ? 0 : rounded;
}

function snapNearInteger(value: number): number {
  const nearest = Math.round(value);

  if (Math.abs(value - nearest) < 1e-9) return Object.is(nearest, -0) ? 0 : nearest;

  return Object.is(value, -0) ? 0 : value;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeAngle(degrees: number): number {
  const normalized = ((degrees % 360) + 360) % 360;

  return normalized >= 360 || normalized === 0 ? 0 : normalized;
}

function withOptionalHint(
  stop: Omit<ColorStop, "hint">,
  hint: number | undefined,
  nextPosition: number | undefined,
): ColorStop {
  if (hint === undefined || nextPosition === undefined) return stop;
  const clamped = clamp(hint, stop.position, nextPosition);
  const middle = (stop.position + nextPosition) / 2;

  return Math.abs(clamped - middle) <= HINT_EPSILON ? stop : { ...stop, hint: clamped };
}

/** Paper starts a gradient with a darker shade of a light color or a lighter shade of a dark one. */
function shade(color: string): string {
  const [l, c, h] = parseColor(toOklch(color)).components;
  const next = oklch([l < 0.5 ? Math.max(0.4, l * 1.25) : l * 0.8, c, h]);
  const space = colorSpaceOf(color);

  if (space === "srgb") return fitSrgb(next);

  return space === "display-p3" ? toDisplayP3(next) : next;
}

function isLightColor(color: string): boolean {
  const parsed = parseColor(color);

  if (parsed.colorSpace === "oklch") return parsed.components[0] > 0.6;

  return parsed.components.reduce((a, b) => a + b, 0) > 1.5;
}

function initialStops(color: string): Gradient["stops"] {
  return [
    { position: 0, color, opacity: 1 },
    { position: 100, color: shade(color), opacity: 1 },
  ];
}

function stopsFromColors(colors: readonly string[]): Gradient["stops"] {
  if (colors.length < 2) return initialStops(colors[0] ?? "#9d9bff");
  const last = colors.length - 1;

  return colors.map((color, index) => ({
    position: Math.round((index / last) * 100),
    color,
    opacity: 1,
  }));
}

function usableBox(size: GradientBox | undefined): GradientBox | undefined {
  return size !== undefined &&
    Number.isFinite(size.width) &&
    Number.isFinite(size.height) &&
    size.width > 0 &&
    size.height > 0
    ? size
    : undefined;
}

/** A circle around the box center, as percentages of the box. */
function circleRadius(pixels: number, size: GradientBox): RadialRadius {
  return {
    x: cleanPercent((pixels / size.width) * 100),
    y: cleanPercent((pixels / size.height) * 100),
  };
}

/** Like Paper, a new radial reaches as far as a downward linear gradient: half the height. */
function defaultRadius(size?: GradientBox): RadialRadius {
  const box = usableBox(size);

  return box === undefined ? { x: 50, y: 50 } : circleRadius(box.height / 2, box);
}

/** The part of the gradient line that stops cover, centered like the line, at least 0 to 100%. */
export function stopSpan(stops: Gradient["stops"]) {
  const first = stops[0]?.position ?? 0;
  const last = stops.at(-1)?.position ?? 100;
  const half = Math.max(50, 50 - first, last - 50);

  return { start: 50 - half, length: half * 2 };
}

/** Move every stop and midpoint, keeping midpoints between their stops. */
function mapStops(stops: Gradient["stops"], move: (position: number) => number): Gradient["stops"] {
  const place = (value: number) => snapNearInteger(move(value));

  return stops.map((stop, index) => {
    const next = stops[index + 1];

    return withOptionalHint(
      { color: stop.color, opacity: stop.opacity, position: place(stop.position) },
      stop.hint === undefined ? undefined : place(stop.hint),
      next === undefined ? undefined : place(next.position),
    );
  });
}

/** Fit stops that reach past the box into 0 to 100%, as radial and conic gradients need. */
export function fitStops(stops: Gradient["stops"]): Gradient["stops"] {
  const { start, length } = stopSpan(stops);

  return length === 100 ? stops : mapStops(stops, (value) => ((value - start) / length) * 100);
}

/** A radial made from a linear gradient reaches as far from the center as its line did. */
function radiusFor(fill: Gradient | string, size?: GradientBox): RadialRadius {
  const box = usableBox(size);

  if (box === undefined || Predicate.isString(fill) || fill.kind !== "linear")
    return defaultRadius(size);
  const line = linearLineLength(fill.angle, box.width, box.height);

  return circleRadius((line * stopSpan(fill.stops).length) / 200, box);
}

/** The same gradient mixed the way CSS mixes plain sRGB colors. */
export function omitMix(gradient: Gradient): Gradient {
  if (gradient.kind === "linear") {
    return { kind: "linear", angle: gradient.angle, stops: gradient.stops };
  }

  if (gradient.kind === "conic") {
    return {
      kind: "conic",
      angle: gradient.angle,
      x: gradient.x,
      y: gradient.y,
      stops: gradient.stops,
    };
  }

  return isSizedRadial(gradient)
    ? {
        kind: "radial",
        radius: gradient.radius,
        x: gradient.x,
        y: gradient.y,
        stops: gradient.stops,
      }
    : {
        kind: "radial",
        contour: gradient.contour,
        x: gradient.x,
        y: gradient.y,
        stops: gradient.stops,
      };
}

/** Compute the effective width and height radii in percent for any radial gradient. */
export function resolvedRadialRadius(
  gradient: Extract<Gradient, { readonly kind: "radial" }>,
  size?: GradientBox,
): RadialRadius {
  if (isSizedRadial(gradient)) return gradient.radius;
  const w = size && size.width > 0 ? size.width : 100;
  const h = size && size.height > 0 ? size.height : 100;
  const cx = (gradient.x / 100) * w;
  const cy = (gradient.y / 100) * h;
  const dx = Math.max(cx, w - cx);
  const dy = Math.max(cy, h - cy);
  const rx = gradient.contour === "ellipse" ? dx * Math.SQRT2 : Math.hypot(dx, dy);
  const ry = gradient.contour === "ellipse" ? dy * Math.SQRT2 : Math.hypot(dx, dy);

  return {
    x: cleanPercent((rx / w) * 100),
    y: cleanPercent((ry / h) * 100),
  };
}

/** Keep shared geometry, colors, or stops when the user changes the fill type. */
export function changeFill(
  fill: Layer["fill"],
  kind: Gradient["kind"] | ShaderKind | "solid",
  size?: GradientBox,
): Layer["fill"] {
  if (isShaderKind(kind)) {
    const sampleSrc = shaderSampleImage(kind);

    if (isShaderFill(fill)) {
      if (fill.kind === kind) return fill;

      let seed: DefaultShaderOptions = {};

      if (fill.colors !== undefined) seed = { ...seed, colors: fill.colors };

      if (fill.image !== undefined) seed = { ...seed, image: fill.image };
      else if (sampleSrc !== undefined) seed = { ...seed, image: sampleSrc };

      return defaultShaderFill(kind, seed);
    }

    if (!Predicate.isString(fill) && fill.kind === "image")
      return defaultShaderFill(kind, { image: fill.src });

    if (Predicate.isString(fill)) {
      const hex = toSrgbHex(fill);
      const light = isLightColor(fill);

      return defaultShaderFill(kind, {
        colors: [hex, light ? "#1f2430" : "#f4e8c1"],
        ...(sampleSrc !== undefined && { image: sampleSrc }),
      });
    }

    if (isGradient(fill)) {
      const colors = fill.stops.slice(0, 4).map((stop) => toSrgbHex(stop.color));

      return defaultShaderFill(kind, {
        colors,
        ...(sampleSrc !== undefined && { image: sampleSrc }),
      });
    }

    return defaultShaderFill(kind, sampleSrc !== undefined ? { image: sampleSrc } : undefined);
  }

  if (isShaderFill(fill)) {
    const colors = shaderPrimaryColors(fill);

    if (kind === "solid") return colors[0] ?? "#9d9bff";
    const stops = stopsFromColors(colors);

    if (kind === "linear") return { kind, angle: 180, mix: "oklab", stops };

    return kind === "conic"
      ? { kind, x: 50, y: 50, angle: 180, mix: "oklab", stops }
      : { kind, x: 50, y: 50, radius: defaultRadius(size), mix: "oklab", stops };
  }

  if (!Predicate.isString(fill) && fill.kind === "image") return changeFill("#9d9bff", kind, size);
  const solid = Predicate.isString(fill);

  if (kind === "solid") return solid ? fill : (fill.stops[0]?.color ?? "#000000");

  if (!solid && fill.kind === kind) return fill;
  const stops = solid ? initialStops(fill) : fill.stops;
  const mix = solid ? ("oklab" as const) : fill.mix;
  const mixField = mix === undefined ? {} : { mix };
  const angle = solid || fill.kind === "radial" ? 180 : fill.angle;

  if (kind === "linear") {
    // The line gets the diameter of the circle, so turning a linear into a radial can be undone.
    const reach = !solid && isSizedRadial(fill) ? fill.radius.y / 50 : 1;

    return {
      kind,
      angle,
      ...mixField,
      stops:
        reach === 1 || reach <= 0 ? stops : mapStops(stops, (value) => 50 + (value - 50) * reach),
    };
  }

  const fitted = fitStops(stops);
  const x = solid || fill.kind === "linear" ? 50 : fill.x;
  const y = solid || fill.kind === "linear" ? 50 : fill.y;

  return kind === "conic"
    ? { kind, x, y, angle, ...mixField, stops: fitted }
    : { kind, x, y, radius: radiusFor(fill, size), ...mixField, stops: fitted };
}

/** Options for inserting a new gradient stop into the longest gap. */
export type AddStopOptions = {
  readonly mix?: GradientMix;
  readonly sample?: string;
};

/**
 * Split the longest gap with a sampled or interpolated stop.
 *
 * Samples the visible gradient color using `mix` and any hint on the split gap. Any hint on the
 * left half keeps half its distance from the left stop; the right half starts centered.
 */
export function addStop(stops: Gradient["stops"], options?: AddStopOptions): Gradient["stops"] {
  const first = stops[0];
  const second = stops[1];

  if (!first || !second) return stops;
  let left = first;
  let right = second;
  let insert = 1;

  for (const [index, current] of stops.entries()) {
    const prev = stops[index - 1];

    if (prev && current.position - prev.position > right.position - left.position) {
      left = prev;
      right = current;
      insert = index;
    }
  }

  const mix = gradientMixOf(stops, options?.mix);
  const mid = (left.position + right.position) / 2;
  const span = right.position - left.position;

  let color: string;
  let opacity: number;

  if (options?.sample !== undefined) {
    color = options.sample;
    opacity = 1;
  } else {
    const h = span <= 0 || left.hint === undefined ? 0.5 : (left.hint - left.position) / span;
    const sampled = interpolateStops(left, right, hintFactor(0.5, h), mix);
    color = sampled.color;
    opacity = sampled.opacity;
  }

  const nextLeft = withOptionalHint(
    Struct.omit(left, ["hint"]),
    left.hint === undefined || span <= 0
      ? undefined
      : left.position + (left.hint - left.position) / 2,
    mid,
  );

  const inserted: ColorStop = { position: mid, opacity, color };

  return stops.toSpliced(insert - 1, 1, nextLeft).toSpliced(insert, 0, inserted);
}

/**
 * Add a Shift-sampled color to a solid or gradient fill.
 *
 * A solid fill turns into a linear gradient from its present color to the sampled color.
 * An existing gradient appends the sampled color at the end and distributes all stops evenly.
 */
export function appendSampledStop(fill: Layer["fill"], color: string): Gradient | undefined {
  if (Predicate.isString(fill)) {
    return {
      kind: "linear",
      angle: 180,
      mix: "oklab",
      stops: [
        { position: 0, color: fill, opacity: 1 },
        { position: 100, color, opacity: 1 },
      ],
    };
  }

  if (!isGradient(fill)) return undefined;
  const endPosition = fill.stops.at(-1)?.position ?? 100;

  return {
    ...fill,
    stops: distributeStops([...fill.stops, { position: endPosition, color, opacity: 1 }]),
  };
}

/** Reverse stops and mirror every transition hint to the corresponding reversed span. */
export function reverseStops(stops: Gradient["stops"]): Gradient["stops"] {
  const count = stops.length;

  return stops.toReversed().map((stop, index) => {
    const originalIndex = count - 1 - index;
    const prevOriginal = stops[originalIndex - 1];
    const nextOriginal = stops[originalIndex - 1];
    const position = snapNearInteger(100 - stop.position);

    const nextPosition =
      index + 1 < count && nextOriginal !== undefined
        ? snapNearInteger(100 - nextOriginal.position)
        : undefined;

    const mirroredHint =
      prevOriginal?.hint === undefined ? undefined : snapNearInteger(100 - prevOriginal.hint);

    return withOptionalHint(
      { color: stop.color, opacity: stop.opacity, position },
      mirroredHint,
      nextPosition,
    );
  });
}

/** Space stops evenly along the line and clear all midpoint hints. */
export function distributeStops(stops: Gradient["stops"]): Gradient["stops"] {
  const last = stops.length - 1;

  if (last <= 0) return stops;
  const { start, length } = stopSpan(stops);

  return stops.map((stop, index) => ({
    color: stop.color,
    opacity: stop.opacity,
    position: snapNearInteger(
      index === last ? start + length : start + Math.round((index / last) * length * 100) / 100,
    ),
  }));
}

/** Set or clear the midpoint hint following stop `index`, omitting exact midpoints. */
export function setStopHint(
  stops: Gradient["stops"],
  index: number,
  hint: number | undefined,
): Gradient["stops"] {
  const current = stops[index];
  const next = stops[index + 1];

  if (current === undefined || next === undefined) return stops;
  const updated = withOptionalHint(Struct.omit(current, ["hint"]), hint, next.position);

  return stops.map((stop, i) => (i === index ? updated : stop));
}

function rescaleHint(
  hint: number | undefined,
  oldStart: number,
  oldEnd: number,
  newStart: number,
  newEnd: number,
): number | undefined {
  if (hint === undefined) return undefined;
  const oldSpan = oldEnd - oldStart;
  const newSpan = newEnd - newStart;

  if (oldSpan <= 0 || newSpan <= 0) return undefined;
  const fraction = clamp((hint - oldStart) / oldSpan, 0, 1);

  return newStart + fraction * newSpan;
}

/**
 * Move stop `index` to `position`, keeping adjacent hints valid.
 *
 * When the stop stays between its neighbors, adjacent hints rescale proportionally to preserve
 * their relative balance. When a stop crosses a neighbor, hints on altered spans are cleared.
 */
export function moveStopPosition(
  stops: Gradient["stops"],
  index: number,
  position: number,
): Gradient["stops"] {
  const current = stops[index];

  if (current === undefined) return stops;
  const nextPos = clamp(position, -gradientReach, gradientReach);
  const prev = stops[index - 1];
  const next = stops[index + 1];

  if (
    (prev === undefined || nextPos >= prev.position) &&
    (next === undefined || nextPos <= next.position)
  ) {
    return stops.map((stop, i) => {
      if (i === index - 1) {
        return withOptionalHint(
          Struct.omit(stop, ["hint"]),
          rescaleHint(stop.hint, stop.position, current.position, stop.position, nextPos),
          nextPos,
        );
      }

      if (i === index) {
        return withOptionalHint(
          { color: stop.color, opacity: stop.opacity, position: nextPos },
          next === undefined
            ? undefined
            : rescaleHint(stop.hint, current.position, next.position, nextPos, next.position),
          next?.position,
        );
      }

      return stop;
    });
  }

  const tagged = stops.map((stop, i) => ({
    id: i,
    stop: i === index ? { ...Struct.omit(stop, ["hint"]), position: nextPos } : stop,
  }));

  tagged.sort((a, b) => a.stop.position - b.stop.position);

  return tagged.map((entry, i) => {
    const after = tagged[i + 1];
    const sameSpan = after !== undefined && after.id === entry.id + 1;

    return withOptionalHint(
      Struct.omit(entry.stop, ["hint"]),
      sameSpan ? entry.stop.hint : undefined,
      after?.stop.position,
    );
  });
}

/** Remove a stop while clearing any hint that pointed at it or would dangle on the last stop. */
export function removeStop(stops: Gradient["stops"], index: number): Gradient["stops"] {
  if (stops.length <= 2 || index < 0 || index >= stops.length) return stops;
  const spliced = stops.toSpliced(index, 1);

  if (index === 0) return spliced;

  return spliced.map((stop, i) => (i === index - 1 ? Struct.omit(stop, ["hint"]) : stop));
}

function linearLineLength(angle: number, width: number, height: number): number {
  const normalized = normalizeAngle(angle);

  if (normalized === 0 || normalized === 180) return height;

  if (normalized === 90 || normalized === 270) return width;
  const rad = (normalized * Math.PI) / 180;

  return Math.abs(width * Math.sin(rad)) + Math.abs(height * Math.cos(rad));
}

/**
 * Rotate a linear gradient by a quarter turn while preserving its pixel span length.
 *
 * On a tall layer the line gets shorter, so its stops move past 0% and 100% as Paper's do.
 * Normalizes 0° to 180° and 270° to 90° by reversing stops and hints, matching Paper's cycle.
 */
export function rotateLinearGradient(
  gradient: Extract<Gradient, { readonly kind: "linear" }>,
  size?: GradientBox,
): Extract<Gradient, { readonly kind: "linear" }> {
  const nextAngle = normalizeAngle(gradient.angle - 90);
  const w = size && size.width > 0 ? size.width : 100;
  const h = size && size.height > 0 ? size.height : 100;
  const oldLength = linearLineLength(gradient.angle, w, h);
  const newLength = linearLineLength(nextAngle, w, h);
  const ratio = oldLength > 0 && newLength > 0 ? oldLength / newLength : 1;

  const mapped = mapStops(gradient.stops, (value) =>
    clamp(50 + (value - 50) * ratio, -gradientReach, gradientReach),
  );

  if (nextAngle === 0 || nextAngle === 270) {
    return {
      ...gradient,
      angle: nextAngle === 0 ? 180 : 90,
      stops: reverseStops(mapped),
    };
  }

  return { ...gradient, angle: nextAngle, stops: mapped };
}
