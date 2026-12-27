import type { Layer, Point } from "@draftroom/core";

export type PinLine = { readonly from: Point; readonly to: Point };

type Size = Pick<Layer, "width" | "height">;

type Side = "start" | "end";

const crossArm = 8;

/** A Stretch layer keeps a part of its frame on each side, so no side holds it at a distance. */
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
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));

  return {
    x: Math.min(width / 2 / cos, height / 2 / sin),
    y: Math.min(height / 2 / cos, width / 2 / sin),
  };
}

/**
 * Lines from a layer to the sides of its frame that it is pinned to, and a small cross on a
 * centered layer. They lie in the frame's own space, like the layer's position.
 */
export function pinLines(layer: Layer, frame: Size, zoom: number): readonly PinLine[] {
  const { horizontal, vertical } = layer.pins ?? { horizontal: "start", vertical: "start" };
  const x = layer.x + layer.width / 2;
  const y = layer.y + layer.height / 2;
  const edge = reach(layer);
  const arm = crossArm / zoom;
  const lines: PinLine[] = [];

  for (const side of pinnedSides(horizontal)) {
    const from = side === "start" ? 0 : frame.width;
    const to = side === "start" ? x - edge.x : x + edge.x;

    if (side === "start" ? to > from : to < from)
      lines.push({ from: { x: from, y }, to: { x: to, y } });
  }

  for (const side of pinnedSides(vertical)) {
    const from = side === "start" ? 0 : frame.height;
    const to = side === "start" ? y - edge.y : y + edge.y;

    if (side === "start" ? to > from : to < from)
      lines.push({ from: { x, y: from }, to: { x, y: to } });
  }

  if (horizontal === "center") lines.push({ from: { x: x - arm, y }, to: { x: x + arm, y } });

  if (vertical === "center") lines.push({ from: { x, y: y - arm }, to: { x, y: y + arm } });

  return lines;
}
