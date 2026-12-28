import { Struct } from "effect";
import type { Layer, LayerId, NumberProperty, TokenBindingProperty } from "./model.ts";

/** Number variables that a group can bind (corners only; layout and size stay frame-only). */
export const svgGroupNumberProperties: ReadonlySet<NumberProperty> = new Set([
  "radius",
  "topLeft",
  "topRight",
  "bottomRight",
  "bottomLeft",
]);

/** Typed theme tokens that a group can bind. */
export const svgGroupTokenProperties: ReadonlySet<TokenBindingProperty> = new Set([
  "opacity",
  "fillOpacity",
  "radius",
  "topLeft",
  "topRight",
  "bottomRight",
  "bottomLeft",
]);

type TreeItem = {
  readonly id: LayerId;
  readonly parent: LayerId | null;
};

/**
 * The one rule for what counts as an SVG: a group with at least one path in it, and nothing but
 * paths and groups. A group without layers says nothing either way. The items can have any order.
 */
export function svgGroupsAmong<Item extends TreeItem>(
  items: Iterable<Item>,
  fieldsOf: (item: Item) => Pick<Layer, "kind" | "group">,
): ReadonlySet<LayerId> {
  const parents = new Map<LayerId, LayerId | null>();
  const contents: Item[] = [];

  for (const item of items) {
    const { kind, group } = fieldsOf(item);

    if (kind === "Frame" && group === true) parents.set(item.id, item.parent);
    else if (item.parent !== null) contents.push(item);
  }

  const found = new Set<LayerId>();

  if (parents.size === 0) return found;
  const mixed = new Set<LayerId>();

  for (const item of contents) {
    const marked = fieldsOf(item).kind === "Path" ? found : mixed;
    let group = item.parent;

    while (group !== null && parents.has(group) && !marked.has(group)) {
      marked.add(group);
      group = parents.get(group) ?? null;
    }
  }

  for (const id of mixed) found.delete(id);

  return found;
}

const known = new WeakMap<readonly Layer[], ReadonlySet<LayerId>>();

const ownFields = (layer: Layer) => layer;

/** The SVGs among the layers of a page. */
export function svgGroupIds(layers: readonly Layer[]): ReadonlySet<LayerId> {
  const cached = known.get(layers);

  if (cached !== undefined) return cached;
  const groups = svgGroupsAmong(layers, ownFields);
  known.set(layers, groups);

  return groups;
}

/**
 * Whether a layer draws its own Fill, Border, Outline, Shadow and Corners, and shows their panels.
 * A group does so only as an SVG. Any other group keeps the styles without drawing them.
 */
export function canStyleLayer(
  layer: Pick<Layer, "id" | "group">,
  svgGroups?: ReadonlySet<LayerId>,
): boolean {
  return layer.group !== true || svgGroups?.has(layer.id) === true;
}

/**
 * Whether `layer`'s primary fill is active.
 *
 * Ordinary layers default to enabled when `fillEnabled` is omitted (`fillEnabled !== false`).
 * Groups historically left `fillEnabled` omitted while carrying `newLayer`'s placeholder
 * `#ffffff` fill, so a group fill is active only when `fillEnabled === true`.
 */
export function isFillEnabled(layer: Pick<Layer, "group" | "fillEnabled">): boolean {
  return layer.group === true ? layer.fillEnabled === true : layer.fillEnabled !== false;
}

/**
 * A pen drawing states `fillEnabled`, and other groups leave it out. So a group that is no drawing
 * says so while it has a fill, or its box would start to follow its paths.
 */
export function settleGroupFill(before: Layer, after: Layer): Layer {
  if (after.group !== true || after.overflow !== "visible") return after;

  if (before.fillEnabled !== undefined && before.drawing !== false) return after;

  if (after.fillEnabled === true)
    return after.drawing === false ? after : { ...after, drawing: false };

  return after.fillEnabled === undefined && after.drawing === undefined
    ? after
    : Struct.omit(after, ["fillEnabled", "drawing"]);
}
