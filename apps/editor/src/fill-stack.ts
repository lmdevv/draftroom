import type { FillPaint, Layer, Patch } from "@draftroom/core";
import { Struct } from "effect";

/** Position of the original paint, which may be bound to a document color. */
export function primaryIndex(layer: Layer) {
  return layer.fillStack?.above.length ?? 0;
}

/** CSS and the inspector both list the frontmost paint first. */
export function orderedFills(layer: Layer): FillPaint[] {
  const primary = {
    fill: layer.fill,
    fillEnabled: layer.fillEnabled ?? true,
    fillOpacity: layer.fillOpacity ?? 1,
  };

  return layer.fillStack
    ? [...layer.fillStack.above, primary, ...layer.fillStack.below]
    : [primary];
}

/** Present the requested row to single-paint tools without moving its document binding. */
export function paintLayer(layer: Layer, index: number | undefined): Layer {
  if (index === undefined || index === primaryIndex(layer)) return layer;
  const row = orderedFills(layer)[index];

  return row ? { ...Struct.omit(layer, ["fillToken"]), ...row } : layer;
}

/** Route fill edits to their selected row while keeping stroke and geometry changes on the layer. */
export function paintPatch(layer: Layer, index: number | undefined, patch: Patch): Patch {
  const primary = primaryIndex(layer);

  if (index === undefined || index === primary || !layer.fillStack) return patch;
  const rows = orderedFills(layer);
  const row = rows[index];

  if (!row) return {};
  const { fill, fillEnabled, fillOpacity, ...rest } = patch;
  rows[index] = {
    fill: fill ?? row.fill,
    fillEnabled: fillEnabled ?? row.fillEnabled,
    fillOpacity: fillOpacity ?? row.fillOpacity,
  };

  return { ...rest, fillStack: { above: rows.slice(0, primary), below: rows.slice(primary + 1) } };
}

type Action =
  | { kind: "add" }
  | { kind: "move"; from: number; to: number }
  | { kind: "remove"; index: number };

/** Reorder whole paints. Removing the primary promotes the nearest remaining paint. */
export function changeStack(layer: Layer, action: Action) {
  const rows = orderedFills(layer);
  const primary = rows[primaryIndex(layer)];

  if (!primary) return undefined;
  let index: number;

  switch (action.kind) {
    case "add":
      rows.unshift({ fill: "#000000", fillOpacity: 0.2, fillEnabled: true });
      index = 0;
      break;
    case "move": {
      const item = rows[action.from];

      if (!item || !rows[action.to] || action.from === action.to) return undefined;
      rows.splice(action.from, 1);
      rows.splice(action.to, 0, item);
      index = action.to;
      break;
    }

    case "remove":
      if (rows.length === 1 || !rows[action.index]) return undefined;
      rows.splice(action.index, 1);
      index = Math.min(action.index, rows.length - 1);
      break;
  }

  const position = rows.indexOf(primary);
  const anchor = position < 0 ? index : position;
  const fillStack = { above: rows.slice(0, anchor), below: rows.slice(anchor + 1) };

  return { index, patch: position < 0 ? { ...rows[anchor], fillStack } : { fillStack } };
}

/** Existing multi-selection commands use each layer's primary paint. Only a single selection can target a row. */
export function paintEditsAt(
  layers: readonly Layer[],
  index: number | undefined,
  edit: (targets: readonly Layer[]) => ReadonlyMap<Layer["id"], Patch>,
) {
  const [layer] = layers;

  if (!layer || layers.length !== 1 || index === undefined || index === primaryIndex(layer))
    return edit(layers);
  const patch = edit([paintLayer(layer, index)]).get(layer.id);

  return patch
    ? new Map([[layer.id, paintPatch(layer, index, patch)]])
    : new Map<Layer["id"], Patch>();
}
