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

/** Show edits on the canvas without saving or sharing them. Null ends the preview. */
export type PreviewEdits = (edits: ReadonlyMap<LayerId, Patch> | null) => void;

/** Derive each patch from its own layer and leave out layers that would not change. */
export function layerEdits(
  layers: readonly Layer[],
  patch: (layer: Layer) => Patch,
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();

  for (const layer of layers) {
    const next = patch(layer);

    if (Struct.keys(next).some((key) => !Equal.equals(layer[key], next[key])))
      edits.set(layer.id, next);
  }

  return edits;
}

/** Commit the changed fields of all layers together. */
export function editLayers(layers: readonly Layer[], patch: (layer: Layer) => Patch): void {
  const edits = layerEdits(layers, patch);

  if (edits.size > 0) session.dispatch({ kind: "change", edits });
}

/** Edit the type style of each layer and keep its bold flag in step with the weight. */
export function editTypography(
  layers: readonly Layer[],
  edit: (type: Typography, layer: Layer) => Typography,
): void {
  editLayers(layers, (layer) => {
    const before = typographyOf(layer);
    const typography = edit(before, layer);

    return typography === before ? {} : { typography, bold: typography.weight >= 700 };
  });
}
