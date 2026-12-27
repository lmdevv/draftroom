import {
  axis,
  fixedDimensions,
  flowAxis,
  isHollow,
  type Layer,
  type LayerId,
  type Patch,
  type Sheet,
} from "@draftroom/core";
import type { Side } from "./fit-frame.ts";
import type { Scene } from "./geometry.ts";

function fits(stack: Layer, side: Side) {
  return stack[side === "width" ? "widthSizing" : "heightSizing"]?.mode === "hug";
}

function fills(layer: Layer, patch: Patch | undefined, side: Side) {
  const field = side === "width" ? "widthSizing" : "heightSizing";

  return (patch?.[field] ?? layer[field])?.mode === "fill";
}

function flowing(scene: Scene, stack: Layer) {
  return (scene.children.get(stack.id) ?? []).filter(
    (child) => !child.hidden && flowAxis(stack, child) !== undefined,
  );
}

/** A saved size can be older than the one on screen. Absolute children are already placed for it. */
function stayPut(child: Layer, edited: Patch | undefined): Patch | undefined {
  if (child.pins == null) return undefined;

  const box: Patch = {
    ...(!fills(child, edited, "width") && { x: child.x, width: child.width }),
    ...(!fills(child, edited, "height") && { y: child.y, height: child.height }),
  };

  return { ...box, ...edited };
}

/**
 * A stack that fits its children has no room to share with a child that fills it. Fix the side that
 * would close up at its current size, as Paper does. The scene must hold measured sizes.
 */
export function holdFilledStacks(scene: Scene, edits: ReadonlyMap<LayerId, Patch>) {
  const result = new Map(edits);
  const parents = new Set([...edits.keys()].map((id) => scene.byId.get(id)?.parent));

  for (const id of parents) {
    const stack = id == null ? undefined : scene.byId.get(id);

    if (stack === undefined || stack.layout?.direction === "grid") continue;
    const main = axis(stack) === "row" ? "width" : "height";
    const children = axis(stack) === undefined ? [] : flowing(scene, stack);

    if (children.length === 0) continue;

    const held = (side: Side) =>
      fits(stack, side) &&
      (side === main
        ? children.some((child) => fills(child, edits.get(child.id), side))
        : children.every((child) => fills(child, edits.get(child.id), side)));

    const width = held("width") ? stack.width : undefined;
    const height = held("height") ? stack.height : undefined;

    if (width === undefined && height === undefined) continue;
    result.set(stack.id, { ...result.get(stack.id), ...fixedDimensions(stack, width, height) });

    for (const { id: childId } of scene.children.get(stack.id) ?? []) {
      const child = scene.byId.get(childId);
      const patch = child && stayPut(child, edits.get(childId));

      if (patch !== undefined) result.set(childId, patch);
    }
  }

  return result;
}

function fittedStacks(sheet: Sheet) {
  return sheet.layers.filter(
    (layer) => axis(layer) !== undefined && (fits(layer, "width") || fits(layer, "height")),
  );
}

function hollowStacks(sheet: Sheet, stacks: readonly Layer[]) {
  const children = Map.groupBy(sheet.layers, (layer) => layer.parent);

  return stacks.filter((stack) => isHollow(stack, children.get(stack.id)));
}

/** The fitted stacks that an edit leaves without a flowing child. */
export function emptiedStacks(before: Sheet, after: Sheet): readonly Layer[] {
  const fitted = fittedStacks(after);

  if (fitted.length === 0) return fitted;
  const hollow = hollowStacks(after, fitted);

  if (hollow.length === 0) return hollow;
  const already = new Set(hollowStacks(before, before.layers).map((stack) => stack.id));

  return hollow.filter((stack) => !already.has(stack.id));
}

/**
 * A fitted stack keeps its size when its last flowing child leaves. The saved size can be older
 * than the size on screen, so record the measured one whatever edit emptied the stack.
 */
export function keepEmptiedStacks(before: Sheet, after: Sheet, measure: () => Scene): Sheet {
  const emptied = emptiedStacks(before, after);

  if (emptied.length === 0) return after;
  const scene = measure();
  const ids = new Set(emptied.map((stack) => stack.id));

  // Not a resize: the absolute children are already placed for the size on screen.
  return {
    ...after,
    layers: after.layers.map((layer) => {
      const measured = ids.has(layer.id) ? scene.byId.get(layer.id) : undefined;

      if (measured === undefined) return layer;

      return {
        ...layer,
        width: fits(layer, "width") ? measured.width : layer.width,
        height: fits(layer, "height") ? measured.height : layer.height,
      };
    }),
  };
}
