import { Predicate, Struct } from "effect";
import { borderInsets } from "./borders.ts";
import { hasStack } from "./fill-css.ts";
import type { Border, Layer, LayerId } from "./model.ts";
import { visibleOutline } from "./outline.ts";
import { visibleStroke } from "./paints.ts";
import { canStyleLayer, isFillEnabled } from "./svg-group.ts";

const clearEdge = (width: number) => ({ width, color: "#000000", opacity: 0 });

/** A border takes room inside its layer. Hidden, it keeps that room, so nothing in the group moves. */
function emptyBorder(border: Border | undefined): Border | undefined {
  const { top, right, bottom, left } = borderInsets(border);

  if (Math.max(top, right, bottom, left) === 0) return undefined;
  const uniform: Border = { ...clearEdge(top), enabled: true };

  return top === right && top === bottom && top === left
    ? uniform
    : {
        ...uniform,
        sides: { right: clearEdge(right), bottom: clearEdge(bottom), left: clearEdge(left) },
      };
}

/** A `<g>` with a rounded clip path. Its corners belong to the picture, and nobody chose them. */
function isImportedClip(group: Layer): boolean {
  return (
    group.fillEnabled === undefined &&
    group.overflow !== "visible" &&
    Predicate.isNumber(group.radius) &&
    group.numberBindings === undefined
  );
}

/** Whether a group has a style of its own that would show if the group were an SVG. */
export function hasGroupStyles(group: Layer): boolean {
  return (
    isFillEnabled(group) ||
    hasStack(group) ||
    visibleStroke(group.border) !== undefined ||
    visibleOutline(group.outline) !== undefined ||
    group.shadows?.some((shadow) => shadow.visible) === true ||
    (!isImportedClip(group) && group.radius !== 0)
  );
}

const undrawn = new WeakMap<Layer, Layer>();

/** The layer as it is drawn, on the canvas and in every export: see {@link canStyleLayer}. */
export function drawnLayer(layer: Layer, svgGroups: ReadonlySet<LayerId>): Layer {
  if (canStyleLayer(layer, svgGroups) || !hasGroupStyles(layer)) return layer;
  const cached = undrawn.get(layer);

  if (cached !== undefined) return cached;
  const border = emptyBorder(layer.border);
  const opacity = layer.tokenBindings?.opacity;

  const plain: Layer = {
    ...Struct.omit(layer, [
      "fillToken",
      "fillBlendMode",
      "fillStack",
      "border",
      "outline",
      "shadows",
      "shadowType",
      "numberBindings",
      "tokenBindings",
    ]),
    ...(layer.fillEnabled !== undefined && { fillEnabled: false }),
    radius: isImportedClip(layer) ? layer.radius : 0,
    ...(border !== undefined && { border }),
    ...(opacity !== undefined && { tokenBindings: { opacity } }),
  };

  undrawn.set(layer, plain);

  return plain;
}
