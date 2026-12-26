import { constrained, fixedDimensions, flowAxis, type Layer, type Patch } from "@draftroom/core";

export { fixedDimensions, freezeFill } from "@draftroom/core";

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

  if (flowAxis(parent, layer) !== undefined) return dimensions;
  const angle = (layer.rotation * Math.PI) / 180;
  const dw = (width - layer.width) / 2;
  const dh = (height - layer.height) / 2;

  return {
    ...dimensions,
    x: layer.x + dw * (Math.cos(angle) - 1) - dh * Math.sin(angle),
    y: layer.y + dh * (Math.cos(angle) - 1) + dw * Math.sin(angle),
  };
}
