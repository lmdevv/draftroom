import { isInstanceContentSlot, type Layer, type LayerId } from "@draftroom/core";
import { axis, type Scene } from "./geometry.ts";
import { LAYER_INDENT } from "./row-drop.ts";

/** Uniform height in pixels of every row in the layer tree. */
export const LAYER_ROW_HEIGHT = 32;

/** Number of visible rows at or above which the layer tree virtualizes DOM rendering. */
export const LAYER_VIRTUAL_THRESHOLD = 100;

/** Extra rows mounted above and below the visible scrollport when virtualized. */
export const LAYER_VIRTUAL_OVERSCAN = 12;

/** A visible layer in top-to-bottom layer tree order. */
type LayerRow = {
  readonly kind: "layer";
  readonly layer: Layer;
  readonly depth: number;
  readonly blockedBranch: boolean;
  /** The row can be folded, because it has children or shows an empty slot below it. */
  readonly expandable: boolean;
  readonly closed: boolean;
  readonly absolute: boolean;
};

/** The place inside an instance where layers for an empty content slot can be dropped. */
export type EmptySlotRow = {
  readonly kind: "empty-slot";
  /** The frame of the instance that takes the dropped layers. */
  readonly slot: Layer;
  readonly depth: number;
};

/** One row of the layer list. An empty slot takes the space of a row but is no layer. */
export type LayerListRow = LayerRow | EmptySlotRow;

/** Flattened layer tree with O(1) row lookup and a conservative floor width for virtualization. */
export type FlattenedLayerTree = {
  readonly rows: readonly LayerListRow[];
  readonly indexById: ReadonlyMap<LayerId, number>;
  readonly minContentWidth: number;
};

/** Inclusive-start, exclusive-end row range to mount in the layer list. */
export type LayerRowWindow = {
  readonly start: number;
  readonly end: number;
  readonly virtualized: boolean;
};

/** Whether a layer is an absolutely positioned child of a stack (row, column, or grid). */
export function isAbsoluteStackChild(scene: Scene, layer: Layer): boolean {
  if (layer.parent === null || layer.pins == null) return false;

  return axis(scene.byId.get(layer.parent)) !== undefined;
}

/**
 * Flatten visible layer rows iteratively in top-to-bottom order so deep trees and 5,000+ layers
 * avoid recursion limits and support O(1) index lookup for virtualization and reveal.
 */
export function flattenLayerTree(scene: Scene, folded: ReadonlySet<LayerId>): FlattenedLayerTree {
  const rows: LayerListRow[] = [];
  const indexById = new Map<LayerId, number>();
  let minContentWidth = 0;

  type Frame = {
    readonly items: readonly Layer[];
    index: number;
    readonly depth: number;
    readonly ancestorBlocked: boolean;
  };

  const roots = scene.children.get(null);

  if (roots === undefined || roots.length === 0) {
    return { rows, indexById, minContentWidth: 0 };
  }

  const stack: Frame[] = [{ items: roots, index: 0, depth: 0, ancestorBlocked: false }];

  while (stack.length > 0) {
    const top = stack[stack.length - 1];

    if (top === undefined || top.index >= top.items.length) {
      stack.pop();
      continue;
    }

    const layer = top.items[top.index];
    top.index += 1;

    if (layer === undefined) continue;

    const children = scene.children.get(layer.id);
    const hasChildren = children !== undefined && children.length > 0;
    const emptySlot = !hasChildren && isInstanceContentSlot(layer);
    const closed = folded.has(layer.id);
    const blockedBranch = top.ancestorBlocked || layer.locked || layer.hidden;
    const absolute = isAbsoluteStackChild(scene, layer);

    indexById.set(layer.id, rows.length);
    rows.push({
      kind: "layer",
      layer,
      depth: top.depth,
      blockedBranch,
      expandable: hasChildren || emptySlot,
      closed,
      absolute,
    });

    const estimated = top.depth * LAYER_INDENT + 96 + Math.min(layer.name.length, 160) * 5.2;

    if (estimated > minContentWidth) minContentWidth = estimated;

    if (emptySlot && !closed) {
      rows.push({ kind: "empty-slot", slot: layer, depth: top.depth + 1 });
    }

    if (hasChildren && !closed) {
      stack.push({
        items: children,
        index: 0,
        depth: top.depth + 1,
        ancestorBlocked: blockedBranch,
      });
    }
  }

  return { rows, indexById, minContentWidth: Math.ceil(minContentWidth) };
}

