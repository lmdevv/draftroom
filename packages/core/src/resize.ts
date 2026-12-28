import { borderInsets } from "./borders.ts";
import type { DimensionPatch, Patch } from "./index.ts";
import type { Layer, LayerId, LayerSizing } from "./model.ts";
import {
  axisFields,
  constrained,
  pinAxes,
  placeStretch,
  settleStretch,
  stretchShares,
  stretchSpan,
  type PinAxis,
} from "./stretch.ts";

/** Layers at their size on screen. Only a browser knows it, so this is asked for when it matters. */
export type Shown = () => ReadonlyMap<LayerId, Layer>;

export const unmeasured: Shown = () => new Map();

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
  mode: Exclude<NonNullable<Layer["pins"]>["horizontal"], "scale">,
  origin: number,
  length: number,
  delta: number,
  sizing: Layer["widthSizing"],
) {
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

/** A frame at its size before and after a command. */
export type ParentResize = { readonly before: Layer; readonly after: Layer };

/** The parent's inner size along an axis, against which insets and pinned percentages resolve. */
function innerSize(parent: Layer, axis: PinAxis) {
  return parentContentBox(parent, false)[axisFields[axis].length];
}

/** The size of a side, given the parent's. Fit, Fill and grid cells need a browser. */
function sideLength(layer: Layer, axis: PinAxis, parent: Layer | undefined): number {
  const { length, sizing } = axisFields[axis];
  const rule = layer[sizing];

  if (parent !== undefined && layer.pins?.[axis] === "scale") {
    const inner = innerSize(parent, axis);
    const shares = stretchShares(layer, axis, inner);

    if (shares !== undefined && inner > 0) return stretchSpan(shares, inner, rule).length;
  }

  const inFlow = layer.pins == null;

  if (
    parent !== undefined &&
    rule?.mode === "relative" &&
    !(inFlow && parent.layout?.direction === "grid")
  ) {
    const basis = parentContentBox(parent, inFlow)[length];

    return constrained(
      rule.percent === 100 ? basis : Math.round((basis * rule.percent) / 100),
      rule,
    );
  }

  return constrained(layer[length], rule);
}

/** The part of its parent that a Stretch layer spans, as the size fields show it. */
export function stretchPercent(layer: Layer, axis: PinAxis, parent: Layer): number | undefined {
  const shares = stretchShares(layer, axis, innerSize(parent, axis));

  return shares && Math.max(0, Math.round((100 - shares.start - shares.end) * 100) / 100) + 0;
}

/** Compute a layer's resolved width and height within `parent`, honoring Relative and Stretch rules. */
export function atSize(layer: Layer, parent: Layer | undefined): Layer {
  return {
    ...layer,
    width: sideLength(layer, "horizontal", parent),
    height: sideLength(layer, "vertical", parent),
  };
}

/** A frame whose saved size is the one on screen. */
function isRigid(layer: Layer) {
  return pinAxes.every(
    (axis) =>
      (layer[axisFields[axis].sizing]?.mode ?? "fixed") === "fixed" &&
      layer.pins?.[axis] !== "scale",
  );
}

/** A frame at its size on screen, or at the saved one when nothing measured it. */
function frameSize(layer: Layer, shown: Shown): Layer {
  const { width, height } = isRigid(layer) ? layer : (shown().get(layer.id) ?? layer);

  return atSize({ ...layer, width, height }, undefined);
}

/** Whether a variable or a token sets the length, so nothing around the layer may change it. */
function hasLinkedLength(layer: Layer, length: "width" | "height") {
  return (
    layer.numberBindings?.[length] !== undefined ||
    (length === "width" && layer.tokenBindings?.width !== undefined)
  );
}

/** A drawing of one straight line has a side without any length, which nothing can scale. */
function scaleOf(before: number, after: number) {
  return before === 0 ? 1 : after / before;
}

/** Scale an unpinned child proportionally when its enclosing group container resizes. */
function scaleInGroup(layer: Layer, { before, after }: ParentResize): Layer {
  const scaleX = scaleOf(before.width, after.width);
  const scaleY = scaleOf(before.height, after.height);

  if (scaleX === 1 && scaleY === 1) return layer;

  const fixedX = layer.widthSizing?.mode !== "fill" && layer.widthSizing?.mode !== "relative";

  const fixedY = layer.heightSizing?.mode !== "fill" && layer.heightSizing?.mode !== "relative";

  const width =
    fixedX && !hasLinkedLength(layer, "width") && scaleX !== 1
      ? constrained(layer.width * scaleX, layer.widthSizing)
      : layer.width;

  const height =
    fixedY && !hasLinkedLength(layer, "height") && scaleY !== 1
      ? constrained(layer.height * scaleY, layer.heightSizing)
      : layer.height;

  const x =
    layer.rotation === 0 ? layer.x * scaleX : (layer.x + layer.width / 2) * scaleX - width / 2;

  const y =
    layer.rotation === 0 ? layer.y * scaleY : (layer.y + layer.height / 2) * scaleY - height / 2;

  return { ...layer, x, y, width, height };
}

/** Move and resize a child with its parent, as its pins say. */
export function followParent(layer: Layer, parent: ParentResize): Layer {
  const { pins } = layer;

  if (pins == null) return parent.after.group === true ? scaleInGroup(layer, parent) : layer;
  let next = layer;

  for (const axis of pinAxes) {
    const { origin, length, sizing } = axisFields[axis];
    const mode = pins[axis];

    if (mode === "scale") {
      const shares = stretchShares(layer, axis, innerSize(parent.before, axis));

      if (shares !== undefined)
        next = placeStretch(next, axis, shares, innerSize(parent.after, axis));
      continue;
    }

    const delta = parent.after[length] - parent.before[length];

    if (delta === 0) continue;
    const span = pinnedAxis(mode, layer[origin], layer[length], delta, layer[sizing]);

    next = {
      ...next,
      [origin]: span.origin,
      [length]: hasLinkedLength(layer, length) ? layer[length] : span.length,
    };
  }

  return next;
}

function isPartOfParent(layer: Layer) {
  return pinAxes.some(
    (axis) => layer.pins?.[axis] === "scale" || layer[axisFields[axis].sizing]?.mode === "relative",
  );
}

function resizesItself(layer: Layer, next: Layer) {
  return (
    next.widthSizing !== layer.widthSizing ||
    next.heightSizing !== layer.heightSizing ||
    next.pins !== layer.pins
  );
}

export type WrittenLayers = {
  /** What a command wrote, for the layers it wrote to. */
  readonly written: ReadonlyMap<LayerId, Patch | Partial<Layer>>;
  readonly shown: Shown;
};

/** Apply edits in tree order so nested pins and groups use the final constrained parent dimensions. */
export function updateLayers(
  source: readonly Layer[],
  update: (layer: Layer) => Layer,
  { written, shown }: WrittenLayers = { written: new Map(), shown: unmeasured },
) {
  const resized = new Map<LayerId, ParentResize>();
  const updated = new Map<LayerId, Layer>();

  /** A parent that keeps its size still gives its children something to be a part of. */
  const parentOf = (layer: Layer): ParentResize | undefined => {
    if (layer.parent === null) return undefined;
    const moving = resized.get(layer.parent);

    if (moving !== undefined) return moving;
    const parent = updated.get(layer.parent);

    if (parent === undefined) return undefined;
    const still = frameSize(parent, shown);

    return { before: still, after: still };
  };

  return source.map((layer) => {
    const moving = layer.parent === null ? undefined : resized.get(layer.parent);
    let next = update(moving === undefined ? layer : followParent(layer, moving));
    const own = written.get(layer.id);
    const part = isPartOfParent(layer) || isPartOfParent(next);
    const settles = part && own !== undefined;
    const parent = settles || (part && resizesItself(layer, next)) ? parentOf(layer) : moving;

    if (settles && parent !== undefined) {
      for (const axis of pinAxes)
        next = settleStretch(next, axis, {
          previous: layer,
          written: own,
          shown: () => shown().get(layer.id),
          before: innerSize(parent.before, axis),
          after: innerSize(parent.after, axis),
        });
    }

    const before = atSize(layer, parent?.before);
    const after = atSize(next, parent?.after);

    // Without a browser the saved size of a Relative or Stretch side is the best one there is.
    if (parent !== undefined) {
      for (const axis of pinAxes) {
        const { length, sizing } = axisFields[axis];
        const shared = next[sizing]?.mode === "relative" || next.pins?.[axis] === "scale";

        if (shared && next[length] !== after[length]) next = { ...next, [length]: after[length] };
      }
    }

    updated.set(layer.id, next);

    if (
      layer.kind === "Frame" &&
      (after.width !== before.width ||
        after.height !== before.height ||
        next.border !== layer.border)
    )
      resized.set(layer.id, { before, after });

    return next;
  });
}

type Placed = {
  /** What the command wrote to a layer that was there before, or to a copy. */
  readonly written: (layer: Layer) => Patch | Partial<Layer> | undefined;
  /** The original of a copy. */
  readonly source: (layer: Layer) => LayerId;
  readonly shown: Shown;
};

function stretches(layer: Layer) {
  return pinAxes.some((axis) => layer.pins?.[axis] === "scale");
}

/** Give each Stretch layer that a command added, wrapped or moved its shares of the new parent. */
export function settlePlaced(
  before: readonly Layer[],
  after: readonly Layer[],
  { written, source, shown }: Placed,
): readonly Layer[] {
  if (!before.some(stretches) && !after.some(stretches)) return after;
  const old = new Map(before.map((layer) => [layer.id, layer]));
  const parents = new Map<LayerId, Layer>();

  return after.map((layer) => {
    const previous = old.get(source(layer));
    const parent = layer.parent === null ? undefined : parents.get(layer.parent);
    let next = layer;

    // A layer that arrives inside its own parent brings valid shares along.
    const settled =
      previous === layer ||
      (previous === undefined &&
        layer.parent !== null &&
        !old.has(layer.parent) &&
        pinAxes.every(
          (axis) => layer.pins?.[axis] !== "scale" || layer.pins.shares?.[axis] !== undefined,
        ));

    if (!settled) {
      const from = previous?.parent == null ? undefined : old.get(previous.parent);
      const inner = parent === undefined ? undefined : frameSize(parent, shown);
      // A new layer can keep its shares when they draw the box that it brings along.
      const known = from === undefined ? undefined : frameSize(from, shown);
      const outer = previous === undefined ? inner : known;

      for (const axis of pinAxes)
        next = settleStretch(next, axis, {
          previous,
          written: previous === undefined ? layer : written(layer),
          shown: () => (previous === undefined ? undefined : shown().get(previous.id)),
          before: outer === undefined ? 0 : innerSize(outer, axis),
          after: inner === undefined ? 0 : innerSize(inner, axis),
        });
    }

    parents.set(layer.id, next);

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

function fromParent(sizing: Layer["widthSizing"]) {
  return sizing?.mode === "fill" || sizing?.mode === "relative";
}

/** A new containing block would resolve fill and relative percentages against a different size. */
export function freezeFill(layer: Layer, size: Pick<Layer, "width" | "height"> = layer) {
  return fixedDimensions(
    layer,
    fromParent(layer.widthSizing) ? size.width : undefined,
    fromParent(layer.heightSizing) ? size.height : undefined,
  );
}

/**
 * A stack that fits its content has no size for a Relative child to be a part of. The stack becomes
 * Fixed at its current size. When it was the stack that turned to Fit, its children do instead.
 *
 * @param before - The layers as they were, or undefined when two people's edits were merged.
 */
export function settleFitted(
  layers: readonly Layer[],
  before: readonly Layer[] | undefined,
  shown: Shown,
): readonly Layer[] {
  const parts = layers.filter(
    (layer) =>
      layer.parent !== null &&
      (layer.widthSizing?.mode === "relative" || layer.heightSizing?.mode === "relative"),
  );

  if (parts.length === 0) return layers;
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const freeze = new Map<LayerId, Partial<Record<"width" | "height", true>>>();

  for (const part of parts) {
    const stack = part.parent === null ? undefined : byId.get(part.parent);
    const direction = stack?.layout?.direction;

    if (stack === undefined || (direction !== "row" && direction !== "column")) continue;

    for (const axis of pinAxes) {
      const { length, sizing } = axisFields[axis];

      if (part[sizing]?.mode !== "relative" || stack[sizing]?.mode !== "hug") continue;
      const old = before?.find((layer) => layer.id === stack.id);
      const { id } = old === undefined || old[sizing]?.mode === "hug" ? stack : part;
      freeze.set(id, { ...freeze.get(id), [length]: true });
    }
  }

  if (freeze.size === 0) return layers;
  const sizes = shown();

  return layers.map((layer) => {
    const sides = freeze.get(layer.id);

    if (sides === undefined) return layer;
    const { width, height } = sizes.get(layer.id) ?? layer;

    return { ...layer, ...fixedDimensions(layer, sides.width && width, sides.height && height) };
  });
}
