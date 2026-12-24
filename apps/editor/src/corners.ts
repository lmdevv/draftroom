import type { Layer } from "@draftroom/core";
import { Predicate } from "effect";

type Radius = Layer["radius"];

type Corners = Exclude<Radius, number>;

/** Preserve the visible shape when switching to independent editing. */
export function expandedCorners(radius: Radius): Corners {
  return Predicate.isNumber(radius)
    ? { topLeft: radius, topRight: radius, bottomRight: radius, bottomLeft: radius }
    : radius;
}

/** CSS orders corners clockwise from the top left. */
export function radiusStyle(radius: Radius): number | string {
  if (Predicate.isNumber(radius)) return radius;

  return [radius.topLeft, radius.topRight, radius.bottomRight, radius.bottomLeft]
    .map((value) => String(value) + "px")
    .join(" ");
}

/** Decode one to four circular pixel radii, including CSS unitless zero. */
export function parseRadius(parts: readonly (number | string)[]): Radius | undefined {
  if (parts.length === 0 || parts.length > 4) return undefined;
  const values: number[] = [];

  for (const part of parts) {
    if (Predicate.isString(part) && !/^(?:0|[+-]?(?:\d+(?:\.\d+)?|\.\d+)px)$/i.test(part))
      return undefined;
    const value = Predicate.isNumber(part) ? part : Number.parseFloat(part);

    if (!Number.isFinite(value) || value < 0) return undefined;
    values.push(Math.max(0, value));
  }

  const topLeft = values[0];

  if (topLeft === undefined) return undefined;

  const topRight = values[1] ?? topLeft;
  const bottomRight = values[2] ?? topLeft;
  const bottomLeft = values[3] ?? topRight;

  return values.every((value) => value === topLeft)
    ? topLeft
    : { topLeft, topRight, bottomRight, bottomLeft };
}
