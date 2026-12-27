import { borderInsets } from "./borders.ts";
import type { DimensionPatch } from "./index.ts";
import type { Layer, LayerId, LayerSizing } from "./model.ts";

/** Strip any relative percentage and keep min/max limits when setting a fixed size. */
export function fixedSizing(limits?: LayerSizing): LayerSizing {
  return { mode: "fixed", min: limits?.min ?? null, max: limits?.max ?? null };
}

/** Switch an axis to fixed, hug, or fill while preserving its min/max pixel limits. */
export function sizingWithMode(
  limits: LayerSizing | undefined,
  mode: "fixed" | "hug" | "fill",
): LayerSizing {
  return { mode, min: limits?.min ?? null, max: limits?.max ?? null };
}

/** Build a validated non-negative relative percentage sizing rule, preserving pixel limits. */
export function relativeSizing(
  percent: number,
  limits?: LayerSizing,
): Extract<LayerSizing, { readonly mode: "relative" }> {
  return {
    mode: "relative",
    percent: Math.max(0, percent) + 0,
    min: limits?.min ?? null,
    max: limits?.max ?? null,
  };
}

/** Update min/max limits on one axis while keeping its current mode and relative percentage. */
export function sizingLimits(
  limits: LayerSizing | undefined,
  patch: { readonly min?: number | null; readonly max?: number | null },
): LayerSizing {
  const min = patch.min !== undefined ? patch.min : (limits?.min ?? null);
  const max = patch.max !== undefined ? patch.max : (limits?.max ?? null);

  if (limits?.mode === "relative") {
    return { mode: "relative", percent: limits.percent, min, max };
  }

  return { mode: limits?.mode ?? "fixed", min, max };
}

/** Format a non-negative percentage for CSS and labels without trailing decimal noise. */
export function formatPercent(percent: number): string {
  const clean = Number((Math.max(0, percent) + 0).toFixed(4)) + 0;

  return String(clean) + "%";
}

/** Format a signed percentage for CSS inset rules without trailing decimal noise. */
export function formatSignedPercent(percent: number): string {
  const clean = Number((percent + 0).toFixed(4)) + 0;

  return String(clean) + "%";
}

/** Round a coordinate or length to the nearest half pixel, matching CSS `round(X%, 0.5px)`. */
export function roundHalf(value: number): number {
  return Math.round(value * 2) / 2 + 0;
}

type ScalePinInsets = {
  readonly start: number;
  readonly end: number;
  readonly size: number;
};

/** Compute start, end, and size percentage shares of a parent's inner axis for proportional pins. */
export function scalePinInsets(
  origin: number,
  length: number,
  parentInner: number,
): ScalePinInsets | undefined {
  if (parentInner <= 0) return undefined;

  return {
    start: (origin / parentInner) * 100,
    end: ((parentInner - origin - length) / parentInner) * 100,
    size: (length / parentInner) * 100,
  };
}

/**
 * Containing-block size that CSS percentage widths and heights resolve against.
 *
 * Flowing children inside a stack or grid resolve against the parent's content box (inside
 * borders and padding). Free and absolute children resolve against the padding box (inside borders).
 */
export function parentContentBox(parent: Layer, inFlow: boolean): Pick<Layer, "width" | "height"> {
  const border = borderInsets(parent.border);
  let width = parent.width - border.left - border.right;
  let height = parent.height - border.top - border.bottom;

  if (inFlow && parent.layout !== undefined && parent.layout.direction !== "free") {
    const top = parent.layout.padding;
    const right = parent.layout.paddingSides?.right ?? top;
    const bottom = parent.layout.paddingSides?.bottom ?? top;
    const left = parent.layout.paddingSides?.left ?? top;
    width -= left + right;
    height -= top + bottom;
  }

  return { width: Math.max(0, width), height: Math.max(0, height) };
}

/** Convert a measured pixel size into a percentage of its parent's containing box. */
export function relativePercent(
  size: number,
  parent: Layer,
  side: "width" | "height",
  inFlow: boolean,
): number {
  const basis = parentContentBox(parent, inFlow)[side];

  if (basis <= 0) return 0;

  return Math.max(0, Math.round((size / basis) * 10_000) / 100) + 0;
}

