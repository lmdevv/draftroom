import type { Layer, LayerId } from "./model.ts";

function pinnedAxis(
  mode: NonNullable<Layer["pins"]>["horizontal"],
  origin: number,
  length: number,
  delta: number,
  sizing: Layer["widthSizing"],
) {
  // Fill already resolves against the new parent size on this axis.
  if (sizing?.mode === "fill") return { origin, length };

  switch (mode) {
    case "start":
      return { origin, length };
    case "end":
      return { origin: origin + delta, length };
    case "center":
      return { origin: origin + delta / 2, length };
    case "stretch":
      return { origin, length: Math.max(1, length + delta) };
  }

  return mode satisfies never;
}

/** Fixed dimensions remain editable even when the resulting size is clamped. */
export function constrained(value: number, limits: Layer["widthSizing"]) {
  return Math.min(limits?.max ?? Infinity, Math.max(limits?.min ?? 1, value));
}

/** Apply edits in tree order so nested pins use the final constrained parent dimensions. */
export function updateLayers(source: readonly Layer[], update: (layer: Layer) => Layer) {
  const resized = new Map<LayerId, { width: number; height: number }>();

  return source.map((layer) => {
    const parent = layer.parent === null ? undefined : resized.get(layer.parent);
    let next = layer;

    if (parent !== undefined && layer.pins != null) {
      const across = pinnedAxis(
        layer.pins.horizontal,
        layer.x,
        layer.width,
        parent.width,
        layer.widthSizing,
      );

      const down = pinnedAxis(
        layer.pins.vertical,
        layer.y,
        layer.height,
        parent.height,
        layer.heightSizing,
      );

      next = {
        ...layer,
        x: across.origin,
        y: down.origin,
        width: layer.numberBindings?.width === undefined ? across.length : layer.width,
        height: layer.numberBindings?.height === undefined ? down.length : layer.height,
      };
    }

    next = update(next);

    if (
      layer.kind === "Frame" &&
      (next.width !== layer.width ||
        next.height !== layer.height ||
        next.widthSizing !== layer.widthSizing ||
        next.heightSizing !== layer.heightSizing)
    ) {
      resized.set(layer.id, {
        width:
          constrained(next.width, next.widthSizing) - constrained(layer.width, layer.widthSizing),
        height:
          constrained(next.height, next.heightSizing) -
          constrained(layer.height, layer.heightSizing),
      });
    }

    return next;
  });
}
