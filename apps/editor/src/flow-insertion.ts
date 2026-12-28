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

/** The children in the flow, in the order in which CSS draws them. */
export function drawnFlow(items: readonly Layer[]): readonly Layer[] {
  return items
    .filter((item) => !item.hidden && item.pins == null)
    .toSorted((a, b) => itemOrder(a) - itemOrder(b));
}

type ListPlace = { readonly before: LayerId | null; readonly exact: boolean };

/**
 * The list place that draws a layer at a slot between these children. CSS `order` comes before the
 * place in the list, so a layer can only go between the siblings with the same order.
 *
 * @param slot - An index in the drawn order of `items`.
 * @returns The sibling to go before, or null for the end, and whether that draws it at the slot.
 */
function listPlace(items: readonly Layer[], slot: number, order: number): ListPlace {
  const flow = drawnFlow(items);
  const first = flow.filter((item) => itemOrder(item) < order).length;
  const end = flow.filter((item) => itemOrder(item) <= order).length;
  const exact = slot >= first && slot <= end;
  const next = slot < end ? flow[Math.max(slot, first)] : undefined;

  if (next !== undefined) return { before: next.id, exact };
  const last = end > first ? flow[end - 1] : undefined;
  const at = last === undefined ? items.length : items.indexOf(last) + 1;

  return { before: items[at]?.id ?? null, exact };
}

/** The drawn neighbor of a new layer in a flow, and the side of it on which the layer lands. */
export type DrawnPlace = { readonly id: LayerId; readonly side: "before" | "after" };

/** Where a layer without an `order` of its own shows up when it goes before a sibling in the list. */
export function drawnPlace(
  items: readonly Layer[],
  before: LayerId | null,
): DrawnPlace | undefined {
  const flow = drawnFlow(items);
  const at = before === null ? items.length : items.findIndex((item) => item.id === before);
  const ahead = new Set(items.slice(0, at < 0 ? items.length : at));

  const next = flow.find((item) => {
    const order = itemOrder(item);

    return order > 0 || (order === 0 && !ahead.has(item));
  });

  if (next !== undefined) return { id: next.id, side: "before" };
  const last = flow.at(-1);

  return last === undefined ? undefined : { id: last.id, side: "after" };
}

type FlowBox = Pick<Layer, "x" | "y" | "width" | "height">;

/**
 * Whether a child of a stack begins a new line instead of following the one before it. In a stack
 * with a negative gap a child follows even though it begins before the other one ends.
 */
export function startsLine(layout: Layer["layout"], before: FlowBox, box: FlowBox): boolean {
  const { main, length } = flowSides(layout?.direction === "column" ? "column" : "row");
  const flex = layout?.direction === "row" || layout?.direction === "column";

  if (flex && layout.wrap?.enabled !== true) return false;
  const overlap = flex ? Math.min(0, layout.gap) : 0;

  return box[main] < before[main] + before[length] + overlap - tolerance;
}

/** Find the place in a stack that a point falls in. */
function flowSlots(
  items: readonly Layer[],
  direction: "row" | "column",
  frame: Pick<Layer, "layout"> | undefined,
) {
  const { main, cross, length, breadth } = flowSides(direction);
  const flow = drawnFlow(items);

  const lines: Line[] = [];
  let previous: Layer | undefined;

  for (const [index, item] of flow.entries()) {
    const from = item[cross];
    const to = from + item[breadth];
    const last = lines.at(-1);

    const breaks =
      previous !== undefined &&
      (frame === undefined
        ? item[main] < previous[main] + previous[length] - tolerance
        : startsLine(frame.layout, previous, item));

    if (!last || breaks) {
      lines.push({ from, to, first: index, end: index + 1 });
    } else {
      last.from = Math.min(last.from, from);
      last.to = Math.max(last.to, to);
      last.end = index + 1;
    }

    previous = item;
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

/**
 * The child that a new layer drawn at this point goes before, or null for the end.
 *
 * @param frame - The stack. Without it, a child that begins before the last one ends is on a new line.
 */
export function drawnBefore(
  items: readonly Layer[],
  direction: "row" | "column",
  pointer: Point,
  frame?: Pick<Layer, "layout">,
): LayerId | null {
  const { flow, slotAt } = flowSlots(items, direction, frame);

  return listPlace(items, slotAt(pointer) ?? flow.length, 0).before;
}

/**
 * In a grid, insert before the topmost visible flow child under the pointer. Outside the cells,
 * insert before the next cell on the same line, or else the nearest one on a later line. Past the
 * end of a line, insert after its last cell.
 */
function gridSlot(flow: readonly Layer[], direction: "row" | "column", pointer: Point): number {
  const { main, cross, length, breadth } = flowSides(direction);
  const reaches = (item: Layer) => pointer[main] <= item[main] + item[length];

  const onLine = flow.filter(
    (item) => pointer[cross] >= item[cross] && pointer[cross] <= item[cross] + item[breadth],
  );

  const under = onLine.findLast((item) => reaches(item) && pointer[main] >= item[main]);

  if (under !== undefined) return flow.indexOf(under);

  const [beside] = onLine.filter(reaches).toSorted((a, b) => a[main] - b[main]);

  if (beside !== undefined) return flow.indexOf(beside);

  const [below] = flow
    .filter((item) => item[cross] > pointer[cross] && reaches(item))
    .toSorted((a, b) => a[cross] - b[cross] || a[main] - b[main]);

  if (below !== undefined) return flow.indexOf(below);

  return flow.findLastIndex((item) => item[cross] <= pointer[cross]) + 1;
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
    ? listPlace(candidates, gridSlot(drawnFlow(candidates), direction, pointer), 0).before
    : drawnBefore(candidates, direction, pointer, frame);
}

/**
 * Measure lines once at pointer down. A preview can reflow the entire stack.
 *
 * @param frame - The stack, as in {@link drawnBefore}.
 */
export function flowInsertion(
  items: readonly Layer[],
  direction: "row" | "column",
  id: LayerId,
  frame?: Pick<Layer, "layout">,
) {
  const { flow, slotAt } = flowSlots(items, direction, frame);
  const original = flow.findIndex((item) => item.id === id);
  const moved = flow[original];

  return (pointer: Point, copying: boolean): Insert | null => {
    const slot = slotAt(pointer);

    if (slot === undefined || moved === undefined) return null;

    // Both slots beside the source keep its order. A copy can occupy either one.
    if (!copying && (slot === original || slot === original + 1)) return null;

    const others = copying ? items : items.filter((item) => item !== moved);
    const at = !copying && slot > original ? slot - 1 : slot;
    const { before, exact } = listPlace(others, at, itemOrder(moved));

    return exact ? { kind: "insert", id, before } : null;
  };
}
