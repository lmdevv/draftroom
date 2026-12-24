import type { CSSProperties } from "react";
import type { Layer } from "@draftroom/core";
import { axis, flowAxis } from "./geometry.ts";
import { sizeStyle } from "./sizing.ts";

/** Keep positioning, paint and layout consistent between the stage and standalone HTML. */
export function layerStyle(node: Layer, parent: Layer | undefined): CSSProperties {
  const free = flowAxis(parent, node) === undefined;

  return {
    position: free ? "absolute" : "relative",
    ...sizeStyle(node, parent),
    zIndex: node.pins != null && axis(parent) !== undefined ? 1 : undefined,
    left: free ? node.x : undefined,
    top: free ? node.y : undefined,
    transform: "rotate(" + String(node.rotation) + "deg)",
    opacity: node.opacity,
    border:
      node.border === undefined
        ? undefined
        : String(node.border.width) + "px solid " + node.border.color,
    borderRadius: node.kind === "Ellipse" ? "50%" : node.radius,
    background:
      node.kind === "Text" || node.group === true || node.fillEnabled === false
        ? undefined
        : node.fill,
  };
}

export function frameStyle(node: Layer): CSSProperties {
  const direction = axis(node);

  return {
    overflow: node.overflow === "scroll" ? "auto" : (node.overflow ?? "hidden"),
    display: direction === undefined ? undefined : "flex",
    flexDirection: direction,
    padding: direction === undefined ? undefined : node.layout?.padding,
    gap: node.layout?.gap,
    alignItems: node.layout?.align,
    justifyContent: node.layout?.justify,
  };
}
