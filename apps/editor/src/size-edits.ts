import {
  clearAxisItemStyles,
  fixedSizing,
  parentContentBox,
  relativeSizing,
  stretchPercent,
  stretchShares,
  withShares,
  type Layer,
  type LayerId,
  type Patch,
} from "@draftroom/core";
import type { Scene } from "./geometry.ts";
import type { SizeFieldValue } from "./number-entry.ts";
import { sizedByHand } from "./sizing.ts";
import { resizeFromCorner } from "./turned-corner.ts";

type Side = "width" | "height";

/** A Stretch pin keeps the start in place and takes the exact percentage, however long the parent. */
function stretchTo(scene: Scene, layer: Layer, side: Side, percent: number): Patch | undefined {
  const axis = side === "width" ? "horizontal" : "vertical";
  const parent = layer.parent === null ? undefined : scene.byId.get(layer.parent);

  if (parent === undefined || layer.pins == null) return undefined;
  const inner = parentContentBox(parent, false)[side];
  const shares = stretchShares(layer, axis, inner);

  if (shares === undefined || percent === stretchPercent(layer, axis, parent)) return undefined;

  // The corner of a turned layer moves with its size, so that needs pixels.
  if (layer.rotation !== 0) return resizeFromCorner(layer, side, (percent / 100) * inner);
  const { start } = shares;

  return { pins: withShares(layer.pins, axis, { start, end: 100 - start - percent }) };
}

/**
 * Give layers the width or height that was typed or dragged in the inspector.
 *
 * @param scene - The layers at their size on screen.
 */
export function sizeEdits(
  scene: Scene,
  layers: readonly Layer[],
  side: Side,
  next: SizeFieldValue,
): ReadonlyMap<LayerId, Patch> {
  const sizing = side === "width" ? "widthSizing" : "heightSizing";
  const edits = new Map<LayerId, Patch>();

  for (const { id } of layers) {
    const layer = scene.byId.get(id);

    if (layer === undefined) continue;
    const rule = layer[sizing];
    const parent = layer.parent === null ? undefined : scene.byId.get(layer.parent);
    const stretches = layer.pins?.[side === "width" ? "horizontal" : "vertical"] === "scale";

    if (next.kind === "fixed") {
      const relative = rule?.mode === "relative";

      if (relative || next.value !== layer[side])
        edits.set(
          id,
          sizedByHand(layer, parent, {
            ...resizeFromCorner(layer, side, next.value),
            ...(relative && { [sizing]: fixedSizing(rule) }),
          }),
        );
    } else if (stretches) {
      const patch = stretchTo(scene, layer, side, next.percent);

      if (patch !== undefined) edits.set(id, patch);
    } else if (
      layer.parent !== null &&
      !(rule?.mode === "relative" && rule.percent === next.percent)
    )
      edits.set(id, {
        ...clearAxisItemStyles(
          layer,
          layer.pins == null ? parent?.layout?.direction : undefined,
          side,
          "relative",
        ),
        [sizing]: relativeSizing(next.percent, rule),
      });
  }

  return edits;
}
