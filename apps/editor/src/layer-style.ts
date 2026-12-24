import type { CSSProperties } from "react";
import { visibleStroke, type Layer } from "@draftroom/core";
import { radiusStyle } from "./corners.ts";
import { axis, flowAxis } from "./geometry.ts";
import { sizeStyle } from "./sizing.ts";

/** Keep positioning, paint and layout consistent between the stage and standalone HTML. */
export function layerStyle(node: Layer, parent: Layer | undefined): CSSProperties {
  const free = flowAxis(parent, node) === undefined;
  const border = visibleStroke(node.border);
  const glyphs = visibleStroke(node.textStroke);

  return {
    position: free ? "absolute" : "relative",
    ...sizeStyle(node, parent),
    zIndex: node.pins != null && axis(parent) !== undefined ? 1 : undefined,
    left: free ? node.x : undefined,
    top: free ? node.y : undefined,
    transform: "rotate(" + String(node.rotation) + "deg)",
    opacity: node.opacity,
    border: border === undefined ? undefined : String(border.width) + "px solid " + border.color,
    color:
      node.kind === "Text" ? (node.fillEnabled === false ? "transparent" : node.fill) : undefined,
    paintOrder: glyphs === undefined ? undefined : "stroke",
    WebkitTextStrokeWidth: glyphs === undefined ? undefined : String(glyphs.width) + "px",
    WebkitTextStrokeColor: glyphs?.color,
    borderRadius: node.kind === "Ellipse" ? "50%" : radiusStyle(node.radius),
    background:
      node.kind === "Text" || node.group === true || node.fillEnabled === false
        ? undefined
        : node.fill,
  };
}

export function frameStyle(node: Layer): CSSProperties {
  const direction = axis(node);
  const layout = node.layout;
  const wrap = direction !== undefined && layout?.wrap?.enabled === true ? layout.wrap : undefined;
  const gap = layout?.gap;

  const spacing =
    wrap && gap !== undefined
      ? (direction === "row" ? [wrap.gap, gap] : [gap, wrap.gap])
          .map((value) => String(value) + "px")
          .join(" ")
      : gap;

  return {
    overflow: node.overflow === "scroll" ? "auto" : (node.overflow ?? "hidden"),
    display: direction === undefined ? undefined : "flex",
    flexDirection: direction,
    padding: direction === undefined ? undefined : node.layout?.padding,
    flexWrap: wrap ? "wrap" : undefined,
    alignContent: wrap?.align,
    gap: spacing,
    alignItems: node.layout?.align,
    justifyContent: node.layout?.justify,
  };
}
