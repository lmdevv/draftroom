import type { DimensionPatch } from "./index.ts";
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

type ParentResize = {
  readonly width: number;
  readonly height: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly group: boolean;
};

/** Scale an unpinned child proportionally when its enclosing group container resizes. */
function scaleInGroup(layer: Layer, parent: ParentResize): Layer {
  const width =
    layer.numberBindings?.width === undefined &&
    layer.tokenBindings?.width === undefined &&
    parent.scaleX !== 1
      ? constrained(layer.width * parent.scaleX, layer.widthSizing)
      : layer.width;

  const height =
    layer.numberBindings?.height === undefined && parent.scaleY !== 1
      ? constrained(layer.height * parent.scaleY, layer.heightSizing)
      : layer.height;

  const x =
    layer.rotation === 0
      ? layer.x * parent.scaleX
      : (layer.x + layer.width / 2) * parent.scaleX - width / 2;

  const y =
    layer.rotation === 0
      ? layer.y * parent.scaleY
      : (layer.y + layer.height / 2) * parent.scaleY - height / 2;

  return { ...layer, x, y, width, height };
}

/** Apply edits in tree order so nested pins and groups use the final constrained parent dimensions. */
export function updateLayers(source: readonly Layer[], update: (layer: Layer) => Layer) {
  const resized = new Map<LayerId, ParentResize>();

  return source.map((layer) => {
    const parent = layer.parent === null ? undefined : resized.get(layer.parent);
    let next = layer;

    if (parent !== undefined) {
      if (layer.pins != null) {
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
          width:
            layer.numberBindings?.width === undefined && layer.tokenBindings?.width === undefined
              ? across.length
              : layer.width,
          height: layer.numberBindings?.height === undefined ? down.length : layer.height,
        };
      } else if (parent.group && (parent.scaleX !== 1 || parent.scaleY !== 1)) {
        next = scaleInGroup(layer, parent);
      }
    }

    next = update(next);

    if (
      layer.kind === "Frame" &&
      (next.width !== layer.width ||
        next.height !== layer.height ||
        next.widthSizing !== layer.widthSizing ||
        next.heightSizing !== layer.heightSizing)
    ) {
      const beforeWidth = constrained(layer.width, layer.widthSizing);
      const beforeHeight = constrained(layer.height, layer.heightSizing);
      const afterWidth = constrained(next.width, next.widthSizing);
      const afterHeight = constrained(next.height, next.heightSizing);

      resized.set(layer.id, {
        width: afterWidth - beforeWidth,
        height: afterHeight - beforeHeight,
        scaleX: afterWidth / beforeWidth,
        scaleY: afterHeight / beforeHeight,
        group: next.group === true,
      });
    }

    return next;
  });
}

/** A manual resize fixes only changed axes and retains the limits. */
export function fixedDimensions(
  layer: Layer,
  width: number | undefined,
  height: number | undefined,
): DimensionPatch {
  let patch: DimensionPatch = {};

  if (width !== undefined) {
    patch = { width };

    if (layer.widthSizing !== undefined)
      patch = { ...patch, widthSizing: { ...layer.widthSizing, mode: "fixed" } };
  }

  if (height !== undefined) {
    patch = { ...patch, height };

    if (layer.heightSizing !== undefined)
      patch = { ...patch, heightSizing: { ...layer.heightSizing, mode: "fixed" } };
  }

  return patch;
}

/** A new containing block would resolve percentages against a different size. */
export function freezeFill(layer: Layer): DimensionPatch {
  return fixedDimensions(
    layer,
    layer.widthSizing?.mode === "fill" ? layer.width : undefined,
    layer.heightSizing?.mode === "fill" ? layer.height : undefined,
  );
}
