import { Match } from "effect";
import type { Box } from "@draftroom/core";
import type { Measurement } from "./distances.ts";

type Axis = Measurement["axis"];

type Edge = "start" | "end" | "move";

type Span = { start: number; end: number; from: number; to: number };

type Candidate = { delta: number; gaps: readonly Measurement[] };

const epsilon = 1e-9;

function project(box: Box, axis: Axis): Span {
  const { x, y, width, height } = box;

  return axis === "x"
    ? { start: x, end: x + width, from: y, to: y + height }
    : { start: y, end: y + height, from: x, to: x + width };
}

function gap(axis: Axis, left: Span, right: Span): Measurement {
  const cross = (Math.max(left.from, right.from) + Math.min(left.to, right.to)) / 2;

  return axis === "x"
    ? { axis, start: { x: left.end, y: cross }, end: { x: right.start, y: cross } }
    : { axis, start: { x: cross, y: left.end }, end: { x: cross, y: right.start } };
}

// Merge touching or overlapping siblings so hidden edges cannot introduce gaps.
function occupied(sorted: readonly Span[], moving: Span) {
  const spans: { first: Span; last: Span }[] = [];

  for (const span of sorted) {
    if (Math.min(moving.to, span.to) - Math.max(moving.from, span.from) <= epsilon) continue;
    const previous = spans.at(-1);

    if (!previous || span.start > previous.last.end + epsilon)
      spans.push({ first: span, last: span });
    else if (span.end > previous.last.end) previous.last = span;
  }

  return spans;
}

/** Sort once at pointer down. A move changes both edges, a resize only the grabbed edge. */
export function spacing(axis: Axis, boxes: readonly Box[]) {
  const sorted = boxes
    .map((box) => project(box, axis))
    .toSorted((a, b) => a.start - b.start || a.end - b.end);

  return (box: Box, tolerance: number, edge: Edge): Candidate | undefined => {
    if (!(tolerance >= 0) || sorted.length < 2) return undefined;
    const moving = project(box, axis);
    const spans = occupied(sorted, moving);
    let best: Candidate | undefined;

    function consider(delta: number, position: "between" | "before" | "after", index: number) {
      const distance = Math.abs(delta);

      if (distance > tolerance + epsilon) return;

      if (
        best &&
        (distance > Math.abs(best.delta) + epsilon ||
          (position !== "between" && distance >= Math.abs(best.delta) - epsilon))
      )
        return;
      const left = spans[index]?.last;
      const right = spans[index + 1]?.first;

      if (!left || !right) return;

      const final = {
        ...moving,
        start: moving.start + (edge === "end" ? 0 : delta),
        end: moving.end + (edge === "start" ? 0 : delta),
      };

      if (final.end <= final.start) return;

      if (
        position === "before" &&
        (spans[index - 1]?.last.end ?? -Infinity) > final.start + epsilon
      )
        return;

      if (position === "after" && (spans[index + 2]?.first.start ?? Infinity) < final.end - epsilon)
        return;

      const [a, b, c] = Match.value(position).pipe(
        Match.when("between", () => [left, final, right] as const),
        Match.when("before", () => [final, left, right] as const),
        Match.when("after", () => [left, right, final] as const),
        Match.exhaustive,
      );

      if (b.start - a.end <= epsilon || c.start - b.end <= epsilon) return;
      best = { delta, gaps: [gap(axis, a, b), gap(axis, b, c)] };
    }

    for (let index = 0; index + 1 < spans.length; index++) {
      const left = spans[index]?.last;
      const right = spans[index + 1]?.first;

      if (!left || !right) continue;
      const difference = right.start - moving.end - (moving.start - left.end);
      consider(edge === "move" ? difference / 2 : difference, "between", index);
      const width = right.start - left.end;

      if (edge !== "end") consider(right.end + width - moving.start, "after", index);

      if (edge !== "start") consider(left.start - width - moving.end, "before", index);
    }

    return best;
  };
}
