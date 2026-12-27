import type { Layer, Point } from "@draftroom/core";

export type PinLine = { readonly from: Point; readonly to: Point };

type Size = Pick<Layer, "width" | "height">;

type Side = "start" | "end";

const crossArm = 8;

const edgeEpsilon = 1e-6;

const trigZero = 1e-12;

/** A Scale layer keeps a proportion of its frame on each side, so no side holds it at a fixed distance. */
function pinnedSides(pin: NonNullable<Layer["pins"]>["horizontal"]): readonly Side[] {
  switch (pin) {
    case "start":
      return ["start"];
    case "end":
      return ["end"];
    case "stretch":
      return ["start", "end"];
    case "center":
    case "scale":
      return [];
  }

  return pin satisfies never;
}

/** How far a turned box reaches from its center along each axis of its parent. */
function reach({ width, height, rotation }: Layer): Point {
  const angle = (rotation * Math.PI) / 180;
  const rawCos = Math.abs(Math.cos(angle));
  const rawSin = Math.abs(Math.sin(angle));
  const cos = rawCos < trigZero ? 0 : rawCos;
  const sin = rawSin < trigZero ? 0 : rawSin;

  return {
    x: Math.min(cos === 0 ? Infinity : width / 2 / cos, sin === 0 ? Infinity : height / 2 / sin),
    y: Math.min(cos === 0 ? Infinity : height / 2 / cos, sin === 0 ? Infinity : width / 2 / sin),
  };
}

/**
 * Lines from a layer to the sides of its frame that it is pinned to, and a small cross on a
 * centered layer. They lie in the frame's visible content box, shifted by any frame scroll offset.
 */
export function pinLines(
  layer: Layer,
  frame: Size,
  zoom: number,
  scroll: Point = { x: 0, y: 0 },
): readonly PinLine[] {
  const { horizontal, vertical } = layer.pins ?? { horizontal: "start", vertical: "start" };
  const x = layer.x - scroll.x + layer.width / 2;
  const y = layer.y - scroll.y + layer.height / 2;
  const edge = reach(layer);
  const arm = crossArm / zoom;
  const lines: PinLine[] = [];

  for (const side of pinnedSides(horizontal)) {
    const from = side === "start" ? 0 : frame.width;
    const to = side === "start" ? x - edge.x : x + edge.x;

    if (side === "start" ? to - from > edgeEpsilon : from - to > edgeEpsilon)
      lines.push({ from: { x: from, y }, to: { x: to, y } });
  }

  for (const side of pinnedSides(vertical)) {
    const from = side === "start" ? 0 : frame.height;
    const to = side === "start" ? y - edge.y : y + edge.y;

    if (side === "start" ? to - from > edgeEpsilon : from - to > edgeEpsilon)
      lines.push({ from: { x, y: from }, to: { x, y: to } });
  }

  if (horizontal === "center") lines.push({ from: { x: x - arm, y }, to: { x: x + arm, y } });

  if (vertical === "center") lines.push({ from: { x, y: y - arm }, to: { x, y: y + arm } });

  return lines;
}
