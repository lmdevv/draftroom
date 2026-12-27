import {
  orderedFills,
  primaryIndex,
  reconcileFillNames,
  samePaint,
  type Layer,
  type NamedFills,
} from "@draftroom/core";

/**
 * Reconcile local fill IDs for a layer outside a room.
 *
 * Uses the editor's noted move index when reordering equal twins so the dragged row keeps its own
 * ID, and delegates all other matching to core's `reconcileFillNames`.
 */
export function reconcileFillIds(
  previous: NamedFills | undefined,
  layer: Layer,
  nextId: () => string,
  moved?: { readonly from: number; readonly to: number },
): NamedFills {
  if (previous !== undefined && moved !== undefined) {
    const paints = orderedFills(layer);
    const primary = primaryIndex(layer);

    if (
      previous.rows.length === paints.length &&
      moved.from >= 0 &&
      moved.from < previous.rows.length &&
      moved.to >= 0 &&
      moved.to < previous.rows.length
    ) {
      const dragged = previous.rows[moved.from];

      if (dragged !== undefined) {
        const reordered = previous.rows.toSpliced(moved.from, 1).toSpliced(moved.to, 0, dragged);

        if (
          reordered.every((row, index) => {
            const paint = paints[index];

            return (
              paint !== undefined &&
              (row.id === previous.primary) === (index === primary) &&
              samePaint(row.paint, paint)
            );
          })
        ) {
          return {
            primary: previous.primary,
            rows: reordered.map((row, index) => ({
              id: row.id,
              paint: paints[index] ?? row.paint,
            })),
          };
        }
      }
    }
  }

  return reconcileFillNames(previous, layer, nextId);
}
