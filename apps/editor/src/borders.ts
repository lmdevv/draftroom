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

/** What a border leaves of a corner, to a thousandth of a pixel. */
const less = (radius: number, inset: number) =>
  String(Number(Math.max(0, radius - inset).toFixed(3))) + "px";

/** How much of both ends fits on a side. */
const share = (side: number, first: number, second: number) =>
  Math.max(first, second) > side ? side / Math.max(first, second) : 1;

/** Radii of the layer's own box. CSS shrinks all of them together when two do not fit on a side. */
function usedCorners(node: Layer) {
  const { topLeft, topRight, bottomRight, bottomLeft } = expandedCorners(node.radius);

  const fit = Math.min(
    share(node.width, topLeft + topRight, bottomLeft + bottomRight),
    share(node.height, topLeft + bottomLeft, topRight + bottomRight),
  );

  return {
    topLeft: topLeft * fit,
    topRight: topRight * fit,
    bottomRight: bottomRight * fit,
    bottomLeft: bottomLeft * fit,
  };
}

/**
 * Corners of the area inside a border. A browser gives them to the background of the layer itself,
 * but a box placed in that area needs them spelled out.
 */
export function innerRadius(node: Layer): string {
  const line = visibleStroke(node.border);
  const inside = borderInsets(line);
  const { top, right, bottom, left } = inside;

  if (Math.max(top, right, bottom, left) === 0) return "inherit";

  if (node.kind === "Ellipse") {
    // An even border leaves a smaller ellipse, whatever the size.
    if (top === bottom && left === right) return "inherit";
    const [x, y] = [node.width / 2, node.height / 2];

    return (
      [less(x, left), less(x, right), less(x, right), less(x, left)].join(" ") +
      " / " +
      [less(y, top), less(y, top), less(y, bottom), less(y, bottom)].join(" ")
    );
  }

  if (node.radius === 0) return "inherit";
  const { topLeft, topRight, bottomRight, bottomLeft } = usedCorners(node);

  const horizontal = [
    less(topLeft, left),
    less(topRight, right),
    less(bottomRight, right),
    less(bottomLeft, left),
  ];

  const vertical = [
    less(topLeft, top),
    less(topRight, top),
    less(bottomRight, bottom),
    less(bottomLeft, bottom),
  ];

  const [first = "0px"] = horizontal;

  return [...horizontal, ...vertical].every((radius) => radius === first)
    ? first
    : horizontal.join(" ") + " / " + vertical.join(" ");
}

/** A fitted frame with a minimum height aligns its children in that height, inside the border. */
export function innerMinHeight(node: Layer): number | undefined {
  const sizing = node.heightSizing;

  if (sizing?.mode !== "hug" || sizing.min == null) return undefined;
  const inside = borderInsets(node.border);

  return Math.max(0, sizing.min - inside.top - inside.bottom);
}
