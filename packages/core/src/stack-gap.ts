import { Schema } from "effect";
import { pixels } from "./css-length.ts";
import { itemOrder, omitOtherStyles } from "./item-styles.ts";
import type { Layer, LayerId } from "./model.ts";
import { activeOtherStyles, OtherStyles } from "./other-styles.ts";

type StackGapPatch = Pick<Partial<Layer>, "layout" | "otherStyles" | "otherStylesDisabled">;

/** Leading margin property that encodes a negative stack gap along `direction`. */
export function negativeGapProperty(direction: "row" | "column"): "margin-left" | "margin-top" {
  return direction === "row" ? "margin-left" : "margin-top";
}

function visibleFlowChildren(children: readonly Layer[]): readonly Layer[] {
  return children
    .filter((child) => !child.hidden && child.pins == null)
    .toSorted((a, b) => itemOrder(a) - itemOrder(b));
}

function activePixelMargin(
  layer: Layer,
  property: "margin-left" | "margin-top",
): number | undefined {
  const active = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled);
  const raw = active?.[property];

  if (raw === undefined) return undefined;

  return pixels(raw);
}

/**
 * Effective main-axis gap of a flex stack, recognizing uniform negative leading margins on
 * visible in-flow children after the first when `layout.gap` is zero.
 */
export function effectiveStackGap(stack: Layer, children: readonly Layer[]): number {
  const layout = stack.layout;

  if (layout === undefined || (layout.direction !== "row" && layout.direction !== "column"))
    return 0;

  if (layout.gap > 0 || layout.wrap?.enabled === true) return layout.gap;

  const flow = visibleFlowChildren(children);

  if (flow.length < 2) return layout.gap;

  const property = negativeGapProperty(layout.direction);
  const [first, second, ...rest] = flow;

  if (first === undefined || second === undefined) return layout.gap;

  const firstMargin = activePixelMargin(first, property);

  if (firstMargin !== undefined && firstMargin !== 0) return layout.gap;

  const gap = activePixelMargin(second, property);

  if (gap === undefined || gap >= 0) return layout.gap;

  for (const child of rest) {
    const value = activePixelMargin(child, property);

    if (value === undefined || Math.abs(value - gap) > 1e-6) return layout.gap;
  }

  return gap;
}

function formatPx(value: number): string {
  const clean = Number(value.toFixed(4));

  return String(Object.is(clean, -0) ? 0 : clean) + "px";
}

function withoutMarginPatch(
  layer: Layer,
  property: "margin-left" | "margin-top",
): StackGapPatch | undefined {
  const stripped = omitOtherStyles(layer, new Set([property]));

  if (stripped === undefined) return undefined;

  return stripped;
}

function withMarginPatch(
  layer: Layer,
  property: "margin-left" | "margin-top",
  value: number,
): StackGapPatch | undefined {
  const nextStyles = { ...layer.otherStyles, [property]: formatPx(value) };

  if (!Schema.is(OtherStyles)(nextStyles)) return undefined;

  const disabled = layer.otherStylesDisabled?.filter((name) => name !== property);

  return {
    otherStyles: nextStyles,
    ...(layer.otherStylesDisabled !== undefined && {
      otherStylesDisabled: disabled ?? [],
    }),
  };
}

/**
 * Build a single atomic edit batch that updates a flex stack's gap, encoding negative gaps as
 * leading negative margins on editable visible in-flow children after the first and clearing them
 * when switching back to a non-negative gap.
 */
export function stackGapEdits(
  stack: Layer,
  children: readonly Layer[],
  nextGap: number,
): ReadonlyMap<LayerId, StackGapPatch> {
  const edits = new Map<LayerId, StackGapPatch>();
  const layout = stack.layout;

  if (layout === undefined || (layout.direction !== "row" && layout.direction !== "column"))
    return edits;

  const property = negativeGapProperty(layout.direction);
  const flow = visibleFlowChildren(children);
  const wrapped = layout.wrap?.enabled === true;

  if (nextGap >= 0 || wrapped) {
    const clamped = Math.max(0, nextGap);
    edits.set(stack.id, { layout: { ...layout, gap: clamped } });

    if (effectiveStackGap(stack, children) < 0) {
      for (const child of flow.slice(1)) {
        if (child.locked) continue;
        const patch = withoutMarginPatch(child, property);

        if (patch !== undefined) edits.set(child.id, patch);
      }
    }

    return edits;
  }

  edits.set(stack.id, { layout: { ...layout, gap: 0 } });
  const [first, ...following] = flow;

  if (first !== undefined && !first.locked) {
    const cleared = withoutMarginPatch(first, property);

    if (cleared !== undefined) edits.set(first.id, cleared);
  }

  for (const child of following) {
    if (child.locked) continue;
    const patch = withMarginPatch(child, property, nextGap);

    if (patch !== undefined) edits.set(child.id, patch);
  }

  return edits;
}
