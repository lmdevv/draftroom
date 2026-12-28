import { paintLayer, paintPatch } from "./fill-stack.ts";
import { cropImage } from "./image-fill.ts";
import { Predicate } from "effect";
import {
  applyMatrix,
  invertOrthogonal,
  layerMatrix,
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
import { wrapDegrees } from "./number-entry.ts";
import { fixedDimensions, sizedByHand } from "./sizing.ts";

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
  keepChildren?: boolean;
  fillIndex?: number;
};

/** Keep direct positioned children fixed on the canvas while their parent frame resizes. */
function freezeFrameChildren(scene: Scene, frame: Layer, patch: Patch, edits: Map<LayerId, Patch>) {
  if (frame.kind !== "Frame" || frame.sourceNodeId !== undefined) return;
  const children = scene.children.get(frame.id);

  if (children === undefined || children.length === 0) return;

  const afterWidth = patch.width ?? frame.width;
  const afterHeight = patch.height ?? frame.height;
  const afterX = patch.x ?? frame.x;
  const afterY = patch.y ?? frame.y;
  const inverse = invertOrthogonal(layerMatrix(frame));

  const centerDelta = applyMatrix(inverse, {
    x: frame.x + frame.width / 2 - (afterX + afterWidth / 2),
    y: frame.y + frame.height / 2 - (afterY + afterHeight / 2),
  });

  const shiftX = centerDelta.x + (afterWidth - frame.width) / 2;
  const shiftY = centerDelta.y + (afterHeight - frame.height) / 2;

  for (const child of children) {
    // In a stack or grid frame, CSS flow owns in-flow children; absolute children stay put.
    if (flowAxis(frame, child) !== undefined || edits.has(child.id)) continue;

    edits.set(child.id, {
      x: child.x + shiftX,
      y: child.y + shiftY,
      width: child.width,
      height: child.height,
    });
  }
}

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

type Stretch = {
  /** Signed scale of the old size. A negative scale has crossed the fixed edge. */
  readonly x: number;
  readonly y: number;
};

/** With Shift both axes follow the one that changed most, and each keeps its own side. */
function proportionalStretch(
  layers: readonly Layer[],
  [u, v]: readonly [number, number],
  raw: Stretch,
): Stretch {
  const wanted = Math.max(u === 0 ? 0 : Math.abs(raw.x), v === 0 ? 0 : Math.abs(raw.y));
  const factor = limitScale(layers, wanted, "both");

  return {
    x: u !== 0 && raw.x < 0 ? -factor : factor,
    y: v !== 0 && raw.y < 0 ? -factor : factor,
  };
}

