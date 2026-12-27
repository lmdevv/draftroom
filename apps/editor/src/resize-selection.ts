import { sizingWithMode, type Layer, type LayerId, type Patch } from "@draftroom/core";
import { axis, flowAxis, type Scene } from "./geometry.ts";
import { fitFrame, type Side } from "./fit-frame.ts";

export type ResizeAction = "fit" | "fill";

export function canResize(scene: Scene, layer: Layer, action: ResizeAction) {
  if (action === "fill") return layer.parent !== null;

  if (layer.kind === "Text" || axis(layer) !== undefined) return true;

  return (
    layer.kind === "Frame" && scene.children.get(layer.id)?.some((child) => !child.hidden) === true
  );
}

function sizing(mode: "hug" | "fill", limits: Layer["widthSizing"]) {
  return sizingWithMode(limits, mode);
}

/** Use live sizing where the browser can measure intrinsic content. */
export function resizeEdits(
  scene: Scene,
  members: readonly Layer[],
  action: ResizeAction,
  side?: Side,
) {
  const edits = new Map<LayerId, Patch>();

  for (const layer of members) {
    if (!canResize(scene, layer, action)) continue;

    if (action === "fit" && layer.kind === "Frame" && axis(layer) === undefined) {
      for (const [id, patch] of fitFrame(scene, layer, side)) edits.set(id, patch);
      continue;
    }

    const parent = layer.parent === null ? undefined : scene.byId.get(layer.parent);

    const mode = action === "fit" ? "hug" : "fill";

    // A free layer that fills its frame starts at the frame's edge.
    const align = mode === "fill" && flowAxis(parent, layer) === undefined;
    const across = side !== "height";
    const down = side !== "width";

    const clearHorizontalScale = across && mode === "fill" && layer.pins?.horizontal === "scale";
    const clearVerticalScale = down && mode === "fill" && layer.pins?.vertical === "scale";

    const settled =
      (!across ||
        (layer.widthSizing?.mode === mode && !(align && layer.x !== 0) && !clearHorizontalScale)) &&
      (!down ||
        (layer.heightSizing?.mode === mode && !(align && layer.y !== 0) && !clearVerticalScale));

    if (settled) continue;

    const nextPins =
      layer.pins != null && (clearHorizontalScale || clearVerticalScale)
        ? {
            horizontal: clearHorizontalScale ? ("start" as const) : layer.pins.horizontal,
            vertical: clearVerticalScale ? ("start" as const) : layer.pins.vertical,
          }
        : undefined;

    edits.set(layer.id, {
      ...(across && { widthSizing: sizing(mode, layer.widthSizing) }),
      ...(down && { heightSizing: sizing(mode, layer.heightSizing) }),
      ...(align && across && { x: 0 }),
      ...(align && down && { y: 0 }),
      ...(nextPins !== undefined && { pins: nextPins }),
    });
  }

  return edits;
}
