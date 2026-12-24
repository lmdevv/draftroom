import type { Command, Layer, LayerId, Point } from "@draftroom/core";

type Line = { from: number; to: number; first: number; end: number };

type Insert = Extract<Command, { kind: "insert" }>;

// Allow half a pixel of measurement error between touching items.
const tolerance = 0.5;

/** Measure lines once at pointer down. A preview can reflow the entire stack. */
export function flowInsertion(items: readonly Layer[], direction: "row" | "column", id: LayerId) {
  const main = direction === "row" ? "x" : "y";
  const cross = direction === "row" ? "y" : "x";
  const length = direction === "row" ? "width" : "height";
  const breadth = direction === "row" ? "height" : "width";
  const flow = items.filter((item) => !item.hidden && item.pins == null);
  const original = flow.findIndex((item) => item.id === id);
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

  return (pointer: Point, copying: boolean): Insert | null => {
    let nearest: Line | undefined;
    let distance = Infinity;

    for (const line of lines) {
      const gap = Math.max(0, line.from - pointer[cross], pointer[cross] - line.to);

      if (gap < distance) {
        distance = gap;
        nearest = line;
      }
    }

    if (!nearest || original < 0) return null;
    let slot = nearest.first;

    while (slot < nearest.end) {
      const item = flow[slot];

      if (!item || pointer[main] < item[main] + item[length] / 2) break;
      slot += 1;
    }

    // Both slots beside the source keep its order. A copy can occupy either one.
    if (!copying && (slot === original || slot === original + 1)) return null;

    return { kind: "insert", id, before: flow[slot]?.id ?? null };
  };
}
