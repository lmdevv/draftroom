import {
  typographyOf,
  type Layer,
  type LayerId,
  type Patch,
  type Typography,
} from "@draftroom/core";
import { Equal, Struct } from "effect";
import { session } from "./session.ts";

/** Compare only the displayed property across the items that support this field. */
export function shared<Item, T>(items: readonly Item[], read: (item: Item) => T): T | undefined {
  const first = items[0];

  if (first === undefined) return undefined;
  const value = read(first);

  return items.every((item) => Equal.equals(value, read(item))) ? value : undefined;
}

/** Collect changed layer patches without dispatching them yet (used by live preview and commits). */
export function layerEdits(
  layers: readonly Layer[],
  patch: (layer: Layer) => Patch,
): Map<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();

  for (const layer of layers) {
    const next = patch(layer);

    if (Struct.keys(next).some((key) => !Equal.equals(layer[key], next[key])))
      edits.set(layer.id, next);
  }

  return edits;
}

/** Commit collected patches as one undo step. Nothing to change adds no step. */
export function dispatchEdits(edits: ReadonlyMap<LayerId, Patch>, merge?: string): void {
  if (edits.size > 0)
    session.dispatch({ kind: "change", edits }, merge === undefined ? {} : { merge });
}

/** Derive each patch from its own layer and commit the changed fields together. */
export function editLayers(
  layers: readonly Layer[],
  patch: (layer: Layer) => Patch,
  merge?: string,
): void {
  dispatchEdits(layerEdits(layers, patch), merge);
}

/** Edit the type style of each layer and keep its bold flag in step with the weight. */
export function editTypography(
  layers: readonly Layer[],
  edit: (type: Typography) => Typography,
): void {
  editLayers(layers, (layer) => {
    const before = typographyOf(layer);
    const typography = edit(before);

    return typography === before ? {} : { typography, bold: typography.weight >= 700 };
  });
}
