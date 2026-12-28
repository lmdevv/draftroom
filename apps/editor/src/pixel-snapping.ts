import { constrained, type Box, type Layer, type Patch, type Point } from "@draftroom/core";
import { resizeFromCorner } from "./sizing.ts";

// Inverse rotations can project a straight drag a few trillionths onto the other axis.
function significantDelta(value: number) {
  return Math.abs(value) > 1e-9 ? value : 0;
}

/** One axis of a box. */
type Span = { readonly start: number; readonly length: number };

/** Capture one pixel policy for the lifetime of a gesture, in its local coordinate system. */
export function pixelSnapping(enabled: boolean, step = 1) {
  function snap(value: number) {
    if (!enabled) return value;
    const rounded = Math.round(value / step) * step;

    return rounded === 0 ? 0 : rounded;
  }

  function shifted(origin: number, delta: number) {
    return delta === 0 ? origin : snap(origin + delta);
  }

  function point(at: Point): Point {
    return { x: snap(at.x), y: snap(at.y) };
  }

  /** A centered box grows from its start on every side. */
  function draw(start: Point, end: Point, square: boolean, centered = false): Box {
    const anchor = point(start);
    const target = point(end);
    const spanX = Math.abs(target.x - anchor.x);
    const spanY = Math.abs(target.y - anchor.y);
    const size = Math.max(spanX, spanY);
    const width = Math.max(1, square ? size : spanX);
    const height = Math.max(1, square ? size : spanY);

    if (centered)
      return {
        x: anchor.x - width,
        y: anchor.y - height,
        width: width * 2,
        height: height * 2,
      };

    return {
      x: significantDelta(end.x - start.x) < 0 ? anchor.x - width : anchor.x,
      y: significantDelta(end.y - start.y) < 0 ? anchor.y - height : anchor.y,
      width,
      height,
    };
  }

  function move(origin: Point, delta: Point, axisLocked: boolean): Point {
    const rawX = significantDelta(delta.x);
    const rawY = significantDelta(delta.y);
    const dx = axisLocked && Math.abs(rawY) > Math.abs(rawX) ? 0 : rawX;
    const dy = axisLocked && Math.abs(rawX) >= Math.abs(rawY) ? 0 : rawY;

    return {
      x: shifted(origin.x, dx),
      y: shifted(origin.y, dy),
    };
  }

  function resize(
    layer: Layer,
    parent: Layer | undefined,
    delta: Point,
    proportional: boolean,
  ): Patch | undefined {
    const dx = significantDelta(delta.x);
    const dy = significantDelta(delta.y);

    const width = dx === 0 ? layer.width : constrained(snap(layer.width + dx), layer.widthSizing);

    const height = proportional
      ? width === layer.width
        ? layer.height
        : snap((width * layer.height) / layer.width)
      : shifted(layer.height, dy);

    return resizeFromCorner(layer, parent, width, height);
  }

  /** Round a length by its moving edge, so that growing toward the origin rounds the same way. */
  function length(value: number, direction: number) {
    return Math.max(1, direction < 0 ? -snap(-value) : snap(value));
  }

  function movedEdge(value: number, from: number) {
    return Math.abs(value - from) < 1e-9 ? from : snap(value);
  }

  /** Round the edges that moved, so neighbours that touched still touch. */
  function span(old: Span, next: Span): Span {
    const start = movedEdge(next.start, old.start);
    const end = movedEdge(next.start + next.length, old.start + old.length);

    return { start, length: Math.max(1, end - start) };
  }

  return { point, draw, move, resize, length, span };
}
