import type { CSSProperties } from "react";
import { layerStyle as layerCss, type Layer } from "@draftroom/core";
import { shaderSurface } from "./shader-render.ts";

export { frameStyle } from "@draftroom/core";

type LayerStyleOptions = {
  readonly liveShader?: boolean;
  readonly pixelRatio?: number;
};

/** Saved layer CSS with shader fills rasterized by this browser. */
export function layerStyle(
  node: Layer,
  parent: Layer | undefined,
  options: LayerStyleOptions = {},
): CSSProperties {
  return layerCss(node, parent, shaderSurface(options.pixelRatio), options.liveShader);
}
