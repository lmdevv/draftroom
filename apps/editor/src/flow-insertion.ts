import { axis, type Command, type Layer, type LayerId, type Point } from "@draftroom/core";

type Line = { from: number; to: number; first: number; end: number };

type Insert = Extract<Command, { kind: "insert" }>;

// Allow half a pixel of measurement error between touching items.
const tolerance = 0.5;

/** Find the place in a stack that a point falls in. */
function flowSlots(items: readonly Layer[], direction: "row" | "column") {
  const main = direction === "row" ? "x" : "y";
  const cross = direction === "row" ? "y" : "x";
  const length = direction === "row" ? "width" : "height";
  const breadth = direction === "row" ? "height" : "width";
  const flow = items.filter((item) => !item.hidden && item.pins == null);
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

/** In a grid, insert before the topmost visible flow child under the pointer, or at the end. */
function gridBefore(items: readonly Layer[], pointer: Point): LayerId | null {
  for (const item of items.toReversed()) {
    if (item.hidden || item.pins != null) continue;

    if (
      pointer.x >= item.x &&
      pointer.x <= item.x + item.width &&
      pointer.y >= item.y &&
      pointer.y <= item.y + item.height
    )
      return item.id;
  }

  return null;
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

  if (frame.layout?.direction === "grid") return gridBefore(candidates, pointer);
  const direction = axis(frame);

  return direction === undefined ? null : drawnBefore(candidates, direction, pointer);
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
