import {
  applyMatrix,
  decomposeOrthogonal,
  invertOrthogonal,
  layerMatrix,
  movableLayer,
  mulMatrix,
  newLayer,
  outlineOutset,
  visibleStroke,
  type Layer,
  type LayerId,
  type Point,
  type Box,
  type Command,
  type Patch,
  type ReparentPlacement,
} from "@draftroom/core";
import { borderOutsets } from "./borders.ts";
import { fixedDimensions, freezeFill } from "./sizing.ts";
import {
  ancestry,
  axis,
  contentOffset,
  insideParent,
  worldMatrix,
  type Scene,
} from "./geometry.ts";

type Pose = Pick<Layer, "x" | "y" | "rotation"> & Partial<Pick<Layer, "flipX" | "flipY">>;

/** Project a content point and its local axes through ancestor scroll, borders, flips and rotation. */
export function worldPose(scene: Scene, parent: LayerId | null, point: Point): Pose {
  let { x, y } = point;

  for (const frame of ancestry(scene, parent)) {
    const offset = contentOffset(scene, frame);

    const local = applyMatrix(layerMatrix(frame), {
      x: x - frame.width / 2 - offset.x,
      y: y - frame.height / 2 - offset.y,
    });

    x = frame.x + frame.width / 2 + local.x;
    y = frame.y + frame.height / 2 + local.y;
  }

  const matrix = worldMatrix(scene, parent);
  const decomposed = decomposeOrthogonal(matrix);
  let pose: Pose = { x, y, rotation: decomposed.rotation };

  if (decomposed.flipX) pose = { ...pose, flipX: true };

  if (decomposed.flipY) pose = { ...pose, flipY: true };

  return pose;
}

/** Converts a layer's center through world space, keeping its orientation and pointer offset. */
export function relativePose(
  scene: Scene,
  item: Layer,
  parent: LayerId | null,
  delta: Point,
): Pose {
  const { x, y } = worldPose(scene, item.parent, {
    x: item.x + item.width / 2,
    y: item.y + item.height / 2,
  });

  const local = insideParent(scene, parent, { x: x + delta.x, y: y + delta.y });

  if (parent === item.parent) {
    let pose: Pose = {
      x: local.x - item.width / 2,
      y: local.y - item.height / 2,
      rotation: item.rotation,
    };

    if (item.flipX !== undefined) pose = { ...pose, flipX: item.flipX };

    if (item.flipY !== undefined) pose = { ...pose, flipY: item.flipY };

    return pose;
  }

  const worldLinear = mulMatrix(worldMatrix(scene, item.parent), layerMatrix(item));
  const localLinear = mulMatrix(invertOrthogonal(worldMatrix(scene, parent)), worldLinear);
  const decomposed = decomposeOrthogonal(localLinear);

  return {
    x: local.x - item.width / 2,
    y: local.y - item.height / 2,
    rotation: decomposed.rotation,
    flipX: decomposed.flipX,
    flipY: decomposed.flipY,
  };
}

type Drop = {
  readonly moving: Iterable<LayerId>;
  readonly snap: (position: Point) => Point;
};

/** The grabbed layer determines when a drag crosses a parent boundary and how the set snaps. */
export function relocate(
  scene: Scene,
  id: LayerId,
  parent: LayerId | null,
  delta: Point,
  drop?: Drop,
): Extract<Command, { kind: "reparent" }> | null {
  const grabbed = movableLayer(scene.byId, id, parent);

  if (grabbed === undefined) return null;

  const anchor = relativePose(scene, grabbed, parent, delta);
  const snapped = drop?.snap(anchor) ?? anchor;
  const dx = snapped.x - anchor.x;
  const dy = snapped.y - anchor.y;
  const placements = new Map<LayerId, ReparentPlacement>();
  placements.set(id, { ...freezeFill(grabbed), ...anchor, x: snapped.x, y: snapped.y });

  for (const other of drop?.moving ?? []) {
    if (other === id) continue;
    const item = scene.byId.get(other);

    if (item === undefined) return null;
    const pose = relativePose(scene, item, parent, delta);
    const placed = { ...pose, x: pose.x + dx, y: pose.y + dy };
    placements.set(other, item.parent === parent ? placed : { ...freezeFill(item), ...placed });
  }

  return { kind: "reparent", parent, placements };
}

/** A raster includes the full outer stroke and outline, rotated about the original layer center. */
export function exportBounds(node: Layer) {
  const extra = outlineOutset(node.outline);

  if (node.path) {
    const pad = Math.max((visibleStroke(node.border)?.width ?? 0) / 2, extra);
    const box = enclosingBox([node]);

    return {
      x: box.x - pad,
      y: box.y - pad,
      width: box.width + 2 * pad,
      height: box.height + 2 * pad,
    };
  }

  const border = borderOutsets(node.border);
  const top = Math.max(border.top, extra);
  const right = Math.max(border.right, extra);
  const bottom = Math.max(border.bottom, extra);
  const left = Math.max(border.left, extra);

  if (!(top || right || bottom || left)) return enclosingBox([node]);

  const shift = applyMatrix(layerMatrix(node), {
    x: (right - left) / 2,
    y: (bottom - top) / 2,
  });

  const width = node.width + left + right;
  const height = node.height + top + bottom;

  return enclosingBox([
    {
      x: node.x + (node.width - width) / 2 + shift.x,
      y: node.y + (node.height - height) / 2 + shift.y,
      width,
      height,
      rotation: node.rotation,
    },
  ]);
}

