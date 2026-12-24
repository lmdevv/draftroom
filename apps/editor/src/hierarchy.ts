import {
  movableLayer,
  newLayer,
  type Layer,
  type LayerId,
  type Point,
  type Box,
  type Command,
} from "@draftroom/core";
import { freezeFill } from "./sizing.ts";
import { ancestry, insideParent, type Scene } from "./geometry.ts";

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

/** A group encloses the rotated bounds of siblings in their shared coordinate system. */
export function groupFrame(items: readonly Layer[], id: LayerId, parent: LayerId | null): Layer {
  return {
    ...newLayer(id, "Frame", enclosingBox(items), parent),
    name: "Group",
    group: true,
    overflow: "visible",
  };
}
