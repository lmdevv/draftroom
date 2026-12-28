import type { Layer, LayerId, NumberProperty, TokenBindingProperty } from "./model.ts";

const emptySvgGroups: ReadonlySet<LayerId> = new Set();

/** Number variables that an SVG group can bind (corners only; layout/size stay frame-only). */
export const svgGroupNumberProperties: ReadonlySet<NumberProperty> = new Set([
  "radius",
  "topLeft",
  "topRight",
  "bottomRight",
  "bottomLeft",
]);

/** Typed theme tokens that an SVG group can bind. */
export const svgGroupTokenProperties: ReadonlySet<TokenBindingProperty> = new Set([
  "opacity",
  "fillOpacity",
  "radius",
  "topLeft",
  "topRight",
  "bottomRight",
  "bottomLeft",
]);

/**
 * Computes the set of all SVG group IDs in `layers` in O(N) time, independent of layer ordering.
 *
 * An SVG group is a `Frame` with `group: true` that has at least one child and whose descendants
 * are exclusively `Path` layers and nested SVG groups, regardless of how the group was created.
 */
export function svgGroupIds(layers: readonly Layer[]): ReadonlySet<LayerId> {
  const byParent = new Map<LayerId, Layer[]>();
  const groups: Layer[] = [];

  for (const layer of layers) {
    if (layer.kind === "Frame" && layer.group === true) groups.push(layer);

    if (layer.parent !== null) {
      const siblings = byParent.get(layer.parent);

      if (siblings === undefined) byParent.set(layer.parent, [layer]);
      else siblings.push(layer);
    }
  }

  if (groups.length === 0) return emptySvgGroups;
  const memo = new Map<LayerId, boolean>();
  const visiting = new Set<LayerId>();

  const check = (id: LayerId): boolean => {
    const cached = memo.get(id);

    if (cached !== undefined) return cached;

    if (visiting.has(id)) return false;
    visiting.add(id);
    const children = byParent.get(id);

    const ok =
      children !== undefined &&
      children.length > 0 &&
      children.every(
        (child) =>
          child.kind === "Path" ||
          (child.kind === "Frame" && child.group === true && check(child.id)),
      );

    visiting.delete(id);
    memo.set(id, ok);

    return ok;
  };

  const result = new Set<LayerId>();

  for (const group of groups) {
    if (check(group.id)) result.add(group.id);
  }

  return result;
}

/**
 * Whether `layer` is an SVG group: a group frame whose content is exclusively paths and nested
 * groups of paths (with at least one path), however it was created.
 */
export function isSvgGroup(
  layer: Layer | undefined,
  source: readonly Layer[] | ReadonlyMap<LayerId | null, readonly Layer[]>,
): boolean {
  if (layer?.kind !== "Frame" || layer.group !== true) return false;

  if (!("get" in source)) return svgGroupIds(source).has(layer.id);

  const visited = new Set<LayerId>();

  const onlyVector = (id: LayerId): boolean => {
    if (visited.has(id)) return false;
    visited.add(id);
    const children = source.get(id);

    if (children === undefined || children.length === 0) return false;

    return children.every(
      (child) =>
        child.kind === "Path" ||
        (child.kind === "Frame" && child.group === true && onlyVector(child.id)),
    );
  };

  return onlyVector(layer.id);
}

/** Whether `layer` exposes surface styling (Fill, Border, Outline, Shadow, Corners). */
export function canStyleLayer(
  layer: Pick<Layer, "id" | "group">,
  svgGroups?: ReadonlySet<LayerId>,
): boolean {
  return layer.group !== true || (svgGroups?.has(layer.id) ?? false);
}

/**
 * Whether `layer`'s primary fill is active.
 *
 * Ordinary layers default to enabled when `fillEnabled` is omitted (`fillEnabled !== false`).
 * Group layers historically left `fillEnabled` omitted while carrying `newLayer`'s placeholder
 * `#ffffff` fill, so an omitted `fillEnabled` on a group means disabled; a group fill is active
 * only when `fillEnabled === true`.
 */
export function isFillEnabled(layer: Pick<Layer, "group" | "fillEnabled">): boolean {
  return layer.group === true ? layer.fillEnabled === true : layer.fillEnabled !== false;
}
