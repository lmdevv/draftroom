import {
  axis,
  itemOrder,
  type Command,
  type Layer,
  type LayerId,
  type Point,
} from "@draftroom/core";

type Line = { from: number; to: number; first: number; end: number };

type Insert = Extract<Command, { kind: "insert" }>;

// Allow half a pixel of measurement error between touching items.
const tolerance = 0.5;

/** The box fields along a flow and across it. */
function flowSides(direction: "row" | "column") {
  return direction === "row"
    ? ({ main: "x", cross: "y", length: "width", breadth: "height" } as const)
    : ({ main: "y", cross: "x", length: "height", breadth: "width" } as const);
}

/** Find the place in a stack that a point falls in. */
function flowSlots(items: readonly Layer[], direction: "row" | "column") {
  const { main, cross, length, breadth } = flowSides(direction);

  const flow = items
    .filter((item) => !item.hidden && item.pins == null)
    .toSorted((a, b) => itemOrder(a) - itemOrder(b));

  const lines: Line[] = [];
  let previousEnd = 0;

  for (const [index, item] of flow.entries()) {
    const from = item[cross];
    const to = from + item[breadth];
    const last = lines.at(-1);

    if (!last || item[main] < previousEnd - tolerance) {
      lines.push({ from, to, first: index, end: index + 1 });
    } else {
      last.from = Math.min(last.from, from);
      last.to = Math.max(last.to, to);
      last.end = index + 1;
    }

    previousEnd = item[main] + item[length];
  }

  const slotAt = (pointer: Point) => {
    let nearest: Line | undefined;
    let distance = Infinity;

    for (const line of lines) {
      const gap = Math.max(0, line.from - pointer[cross], pointer[cross] - line.to);

      if (gap < distance) {
        distance = gap;
        nearest = line;
      }
    }

    if (!nearest) return undefined;
    let slot = nearest.first;

    while (slot < nearest.end) {
      const item = flow[slot];

      if (!item || pointer[main] < item[main] + item[length] / 2) break;
      slot += 1;
    }

    return slot;
  };

  return { flow, slotAt };
}

/** The child that a new layer drawn at this point goes before, or null for the end. */
export function drawnBefore(
  items: readonly Layer[],
  direction: "row" | "column",
  pointer: Point,
): LayerId | null {
  const { flow, slotAt } = flowSlots(items, direction);

  return flow[slotAt(pointer) ?? flow.length]?.id ?? null;
}

/**
 * In a grid, insert before the topmost visible flow child under the pointer. Outside the cells,
 * insert before the next cell on the same line, or else the nearest one on a later line. Past the
 * end of a line, insert after its last cell.
 */
function gridBefore(
  items: readonly Layer[],
  direction: "row" | "column",
  pointer: Point,
): LayerId | null {
  const { main, cross, length, breadth } = flowSides(direction);
  const flow = items.filter((item) => !item.hidden && item.pins == null);
  const reaches = (item: Layer) => pointer[main] <= item[main] + item[length];

  const onLine = flow.filter(
    (item) => pointer[cross] >= item[cross] && pointer[cross] <= item[cross] + item[breadth],
  );

  const under = onLine.findLast((item) => reaches(item) && pointer[main] >= item[main]);

  if (under !== undefined) return under.id;

  const [beside] = onLine.filter(reaches).toSorted((a, b) => a[main] - b[main]);

  if (beside !== undefined) return beside.id;

  const [below] = flow
    .filter((item) => item[cross] > pointer[cross] && reaches(item))
    .toSorted((a, b) => a[cross] - b[cross] || a[main] - b[main]);

  if (below !== undefined) return below.id;

  return flow[flow.findLastIndex((item) => item[cross] <= pointer[cross]) + 1]?.id ?? null;
}

/** The sibling a layer dropped into a stack or grid goes before, or null for the end. */
export function stackDropBefore(
  frame: Layer,
  items: readonly Layer[],
  pointer: Point,
  excluded?: ReadonlySet<LayerId>,
): LayerId | null {
  const candidates =
    excluded === undefined ? items : items.filter((item) => !excluded.has(item.id));

  const direction = axis(frame);

  if (direction === undefined) return null;

  return frame.layout?.direction === "grid"
    ? gridBefore(candidates, direction, pointer)
    : drawnBefore(candidates, direction, pointer);
}

/** Measure lines once at pointer down. A preview can reflow the entire stack. */
export function flowInsertion(items: readonly Layer[], direction: "row" | "column", id: LayerId) {
  const { flow, slotAt } = flowSlots(items, direction);
  const original = flow.findIndex((item) => item.id === id);

  return (pointer: Point, copying: boolean): Insert | null => {
    const slot = slotAt(pointer);

    if (slot === undefined || original < 0) return null;

    // Both slots beside the source keep its order. A copy can occupy either one.
    if (!copying && (slot === original || slot === original + 1)) return null;

    return { kind: "insert", id, before: flow[slot]?.id ?? null };
  };
}
