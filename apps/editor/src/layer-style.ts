import type { CSSProperties } from "react";
import { layerStyle as layerCss, type Layer, type ReadGap } from "@draftroom/core";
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
  /** How to draw a negative gap of the parent. `leads` comes from `leadsOverlap`. */
  readonly overlap?: { readonly leads: boolean; readonly read?: ReadGap | undefined };
};

/** Saved layer CSS with shader fills rasterized by this browser. */
export function layerStyle(
  node: Layer,
  parent: Layer | undefined,
  options: LayerStyleOptions = {},
): CSSProperties {
  return layerCss(node, parent, shaderSurface(options.pixelRatio, options.time), options);
}
