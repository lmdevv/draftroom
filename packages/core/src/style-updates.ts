import type { Layer, LayerId } from "./model.ts";

type StyleUpdate<Styles> = { readonly nodeIds: readonly LayerId[]; readonly styles: Styles };

/** Every layer that one call updates, in the order of the call. */
export function updatedIds(updates: readonly StyleUpdate<unknown>[]): readonly LayerId[] {
  return [...new Set(updates.flatMap(({ nodeIds }) => nodeIds))];
}

/**
 * The updates of one call describe a single result, so a parent takes its styles before its children
 * resolve their percentages against it, whatever the order. Updates of one layer keep their order.
 */
export function parentsFirst<Styles>(
  layers: readonly Layer[],
  updates: readonly StyleUpdate<Styles>[],
): readonly { readonly id: LayerId; readonly styles: Styles }[] {
  const position = new Map(layers.map((layer, index) => [layer.id, index]));

  return updates
    .flatMap(({ nodeIds, styles }) => nodeIds.map((id) => ({ id, styles })))
    .toSorted((a, b) => (position.get(a.id) ?? -1) - (position.get(b.id) ?? -1));
}
