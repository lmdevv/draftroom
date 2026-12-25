import { Predicate } from "effect";
import { colorSpaceOf, displayP3, parseColor, toDisplayP3, type Layer } from "@draftroom/core";
import { paintColor } from "./paint-css.ts";

/** Only stop-based paints can be edited with the gradient handles. */
export type Gradient = Exclude<Layer["fill"], string | { kind: "image" }>;

/** Narrow a layer paint before reading gradient geometry or stops. */
export function isGradient(fill: Layer["fill"]): fill is Gradient {
  return !Predicate.isString(fill) && fill.kind !== "image";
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

function initialStops(color: string): Gradient["stops"] {
  const channels = parseColor(color).components;
  const light = channels.reduce((a, b) => a + b, 0) > 1.5;

  return [
    { position: 0, color, opacity: 1 },
    { position: 100, color: light ? "#000000" : "#ffffff", opacity: 1 },
  ];
}

/** Keep shared geometry and stops when the user changes the fill type. */
export function changeFill(fill: Layer["fill"], kind: Gradient["kind"] | "solid"): Layer["fill"] {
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
