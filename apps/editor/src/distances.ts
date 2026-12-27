import type { Box, Point } from "@draftroom/core";

// Ignore zero-length gaps and floating-point noise from transformed bounds.
const EPSILON = 1e-9;

type Axis = "x" | "y";

/** An axis-aligned distance guide in document coordinates, ordered from smaller to larger coordinate. */
export type Measurement = {
  readonly axis: Axis;
  readonly start: Point;
  readonly end: Point;
};

export type Distances = {
  readonly measures: readonly Measurement[];
  /** Edges carried on past their box, so a measure has something to end on. */
  readonly extensions: readonly Measurement[];
};

type Span = { readonly start: number; readonly end: number };

type Sides = Readonly<Record<Axis, Span>>;

const across = { x: "y", y: "x" } as const;

const sidesOf = ({ x, y, width, height }: Box): Sides => ({
  x: { start: x, end: x + width },
  y: { start: y, end: y + height },
});

const middle = ({ start, end }: Span) => (start + end) / 2;

const covers = ({ start, end }: Span, value: number) => value >= start && value <= end;

/** The part that two spans share. It ends before it starts when they are apart. */
const shared = (a: Span, b: Span): Span => ({
  start: Math.max(a.start, b.start),
  end: Math.min(a.end, b.end),
});

function segment(axis: Axis, from: number, to: number, cross: number): readonly Measurement[] {
  const start = Math.min(from, to);
  const end = Math.max(from, to);

  if (end - start <= EPSILON) return [];

  return axis === "x"
    ? [{ axis, start: { x: start, y: cross }, end: { x: end, y: cross } }]
    : [{ axis, start: { x: cross, y: start }, end: { x: cross, y: end } }];
}

/** Carry an edge on beside the other box. When both boxes have an edge there, only join the two. */
function extend(axis: Axis, at: number, own: Span, other: Span, joined: boolean) {
  const before = joined ? other.end : other.start;
  const after = joined ? other.start : other.end;

  return [
    ...(before < own.start ? segment(axis, before, own.start, at) : []),
    ...(after > own.end ? segment(axis, own.end, after, at) : []),
  ];
}

/** The gap between two boxes, from the middle of the selection to the near edge of the target. */
function gap(axis: Axis, selection: Sides, target: Sides): Distances {
  const other = across[axis];
  const after = target[axis].start >= selection[axis].start;
  const from = after ? selection[axis].end : selection[axis].start;
  const to = after ? target[axis].start : target[axis].end;
  const cross = middle(selection[other]);
  const joined = Math.abs(to - from) <= EPSILON;

  return {
    measures: segment(axis, from, to, cross),
    extensions: covers(target[other], cross)
      ? []
      : extend(other, to, target[other], selection[other], joined),
  };
}

/** How far matching edges are apart when the boxes sit beside each other. */
function offset(axis: Axis, side: keyof Span, selection: Sides, target: Sides): Distances {
  const other = across[axis];
  const difference = target[axis][side] - selection[axis][side];
  const targetIsInside = side === "start" ? difference > 0 : difference < 0;
  const [inner, outer] = targetIsInside ? [target, selection] : [selection, target];

  return {
    measures: segment(axis, outer[axis][side], inner[axis][side], middle(inner[other])),
    extensions: extend(
      other,
      outer[axis][side],
      outer[other],
      inner[other],
      Math.abs(difference) <= EPSILON,
    ),
  };
}

const combine = (parts: readonly Distances[]): Distances => ({
  measures: parts.flatMap((part) => part.measures),
  extensions: parts.flatMap((part) => part.extensions),
});

/**
 * Compute axis-aligned distance guides between two document-space bounds without rounding, by the
 * same rules as Paper.
 *
 * Boxes that are apart on both axes report both gaps. Boxes beside each other report the gap and the
 * offsets of their other two edges. Overlapping boxes report the offsets of all four edges along the
 * middle of the overlap.
 */
export function distances(selectionBox: Box, targetBox: Box): Distances {
  const selection = sidesOf(selectionBox);
  const target = sidesOf(targetBox);
  const overlap = { x: shared(selection.x, target.x), y: shared(selection.y, target.y) };
  const apartX = overlap.x.end - overlap.x.start <= EPSILON;
  const apartY = overlap.y.end - overlap.y.start <= EPSILON;

  if (apartX || apartY) {
    const beside = (axis: Axis) => [
      offset(axis, "start", selection, target),
      offset(axis, "end", selection, target),
    ];

    return combine([
      ...(apartX ? [gap("x", selection, target)] : beside("x")),
      ...(apartY ? [gap("y", selection, target)] : beside("y")),
    ]);
  }

  const within = (axis: Axis, side: keyof Span) =>
    segment(axis, selection[axis][side], target[axis][side], middle(overlap[across[axis]]));

  return {
    measures: [
      ...within("x", "start"),
      ...within("x", "end"),
      ...within("y", "start"),
      ...within("y", "end"),
    ],
    extensions: [],
  };
}
