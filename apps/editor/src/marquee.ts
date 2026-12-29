import type { LayerId, Point } from "@draftroom/core";
import { contentOffset, localPoint, type Scene } from "./geometry.ts";

// Ignore slivers left by floating-point rotation when two edges merely touch.
const MIN_AREA = 1e-9;

const RELATIVE_AREA_EPSILON = 1e-15;

function clipHalfPlane(
  polygon: readonly Point[],
  axis: "x" | "y",
  edge: number,
  keepGreater: boolean,
): Point[] {
  let prev = polygon.at(-1);

  if (prev === undefined) return [];
  const result: Point[] = [];

  const sign = keepGreater ? 1 : -1;
  let prevDist = (prev[axis] - edge) * sign;

  for (const curr of polygon) {
    const currDist = (curr[axis] - edge) * sign;

    if (prevDist * currDist < 0) {
      const t = prevDist / (prevDist - currDist);
      result.push(
        axis === "x"
          ? { x: edge, y: prev.y + t * (curr.y - prev.y) }
          : { x: prev.x + t * (curr.x - prev.x), y: edge },
      );
    }

    if (currDist >= 0) result.push(curr);
    prev = curr;
    prevDist = currDist;
  }

  return result;
}

function clipToRect(polygon: readonly Point[], width: number, height: number): Point[] {
  let clipped = clipHalfPlane(polygon, "x", 0, true);

  if (clipped.length < 3) return [];
  clipped = clipHalfPlane(clipped, "x", width, false);

  if (clipped.length < 3) return [];
  clipped = clipHalfPlane(clipped, "y", 0, true);

  if (clipped.length < 3) return [];
  clipped = clipHalfPlane(clipped, "y", height, false);

  return clipped.length < 3 ? [] : clipped;
}

function polygonArea(polygon: readonly Point[]): number {
  let prev = polygon.at(-1);

  if (polygon.length < 3 || prev === undefined) return 0;
  let twiceArea = 0;

  for (const curr of polygon) {
    twiceArea += prev.x * curr.y - curr.x * prev.y;
    prev = curr;
  }

  return Math.abs(twiceArea) / 2;
}

function hasPositiveArea(polygon: readonly Point[], width: number, height: number): boolean {
  return polygonArea(polygon) > Math.max(MIN_AREA, width * height * RELATIVE_AREA_EPSILON);
}

/**
 * Returns the IDs of all visible, unlocked layers whose transformed rectangular bounds
 * intersect the world-space marquee rectangle with positive area.
 */
export function marqueeHits(scene: Scene, start: Point, end: Point): Set<LayerId> {
  const hits = new Set<LayerId>();

  if (start.x === end.x && start.y === end.y) return hits;
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  // A straight drag still selects what it crosses.
  const right = Math.max(start.x, end.x, left + 0.001);
  const bottom = Math.max(start.y, end.y, top + 0.001);

  if (
    !Number.isFinite(left) ||
    !Number.isFinite(right) ||
    !Number.isFinite(top) ||
    !Number.isFinite(bottom) ||
    left >= right ||
    top >= bottom
  ) {
    return hits;
  }

  const marquee: readonly Point[] = [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];

  function visit(parent: LayerId | null, polygon: readonly Point[]): void {
    const siblings = scene.children.get(parent);

    if (siblings === undefined) return;

    for (const child of siblings) {
      const layer = scene.byId.get(child.id);

      if (layer === undefined || layer.hidden || layer.locked) continue;
      const local = polygon.map(localPoint(layer));
      const clipped = clipToRect(local, layer.width, layer.height);
      const hit = hasPositiveArea(clipped, layer.width, layer.height);

      if (hit) hits.add(layer.id);
      const descendants = scene.children.get(layer.id);

      if (descendants === undefined || descendants.length === 0) continue;

      if (layer.overflow !== "visible" && !hit) continue;
      const next = layer.overflow === "visible" ? local : clipped;
      const offset = contentOffset(scene, layer);

      visit(
        layer.id,
        offset.x === 0 && offset.y === 0
          ? next
          : next.map((point) => ({ x: point.x + offset.x, y: point.y + offset.y })),
      );
    }
  }

  visit(null, marquee);

  return hits;
}
