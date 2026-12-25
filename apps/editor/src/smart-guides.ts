import {
  applyMatrix,
  type LayoutGuide,
  type Box,
  type Command,
  type Layer,
  type LayerId,
  type Matrix2D,
  type Point,
} from "@draftroom/core";
import type { Measurement } from "./distances.ts";
import { paddingBox, flowAxis, worldMatrix, type Scene } from "./geometry.ts";
import type { TransformHandle } from "./handle-motion.ts";
import { tracks, visibleGuide } from "./layout-guides.ts";
import { spacing } from "./equal-gap.ts";
import { enclosingBox, worldPose } from "./hierarchy.ts";

type Axis = "x" | "y";

type Change = Extract<Command, { kind: "change" }>;

type Mark = { at: number; from: number; to: number };

type Match = { delta: number; lines: readonly Measurement[]; gaps: readonly Measurement[] };

export type GuideFrame = {
  readonly origin: Point & { rotation: number; matrix: Matrix2D };
  readonly lines: readonly Measurement[];
  readonly gaps: readonly Measurement[];
};

const extent = { x: "width", y: "height" } as const;

const other = { x: "y", y: "x" } as const;

// Keep the magnetic range constant on screen from the overview to pixel-level zoom.
const range = 4;

const epsilon = 1e-7;

function anchors(box: Box, axis: Axis, handle?: TransformHandle) {
  const start = box[axis];
  const length = box[extent[axis]];

  if (handle === undefined) return [start, start + length, start + length / 2];

  if (handle.includes(axis === "x" ? "w" : "n")) return [start];

  if (handle.includes(axis === "x" ? "e" : "s")) return [start + length];

  return [];
}

function marks(targets: readonly Box[], axis: Axis) {
  const cross = other[axis];

  return targets.flatMap((box) =>
    anchors(box, axis).map((at) => ({ at, from: box[cross], to: box[cross] + box[extent[cross]] })),
  );
}

function segment(axis: Axis, mark: Mark, box: Box): Measurement {
  const cross = other[axis];
  const from = Math.min(mark.from, box[cross]);
  const to = Math.max(mark.to, box[cross] + box[extent[cross]]);

  return axis === "x"
    ? { axis: cross, start: { x: mark.at, y: from }, end: { x: mark.at, y: to } }
    : { axis: cross, start: { x: from, y: mark.at }, end: { x: to, y: mark.at } };
}

function layoutMarks(axis: Axis, bounds: Box | undefined, guides: readonly LayoutGuide[]) {
  const edges: Mark[] = [];
  const grids: number[] = [];
  const cross = other[axis];

  if (!bounds || guides.length === 0) return undefined;

  const origin = bounds[axis];
  const span = bounds[extent[axis]];
  const from = bounds[cross];
  const to = from + bounds[extent[cross]];

  for (const guide of guides) {
    if (guide.kind === "grid") grids.push(guide.size);
    else if (guide.kind === (axis === "x" ? "columns" : "rows")) {
      for (const { start, size } of tracks(guide, span)) {
        edges.push({ at: origin + start, from, to }, { at: origin + start + size, from, to });
      }
    }
  }

  // Compute the nearest grid line per anchor, even on a very large frame.
  function nearest(position: number) {
    const points: Mark[] = [];

    for (const size of grids) {
      const offset = Math.round((position - origin) / size) * size;

      if (offset >= 0 && offset <= span) points.push({ at: origin + offset, from, to });
    }

    return points;
  }

  return { edges, nearest: grids.length === 0 ? undefined : nearest };
}

function matchingAxis(
  axis: Axis,
  targets: readonly Box[],
  siblings: readonly Box[],
  original: Box,
  layout: ReturnType<typeof layoutMarks>,
  handle?: TransformHandle,
) {
  const points = marks(targets, axis);

  if (layout) {
    for (const mark of layout.edges) points.push(mark);
  }

  const gaps = spacing(axis, siblings);

  const edge =
    handle === undefined ? "move" : handle.includes(axis === "x" ? "w" : "n") ? "start" : "end";

  const initial = anchors(original, axis, handle);

  return (box: Box, tolerance: number): Match | undefined => {
    const positions = anchors(box, axis, handle);

    // Preserve fine adjustments until the handle or selection has crossed the magnetic range.
    const travel = Math.abs((positions[0] ?? 0) - (initial[0] ?? 0));

    if (travel <= tolerance + epsilon) return undefined;
    let best: number | undefined;
    const aligned = new Map<number, Mark>();

    for (const position of positions) {
      const candidates = layout?.nearest ? points.concat(layout.nearest(position)) : points;

      for (const point of candidates) {
        const delta = point.at - position;

        if (
          Math.abs(delta) > tolerance ||
          (best !== undefined && Math.abs(delta) > Math.abs(best) + epsilon)
        )
          continue;

        if (best === undefined || Math.abs(delta) < Math.abs(best) - epsilon) {
          best = delta;
          aligned.clear();
        }

        if (Math.abs(best - delta) > epsilon) continue;
        const previous = aligned.get(position);
        aligned.set(
          position,
          previous === undefined
            ? point
            : {
                at: point.at,
                from: Math.min(previous.from, point.from),
                to: Math.max(previous.to, point.to),
              },
        );
      }
    }

    const equal = gaps(box, tolerance, edge);

    if (equal && (best === undefined || Math.abs(equal.delta) < Math.abs(best) - epsilon))
      return { ...equal, lines: [] };

    return best === undefined
      ? undefined
      : {
          delta: best,
          lines: Array.from(aligned.values(), (point) => segment(axis, point, box)),
          gaps: equal && Math.abs(equal.delta - best) < epsilon ? equal.gaps : [],
        };
  };
}

