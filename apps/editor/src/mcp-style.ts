import type { Effect } from "effect";
import {
  stylePatch as patchStyles,
  type InvalidStyle,
  type Layer,
  type Patch,
} from "@draftroom/core";
import { importColor } from "./import-paint.ts";

export { InvalidStyle } from "@draftroom/core";

/** Translate an MCP style update, resolving outline colors with this browser's CSS parser. */
export function stylePatch(
  layer: Layer,
  styles: Parameters<typeof patchStyles>[1],
  parent?: Layer,
): Effect.Effect<Patch, InvalidStyle> {
  return patchStyles(layer, styles, importColor, parent);
}
