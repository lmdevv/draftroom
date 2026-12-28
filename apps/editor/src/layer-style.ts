import type { CSSProperties } from "react";
import { layerStyle as layerCss, type Layer } from "@draftroom/core";
import { shaderSurface } from "./shader-render.ts";

export { contentPerspective, frameStyle } from "@draftroom/core";

type LayerStyleOptions = {
  readonly liveShader?: boolean;
  readonly pixelRatio?: number;
  /** Seconds into the animation, for a video frame. Leave it out for a still. */
  readonly time?: number;
  readonly canvas?: boolean;
  /** Nothing flows in this stack, so a fitted side keeps its last size. */
  readonly hollow?: boolean;
  /** Round relative percentage dimensions to whole pixels. */
  readonly roundRelative?: boolean;
  /** Whether this `group: true` layer is an SVG group whose own surface styles paint. */
  readonly svgGroup?: boolean;
};

/** Saved layer CSS with shader fills rasterized by this browser. */
export function layerStyle(
  node: Layer,
  parent: Layer | undefined,
  options: LayerStyleOptions = {},
): CSSProperties {
  return layerCss(node, parent, shaderSurface(options.pixelRatio, options.time), options);
}
