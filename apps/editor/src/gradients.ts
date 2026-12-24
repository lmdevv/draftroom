import { Predicate } from "effect";
import type { Layer } from "@draftroom/core";

export type Gradient = Exclude<Layer["fill"], string>;

export type ColorStop = Gradient["stops"][number];

/** Preserve fractional opacity separately from the editable sRGB color. */
function stopColor({ color, opacity }: ColorStop): string {
  if (opacity === 1) return color;
  const rgb = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16));

  return "rgba(" + rgb.join(", ") + ", " + String(opacity) + ")";
}

function geometry(gradient: Gradient) {
  if (gradient.kind === "linear") return String(gradient.angle) + "deg";
  const center = " at " + String(gradient.x) + "% " + String(gradient.y) + "%";

  return gradient.kind === "radial"
    ? gradient.contour + center
    : "from " + String(gradient.angle) + "deg" + center;
}

/** Use the same CSS for the stage, gradient controls and standalone output. */
export function gradientCss(gradient: Gradient): string {
  const stops = gradient.stops.map((stop) => stopColor(stop) + " " + String(stop.position) + "%");

  return gradient.kind + "-gradient(" + [geometry(gradient), ...stops].join(", ") + ")";
}

function initialStops(color: string): Gradient["stops"] {
  const channels = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16));
  const light = channels.reduce((a, b) => a + b, 0) > 3 * 127.5;

  return [
    { position: 0, color, opacity: 1 },
    { position: 100, color: light ? "#000000" : "#ffffff", opacity: 1 },
  ];
}

/** Keep shared geometry and stops when the user changes the fill type. */
export function changeFill(fill: Layer["fill"], kind: Gradient["kind"] | "solid"): Layer["fill"] {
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

/** Split the longest span with a sampled color or interpolate using premultiplied sRGB. */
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

  const color =
    "#" +
    [1, 3, 5]
      .map((index) => {
        const a = Number.parseInt(left.color.slice(index, index + 2), 16);
        const b = Number.parseInt(right.color.slice(index, index + 2), 16);

        return Math.round(a + (b - a) * weight)
          .toString(16)
          .padStart(2, "0");
      })
      .join("");

  return stops.toSpliced(insert, 0, {
    position: (left.position + right.position) / 2,
    opacity: sample === undefined ? total / 2 : 1,
    color: sample ?? color,
  });
}
