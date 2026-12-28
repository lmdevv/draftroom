import { Struct } from "effect";
import { edgeVisible, visibleStroke } from "./paints.ts";
import type { Border, BorderEdge, Layer } from "./model.ts";
import { paintColor } from "./paint-css.ts";

function edgeWidth(edge: BorderEdge) {
  return edgeVisible(edge) ? edge.width : 0;
}

function widths(border: Layer["border"], scale: number) {
  const line = visibleStroke(border);

  if (!line) return { top: 0, right: 0, bottom: 0, left: 0 };
  const top = edgeWidth(line);

  return {
    top: top * scale,
    right: (line.sides ? edgeWidth(line.sides.right) : top) * scale,
    bottom: (line.sides ? edgeWidth(line.sides.bottom) : top) * scale,
    left: (line.sides ? edgeWidth(line.sides.left) : top) * scale,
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

/** Stroke width painted beyond the layer box on each edge. */
export function borderOutsets(border: Layer["border"]) {
  return widths(border, 1 - insideShare[border?.placement ?? "inside"]);
}

function edgeCss(edge: BorderEdge) {
  return String(edge.width) + "px " + (edge.style ?? "solid") + " " + paintColor(edge);
}

/** Border declarations for one uniform edge or the visible sides of independent edges. */
export function paintedBorder(border: Border) {
  if (!border.sides) return edgeVisible(border) ? { border: edgeCss(border) } : {};

  return {
    ...(edgeVisible(border) && { borderTop: edgeCss(border) }),
    ...(edgeVisible(border.sides.right) && { borderRight: edgeCss(border.sides.right) }),
    ...(edgeVisible(border.sides.bottom) && { borderBottom: edgeCss(border.sides.bottom) }),
    ...(edgeVisible(border.sides.left) && { borderLeft: edgeCss(border.sides.left) }),
  };
}

/** Reserve the inside share of a centered border without painting it. */
export function borderSpace(border: Layer["border"]) {
  const inside = borderInsets(border);

  return {
    borderStyle: "solid" as const,
    borderColor: "transparent",
    borderWidth: [inside.top, inside.right, inside.bottom, inside.left]
      .map((value) => String(value) + "px")
      .join(" "),
  };
}

/** Border declarations on the layer itself. Outside borders paint on an overlay instead. */
export function borderStyle(border: Layer["border"]) {
  const line = visibleStroke(border);

  if (!line) return {};

  if (line.placement === "outside") return {};

  return line.placement === "center" ? borderSpace(line) : paintedBorder(line);
}

/** The order in which a border gains its sides. */
const gainOrder = ["top", "bottom", "left", "right"] as const;

/**
 * One more side for a border, as Paper adds it: a copy of the first side that is there, or 1 px
 * on top. A border with four sides switches between one shared edge and four separate ones.
 */
export function addBorderSide(border: Border) {
  const top: BorderEdge = Struct.pick(border, [
    "width",
    "color",
    "colorToken",
    "style",
    "opacity",
    "visible",
  ]);

  const uniform = Struct.omit(top, ["visible"]);

  const { right, bottom, left } = border.sides ?? {
    right: uniform,
    bottom: uniform,
    left: uniform,
  };

  const edges: Readonly<Record<(typeof gainOrder)[number], BorderEdge>> = {
    top,
    right,
    bottom,
    left,
  };

  const shared = { ...Struct.pick(border, ["placement"]), enabled: true };
  const first = gainOrder.find((side) => edges[side].width > 0);
  const missing = gainOrder.find((side) => edges[side].width <= 0);

  if (missing === undefined) {
    const joined: Border = { ...shared, ...uniform };
    const split: Border = { ...shared, ...top, sides: { right, bottom, left } };

    return { side: "top" as const, border: border.sides ? joined : split };
  }

  const added =
    first === undefined ? { ...uniform, width: 1 } : Struct.omit(edges[first], ["visible"]);

  const { top: main, ...sides } = { ...edges, [missing]: added };
  const next: Border = { ...shared, ...main, sides };

  return { side: missing, border: next };
}
