import { itemOrder } from "./item-styles.ts";
import { editableRoots, type Layer, type LayerId, type Sheet } from "./model.ts";

/** Relative to the sibling paint order, from back (first) to front (last). */
export type LayerOrder = "front" | "back" | "forward" | "backward";

function reorderSiblings(
  siblings: readonly Layer[],
  selected: ReadonlySet<LayerId>,
  direction: LayerOrder,
) {
  if (direction === "front" || direction === "back") {
    const picked: Layer[] = [];
    const rest: Layer[] = [];

    for (const layer of siblings) {
      if (selected.has(layer.id)) picked.push(layer);
      else rest.push(layer);
    }

    return direction === "front" ? [...rest, ...picked] : [...picked, ...rest];
  }

  // Walk against the direction of travel so a selected run moves exactly one slot.
  const next = [...siblings];
  const step = direction === "forward" ? 1 : -1;
  const start = step === 1 ? next.length - 2 : 1;

  for (let index = start; index >= 0 && index < next.length; index -= step) {
    const item = next[index];
    const neighbor = next[index + step];

    if (
      item !== undefined &&
      neighbor !== undefined &&
      selected.has(item.id) &&
      !selected.has(neighbor.id)
    ) {
      next[index] = neighbor;
      next[index + step] = item;
    }
  }

  return next;
}

function flows(layer: Layer) {
  return !layer.hidden && layer.pins == null;
}

/**
 * Reorder the siblings that flow. Hidden and absolute ones keep their places. CSS `order` comes
 * before the place in the list, so a layer moves only among the siblings with the same one.
 */
function reorderFlow(
  siblings: readonly Layer[],
  selected: ReadonlySet<LayerId>,
  direction: LayerOrder,
) {
  const runs = Map.groupBy(siblings.filter(flows), itemOrder);

  const next = new Map(
    Array.from(runs, ([order, run]) => [order, reorderSiblings(run, selected, direction).values()]),
  );

  return siblings.map((layer) =>
    flows(layer) ? (next.get(itemOrder(layer))?.next().value ?? layer) : layer,
  );
}

/** Reorder editable branches in each parent, keeping descendants together and every parent first. */
export function orderLayers(
  doc: Sheet,
  ids: ReadonlySet<LayerId>,
  direction: LayerOrder,
  flow = false,
): Sheet {
  const members = editableRoots(doc.layers, ids);

  if (members.length === 0) return doc;

  const selected = new Set(members.map((item) => item.id));
  const parents = new Set(members.map((item) => item.parent));
  const children = Map.groupBy(doc.layers, (item) => item.parent);
  let changed = false;

  for (const parent of parents) {
    const siblings = children.get(parent);

    if (siblings === undefined || siblings.length < 2) continue;
    const next = (flow ? reorderFlow : reorderSiblings)(siblings, selected, direction);

    if (next.some((layer, index) => layer !== siblings[index])) {
      children.set(parent, next);
      changed = true;
    }
  }

  if (!changed) return doc;

  const layers: Layer[] = [];
  const stack = children.get(null)?.toReversed() ?? [];

  while (stack.length > 0) {
    const item = stack.pop();

    if (item === undefined) break;
    layers.push(item);
    const branch = children.get(item.id);

    if (branch === undefined) continue;

    for (let i = branch.length - 1; i >= 0; i--) {
      const child = branch[i];

      if (child !== undefined) stack.push(child);
    }
  }

  return { ...doc, layers };
}
