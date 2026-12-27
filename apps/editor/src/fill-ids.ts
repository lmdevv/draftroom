import { Equal } from "effect";
import { orderedFills, primaryIndex, type FillPaint, type Layer } from "@draftroom/core";

/** One fill row tracked locally so standalone color pickers follow fills by ID across reorders. */
export type TrackedFillRow = {
  readonly id: string;
  readonly primary: boolean;
  readonly paint: FillPaint;
};

function samePaint(a: FillPaint, b: FillPaint): boolean {
  return (
    Equal.equals(a.fill, b.fill) &&
    a.fillEnabled === b.fillEnabled &&
    a.fillOpacity === b.fillOpacity &&
    (a.fillBlendMode ?? "normal") === (b.fillBlendMode ?? "normal")
  );
}

/** Whether the layer's primary fill was removed and the adjacent fill took its place. */
function lostPrimary(
  previous: readonly TrackedFillRow[],
  wanted: readonly { readonly primary: boolean; readonly paint: FillPaint }[],
): TrackedFillRow | undefined {
  if (wanted.length >= previous.length) return undefined;
  const oldIndex = previous.findIndex((row) => row.primary);
  const oldPrimary = previous[oldIndex];
  const newPrimary = wanted.find((row) => row.primary);
  const heir = previous[oldIndex + 1] ?? previous[oldIndex - 1];

  if (oldPrimary === undefined || newPrimary === undefined || heir === undefined) return undefined;

  if (samePaint(oldPrimary.paint, newPrimary.paint) || !samePaint(heir.paint, newPrimary.paint))
    return undefined;

  const twinsBefore = previous.filter(
    (row) => row !== oldPrimary && samePaint(row.paint, heir.paint),
  ).length;

  const twinsAfter = wanted.filter(
    (row) => !row.primary && samePaint(row.paint, heir.paint),
  ).length;

  return twinsAfter < twinsBefore ? heir : undefined;
}

/**
 * Reconcile stable local fill IDs for a layer outside a collaborative room.
 *
 * Mirrors the room's fill identity rules: existing fills keep their IDs across reorders, edits,
 * undo and redo, while newly added fills receive fresh IDs and removed fills drop theirs.
 */
export function reconcileFillIds(
  previous: readonly TrackedFillRow[] | undefined,
  layer: Layer,
  nextId: () => string,
  moved?: { readonly from: number; readonly to: number },
): readonly TrackedFillRow[] {
  const paints = orderedFills(layer);
  const primary = primaryIndex(layer);

  const wanted = paints.map((paint, index) => ({
    primary: index === primary,
    paint,
  }));

  if (previous === undefined) {
    return wanted.map(({ primary: isPrimary, paint }) => ({
      id: isPrimary ? "base" : nextId(),
      primary: isPrimary,
      paint,
    }));
  }

  if (
    moved !== undefined &&
    previous.length === wanted.length &&
    moved.from >= 0 &&
    moved.from < previous.length &&
    moved.to >= 0 &&
    moved.to < previous.length
  ) {
    const dragged = previous[moved.from];

    if (dragged !== undefined) {
      const reordered = previous.toSpliced(moved.from, 1).toSpliced(moved.to, 0, dragged);

      if (
        reordered.every((row, index) => {
          const target = wanted[index];

          return (
            target !== undefined &&
            row.primary === target.primary &&
            samePaint(row.paint, target.paint)
          );
        })
      ) {
        return reordered.map((row, index) => ({
          id: row.id,
          primary: row.primary,
          paint: wanted[index]?.paint ?? row.paint,
        }));
      }
    }
  }

  const promoted = lostPrimary(previous, wanted);

  const pool =
    promoted === undefined
      ? previous
      : previous
          .filter((row) => !row.primary)
          .map((row) => (row === promoted ? { id: row.id, primary: true, paint: row.paint } : row));

  const matched = Array.from<TrackedFillRow | undefined>({ length: wanted.length });
  const left = new Set(pool);

  const pair = (row: TrackedFillRow | undefined, index: number, exact: boolean): boolean => {
    const entry = wanted[index];

    if (row === undefined || entry === undefined || !left.has(row)) return false;

    if (row.primary !== entry.primary) return false;

    if (exact && !entry.primary && !samePaint(row.paint, entry.paint)) return false;
    matched[index] = row;
    left.delete(row);

    return true;
  };

  const shared = Math.min(pool.length, wanted.length);
  let tail = 0;

  while (tail < shared && pair(pool.at(-1 - tail), wanted.length - 1 - tail, true)) tail += 1;
  let head = 0;

  while (head < shared - tail && pair(pool[head], head, true)) head += 1;

  for (const exact of [true, false]) {
    for (const index of wanted.keys()) {
      if (matched[index] !== undefined) continue;

      for (const row of left) if (pair(row, index, exact)) break;
    }
  }

  return wanted.map(({ primary: isPrimary, paint }, index) => ({
    id: matched[index]?.id ?? (isPrimary ? "base" : nextId()),
    primary: isPrimary,
    paint,
  }));
}