/** Scale one side around the edge opposite the handle, or around its middle. */
function stretched(
  start: number,
  length: number,
  direction: number,
  scale: number,
  centered: boolean,
) {
  const size = length * Math.abs(scale);

  if (centered || direction === 0) return { start: start + (length - size) / 2, length: size };
  const fixed = direction > 0 ? start : start + length;
  const forward = direction > 0 === scale >= 0;

  return { start: forward ? fixed : fixed - size, length: size };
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
  const inFlow = flowAxis(parent, item) !== undefined;
  const fill = paintLayer(item, options.fillIndex).fill;
  const imageFill = !Predicate.isString(fill) && fill.kind === "image" ? fill : undefined;
  const cropping = options.crop === true && imageFill !== undefined;
  // A crop keeps showing the same picture, and a stack places its own children.
  const crosses = !inFlow && !cropping;
  const dx = (current.x - origin.x) * u * factor;
  const dy = (current.y - origin.y) * v * factor;
  let scale: Stretch = { x: 1 + dx / item.width, y: 1 + dy / item.height };

  if (!crosses) scale = { x: Math.max(0, scale.x), y: Math.max(0, scale.y) };

  let patch: Patch | undefined;

  if (options.shift) {
    scale = proportionalStretch([item], directions[handle], scale);

    if (Math.abs(Math.abs(scale.x) - 1) < 1e-9 && scale.x > 0 && scale.y > 0) return undefined;

    if (item.rotation === 0 && !inFlow && !cropping) {
      const across = options.pixels.span(
        { start: item.x, length: item.width },
        stretched(item.x, item.width, u, scale.x, options.centered),
      );

      const down = options.pixels.span(
        { start: item.y, length: item.height },
        stretched(item.y, item.height, v, scale.y, options.centered),
      );

      return {
        ...fixedDimensions(item, across.length, down.length),
        x: across.start,
        y: down.start,
      };
    }

    patch = sizedByHand(
      item,
      parent,
      fixedDimensions(
        item,
        options.pixels.length(item.width * Math.abs(scale.x), scale.x * u),
        options.pixels.length(item.height * Math.abs(scale.y), scale.y * v),
      ),
    );
  } else {
    const grown = {
      x: scale.x < 0 ? -scale.x * item.width - item.width : dx,
      y: scale.y < 0 ? -scale.y * item.height - item.height : dy,
    };

    patch = options.pixels.resize(item, parent, grown, false);

    // Crossing to an equal size on the other side moves the layer without changing it.
    if (patch === undefined && (scale.x < 0 || scale.y < 0)) patch = {};
  }

  if (patch === undefined) return undefined;

  const width = patch.width ?? item.width;
  const height = patch.height ?? item.height;
  const w = (width - item.width) / 2;
  const h = (height - item.height) / 2;

  const sx = item.flipX === true ? -1 : 1;
  const sy = item.flipY === true ? -1 : 1;

  const resizedPatch =
    options.crop === true && imageFill !== undefined
      ? paintPatch(item, options.fillIndex, {
          ...patch,
          fill: cropImage(
            imageFill,
            item,
            { width: patch.width ?? item.width, height: patch.height ?? item.height },
            {
              x: options.centered ? -w : (u * sx - 1) * w,
              y: options.centered ? -h : (v * sy - 1) * h,
            },
          ),
        })
      : patch;

  if (inFlow) return resizedPatch;

  const local = turn(
    {
      x: options.centered ? 0 : (u * ((scale.x < 0 ? -width : width) - item.width)) / 2,
      y: options.centered ? 0 : (v * ((scale.y < 0 ? -height : height) - item.height)) / 2,
    },
    item.rotation,
  );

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

    if (patch !== undefined) {
      edits.set(first.id, patch);

      if (options.keepChildren === true) freezeFrameChildren(scene, first, patch, edits);
    }

    return edits;
  }

  const box = single
    ? { ...first, ...relativePose(scene, first, null, { x: 0, y: 0 }) }
    : selectionBounds(scene, ids);

  if (!box) return edits;
  const pivot = center(box);

  if (handle === "rotate") {
    const mirrored = (item: Layer) => matrixDeterminant(worldMatrix(scene, item.parent)) < 0;
    // Inside a mirrored parent the saved angle runs the other way.
    const initial = !single ? 0 : mirrored(first) ? -first.rotation : first.rotation;
    const delta = rotationDelta(start, end, pivot, initial, options.shift);

    if (Math.abs(delta) < 1e-9) return edits;

    for (const item of layers) {
      const turned = wrapDegrees(item.rotation + (mirrored(item) ? -delta : delta));
      // Two decimals, as Paper keeps. Rounding can reach a full turn again.
      const patch = { rotation: Number(turned.toFixed(2)) % 360 };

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

  const stacked = layers.some(
    (item) =>
      flowAxis(item.parent === null ? undefined : scene.byId.get(item.parent), item) !== undefined,
  );

  const raw = { x: size.x / box.width, y: size.y / box.height };
  const reach = stacked ? { x: Math.max(0, raw.x), y: Math.max(0, raw.y) } : raw;

  const limit = (value: number, axis: "width" | "height") =>
    limitScale(layers, Math.abs(value), axis) * (value < 0 ? -1 : 1);

  const scale: Stretch = options.shift
    ? proportionalStretch(layers, [u, v], reach)
    : { x: u === 0 ? 1 : limit(reach.x, "width"), y: v === 0 ? 1 : limit(reach.y, "height") };

  if (scale.x === 1 && scale.y === 1) return edits;

  const scaleX = Math.abs(scale.x);
  const scaleY = Math.abs(scale.y);
  const left = stretched(box.x, box.width, u, scale.x, options.centered).start;
  const top = stretched(box.y, box.height, v, scale.y, options.centered).start;

  for (const item of layers) {
    const pos = center({ ...item, ...relativePose(scene, item, null, { x: 0, y: 0 }) });

    const placed = insideParent(scene, item.parent, {
      x: left + (pos.x - box.x) * scaleX,
      y: top + (pos.y - box.y) * scaleY,
    });

    const upright = item.rotation === 0;

    const span = (from: number, length: number, at: number, by: number) => {
      const next = { start: at - (length * by) / 2, length: length * by };

      return upright ? options.pixels.span({ start: from, length }, next) : next;
    };

    const across = span(item.x, item.width, placed.x, scaleX);
    const down = span(item.y, item.height, placed.y, scaleY);

    const dimensions = fixedDimensions(
      item,
      across.length === item.width ? undefined : across.length,
      down.length === item.height ? undefined : down.length,
    );

    const parent = item.parent === null ? undefined : scene.byId.get(item.parent);

    const patch: Patch =
      flowAxis(parent, item) !== undefined
        ? sizedByHand(item, parent, dimensions)
        : { ...dimensions, x: across.start, y: down.start };

    edits.set(item.id, patch);

    if (options.keepChildren === true) freezeFrameChildren(scene, item, patch, edits);
  }

  return edits;
}