function frameBounds(scene: Scene, parent: LayerId | null): Box | undefined {
  const frame = parent === null ? undefined : scene.byId.get(parent);

  if (!frame) return undefined;
  const offset = scene.scroll.get(frame.id) ?? { x: 0, y: 0 };

  return { ...offset, ...paddingBox(frame) };
}

/** Cache measured sibling bounds at pointer down. Only the moving roots change during a preview. */
export function guideSession(
  scene: Scene,
  ids: ReadonlySet<LayerId>,
  zoom: number,
  showGuides: boolean,
  handle?: TransformHandle,
) {
  const layers = Array.from(ids, (id) => scene.byId.get(id)).filter((item) => item !== undefined);
  const first = layers[0];

  if (!first || handle === "rotate" || layers.length !== ids.size) return undefined;
  const parent = first.parent;
  const frame = parent === null ? undefined : scene.byId.get(parent);

  if (layers.some((item) => item.parent !== parent || flowAxis(frame, item) !== undefined))
    return undefined;

  const siblings: Box[] = [];

  for (const sibling of scene.children.get(parent) ?? []) {
    if (ids.has(sibling.id) || sibling.hidden) continue;
    const item = scene.byId.get(sibling.id);

    if (item) siblings.push(enclosingBox([item]));
  }

  const boundary = frameBounds(scene, parent);
  const layout = showGuides ? (frame?.layoutGuides?.filter(visibleGuide) ?? []) : [];
  const columns = layoutMarks("x", boundary, layout);
  const rows = layoutMarks("y", boundary, layout);

  const originPose = worldPose(scene, parent, { x: 0, y: 0 });
  const originMatrix = worldMatrix(scene, parent);
  const origin = { ...originPose, matrix: originMatrix };
  const original = enclosingBox(layers);

  function matchers(neighbors: readonly Box[]) {
    const targets = boundary === undefined ? neighbors : [...neighbors, boundary];

    return {
      xMatch: matchingAxis("x", targets, neighbors, original, columns, handle),
      yMatch: matchingAxis("y", targets, neighbors, original, rows, handle),
    };
  }

  const normal = matchers(siblings);
  let duplicate: ReturnType<typeof matchers> | undefined;

  function bounds(change: Change) {
    const boxes: Layer[] = [];

    for (const item of layers) {
      const edit = change.edits.get(item.id);
      boxes.push(edit ? { ...item, ...edit } : item);
    }

    return enclosingBox(boxes);
  }

  return (motion: Change, copying: boolean, project: (delta: Point) => Command | null) => {
    // The originals become valid spacing neighbors only while dragging a copy.
    if (copying) duplicate ??= matchers([...siblings, original]);

    if (!copying && !boundary && siblings.length === 0) return undefined;
    const { xMatch, yMatch } = copying && duplicate ? duplicate : normal;
    const moving = bounds(motion);
    const dx = xMatch(moving, range / zoom)?.delta ?? 0;
    const dy = yMatch(moving, range / zoom)?.delta ?? 0;

    const next =
      Math.abs(dx) + Math.abs(dy) < epsilon
        ? motion
        : project(applyMatrix(originMatrix, { x: dx, y: dy }));

    if (next?.kind !== "change") return undefined;

    // Recheck the actual constrained result. Min/max sizing, ratios and grid rounding can win.
    const finalBox = next === motion ? moving : bounds(next);
    const x = xMatch(finalBox, epsilon);
    const y = yMatch(finalBox, epsilon);

    if (!x && !y) return undefined;

    const guides: GuideFrame = {
      origin,
      lines: [...(x?.lines ?? []), ...(y?.lines ?? [])],
      gaps: [...(x?.gaps ?? []), ...(y?.gaps ?? [])],
    };

    return { motion: next, guides };
  };
}
