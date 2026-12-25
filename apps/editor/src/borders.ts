import { expandedCorners } from "./corners.ts";
import { visibleStroke, type Border, type BorderEdge, type Layer } from "@draftroom/core";
import type { CSSProperties } from "react";
import { paintColor } from "./paint-css.ts";

function widths(border: Layer["border"], scale: number) {
  const line = visibleStroke(border);
  const top = line?.width ?? 0;

  return {
    top: top * scale,
    right: (line?.sides?.right.width ?? top) * scale,
    bottom: (line?.sides?.bottom.width ?? top) * scale,
    left: (line?.sides?.left.width ?? top) * scale,
  };
}

const insideShare = { inside: 1, center: 0.5, outside: 0 };

/** The layout box starts at the inner edge of the painted stroke. */
export function borderInsets(border: Layer["border"]) {
  const inset = widths(border, insideShare[border?.placement ?? "inside"]);

  if (border?.placement !== "center") return inset;

  // CSS snaps fractional borders to device pixels. Reserve whole pixels inside and paint the full stroke separately.
  return {
    top: Math.floor(inset.top),
    right: Math.floor(inset.right),
    bottom: Math.floor(inset.bottom),
    left: Math.floor(inset.left),
  };
}

export function borderOutsets(border: Layer["border"]) {
  return widths(border, 1 - insideShare[border?.placement ?? "inside"]);
}

function edgeCss(edge: BorderEdge) {
  return String(edge.width) + "px " + (edge.style ?? "solid") + " " + paintColor(edge);
}

export function paintedBorder(border: Border): CSSProperties {
  if (!border.sides) return { border: edgeCss(border) };

  return {
    borderTop: edgeCss(border),
    borderRight: edgeCss(border.sides.right),
    borderBottom: edgeCss(border.sides.bottom),
    borderLeft: edgeCss(border.sides.left),
  };
}

export function borderSpace(border: Layer["border"]): CSSProperties {
  const inside = borderInsets(border);

  return {
    borderStyle: "solid",
    borderColor: "transparent",
    borderWidth: [inside.top, inside.right, inside.bottom, inside.left]
      .map((value) => String(value) + "px")
      .join(" "),
  };
}

export function borderStyle(border: Layer["border"]): CSSProperties {
  const line = visibleStroke(border);

  if (!line) return {};

  if (line.placement === "outside") return {};

  return line.placement === "center" ? borderSpace(line) : paintedBorder(line);
}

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
    top: -inside.top - outside.top,
    right: -inside.right - outside.right,
    bottom: -inside.bottom - outside.bottom,
    left: -inside.left - outside.left,
    ...paintedBorder(line),
  };
}
