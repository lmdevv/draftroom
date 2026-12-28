import { formatPercent, stretchPercent, type Box, type Layer, type LayerId } from "@draftroom/core";
import type { ReactElement } from "react";
import { axis, type Scene } from "./geometry.ts";
import { relativePose } from "./hierarchy.ts";

/** Format one selection dimension label, rounding Fit and Fill readouts to whole pixels. */
export function formatSelectionDimension(
  size: number,
  side: "width" | "height",
  sizing?: Layer["widthSizing"],
  layer?: Layer,
  parent?: Layer,
) {
  const value = String(Number(size.toFixed(2)));
  const pinAxis = side === "width" ? "horizontal" : "vertical";

  if (layer?.pins?.[pinAxis] === "scale" && parent !== undefined) {
    const percent = stretchPercent(layer, pinAxis, parent);

    return percent === undefined ? value : formatPercent(percent) + " " + value;
  }

  if (sizing?.mode === "hug" && (layer?.kind === "Text" || axis(layer) !== undefined))
    return "Fit " + String(Math.round(size));

  if (sizing?.mode === "fill" && layer?.parent != null) return "Fill " + String(Math.round(size));

  if (sizing?.mode === "relative" && layer?.parent != null)
    return formatPercent(sizing.percent) + " " + value;

  return value;
}

/** Anchor a screen-sized label to the measured bottom edge, outside the artwork and its clipping. */
export function SelectionSize({
  scene,
  outlines,
  group,
  zoom,
}: {
  readonly scene: Scene;
  readonly outlines: ReadonlySet<LayerId>;
  readonly group: Box | undefined;
  readonly zoom: number;
}): ReactElement | null {
  const [id] = outlines;
  const layer = id !== undefined && outlines.size === 1 ? scene.byId.get(id) : undefined;

  const parent =
    layer?.parent !== null && layer?.parent !== undefined
      ? scene.byId.get(layer.parent)
      : undefined;

  const box = group ?? layer;

  if (box === undefined) return null;

  const pose =
    layer === undefined
      ? { ...box, rotation: 0 }
      : relativePose(scene, { ...layer, flipX: false, flipY: false }, null, { x: 0, y: 0 });

  const width = formatSelectionDimension(box.width, "width", layer?.widthSizing, layer, parent);
  const height = formatSelectionDimension(box.height, "height", layer?.heightSizing, layer, parent);

  const isInstance =
    outlines.size > 0 &&
    [...outlines].every((selectedId) => {
      const node = scene.byId.get(selectedId);

      return (
        node !== undefined && (node.instanceOf !== undefined || node.sourceNodeId !== undefined)
      );
    });

  return (
    <span
      data-testid="selection-size"
      data-instance={isInstance ? "true" : undefined}
      style={{
        position: "absolute",
        pointerEvents: "none",
        whiteSpace: "nowrap",
        left: pose.x + box.width / 2,
        top: pose.y + box.height / 2,
        transformOrigin: "0 0",
        transform: `rotate(${pose.rotation}deg) translateY(${box.height / 2}px) scale(${1 / zoom}) translate(-50%, 8px)`,
        background: isInstance ? "var(--instance-accent)" : "#326ada",
        color: "white",
        borderRadius: 4,
        padding: "0 6px",
        fontSize: 11,
        lineHeight: "20px",
        fontWeight: 500,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {width} × {height}
    </span>
  );
}
