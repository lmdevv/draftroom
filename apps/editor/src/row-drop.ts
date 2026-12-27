import {
  editableRoots,
  isInstanceContentSlot,
  reachableComponents,
  type ComponentId,
  type DesignFile,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { ancestry, type Scene } from "./geometry.ts";

/** Horizontal indent in pixels per nesting depth in the layer list. */
export const LAYER_INDENT = 14;

/** Resolved gap or container target for dropping dragged rows in the layer list. */
export type RowDrop = {
  /** Destination parent frame, or null for the page root. */
  readonly parent: LayerId | null;
  /** Sibling in `parent` to insert before, or null for the end. */
  readonly before: LayerId | null;
  /** Target indentation level (0 for page root children). */
  readonly depth: number;
  /** Visual indicator style on the hovered target row. */
  readonly indicator: "above" | "below" | "inside";
};

/** Inputs required to resolve a layer list drop purely from scene geometry and pointer coordinates. */
export type RowDropInput = {
  readonly scene: Scene;
  readonly design?: DesignFile;
  readonly folded: ReadonlySet<LayerId>;
  readonly dragged: ReadonlySet<LayerId>;
  readonly target: LayerId;
  /** Pointer vertical fraction within the target row (0 = top, 1 = bottom). */
  readonly fraction: number;
  /** Pointer horizontal offset relative to the target row's own icon left edge. */
  readonly x: number;
};

function isEditableDropContainer(layer: Layer): boolean {
  if (layer.kind !== "Frame") return false;

  if (layer.instanceOf !== undefined) return false;

  return layer.sourceNodeId === undefined || isInstanceContentSlot(layer);
}

function collectSubtree(scene: Scene, roots: readonly Layer[]): ReadonlySet<LayerId> {
  const result = new Set<LayerId>();
  const stack = [...roots];

  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    if (result.has(current.id)) continue;
    result.add(current.id);

    for (const child of scene.children.get(current.id) ?? []) stack.push(child);
  }

  return result;
}

function createsComponentCycle(
  scene: Scene,
  subtree: ReadonlySet<LayerId>,
  parent: LayerId,
  design?: DesignFile,
): boolean {
  const ancestorComponents = new Set<ComponentId>();

  for (const frame of ancestry(scene, parent)) {
    const id = frame.componentId ?? frame.variantOf ?? frame.instanceOf;

    if (id !== undefined) ancestorComponents.add(id);
  }

  if (ancestorComponents.size === 0) return false;
  const draggedComponents = new Set<ComponentId>();

  for (const id of subtree) {
    const node = scene.byId.get(id);
    const comp = node?.componentId ?? node?.variantOf ?? node?.instanceOf;

    if (comp !== undefined) draggedComponents.add(comp);
  }

  if (draggedComponents.size === 0) return false;
  const reachable = design === undefined ? undefined : reachableComponents(design.pages);

  for (const comp of draggedComponents) {
    if (ancestorComponents.has(comp)) return true;

    for (const dep of reachable?.get(comp) ?? []) {
      if (ancestorComponents.has(dep)) return true;
    }
  }

  return false;
}

function canPlaceIn(
  scene: Scene,
  subtree: ReadonlySet<LayerId>,
  parent: LayerId | null,
  design?: DesignFile,
): boolean {
  if (parent === null) return true;
  const frame = scene.byId.get(parent);

  if (frame === undefined || !isEditableDropContainer(frame) || subtree.has(parent)) return false;

  for (const ancestor of ancestry(scene, parent)) {
    if (ancestor.locked || ancestor.hidden) return false;
  }

  return !createsComponentCycle(scene, subtree, parent, design);
}

function nextSibling(scene: Scene, layer: Layer): LayerId | null {
  const siblings = scene.children.get(layer.parent) ?? [];
  const index = siblings.findIndex((item) => item.id === layer.id);

  return index >= 0 ? (siblings[index + 1]?.id ?? null) : null;
}

function isNoOp(
  scene: Scene,
  moving: readonly Layer[],
  movingIds: ReadonlySet<LayerId>,
  parent: LayerId | null,
  before: LayerId | null,
): boolean {
  if (!moving.every((item) => item.parent === parent)) return false;
  const siblings = scene.children.get(parent) ?? [];
  const remaining = siblings.filter((item) => !movingIds.has(item.id));
  let anchor = before;

  if (anchor !== null && movingIds.has(anchor)) {
    const from = siblings.findIndex((item) => item.id === anchor);

    anchor =
      from < 0
        ? null
        : (siblings.slice(from + 1).find((item) => !movingIds.has(item.id))?.id ?? null);
  }

  const index =
    anchor === null ? remaining.length : remaining.findIndex((item) => item.id === anchor);

  const at = index < 0 ? remaining.length : index;
  const next = [...remaining.slice(0, at), ...moving, ...remaining.slice(at)];

  return next.every((item, position) => item.id === siblings[position]?.id);
}