function pinnedAxis(
  mode: NonNullable<Layer["pins"]>["horizontal"],
  origin: number,
  length: number,
  delta: number,
  sizing: Layer["widthSizing"],
  beforeInner: number,
  afterInner: number,
) {
  if (mode === "scale") {
    if (beforeInner <= 0 || afterInner <= 0) return { origin, length };
    const startShare = origin / beforeInner;
    const endShare = (beforeInner - origin - length) / beforeInner;
    const nextStart = roundHalf(startShare * afterInner);
    const nextEnd = roundHalf(endShare * afterInner);

    return {
      origin: nextStart,
      length: constrained(afterInner - nextStart - nextEnd, sizing),
    };
  }

  // Fill already resolves against the new parent size on this axis.
  if (sizing?.mode === "fill") return { origin, length };

  if (sizing?.mode === "relative") {
    switch (mode) {
      case "start":
      case "stretch":
        return { origin, length };
      case "end":
        return { origin: origin + delta * (1 - sizing.percent / 100), length };
      case "center":
        return { origin: origin + delta * (0.5 - sizing.percent / 200), length };
    }

    return mode satisfies never;
  }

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
  readonly beforeInnerWidth: number;
  readonly afterInnerWidth: number;
  readonly beforeInnerHeight: number;
  readonly afterInnerHeight: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly group: boolean;
};

/** Scale an unpinned child proportionally when its enclosing group container resizes. */
function scaleInGroup(layer: Layer, parent: ParentResize): Layer {
  const fixedX = layer.widthSizing?.mode !== "fill" && layer.widthSizing?.mode !== "relative";

  const fixedY = layer.heightSizing?.mode !== "fill" && layer.heightSizing?.mode !== "relative";

  const width =
    fixedX && layer.numberBindings?.width === undefined && parent.scaleX !== 1
      ? constrained(layer.width * parent.scaleX, layer.widthSizing)
      : layer.width;

  const height =
    fixedY && layer.numberBindings?.height === undefined && parent.scaleY !== 1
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
          parent.beforeInnerWidth,
          parent.afterInnerWidth,
        );

        const down = pinnedAxis(
          layer.pins.vertical,
          layer.y,
          layer.height,
          parent.height,
          layer.heightSizing,
          parent.beforeInnerHeight,
          parent.afterInnerHeight,
        );

        next = {
          ...layer,
          x: across.origin,
          y: down.origin,
          width: layer.numberBindings?.width === undefined ? across.length : layer.width,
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
        next.heightSizing !== layer.heightSizing ||
        next.border !== layer.border)
    ) {
      const beforeWidth = constrained(layer.width, layer.widthSizing);
      const beforeHeight = constrained(layer.height, layer.heightSizing);
      const afterWidth = constrained(next.width, next.widthSizing);
      const afterHeight = constrained(next.height, next.heightSizing);

      const beforeInner = parentContentBox(
        { ...layer, width: beforeWidth, height: beforeHeight },
        false,
      );

      const afterInner = parentContentBox(
        { ...next, width: afterWidth, height: afterHeight },
        false,
      );

      resized.set(layer.id, {
        width: afterWidth - beforeWidth,
        height: afterHeight - beforeHeight,
        beforeInnerWidth: beforeInner.width,
        afterInnerWidth: afterInner.width,
        beforeInnerHeight: beforeInner.height,
        afterInnerHeight: afterInner.height,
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
      patch = { ...patch, widthSizing: fixedSizing(layer.widthSizing) };
  }

  if (height !== undefined) {
    patch = { ...patch, height };

    if (layer.heightSizing !== undefined)
      patch = { ...patch, heightSizing: fixedSizing(layer.heightSizing) };
  }

  return patch;
}

/** A new containing block would resolve fill and relative percentages against a different size. */
export function freezeFill(layer: Layer): DimensionPatch {
  return fixedDimensions(
    layer,
    layer.widthSizing?.mode === "fill" || layer.widthSizing?.mode === "relative"
      ? layer.width
      : undefined,
    layer.heightSizing?.mode === "fill" || layer.heightSizing?.mode === "relative"
      ? layer.height
      : undefined,
  );
}
