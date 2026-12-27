import {
  clearAxisItemStyles,
  constrained,
  fixedDimensions,
  flowAxis,
  typographyOf,
  type Layer,
  type Patch,
  type Point,
} from "@draftroom/core";

export { fixedDimensions, freezeFill } from "@draftroom/core";

/**
 * The styles of a layer that got a size by hand. `flex-grow` and the like would overrule a size
 * along the stack, so that side gives them up.
 */
export function sizedByHand(layer: Layer, parent: Layer | undefined, patch: Patch): Patch {
  const direction = layer.pins == null ? parent?.layout?.direction : undefined;
  const side = direction === "row" ? "width" : "height";

  if ((direction !== "row" && direction !== "column") || patch[side] === undefined) return patch;

  return { ...clearAxisItemStyles(layer, direction, side, "fixed"), ...patch };
}

/** Keep the local top left in place as the center of a rotated layer moves. */
export function resizeFromCorner(
  layer: Layer,
  parent: Layer | undefined,
  nextWidth: number,
  nextHeight: number,
): Patch | undefined {
  const width = nextWidth === layer.width ? layer.width : constrained(nextWidth, layer.widthSizing);

  const height =
    nextHeight === layer.height ? layer.height : constrained(nextHeight, layer.heightSizing);

  if (width === layer.width && height === layer.height) return undefined;

  const dimensions = fixedDimensions(
    layer,
    width === layer.width ? undefined : width,
    height === layer.height ? undefined : height,
  );

  if (flowAxis(parent, layer) !== undefined) return sizedByHand(layer, parent, dimensions);
  const angle = (layer.rotation * Math.PI) / 180;
  const dw = (width - layer.width) / 2;
  const dh = (height - layer.height) / 2;

  return {
    ...dimensions,
    x: layer.x + dw * (Math.cos(angle) - 1) - dh * Math.sin(angle),
    y: layer.y + dh * (Math.cos(angle) - 1) + dw * Math.sin(angle),
  };
}

type Extent = { readonly width: number; readonly height: number };

const hundredths = (value: number) => Math.round(value * 100) / 100;

/** The part of a text box, from its left and top, that each alignment keeps in place. */
const anchors = { left: 0, justify: 0, center: 0.5, right: 1, top: 0, middle: 0.5, bottom: 1 };

/**
 * How far a text layer moves as typing changes its size. It grows away from the edge or the middle
 * that its alignment points at, and that point stays put under rotation.
 */
export function typingShift(layer: Layer, before: Extent, after: Extent): Point {
  const across = anchors[typographyOf(layer).align];
  const down = anchors[layer.verticalAlign ?? "top"];
  const dw = after.width - before.width;
  const dh = after.height - before.height;
  const angle = (layer.rotation * Math.PI) / 180;
  const x = (0.5 - across) * dw;
  const y = (0.5 - down) * dh;

  return {
    x: hundredths(x * Math.cos(angle) - y * Math.sin(angle) - dw / 2),
    y: hundredths(x * Math.sin(angle) + y * Math.cos(angle) - dh / 2),
  };
}