/** Whether the dragged layer set can be dropped into a projected content slot frame (e.g. via its placeholder row). */
export function canDropIntoContentSlot(
  scene: Scene,
  dragged: ReadonlySet<LayerId>,
  slotId: LayerId,
  design?: DesignFile,
): boolean {
  if (dragged.size === 0) return false;
  const moving = editableRoots([...scene.byId.values()], dragged);

  if (moving.length !== dragged.size || moving.some((item) => item.sourceNodeId !== undefined))
    return false;
  const slot = scene.byId.get(slotId);

  if (slot === undefined || !isInstanceContentSlot(slot)) return false;
  const subtree = collectSubtree(scene, moving);

  return canPlaceIn(scene, subtree, slotId, design);
}

/** Whether the dragged layer set can be lifted onto the "Move to canvas" drop target. */
export function canMoveToCanvas(scene: Scene, dragged: ReadonlySet<LayerId>): boolean {
  if (dragged.size === 0) return false;
  const moving = editableRoots([...scene.byId.values()], dragged);

  return (
    moving.length === dragged.size &&
    moving.every((item) => item.sourceNodeId === undefined) &&
    moving.some((item) => item.parent !== null)
  );
}

/**
 * Resolve where dragged layer rows land when hovered over `target` at vertical `fraction` and
 * icon-relative horizontal offset `x`, or `undefined` when the drop is invalid or a no-op.
 */
export function resolveRowDrop({
  scene,
  design,
  folded,
  dragged,
  target,
  fraction,
  x,
}: RowDropInput): RowDrop | undefined {
  if (dragged.size === 0) return undefined;
  const moving = editableRoots([...scene.byId.values()], dragged);

  if (moving.length !== dragged.size || moving.some((item) => item.sourceNodeId !== undefined))
    return undefined;

  const row = scene.byId.get(target);

  if (row === undefined) return undefined;
  const movingIds = new Set(moving.map((item) => item.id));
  const subtree = collectSubtree(scene, moving);
  const rowDepth = ancestry(scene, row.parent).length;
  const isContainer = isEditableDropContainer(row);
  const children = scene.children.get(row.id) ?? [];

  const hasCustomChildren =
    !isInstanceContentSlot(row) || children.some((child) => child.sourceNodeId === undefined);

  const openWithChildren =
    isContainer && hasCustomChildren && children.length > 0 && !folded.has(row.id);

  // Dropping onto an inherited default child inside an untouched slot fills that slot.
  if (row.sourceNodeId !== undefined && !isInstanceContentSlot(row) && row.parent !== null) {
    const parentRow = scene.byId.get(row.parent);

    if (parentRow !== undefined && isInstanceContentSlot(parentRow)) {
      if (!canPlaceIn(scene, subtree, parentRow.id, design)) return undefined;

      return { parent: parentRow.id, before: null, depth: rowDepth, indicator: "inside" };
    }
  }

  function resolveGapBelow(): RowDrop | undefined {
    const candidates: Array<{
      readonly parent: LayerId | null;
      readonly before: LayerId | null;
      readonly depth: number;
    }> = [];

    let current: Layer | undefined = row;
    let depth = rowDepth;

    while (current !== undefined) {
      const next = nextSibling(scene, current);
      candidates.push({ parent: current.parent, before: next, depth });

      if (next !== null || current.parent === null) break;
      current = scene.byId.get(current.parent);
      depth -= 1;
    }

    const stepsUp = x >= 0 ? 0 : Math.ceil(-x / LAYER_INDENT);
    const chosen = candidates[Math.min(stepsUp, candidates.length - 1)];

    return chosen === undefined ? undefined : { ...chosen, indicator: "below" };
  }

  let candidate: RowDrop | undefined;

  if (!isContainer) {
    candidate =
      fraction < 0.5
        ? { parent: row.parent, before: row.id, depth: rowDepth, indicator: "above" }
        : resolveGapBelow();
  } else if (openWithChildren) {
    candidate =
      fraction < 0.25
        ? { parent: row.parent, before: row.id, depth: rowDepth, indicator: "above" }
        : {
            parent: row.id,
            before: children[0]?.id ?? null,
            depth: rowDepth + 1,
            indicator: "below",
          };
  } else if (fraction < 0.25 && !isInstanceContentSlot(row)) {
    candidate = { parent: row.parent, before: row.id, depth: rowDepth, indicator: "above" };
  } else if (fraction <= 0.75 || isInstanceContentSlot(row)) {
    candidate = {
      parent: row.id,
      before: hasCustomChildren ? (children[0]?.id ?? null) : null,
      depth: rowDepth + 1,
      indicator: "inside",
    };
  } else {
    candidate = resolveGapBelow();
  }

  if (candidate === undefined || !canPlaceIn(scene, subtree, candidate.parent, design))
    return undefined;

  if (isNoOp(scene, moving, movingIds, candidate.parent, candidate.before)) return undefined;

  return candidate;
}
