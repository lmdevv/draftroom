import {
  movableLayer,
  newLayer,
  type Layer,
  type LayerId,
  type Point,
  type Box,
  type Command,
  type Patch,
} from "@draftroom/core";
import { fixedDimensions, freezeFill } from "./sizing.ts";
import { ancestry, axis, insideParent, type Scene } from "./geometry.ts";

type Pose = Pick<Layer, "x" | "y" | "rotation">;

/** Converts a layer's center through world space, keeping its orientation and pointer offset. */
export function relativePose(
  scene: Scene,
  item: Layer,
  parent: LayerId | null,
  delta: Point,
): Pose {
  let x = item.x + item.width / 2;
  let y = item.y + item.height / 2;
  let rotation = item.rotation;

  for (const frame of ancestry(scene, item.parent)) {
    const scroll = scene.scroll.get(frame.id);
    const dx = x - frame.width / 2 - (scroll?.x ?? 0);
    const dy = y - frame.height / 2 - (scroll?.y ?? 0);
    const angle = (frame.rotation * Math.PI) / 180;
    x = frame.x + frame.width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle);
    y = frame.y + frame.height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle);
    rotation += frame.rotation;
  }

  const local = insideParent(scene, parent, { x: x + delta.x, y: y + delta.y });

  for (const frame of ancestry(scene, parent)) rotation -= frame.rotation;

  return { x: local.x - item.width / 2, y: local.y - item.height / 2, rotation };
}

/** Locked, hidden and cyclic destinations cannot accept moves. */
export function relocate(
  scene: Scene,
  id: LayerId,
  parent: LayerId | null,
  delta: Point,
): Extract<Command, { kind: "reparent" }> | null {
  const item = movableLayer(scene.byId, id, parent);

  if (item === undefined) return null;

  return {
    kind: "reparent",
    id,
    parent,
    dimensions: freezeFill(item),
    ...relativePose(scene, item, parent, delta),
  };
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

/** Removing flex freezes the currently visible composition, including stretched children. */
export function removeFlexLayout(scene: Scene, frame: Layer): Command | null {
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
