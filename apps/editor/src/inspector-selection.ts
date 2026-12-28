import {
  typographyOf,
  type Layer,
  type LayerId,
  type Patch,
  type Typography,
} from "@draftroom/core";
import { Equal, Struct } from "effect";
import type { SavedPaint, SavedPaints } from "./color-panel-target.ts";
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
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();

  for (const layer of layers) {
    const next = patch(layer);

    if (Struct.keys(next).some((key) => !Equal.equals(layer[key], next[key])))
      edits.set(layer.id, next);
  }

  return edits;
}

/** Commit collected patches as one undo step. Nothing to change adds no step. */
export function dispatchEdits(
  edits: ReadonlyMap<LayerId, Patch>,
  merge?: string,
  detachFillTokens?: ReadonlySet<LayerId>,
): void {
  if (edits.size > 0 || (detachFillTokens !== undefined && detachFillTokens.size > 0))
    session.dispatch(
      {
        kind: "change",
        edits,
        ...(detachFillTokens !== undefined && detachFillTokens.size > 0 && { detachFillTokens }),
      },
      merge === undefined ? {} : { merge },
    );
}

/** Derive each patch from its own layer and commit the changed fields together. */
export function editLayers(
  layers: readonly Layer[],
  patch: (layer: Layer) => Patch,
  merge?: string,
): void {
  dispatchEdits(layerEdits(layers, patch), merge);
}

/** Remember the paint of each layer, for Previous in the color picker. */
export function savePaints(
  layers: readonly Layer[],
  read: (layer: Layer) => SavedPaint,
): SavedPaints {
  return new Map(layers.map((layer) => [layer.id, read(layer)]));
}

/** Give each layer its remembered paint back in one undo step. */
export function restorePaints(
  layers: readonly Layer[],
  saved: SavedPaints,
  patch: (layer: Layer, paint: SavedPaint) => Patch,
): void {
  editLayers(layers, (layer) => {
    const paint = saved.get(layer.id);

    return paint === undefined ? {} : patch(layer, paint);
  });
}

/** Edit the type style of each layer and keep its bold flag in step with the weight. */
export function editTypography(
  layers: readonly Layer[],
  edit: (type: Typography, layer: Layer) => Typography,
  merge?: string,
): void {
  editLayers(
    layers,
    (layer) => {
      const before = typographyOf(layer);
      const typography = edit(before, layer);

      return typography === before ? {} : { typography, bold: typography.weight >= 700 };
    },
    merge,
  );
}
