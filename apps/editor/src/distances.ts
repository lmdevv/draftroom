import type { Box, Point } from "@draftroom/core";

// Ignore zero-length gaps and floating-point noise from transformed bounds.
const EPSILON = 1e-9;

/** An axis-aligned distance guide in document coordinates, ordered from smaller to larger coordinate. */
export type Measurement = {
  readonly axis: "x" | "y";
  readonly start: Point;
  readonly end: Point;
};

function pushSegment(
  result: Measurement[],
  axis: "x" | "y",
  a: number,
  b: number,
  cross: number,
): void {
  const min = Math.min(a, b);
  const max = Math.max(a, b);

  if (max - min <= EPSILON) return;

  result.push(
    axis === "x"
      ? { axis, start: { x: min, y: cross }, end: { x: max, y: cross } }
      : { axis, start: { x: cross, y: min }, end: { x: cross, y: max } },
  );
}

/**
 * Compute axis-aligned distance guides between two document-space bounds without rounding.
 *
 * Separate boxes report the gap on each separated axis (meeting at an elbow horizontal-first from
 * `selection` when diagonally separated). Contained and partially overlapping boxes report
 * non-trivial differences between matching edges along the overlap centerlines.
 */
export function distances(selection: Box, target: Box): readonly Measurement[] {
  const selectionLeft = selection.x;
  const selectionRight = selection.x + selection.width;
  const selectionTop = selection.y;
  const selectionBottom = selection.y + selection.height;

  const targetLeft = target.x;
  const targetRight = target.x + target.width;
  const targetTop = target.y;
  const targetBottom = target.y + target.height;

  const overlapLeft = Math.max(selectionLeft, targetLeft);
  const overlapRight = Math.min(selectionRight, targetRight);
  const overlapX = overlapRight - overlapLeft;

  const overlapTop = Math.max(selectionTop, targetTop);
  const overlapBottom = Math.min(selectionBottom, targetBottom);
  const overlapY = overlapBottom - overlapTop;

  const separatedX = overlapX < -EPSILON;
  const separatedY = overlapY < -EPSILON;
  const result: Measurement[] = [];

  if (separatedX && separatedY) {
    const selectionY = selectionBottom < targetTop ? selectionBottom : selectionTop;
    const targetX = selectionRight < targetLeft ? targetLeft : targetRight;

    pushSegment(result, "x", overlapRight, overlapLeft, selectionY);
    pushSegment(result, "y", overlapBottom, overlapTop, targetX);

    return result;
  }

  if (separatedX) {
    pushSegment(result, "x", overlapRight, overlapLeft, (overlapTop + overlapBottom) / 2);

    return result;
  }

  if (separatedY) {
    pushSegment(result, "y", overlapBottom, overlapTop, (overlapLeft + overlapRight) / 2);

    return result;
  }

  if (overlapX <= EPSILON || overlapY <= EPSILON) return result;

  const midX = (overlapLeft + overlapRight) / 2;
  const midY = (overlapTop + overlapBottom) / 2;

  pushSegment(result, "x", selectionLeft, targetLeft, midY);
  pushSegment(result, "x", selectionRight, targetRight, midY);
  pushSegment(result, "y", selectionTop, targetTop, midX);
  pushSegment(result, "y", selectionBottom, targetBottom, midX);

  return result;
}
