import { Predicate } from "effect";
import {
  colorSpaceOf,
  defaultShaderFill,
  displayP3,
  isShaderFill,
  isShaderKind,
  oklch,
  parseColor,
  shaderPrimaryColors,
  toDisplayP3,
  toOklch,
  toSrgbHex,
  type DefaultShaderOptions,
  type ImageFill,
  type Layer,
  type ShaderFill,
  type ShaderKind,
} from "@draftroom/core";
import { paintColor } from "./paint-css.ts";

/** Only stop-based paints can be edited with the gradient handles. */
export type Gradient = Exclude<Layer["fill"], string | ImageFill | ShaderFill>;

/** Narrow a layer paint before reading gradient geometry or stops. */
export function isGradient(fill: Layer["fill"]): fill is Gradient {
  return (
    !Predicate.isString(fill) &&
    (fill.kind === "linear" || fill.kind === "radial" || fill.kind === "conic")
  );
}

export type ColorStop = Gradient["stops"][number];

function geometry(gradient: Gradient) {
  if (gradient.kind === "linear") return String(gradient.angle) + "deg";
  const center = " at " + String(gradient.x) + "% " + String(gradient.y) + "%";

  return gradient.kind === "radial"
    ? gradient.contour + center
    : "from " + String(gradient.angle) + "deg" + center;
}

/** Use the same CSS for the stage, gradient controls and standalone output. */
export function gradientCss(gradient: Gradient, opacity = 1): string {
  const stops = gradient.stops.map(
    (stop) =>
      paintColor({ color: stop.color, opacity: stop.opacity * opacity }) +
      " " +
      String(stop.position) +
      "%",
  );

  return gradient.kind + "-gradient(" + [geometry(gradient), ...stops].join(", ") + ")";
}

function isLightColor(color: string): boolean {
  const parsed = parseColor(color);

  if (parsed.colorSpace === "oklch") return parsed.components[0] > 0.6;

  return parsed.components.reduce((a, b) => a + b, 0) > 1.5;
}

function initialStops(color: string): Gradient["stops"] {
  const light = isLightColor(color);

  return [
    { position: 0, color, opacity: 1 },
    { position: 100, color: light ? "#000000" : "#ffffff", opacity: 1 },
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

/** Keep shared geometry, colors, or stops when the user changes the fill type. */
export function changeFill(
  fill: Layer["fill"],
  kind: Gradient["kind"] | ShaderKind | "solid",
): Layer["fill"] {
  if (isShaderKind(kind)) {
    if (isShaderFill(fill)) {
      if (fill.kind === kind) return fill;

      let seed: DefaultShaderOptions = {};

      if (fill.colors !== undefined) seed = { ...seed, colors: fill.colors };

      if (fill.image !== undefined) seed = { ...seed, image: fill.image };

      return defaultShaderFill(kind, seed);
    }

    if (!Predicate.isString(fill) && fill.kind === "image")
      return defaultShaderFill(kind, { image: fill.src });

    if (Predicate.isString(fill)) {
      const hex = toSrgbHex(fill);
      const light = isLightColor(fill);

      return defaultShaderFill(kind, { colors: [hex, light ? "#1f2430" : "#f4e8c1"] });
    }

    if (isGradient(fill)) {
      const colors = fill.stops.slice(0, 4).map((stop) => toSrgbHex(stop.color));

      return defaultShaderFill(kind, { colors });
    }

    return defaultShaderFill(kind);
  }

  if (isShaderFill(fill)) {
    const colors = shaderPrimaryColors(fill);

    if (kind === "solid") return colors[0] ?? "#9d9bff";
    const stops = stopsFromColors(colors);

    if (kind === "linear") return { kind, angle: 90, stops };

    return kind === "conic"
      ? { kind, x: 50, y: 50, angle: 90, stops }
      : { kind, x: 50, y: 50, contour: "ellipse", stops };
  }

  if (!Predicate.isString(fill) && fill.kind === "image") return changeFill("#9d9bff", kind);
  const solid = Predicate.isString(fill);

  if (kind === "solid") return solid ? fill : (fill.stops[0]?.color ?? "#000000");
  const stops = solid ? initialStops(fill) : fill.stops;
  const angle = solid || fill.kind === "radial" ? 90 : fill.angle;

  if (kind === "linear") return { kind, angle, stops };
  const x = solid || fill.kind === "linear" ? 50 : fill.x;
  const y = solid || fill.kind === "linear" ? 50 : fill.y;

  return kind === "conic"
    ? { kind, x, y, angle, stops }
    : { kind, x, y, contour: "ellipse", stops };
}

function interpolate(left: string, right: string, weight: number) {
  const mix = (a: number, b: number) => a + (b - a) * weight;

  if (colorSpaceOf(left) === "srgb" && colorSpaceOf(right) === "srgb") {
    // Keep the original byte arithmetic at half-step rounding boundaries.
    const a = parseColor(left).components;
    const b = parseColor(right).components;

    const byte = (i: 0 | 1 | 2) =>
      Math.round(mix(a[i] * 255, b[i] * 255))
        .toString(16)
        .padStart(2, "0");

    return "#" + byte(0) + byte(1) + byte(2);
  }

  if (colorSpaceOf(left) === "oklch" || colorSpaceOf(right) === "oklch") {
    const [l1, c1, h1] = parseColor(toOklch(left)).components;
    const [l2, c2, h2] = parseColor(toOklch(right)).components;
    const L = mix(l1, l2);
    const C = mix(c1, c2);
    let H = h1;

    if (c1 < 1e-6) H = h2;
    else if (c2 < 1e-6) H = h1;
    else {
      let delta = ((h2 - h1 + 540) % 360) - 180;

      if (delta < -180) delta += 360;
      H = h1 + delta * weight;
    }

    return oklch([L, C, H]);
  }

  const a = parseColor(toDisplayP3(left)).components;
  const b = parseColor(toDisplayP3(right)).components;

  return displayP3([mix(a[0], b[0]), mix(a[1], b[1]), mix(a[2], b[2])]);
}

/** Split the longest span with a sampled color or interpolate using premultiplied channels in the wider space. */
export function addStop(stops: Gradient["stops"], sample?: string): Gradient["stops"] {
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

  const total = left.opacity + right.opacity;
  const weight = total === 0 ? 0.5 : right.opacity / total;

  const color = sample ?? interpolate(left.color, right.color, weight);

  return stops.toSpliced(insert, 0, {
    position: (left.position + right.position) / 2,
    opacity: sample === undefined ? total / 2 : 1,
    color,
  });
}
