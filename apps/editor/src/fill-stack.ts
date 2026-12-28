import {
  canStyleLayer,
  isShaderFill,
  orderedFills,
  primaryIndex,
  type Layer,
  type LayerId,
  type Patch,
} from "@draftroom/core";
import { Equal, Predicate, Struct } from "effect";
import { changeFill } from "./gradients.ts";

export { orderedFills, primaryIndex } from "@draftroom/core";

/** Whether the layer's top fill is a procedural shader. */
export function hasShader(layer: Layer): boolean {
  const top = orderedFills(layer)[0]?.fill;

  return top !== undefined && isShaderFill(top);
}

/** Whether any paint of the layer is a picture. */
export function hasImage(layer: Layer) {
  return orderedFills(layer).some(({ fill }) => !Predicate.isString(fill) && fill.kind === "image");
}

/** Present the requested row to single-paint tools without moving its document binding. */
export function paintLayer(layer: Layer, index: number | undefined): Layer {
  if (index === undefined || index === primaryIndex(layer)) return layer;
  const row = orderedFills(layer)[index];

  return row ? { ...Struct.omit(layer, ["fillToken", "fillBlendMode"]), ...row } : layer;
}

/** Route fill edits to their selected row while keeping stroke and geometry changes on the layer. */
export function paintPatch(
  layer: Layer,
  index: number | undefined,
  patch: Patch,
  detachFillToken = false,
): Patch {
  const primary = primaryIndex(layer);

  if (index === undefined || index === primary || !layer.fillStack) return patch;
  const rows = orderedFills(layer);
  const row = rows[index];

  if (!row) return {};
  const { fill, fillToken, fillEnabled, fillOpacity, fillBlendMode, ...rest } = patch;
  const nextMode = fillBlendMode ?? row.fillBlendMode;

  const nextToken = detachFillToken
    ? undefined
    : (fillToken ?? (fill !== undefined ? undefined : row.fillToken));

  rows[index] = {
    fill: fill ?? row.fill,
    ...(nextToken !== undefined && { fillToken: nextToken }),
    fillEnabled: fillEnabled ?? row.fillEnabled,
    fillOpacity: fillOpacity ?? row.fillOpacity,
    ...(nextMode !== undefined && nextMode !== "normal" && { fillBlendMode: nextMode }),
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
      rows.unshift({
        fill: changeFill(rows[0]?.fill ?? primary.fill, "solid"),
        fillOpacity: 1,
        fillEnabled: true,
      });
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
  const promoted = rows[anchor];

  if (position < 0 && promoted !== undefined) {
    return {
      index,
      patch: {
        fill: promoted.fill,
        ...(promoted.fillToken !== undefined && { fillToken: promoted.fillToken }),
        fillEnabled: promoted.fillEnabled,
        fillOpacity: promoted.fillOpacity,
        fillBlendMode: promoted.fillBlendMode ?? "normal",
        fillStack,
      },
    };
  }

  return { index, patch: { fillStack } };
}

/** A row can be edited together only when the stacks and primary positions agree. */
export function commonFills(layers: readonly Layer[]) {
  const first = layers[0];

  if (!first) return false;
  const rows = orderedFills(first);
  const primary = primaryIndex(first);

  return layers.every(
    (layer) =>
      layer === first ||
      (primaryIndex(layer) === primary && Equal.equals(orderedFills(layer), rows)),
  );
}

/** For mixed stacks, eyedropper and swap still address each layer's own primary paint. */
export function paintRow(
  layers: readonly Layer[],
  index: number,
  svgGroups?: ReadonlySet<LayerId>,
) {
  return commonFills(layers.filter((layer) => canStyleLayer(layer, svgGroups))) ? index : undefined;
}

export function paintEditsAt(
  layers: readonly Layer[],
  index: number | undefined,
  edit: (targets: readonly Layer[]) => ReadonlyMap<Layer["id"], Patch>,
) {
  if (index === undefined || layers.every((layer) => index === primaryIndex(layer)))
    return edit(layers);

  const patches = edit(layers.map((layer) => paintLayer(layer, index)));
  const changes = new Map<Layer["id"], Patch>();

  for (const layer of layers) {
    const patch = patches.get(layer.id);

    if (patch) changes.set(layer.id, paintPatch(layer, index, patch));
  }

  return changes;
}
