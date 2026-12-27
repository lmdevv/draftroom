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
export type LayerRow = {
  readonly kind: "layer";
  readonly key: LayerId;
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
  /** Differs from the key of the slot's own row, which stands above it. */
  readonly key: string;
  /** The frame of the instance that takes the dropped layers. */
  readonly slot: Layer;
  readonly depth: number;
};

/** One row of the layer list. An empty slot takes the space of a row but is no layer. */
export type LayerListRow = LayerRow | EmptySlotRow;

/** Flattened layer tree with O(1) row lookup. A layer's ID is the key of its row. */
export type FlattenedLayerTree = {
  readonly rows: readonly LayerListRow[];
  readonly indexByKey: ReadonlyMap<string, number>;
};

/** Inclusive-start, exclusive-end row range to mount in the layer list. */
export type LayerRowWindow = {
  readonly start: number;
  readonly end: number;
};

/** A row to mount, and the height of the rows that are left out right above it. */
export type MountedRow = { readonly index: number; readonly gapAbove: number };

/** The rows to mount from top to bottom, and the height of the rows left out below them. */
type MountedRows = { readonly rows: readonly MountedRow[]; readonly gapBelow: number };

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
  const indexByKey = new Map<string, number>();

  type Frame = {
    readonly items: readonly Layer[];
    index: number;
    readonly depth: number;
    readonly ancestorBlocked: boolean;
  };

  const roots = scene.children.get(null);

  if (roots === undefined || roots.length === 0) {
    return { rows, indexByKey };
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

    indexByKey.set(layer.id, rows.length);
    rows.push({
      kind: "layer",
      key: layer.id,
      layer,
      depth: top.depth,
      blockedBranch,
      expandable: hasChildren || emptySlot,
      closed,
      absolute,
    });

    if (emptySlot && !closed) {
      const key = "empty-slot/" + layer.id;
      indexByKey.set(key, rows.length);
      rows.push({ kind: "empty-slot", key, slot: layer, depth: top.depth + 1 });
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

  return { rows, indexByKey };
}

/**
 * Compute the `[start, end)` row slice to mount inside the scroll container, or `null` while the
 * container has no height, because a hidden list has nothing to show and keeps the rows it has.
 * Small lists below {@link LAYER_VIRTUAL_THRESHOLD} render in full so DOM queries and layout
 * stay exact without virtualization overhead.
 */
export function visibleLayerWindow(
  totalRows: number,
  scrollTop: number,
  viewportHeight: number,
  listOffsetTop: number,
): LayerRowWindow | null {
  if (totalRows < LAYER_VIRTUAL_THRESHOLD) return { start: 0, end: totalRows };

  if (viewportHeight <= 0) return null;

  const relativeTop = Math.max(0, scrollTop - listOffsetTop);
  const start = Math.max(0, Math.floor(relativeTop / LAYER_ROW_HEIGHT) - LAYER_VIRTUAL_OVERSCAN);

  const end = Math.min(
    totalRows,
    Math.ceil((relativeTop + viewportHeight) / LAYER_ROW_HEIGHT) + LAYER_VIRTUAL_OVERSCAN,
  );

  return { start: Math.min(start, end), end };
}

/**
 * The rows to mount in list order: the visible window, and the rows someone is working with. A row
 * that is dragged, renamed or focused loses its state when it is removed or moved to another parent.
 */
export function mountedRows(
  totalRows: number,
  window: LayerRowWindow,
  kept: Iterable<number | undefined>,
): MountedRows {
  const all = totalRows < LAYER_VIRTUAL_THRESHOLD;
  const indexes = new Set<number>();
  const end = all ? totalRows : Math.min(window.end, totalRows);

  for (let index = all ? 0 : window.start; index < end; index += 1) indexes.add(index);

  for (const index of kept)
    if (index !== undefined && index >= 0 && index < totalRows) indexes.add(index);

  let next = 0;

  const rows = [...indexes]
    .toSorted((left, right) => left - right)
    .map((index) => {
      const gapAbove = (index - next) * LAYER_ROW_HEIGHT;
      next = index + 1;

      return { index, gapAbove };
    });

  return { rows, gapBelow: (totalRows - next) * LAYER_ROW_HEIGHT };
}

/**
 * How many rows down the visible rows went when the list changed, so that the scroll position can
 * follow them. `held` is the row someone works with, which must not move. Without it, two rows that
 * went the same way decide, because someone can also move one of the visible rows.
 */
export function rowShift(
  before: readonly LayerListRow[],
  after: ReadonlyMap<string, number>,
  view: LayerRowWindow,
  held: string | null,
): number {
  const shifts: number[] = [];

  for (const [offset, { key }] of before.slice(view.start, view.end).entries()) {
    const next = after.get(key);

    if (next === undefined) continue;
    const shift = next - view.start - offset;

    if (key === held) return shift;
    shifts.push(shift);
  }

  const agreed = shifts.find((shift, index) => shift === shifts[index + 1]) ?? shifts[0];

  if (agreed !== undefined) return agreed;

  // Every visible row is gone, such as when their frame was folded. The closest row above is left.
  const above = before.slice(0, view.start).findLast(({ key }) => after.has(key));
  const place = above === undefined ? undefined : after.get(above.key);

  return place === undefined ? 0 : place - view.start;
}

/** Measured width of a text in the font of layer names, or in the smaller one of slot names. */
export type MeasureRowText = (text: string, font: "name" | "slot") => number;

/** Everything in a row besides its indent and texts, as `layer-tree.css` lays it out. */
const ROW_FRAME_WIDTH = 53;

const ROW_ACTIONS_WIDTH = 40;

const SLOT_BADGE_FRAME_WIDTH = 18;

/** The dot of a closed row with selected layers inside, and the space before it. */
const SELECTION_DOT_WIDTH = 14;

const EMPTY_SLOT_ROW_WIDTH = 126;

/**
 * The width of the widest row. The rows that are not mounted count too, because the list would
 * otherwise become narrower and jump sideways while someone scrolls down.
 */
export function layerListWidth(
  rows: Iterable<LayerListRow>,
  measure: MeasureRowText,
  options: { readonly actions: boolean; readonly selectionDot: boolean },
): number {
  const frame =
    ROW_FRAME_WIDTH +
    (options.actions ? ROW_ACTIONS_WIDTH : 0) +
    (options.selectionDot ? SELECTION_DOT_WIDTH : 0);

  let width = 0;

  for (const row of rows) {
    const indent = row.depth * LAYER_INDENT;

    if (row.kind === "empty-slot") {
      width = Math.max(width, indent + EMPTY_SLOT_ROW_WIDTH);
      continue;
    }

    const { name, contentSlot } = row.layer;

    const badge =
      contentSlot === undefined ? 0 : SLOT_BADGE_FRAME_WIDTH + measure(contentSlot, "slot");

    width = Math.max(width, indent + frame + measure(name, "name") + badge);
  }

  return Math.ceil(width);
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
