import type { CSSProperties } from "react";
import { constrained, type Layer, type Patch, type DimensionPatch } from "@draftroom/core";
import { axis, flowAxis } from "./geometry.ts";

/** Flex growth is meaningful only along the parent's main axis. */
export function sizeStyle(layer: Layer, parent: Layer | undefined): CSSProperties {
  const flow = flowAxis(parent, layer);
  const intrinsic = layer.kind === "Text" || axis(layer) !== undefined;
  const width = layer.widthSizing;
  const height = layer.heightSizing;
  const fillX = parent !== undefined && width?.mode === "fill";
  const fillY = parent !== undefined && height?.mode === "fill";
  const grid = flow !== undefined && parent?.layout?.direction === "grid";
  const grow = flow === "row" ? fillX : flow === "column" && fillY;
  const stretch = flow === "row" ? fillY : flow === "column" && fillX;
  const fillSize = flow === undefined ? "100%" : "auto";

  return {
    flex: grid ? undefined : grow ? "1 1 0px" : "none",
    gridColumn: grid ? layer.gridCell?.column : undefined,
    gridRow: grid ? layer.gridCell?.row : undefined,
    justifySelf: grid && fillX ? "stretch" : undefined,
    alignSelf: (grid ? fillY : stretch) ? "stretch" : undefined,
    width: fillX ? fillSize : intrinsic && width?.mode === "hug" ? "max-content" : layer.width,
    height: fillY ? fillSize : intrinsic && height?.mode === "hug" ? "max-content" : layer.height,
    minWidth: width?.min ?? 1,
    minHeight: height?.min ?? 1,
    maxWidth: width?.max ?? undefined,
    maxHeight: height?.max ?? undefined,
  };
}

/** A manual resize fixes only changed axes and retains the limits. */
export function fixedDimensions(
  layer: Layer,
  width: number | undefined,
  height: number | undefined,
): DimensionPatch {
  let patch: DimensionPatch = {};

  if (width !== undefined) {
    patch = { width };

    if (layer.widthSizing !== undefined)
      patch = { ...patch, widthSizing: { ...layer.widthSizing, mode: "fixed" } };
  }

  if (height !== undefined) {
    patch = { ...patch, height };

    if (layer.heightSizing !== undefined)
      patch = { ...patch, heightSizing: { ...layer.heightSizing, mode: "fixed" } };
  }

  return patch;
}

/** A new containing block would resolve percentages against a different size. */
export function freezeFill(layer: Layer): DimensionPatch {
  return fixedDimensions(
    layer,
    layer.widthSizing?.mode === "fill" ? layer.width : undefined,
    layer.heightSizing?.mode === "fill" ? layer.height : undefined,
  );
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
