import {
  borderInsets,
  borderOutsets,
  expandedCorners,
  paintedBorder,
  visibleStroke,
  type Layer,
} from "@draftroom/core";
import type { CSSProperties } from "react";

export { borderInsets, borderOutsets, borderSpace } from "@draftroom/core";

const arc = (radius: number, extra: number) => String(radius === 0 ? 0 : radius + extra) + "px";

function outerCorners(node: Layer, outside: ReturnType<typeof borderOutsets>) {
  if (node.kind === "Ellipse") return "50%";
  const { topLeft, topRight, bottomRight, bottomLeft } = expandedCorners(node.radius);

  const horizontal = [
    arc(topLeft, outside.left),
    arc(topRight, outside.right),
    arc(bottomRight, outside.right),
    arc(bottomLeft, outside.left),
  ];

  const vertical = [
    arc(topLeft, outside.top),
    arc(topRight, outside.top),
    arc(bottomRight, outside.bottom),
    arc(bottomLeft, outside.bottom),
  ];

  return horizontal.join(" ") + " / " + vertical.join(" ");
}

const negate = (value: number) => (value === 0 ? 0 : -value);

/** An absolute edge can straddle the layer without changing its size or clipping the frame contents. */
export function borderOverlay(node: Layer): CSSProperties | undefined {
  if (node.path) return undefined;
  const line = visibleStroke(node.border);

  if (!line || (line.placement !== "outside" && line.placement !== "center")) return undefined;
  const inside = borderInsets(line);
  const outside = borderOutsets(line);

  return {
    position: "absolute",
    boxSizing: "border-box",
    pointerEvents: "none",
    borderRadius: outerCorners(node, outside),
    top: negate(inside.top + outside.top),
    right: negate(inside.right + outside.right),
    bottom: negate(inside.bottom + outside.bottom),
    left: negate(inside.left + outside.left),
    ...paintedBorder(line),
  };
}

const less = (radius: number, inset: number) => String(Math.max(0, radius - inset)) + "px";

/** Corners of the area inside a border on the layer itself. An overlay border leaves them as they are. */
export function innerRadius(node: Layer): string {
  const line = visibleStroke(node.border);

  if (node.radius === 0 || !line || (line.placement ?? "inside") !== "inside") return "inherit";
  const inside = borderInsets(line);
  const { topLeft, topRight, bottomRight, bottomLeft } = expandedCorners(node.radius);

  const horizontal = [
    less(topLeft, inside.left),
    less(topRight, inside.right),
    less(bottomRight, inside.right),
    less(bottomLeft, inside.left),
  ];

  const vertical = [
    less(topLeft, inside.top),
    less(topRight, inside.top),
    less(bottomRight, inside.bottom),
    less(bottomLeft, inside.bottom),
  ];

  return horizontal.join(" ") + " / " + vertical.join(" ");
}

/** A fitted frame with a minimum height aligns its children in that height, inside the border. */
export function innerMinHeight(node: Layer): number | undefined {
  const sizing = node.heightSizing;

  if (sizing?.mode !== "hug" || sizing.min == null) return undefined;
  const inside = borderInsets(node.border);

  return Math.max(0, sizing.min - inside.top - inside.bottom);
}
