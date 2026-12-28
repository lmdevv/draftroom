import type { CSSProperties, ReactElement } from "react";
import {
  applyMatrix,
  effectiveStackGap,
  stackGapEdits,
  type Command,
  type Layer,
  type Point,
} from "@draftroom/core";
import { insideParent, localPoint, worldMatrix, type Scene } from "./geometry.ts";
import {
  dragSpacingLayout,
  flexLayoutOf,
  spacingControls,
  type SpacingHandleKind,
} from "./spacing-handles.ts";
import "./spacing-handles.css";

const handleKinds: ReadonlySet<string> = new Set<SpacingHandleKind>([
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "gap",
  "line-gap",
]);

function handleAt(target: EventTarget): SpacingHandleKind | undefined {
  if (!(target instanceof HTMLElement)) return undefined;
  const kind = target.dataset.spacingHandle;

  if (kind === undefined || !handleKinds.has(kind)) return undefined;

  switch (kind) {
    case "padding-top":
    case "padding-right":
    case "padding-bottom":
    case "padding-left":
    case "gap":
    case "line-gap":
      return kind;
    default:
      return undefined;
  }
}

const cursors = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"] as const;

function spacingCursor(scene: Scene, layer: Layer, orientation: "horizontal" | "vertical"): string {
  // Dragging a horizontal bar moves vertically (0, 1); a vertical bar moves horizontally (1, 0).
  const dragAxis = orientation === "horizontal" ? { x: 0, y: 1 } : { x: 1, y: 0 };
  const dir = applyMatrix(worldMatrix(scene, layer.id), dragAxis);
  const degrees = (Math.atan2(dir.y, dir.x) * 180) / Math.PI;
  const index = ((Math.round(degrees / 45) % cursors.length) + cursors.length) % cursors.length;

  return cursors[index] ?? "ew-resize";
}

/** Begin dragging a flex gap or padding handle, projecting pointer travel into frame local space. */
export function spacingDrag(scene: Scene, layer: Layer, target: EventTarget, start: Point) {
  const kind = handleAt(target);
  const layout = flexLayoutOf(layer);

  if (kind === undefined || layout === undefined) return undefined;
  const children = scene.children.get(layer.id) ?? [];
  const from = kind === "gap" ? { ...layout, gap: effectiveStackGap(layer, children) } : layout;

  const local = localPoint(layer);
  const toLocal = (world: Point) => local(insideParent(scene, layer.parent, world));
  const origin = toLocal(start);

  return (end: Point, alt: boolean, shift: boolean) => {
    const current = toLocal(end);
    const delta = { x: current.x - origin.x, y: current.y - origin.y };

    const result = dragSpacingLayout(from, kind, delta, {
      symmetric: alt,
      stepped: shift,
    });

    const motion: Command = {
      kind: "change",
      edits:
        kind === "gap"
          ? stackGapEdits(layer, children, result.value)
          : new Map([[layer.id, { layout: result.layout }]]),
    };

    return {
      motion,
      guides: null,
      spacing: { kind, value: result.reading },
    };
  };
}

/** Interactive gap and padding handles projected over a single selected flex frame. */
export function SpacingHandles({
  scene,
  layer,
  zoom,
  activeKind,
}: {
  readonly scene: Scene;
  readonly layer: Layer;
  readonly zoom: number;
  readonly activeKind: SpacingHandleKind | undefined;
}): ReactElement | null {
  const controls = spacingControls(scene, layer, zoom);

  if (controls.length === 0) return null;

  return (
    <div className="spacing-handles">
      {controls.map((control) => (
        <span
          key={"band-" + control.id}
          className="spacing-band"
          data-band={control.kind}
          data-active={activeKind === control.kind ? "true" : undefined}
          style={{
            left: control.band.x,
            top: control.band.y,
            width: control.band.width,
            height: control.band.height,
          }}
        />
      ))}
      {controls.map((control) => {
        const cursor = spacingCursor(scene, layer, control.orientation);

        const style = {
          left: control.x,
          top: control.y,
          transform: "translate(-50%,-50%) scale(" + String(1 / zoom) + ")",
          "--spacing-cursor": cursor,
        } satisfies CSSProperties & { readonly "--spacing-cursor": string };

        return (
          <span
            key={control.id}
            className="spacing-pill"
            data-spacing-handle={control.kind}
            data-orientation={control.orientation}
            data-active={activeKind === control.kind ? "true" : undefined}
            title={control.label + " · " + String(control.value) + "px"}
            aria-label={"Drag " + control.label.toLowerCase()}
            style={style}
          />
        );
      })}
    </div>
  );
}
