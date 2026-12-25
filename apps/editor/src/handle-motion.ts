import { paintLayer, paintPatch } from "./fill-stack.ts";
import { cropImage } from "./image-fill.ts";
import { Predicate } from "effect";
import {
  matrixDeterminant,
  type Layer,
  type LayerId,
  type Patch,
  type Point,
  type Box,
} from "@draftroom/core";
import {
  insideParent,
  flowAxis,
  unflippedLocalPoint,
  worldMatrix,
  type Scene,
} from "./geometry.ts";
import { relativePose } from "./hierarchy.ts";
import { selectionBounds } from "./viewport.ts";
import type { pixelSnapping } from "./pixel-snapping.ts";
import { fixedDimensions } from "./sizing.ts";

const directions = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  w: [-1, 0],
  e: [1, 0],
  sw: [-1, 1],
  s: [0, 1],
  se: [1, 1],
} as const;

export type TransformHandle = keyof typeof directions | "rotate";

type Options = {
  pixels: ReturnType<typeof pixelSnapping>;
  shift: boolean;
  centered: boolean;
  crop?: boolean;
  fillIndex?: number;
};

function center(box: Box) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function turn(delta: Point, degrees: number) {
  const angle = (degrees * Math.PI) / 180;

  return {
    x: delta.x * Math.cos(angle) - delta.y * Math.sin(angle),
    y: delta.x * Math.sin(angle) + delta.y * Math.cos(angle),
  };
}

function rotationDelta(start: Point, end: Point, pivot: Point, initial: number, shift: boolean) {
  const bearing = (point: Point) => Math.atan2(point.y - pivot.y, point.x - pivot.x);
  const raw = ((bearing(end) - bearing(start)) * 180) / Math.PI;
  const normalized = raw > 180 ? raw - 360 : raw < -180 ? raw + 360 : raw;

  return shift ? Math.round((initial + normalized) / 15) * 15 - initial : normalized;
}

/** Constrain the shared factor before projecting centers so that children cannot swap sides. */
function limitScale(layers: readonly Layer[], factor: number, axis: "width" | "height" | "both") {
  let min = 0;
  let max = Infinity;

  for (const item of layers) {
    if (axis !== "height") {
      min = Math.max(min, (item.widthSizing?.min ?? 1) / item.width);
      max = Math.min(max, (item.widthSizing?.max ?? Infinity) / item.width);
    }

    if (axis !== "width") {
      min = Math.max(min, (item.heightSizing?.min ?? 1) / item.height);
      max = Math.min(max, (item.heightSizing?.max ?? Infinity) / item.height);
    }
  }

  return Math.max(min, Math.min(max, factor));
}

function resizeOne(
  scene: Scene,
  item: Layer,
  start: Point,
  end: Point,
  handle: keyof typeof directions,
  options: Options,
): Patch | undefined {
  const [u, v] = directions[handle];
  const factor = options.centered ? 2 : 1;
  const toBoundsLocal = unflippedLocalPoint(item);
  const origin = toBoundsLocal(insideParent(scene, item.parent, start));
  const current = toBoundsLocal(insideParent(scene, item.parent, end));
  const parent = item.parent === null ? undefined : scene.byId.get(item.parent);
  const proportional = options.shift && u * v !== 0;
  const dx = (current.x - origin.x) * u * factor;
  const dy = (current.y - origin.y) * v * factor;
  const x = proportional && Math.abs(dx) < 1e-9 ? (dy * item.width) / item.height : dx;
  const resized = options.pixels.resize(item, parent, { x, y: dy }, proportional);

  if (resized === undefined) return undefined;
  const ratio = (resized.width ?? item.width) / item.width;
  const scale = proportional ? limitScale([item], ratio, "both") : ratio;

  const patch =
    scale === ratio ? resized : fixedDimensions(item, item.width * scale, item.height * scale);

  if (scale === 1 && proportional) return undefined;

  const w = ((patch.width ?? item.width) - item.width) / 2;
  const h = ((patch.height ?? item.height) - item.height) / 2;
  const fill = paintLayer(item, options.fillIndex).fill;

  const sx = item.flipX === true ? -1 : 1;
  const sy = item.flipY === true ? -1 : 1;

  const resizedPatch =
    options.crop === true && !Predicate.isString(fill) && fill.kind === "image"
      ? paintPatch(item, options.fillIndex, {
          ...patch,
          fill: cropImage(
            fill,
            item,
            { width: patch.width ?? item.width, height: patch.height ?? item.height },
            {
              x: options.centered ? -w : (u * sx - 1) * w,
              y: options.centered ? -h : (v * sy - 1) * h,
            },
          ),
        })
      : patch;

  if (flowAxis(parent, item) !== undefined) return resizedPatch;
  const local = options.centered ? { x: 0, y: 0 } : turn({ x: u * w, y: v * h }, item.rotation);

  return { ...resizedPatch, x: item.x + local.x - w, y: item.y + local.y - h };
}

