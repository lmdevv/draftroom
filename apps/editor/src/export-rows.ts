import { Equal } from "effect";
import type { LayerExport } from "@draftroom/core";

/** Saved export rows with a key for each one, so an open field stays with its row. */
export type TrackedRows = {
  readonly owner: string;
  readonly rows: readonly LayerExport[];
  readonly keys: readonly number[];
  readonly next: number;
};

/**
 * Follow rows from one render to the next.
 *
 * Saved rows have no ID, and someone else in the room can add, remove or move them. Rows with the
 * same settings are the same row. When the count is unchanged, the rest were edited in place.
 */
export function trackRows(
  previous: TrackedRows | undefined,
  owner: string,
  rows: readonly LayerExport[],
): TrackedRows {
  let next = previous?.next ?? 0;
  const known = previous?.owner === owner ? previous : undefined;
  const old = known?.rows ?? [];
  const free = new Set(old.keys());
  const keys = new Map<number, number>();

  const claim = (index: number, from: number) => {
    const key = known?.keys[from];

    if (key === undefined) return;
    free.delete(from);
    keys.set(index, key);
  };

  for (const [index, row] of rows.entries())
    if (free.has(index) && Equal.equals(old[index], row)) claim(index, index);

  for (const [index, row] of rows.entries()) {
    if (keys.has(index)) continue;
    const from = free.values().find((candidate) => Equal.equals(old[candidate], row));

    if (from !== undefined) claim(index, from);
  }

  if (rows.length === old.length) {
    const edited = Array.from(free);

    for (const index of rows.keys()) {
      if (keys.has(index)) continue;
      const from = edited.shift();

      if (from !== undefined) claim(index, from);
    }
  }

  return {
    owner,
    rows,
    keys: Array.from(rows.keys(), (index) => keys.get(index) ?? next++),
    next,
  };
}