/**
 * Compute the `[start, end)` row slice to mount inside the scroll container.
 * Small lists below {@link LAYER_VIRTUAL_THRESHOLD} render in full so DOM queries and layout
 * stay exact without virtualization overhead.
 */
export function visibleLayerWindow(
  totalRows: number,
  scrollTop: number,
  viewportHeight: number,
  listOffsetTop: number,
): LayerRowWindow {
  if (totalRows < LAYER_VIRTUAL_THRESHOLD || viewportHeight <= 0) {
    return { start: 0, end: totalRows, virtualized: false };
  }

  const relativeTop = Math.max(0, scrollTop - listOffsetTop);
  const start = Math.max(0, Math.floor(relativeTop / LAYER_ROW_HEIGHT) - LAYER_VIRTUAL_OVERSCAN);

  const end = Math.min(
    totalRows,
    Math.ceil((relativeTop + viewportHeight) / LAYER_ROW_HEIGHT) + LAYER_VIRTUAL_OVERSCAN,
  );

  return { start, end, virtualized: true };
}

/**
 * Compute the vertical `scrollTop` needed to reveal a row, or `null` when the row is already
 * completely inside the visible viewport.
 */
export function verticalRevealScrollTop(input: {
  readonly rowTop: number;
  readonly rowHeight: number;
  readonly scrollTop: number;
  readonly viewportHeight: number;
}): number | null {
  const { rowTop, rowHeight, scrollTop, viewportHeight } = input;

  if (viewportHeight <= 0) return null;
  const rowBottom = rowTop + rowHeight;

  if (rowTop >= scrollTop && rowBottom <= scrollTop + viewportHeight) return null;

  if (rowTop < scrollTop) return Math.max(0, rowTop);

  return Math.max(0, rowBottom - viewportHeight);
}

/**
 * Compute the horizontal `scrollLeft` needed to reveal the start of a layer's name and as much
 * of the name as fits, or `null` when the name is already visible and the list must not move.
 */
export function horizontalRevealScrollLeft(input: {
  readonly nameLeft: number;
  readonly nameRight: number;
  readonly scrollLeft: number;
  readonly viewportWidth: number;
  readonly maxScrollLeft: number;
  readonly padding?: number;
  readonly leadingGrace?: number;
}): number | null {
  const { nameLeft, nameRight, scrollLeft, viewportWidth, maxScrollLeft } = input;
  const pad = input.padding ?? 8;
  const grace = input.leadingGrace ?? 64;

  if (viewportWidth <= 0 || maxScrollLeft <= 0) return null;

  const viewLeft = scrollLeft;
  const viewRight = scrollLeft + viewportWidth;

  const clamp = (value: number) => Math.max(0, Math.min(maxScrollLeft, value));

  // Whole name is already inside the visible scrollport.
  if (nameLeft >= viewLeft && nameRight <= viewRight) return null;

  // Start of a wide name is already visible near the left edge and fills the rest of the panel.
  if (nameLeft >= viewLeft && nameLeft <= viewLeft + grace && nameRight >= viewRight) return null;

  let target: number;

  if (nameLeft < viewLeft) {
    target = nameRight + pad <= viewportWidth || nameLeft <= grace ? 0 : clamp(nameLeft - pad);
  } else {
    const showStart = nameLeft - pad;
    const showFull = nameRight + pad - viewportWidth;
    target = clamp(Math.min(showStart, showFull));
  }

  return Math.abs(target - scrollLeft) < 1 ? null : target;
}

/** Pick the first visible row ID in tree order that belongs to `selected`, or `null` if none. */
export function firstVisibleSelectedRow(
  rows: readonly LayerListRow[],
  selected: ReadonlySet<LayerId>,
): LayerId | null {
  if (selected.size === 0) return null;

  if (selected.size === 1) {
    const [only] = selected;

    return only ?? null;
  }

  for (const row of rows) {
    if (row.kind === "layer" && selected.has(row.layer.id)) return row.layer.id;
  }

  return null;
}