/** Project a single immutable pointer gesture to editable root patches. */
export function transformSelection(
  scene: Scene,
  ids: ReadonlySet<LayerId>,
  handle: TransformHandle,
  start: Point,
  end: Point,
  options: Options,
) {
  const edits = new Map<LayerId, Patch>();
  const layers = Array.from(ids, (id) => scene.byId.get(id)).filter((layer) => layer !== undefined);
  const first = layers[0];

  if (!first || layers.length !== ids.size) return edits;
  const single = layers.length === 1;

  if (single && handle !== "rotate") {
    const patch = resizeOne(scene, first, start, end, handle, options);

    if (patch !== undefined) edits.set(first.id, patch);

    return edits;
  }

  const box = single
    ? { ...first, ...relativePose(scene, first, null, { x: 0, y: 0 }) }
    : selectionBounds(scene, ids);

  if (!box) return edits;
  const pivot = center(box);

  if (handle === "rotate") {
    const delta = rotationDelta(start, end, pivot, single ? first.rotation : 0, options.shift);

    if (Math.abs(delta) < 1e-9) return edits;

    for (const item of layers) {
      const parentDet = matrixDeterminant(worldMatrix(scene, item.parent));
      const patch = { rotation: item.rotation + (parentDet < 0 ? -delta : delta) };

      if (
        single ||
        flowAxis(item.parent === null ? undefined : scene.byId.get(item.parent), item) !== undefined
      )
        edits.set(item.id, patch);
      else {
        const pos = center({ ...item, ...relativePose(scene, item, null, { x: 0, y: 0 }) });
        const offset = turn({ x: pos.x - pivot.x, y: pos.y - pivot.y }, delta);

        const local = insideParent(scene, item.parent, {
          x: pivot.x + offset.x,
          y: pivot.y + offset.y,
        });

        edits.set(item.id, { ...patch, x: local.x - item.width / 2, y: local.y - item.height / 2 });
      }
    }

    return edits;
  }

  const [u, v] = directions[handle];
  const factor = options.centered ? 2 : 1;

  const delta = { x: (end.x - start.x) * factor * u, y: (end.y - start.y) * factor * v };
  const size = options.pixels.move({ x: box.width, y: box.height }, delta, false);

  const ratioX = size.x / box.width,
    ratioY = size.y / box.height;

  const uniform = u * v !== 0;
  const dominant = Math.abs(ratioX - 1) < Math.abs(ratioY - 1) ? ratioY : ratioX;

  const scaleX = uniform
    ? limitScale(layers, dominant, "both")
    : u === 0
      ? 1
      : limitScale(layers, ratioX, "width");

  const scaleY = uniform ? scaleX : v === 0 ? 1 : limitScale(layers, ratioY, "height");

  if (scaleX === 1 && scaleY === 1) return edits;

  const anchor = {
    x: pivot.x - (options.centered ? 0 : (box.width * u) / 2),
    y: pivot.y - (options.centered ? 0 : (box.height * v) / 2),
  };

  for (const item of layers) {
    const pos = center({ ...item, ...relativePose(scene, item, null, { x: 0, y: 0 }) });
    const width = item.width * scaleX;
    const height = item.height * scaleY;

    const dimensions = fixedDimensions(
      item,
      width === item.width ? undefined : width,
      height === item.height ? undefined : height,
    );

    const local = insideParent(scene, item.parent, {
      x: anchor.x + (pos.x - anchor.x) * scaleX,
      y: anchor.y + (pos.y - anchor.y) * scaleY,
    });

    if (
      flowAxis(item.parent === null ? undefined : scene.byId.get(item.parent), item) !== undefined
    )
      edits.set(item.id, dimensions);
    else edits.set(item.id, { ...dimensions, x: local.x - width / 2, y: local.y - height / 2 });
  }

  return edits;
}
