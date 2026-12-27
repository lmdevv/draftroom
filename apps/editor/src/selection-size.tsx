import type { Box, Layer, LayerId } from "@draftroom/core";
import type { ReactElement } from "react";
import { axis, type Scene } from "./geometry.ts";
import { relativePose } from "./hierarchy.ts";

function dimension(size: number, sizing?: Layer["widthSizing"], layer?: Layer) {
  const value = String(Number(size.toFixed(2)));

  if (sizing?.mode === "hug" && (layer?.kind === "Text" || axis(layer) !== undefined))
    return "Fit " + value;

  if (sizing?.mode === "fill" && layer?.parent != null) return "Fill " + value;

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
  const box = group ?? layer;

  if (box === undefined) return null;

  const pose =
    layer === undefined
      ? { ...box, rotation: 0 }
      : relativePose(scene, { ...layer, flipX: false, flipY: false }, null, { x: 0, y: 0 });

  const width = dimension(box.width, layer?.widthSizing, layer);
  const height = dimension(box.height, layer?.heightSizing, layer);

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
