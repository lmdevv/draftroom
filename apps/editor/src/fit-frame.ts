import { borderInsets } from "./borders.ts";
import { constrained, type Layer, type LayerId, type Patch } from "@draftroom/core";
import { axis, flowAxis, type Scene } from "./geometry.ts";
import { enclosingBox } from "./hierarchy.ts";
import { fixedDimensions } from "./sizing.ts";

/** One side of a layer. Without one, a command changes both. */
export type Side = "width" | "height";

// Ignore rotation noise so a second fit doesn't create an undo step.
function settled(value: number) {
  return Math.abs(value) < 1e-9 ? 0 : value;
}

/** The browser rounds fixed CSS boxes. A matching saved size is already fitted. */
function halfChange(target: number, saved: number, measured: number, sizing: Layer["widthSizing"]) {
  if (sizing?.mode !== "fill" && sizing?.mode !== "relative" && settled(target - saved) === 0)
    return 0;

  return settled(target - measured) / 2;
}

/** Only compensate for the scroll the browser loses when the content shrinks. */
function scrollLoss(offset: number, content: number, size: number) {
  return Math.max(0, offset - Math.max(0, content - size));
}

/** Layers of an instance keep their place, so they cannot move into a tighter frame. */
export function holdsInstanceParts(scene: Scene, frame: Layer): boolean {
  return (scene.children.get(frame.id) ?? []).some((child) => child.sourceNodeId !== undefined);
}

/** Rebase direct children around their visible envelope in the frame's local coordinates. */
export function fitFrame(scene: Scene, frame: Layer, side?: Side): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();

  if (frame.kind !== "Frame" || frame.locked || frame.hidden || axis(frame) !== undefined)
    return edits;
  const children = scene.children.get(frame.id) ?? [];

  if (holdsInstanceParts(scene, frame)) return edits;

  const visible = children
    .filter((child) => !child.hidden)
    .map((child) => scene.byId.get(child.id) ?? child);

  if (visible.length === 0) return edits;

  const measured = scene.byId.get(frame.id) ?? frame;
  const box = enclosingBox(visible);
  const border = borderInsets(frame.border);
  const contentWidth = box.width + border.left + border.right;
  const contentHeight = box.height + border.top + border.bottom;
  const width = constrained(contentWidth, frame.widthSizing);
  const height = constrained(contentHeight, frame.heightSizing);

  const across = side !== "height";
  const down = side !== "width";
  const dw = across ? halfChange(width, frame.width, measured.width, frame.widthSizing) : 0;
  const dh = down ? halfChange(height, frame.height, measured.height, frame.heightSizing) : 0;
  const left = across ? settled(box.x) : 0;
  const top = down ? settled(box.y) : 0;

  const fixWidth =
    across &&
    (dw !== 0 || frame.widthSizing?.mode === "fill" || frame.widthSizing?.mode === "relative");

  const fixHeight =
    down &&
    (dh !== 0 || frame.heightSizing?.mode === "fill" || frame.heightSizing?.mode === "relative");

  if (!fixWidth && !fixHeight && left === 0 && top === 0) return edits;

  const dimensions = fixedDimensions(
    frame,
    fixWidth ? width : undefined,
    fixHeight ? height : undefined,
  );

  const parent = frame.parent === null ? undefined : scene.byId.get(frame.parent);

  if (flowAxis(parent, frame) === undefined) {
    // Rotate the displacement of the center before deriving the new top left.
    const scroll = scene.scroll.get(frame.id);
    const dx = left + dw - (across ? scrollLoss(scroll?.x ?? 0, contentWidth, width) : 0);
    const dy = top + dh - (down ? scrollLoss(scroll?.y ?? 0, contentHeight, height) : 0);
    const angle = (frame.rotation * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    edits.set(frame.id, {
      ...dimensions,
      x: frame.x + settled(dx * cos - dy * sin - dw),
      y: frame.y + settled(dx * sin + dy * cos - dh),
    });
  } else if (fixWidth || fixHeight) {
    edits.set(frame.id, dimensions);
  }

  for (const child of children) {
    const measuredChild = scene.byId.get(child.id) ?? child;

    const freezeWidth =
      !child.hidden &&
      dw !== 0 &&
      (child.widthSizing?.mode === "fill" || child.widthSizing?.mode === "relative");

    const freezeHeight =
      !child.hidden &&
      dh !== 0 &&
      (child.heightSizing?.mode === "fill" || child.heightSizing?.mode === "relative");

    if (left === 0 && top === 0 && child.pins == null && !freezeWidth && !freezeHeight) continue;
    // Explicit geometry takes precedence over automatic pin offsets in the same change.
    edits.set(child.id, {
      x: settled(child.x - left),
      y: settled(child.y - top),
      width: child.width,
      height: child.height,
      ...fixedDimensions(
        child,
        freezeWidth ? measuredChild.width : undefined,
        freezeHeight ? measuredChild.height : undefined,
      ),
    });
  }

  return edits;
}