/** Axis-aligned envelope of rotated rectangles in the same coordinate system. */
export function enclosingBox(items: readonly (Box & { readonly rotation: number })[]): Box {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;

  for (const item of items) {
    const angle = (item.rotation * Math.PI) / 180;

    const sin = Math.abs(Math.sin(angle)),
      cos = Math.abs(Math.cos(angle));

    const halfWidth = (item.width * cos + item.height * sin) / 2;
    const halfHeight = (item.height * cos + item.width * sin) / 2;

    const x = item.x + item.width / 2,
      y = item.y + item.height / 2;

    left = Math.min(left, x - halfWidth);
    right = Math.max(right, x + halfWidth);
    top = Math.min(top, y - halfHeight);
    bottom = Math.max(bottom, y + halfHeight);
  }

  return { x: left, y: top, width: right - left, height: bottom - top };
}

type Direction = "row" | "column";

type WrapMode = "group" | "frame" | "flex";

function spread(values: readonly number[]) {
  return Math.max(...values) - Math.min(...values);
}

/** Use center spread to choose the main axis and preserve aligned cross edges. */
function inferStack(
  items: readonly Layer[],
  parentAxis: Direction | undefined,
): NonNullable<Layer["layout"]> {
  const across = spread(items.map((item) => item.x + item.width / 2));
  const down = spread(items.map((item) => item.y + item.height / 2));
  const direction = parentAxis ?? (down > across ? "column" : "row");
  const row = direction === "row";
  const start = row ? "x" : "y";
  const length = row ? "width" : "height";
  const cross = row ? "y" : "x";
  const breadth = row ? "height" : "width";
  const edges = items.map((item) => item[cross]);
  const centers = items.map((item) => item[cross] + item[breadth] / 2);
  const ends = items.map((item) => item[cross] + item[breadth]);
  let align: "start" | "center" | "end" = "start";

  if (spread(centers) < spread(edges)) align = "center";

  if (spread(ends) < Math.min(spread(edges), spread(centers))) align = "end";

  const span =
    Math.max(...items.map((item) => item[start] + item[length])) -
    Math.min(...items.map((item) => item[start]));

  const occupied = items.reduce((sum, item) => sum + item[length], 0);
  const gap = items.length === 1 ? 0 : Math.max(0, (span - occupied) / (items.length - 1));

  return { direction, gap, padding: 0, align, justify: "start" };
}

/** Capture the measured contents before replacing siblings with a single branch. */
export function wrapLayers(
  scene: Scene,
  items: readonly Layer[],
  id: LayerId,
  mode: WrapMode,
): Extract<Command, { kind: "wrap" }> {
  const measured = items.map((layer) => scene.byId.get(layer.id) ?? layer);
  const first = measured[0];
  const parent = first?.parent ?? null;
  const direction = parent === null ? undefined : axis(scene.byId.get(parent));
  const pinned = direction !== undefined && measured.every((layer) => layer.pins != null);
  const box = enclosingBox(measured);

  const frame: Layer = {
    ...newLayer(id, "Frame", box, parent),
    overflow: "visible",
    pins: pinned ? (first?.pins ?? null) : null,
  };

  const members = new Map(
    measured.map((item) => [
      item.id,
      { ...freezeFill(item), x: item.x - box.x, y: item.y - box.y },
    ]),
  );

  if (mode === "group")
    return { kind: "wrap", frame: { ...frame, name: "Group", group: true }, members };
  const transparent = { ...frame, fillEnabled: false };

  if (mode === "frame") return { kind: "wrap", frame: transparent, members };
  const hug = { mode: "hug", min: null, max: null } as const;

  return {
    kind: "wrap",
    members,
    frame: {
      ...transparent,
      name: "Flex",
      layout: inferStack(measured, pinned ? undefined : direction),
      widthSizing: hug,
      heightSizing: hug,
    },
  };
}

/** Removing automatic layout freezes the currently visible composition, including stretched children. */
export function removeAutoLayout(scene: Scene, frame: Layer): Command | null {
  if (
    frame.layout === undefined ||
    frame.layout.direction === "free" ||
    frame.locked ||
    frame.hidden
  )
    return null;
  const measured = scene.byId.get(frame.id) ?? frame;
  const edits = new Map<LayerId, Patch>();
  edits.set(frame.id, {
    layout: { ...frame.layout, direction: "free" },
    ...fixedDimensions(
      frame,
      frame.widthSizing?.mode === "hug" ? measured.width : undefined,
      frame.heightSizing?.mode === "hug" ? measured.height : undefined,
    ),
  });

  for (const item of scene.children.get(frame.id) ?? []) {
    const child = scene.byId.get(item.id) ?? item;

    if (child.pins != null) {
      edits.set(child.id, { x: item.x, y: item.y, width: item.width, height: item.height });
    } else if (!child.hidden) {
      edits.set(child.id, { x: child.x, y: child.y, ...freezeFill(child) });
    }
  }

  return { kind: "change", edits };
}
