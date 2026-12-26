import type { Layer, LayerId, Patch } from "@draftroom/core";
import { Equal, Struct } from "effect";
import { session } from "./session.ts";

/** Compare only the displayed property across the roots that support this field. */
export function shared<T>(layers: readonly Layer[], read: (layer: Layer) => T): T | undefined {
  const first = layers[0];

  if (first === undefined) return undefined;
  const value = read(first);

  return layers.every((layer) => Equal.equals(value, read(layer))) ? value : undefined;
}

/** Derive each patch from its own layer and commit the changed fields together. */
export function editLayers(layers: readonly Layer[], patch: (layer: Layer) => Patch): void {
  const edits = new Map<LayerId, Patch>();

  for (const layer of layers) {
    const next = patch(layer);

    if (Struct.keys(next).some((key) => !Equal.equals(layer[key], next[key])))
      edits.set(layer.id, next);
  }

  if (edits.size > 0) session.dispatch({ kind: "change", edits });
}
