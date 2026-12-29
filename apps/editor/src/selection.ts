import { editableRoots } from "@draftroom/core";
import type { Layer, LayerId, Point, Patch } from "@draftroom/core";
import { enclosingBox, relativePose } from "./hierarchy.ts";
import { marqueeHits } from "./marquee.ts";
import { resizeFromCorner } from "./sizing.ts";
import { ancestry, flowAxis, type Scene } from "./geometry.ts";

/** Arrow movement follows canvas axes. Resizing changes the layer's own axes. */
export function arrowEdits(
  scene: Scene,
  members: readonly Layer[],
  action: "resize" | "move",
  delta: Point,
) {
  const edits = new Map<LayerId, Patch>();

  for (const item of members) {
    const parent = item.parent === null ? undefined : scene.byId.get(item.parent);

    if (action === "resize") {
      const layer = scene.byId.get(item.id) ?? item;
      const patch = resizeFromCorner(layer, parent, layer.width + delta.x, layer.height + delta.y);

      if (patch !== undefined) edits.set(item.id, patch);
    } else if (flowAxis(parent, item) === undefined) {
      const { x, y } = relativePose(scene, item, item.parent, delta);
      edits.set(item.id, { x, y });
    }
  }

  return edits;
}

/** An arrow along a stack moves its children one place. Across it, or outside a flow, it does not. */
export function flowStep(scene: Scene, members: readonly Layer[], arrow: Point) {
  const flows = new Set(
    members.map((item) =>
      flowAxis(item.parent === null ? undefined : scene.byId.get(item.parent), item),
    ),
  );

  if (!flows.has(arrow.x === 0 ? "column" : "row") || flows.has(undefined)) return undefined;

  return arrow.x + arrow.y > 0 ? "forward" : "backward";
}

/** A double-click opens the selected frame by one level. It edits a layer that is selected already. */
export function doubleClickTarget(
  scene: Scene,
  id: LayerId,
  selection: ReadonlySet<LayerId>,
): { readonly layer: Layer; readonly edit: boolean } | undefined {
  const hit = pointerTarget(scene, id, selection, "deep");

  if (hit === undefined) return undefined;
  const path = [hit, ...ancestry(scene, hit.parent)];
  const selected = path.findIndex((layer) => selection.has(layer.id));

  return { layer: path[Math.max(selected - 1, 0)] ?? hit, edit: selected <= 0 };
}

/** A nested frame is a unit until the selection reaches inside it. Root artboards stay open. */
export function pointerTarget(
  scene: Scene,
  id: LayerId,
  selection: ReadonlySet<LayerId>,
  mode: "shallow" | "deep",
) {
  const item = scene.byId.get(id);

  if (item === undefined || item.hidden || item.locked) return undefined;
  const parents = ancestry(scene, item.parent);

  if (parents.some((layer) => layer.hidden || layer.locked)) return undefined;

  if (mode === "deep" || selection.has(id)) return item;

  const containers = parents.filter((layer) => layer.parent !== null || layer.group === true);

  if (containers.length === 0) return item;

  const open = new Set<LayerId>();

  for (const selected of selection) {
    let parent = scene.byId.get(selected)?.parent;

    while (parent != null && !open.has(parent)) {
      open.add(parent);
      parent = scene.byId.get(parent)?.parent;
    }
  }

  return containers.findLast((layer) => !open.has(layer.id)) ?? item;
}

/** A frame whose children are all hidden looks empty, so a click selects it like an empty one. */
function hasContent(scene: Scene, id: LayerId) {
  return scene.children.get(id)?.some((child) => !child.hidden) === true;
}

/** The empty area of a top-level frame with content starts a marquee. Its title selects the frame. */
export function isArtboardBody(scene: Scene, layer: Layer, selection: ReadonlySet<LayerId>) {
  return (
    layer.kind === "Frame" &&
    layer.parent === null &&
    layer.group !== true &&
    !selection.has(layer.id) &&
    hasContent(scene, layer.id)
  );
}

/** The rows the layer list shows, from top to bottom. */
function visibleRows(scene: Scene, folded: ReadonlySet<LayerId>) {
  const rows: LayerId[] = [];
  const stack = [...(scene.children.get(null) ?? [])].toReversed();

  for (let row = stack.pop(); row !== undefined; row = stack.pop()) {
    rows.push(row.id);

    if (!folded.has(row.id))
      for (const child of (scene.children.get(row.id) ?? []).toReversed()) stack.push(child);
  }

  return rows;
}

/** What a click on a layer row does: select it alone, toggle it, or add the rows up to it. */
export type RowClick = "only" | "toggle" | "range";

/**
 * A range starts at the last clicked row that is still selected, and only ever adds rows.
 * A layer inside a selected frame is left out, because the frame already carries it.
 */
export function rowSelection(
  scene: Scene,
  selection: ReadonlySet<LayerId>,
  { id, click, anchor }: { id: LayerId; click: RowClick; anchor: LayerId | null },
  folded: ReadonlySet<LayerId>,
) {
  if (click === "only") return new Set([id]);
  const next = new Set(selection);

  if (click === "toggle") {
    if (!next.delete(id)) next.add(id);
  } else {
    const rows = visibleRows(scene, folded);

    const from =
      anchor !== null && selection.has(anchor)
        ? anchor
        : [...selection].findLast((item) => rows.includes(item));

    const start = from === undefined ? 0 : Math.max(rows.indexOf(from), 0);
    const end = rows.indexOf(id);

    for (const row of rows.slice(Math.min(start, end), Math.max(start, end) + 1)) next.add(row);
  }

  return new Set(
    [...next].filter(
      (item) =>
        !ancestry(scene, scene.byId.get(item)?.parent ?? null).some((parent) =>
          next.has(parent.id),
        ),
    ),
  );
}

type Navigation = "parent" | "children" | "all" | "others" | "next" | "previous";

const open = (layer: Layer) => !layer.locked && !layer.hidden;

/** The deepest frame that holds every selected layer, or null for the page. */
function commonParent(scene: Scene, layers: readonly Layer[]): LayerId | null {
  const [first, ...rest] = layers.map((layer) =>
    ancestry(scene, layer.parent).map((parent) => parent.id),
  );

  return first?.find((id) => rest.every((path) => path.includes(id))) ?? null;
}

/** Tab goes to the neighbour of one layer, and to the first of several siblings. */
function siblingOf(
  siblings: readonly Layer[],
  selection: ReadonlySet<LayerId>,
  holders: ReadonlySet<LayerId>,
  step: 1 | -1,
) {
  const [first, second] = siblings.filter((layer) => selection.has(layer.id));

  if (first === undefined || second !== undefined) return first;
  const start = siblings.indexOf(first);

  // A frame around another selected layer is passed over, so that both stay selected.
  for (let offset = 1; offset < siblings.length; offset++) {
    const next = siblings[(start + step * offset + siblings.length * offset) % siblings.length];

    if (next !== undefined && !holders.has(next.id)) return next;
  }

  return first;
}

/** Hierarchy navigation skips protected subtrees. */
export function navigate(scene: Scene, selection: ReadonlySet<LayerId>, action: Navigation) {
  const layers = [...selection].flatMap((id) => scene.byId.get(id) ?? []);
  const result = new Set<LayerId>();
  const ids = (parent: LayerId | null) => (scene.children.get(parent) ?? []).filter(open);

  const reachable = (parent: LayerId | null) => ancestry(scene, parent).every(open);

  if (action === "parent") {
    for (const layer of layers) if (layer.parent !== null) result.add(layer.parent);

    return result;
  }

  if (action === "children") {
    const opened = layers.map((layer) => ({
      layer,
      children: reachable(layer.id) ? ids(layer.id) : [],
    }));

    if (opened.every(({ children }) => children.length === 0)) return result;

    // A layer without children stays selected beside the children of the others.
    for (const { layer, children } of opened)
      for (const item of children.length > 0 ? children : [layer]) result.add(item.id);

    return result;
  }

  if (action === "all" || action === "others") {
    if (layers.length === 0 && action === "others") return result;
    const parent = commonParent(scene, layers);

    if (reachable(parent))
      for (const item of ids(parent))
        if (action === "all" || !selection.has(item.id)) result.add(item.id);

    return result;
  }

  if (layers.length === 0) {
    const edge = ids(null).at(action === "next" ? 0 : -1);

    return edge === undefined ? result : new Set([edge.id]);
  }

  const holders = new Set(
    layers.flatMap((layer) => ancestry(scene, layer.parent).map((parent) => parent.id)),
  );

  for (const parent of new Set(layers.map((layer) => layer.parent))) {
    if (!reachable(parent)) continue;
    const next = siblingOf(ids(parent), selection, holders, action === "next" ? 1 : -1);

    if (next !== undefined) result.add(next.id);
  }

  return result;
}

/** Only editable frame roots have an overflow control. Scrolling also clips children. */
export function clippingEdits(members: readonly Layer[]) {
  const edits = new Map<LayerId, Patch>();

  for (const layer of members) {
    if (layer.kind === "Frame" && layer.group !== true)
      edits.set(layer.id, { overflow: layer.overflow === "visible" ? "hidden" : "visible" });
  }

  return edits;
}

/** A mixed selection locks or hides together. A fully protected selection toggles back. */
export function protectionEdits(
  nodes: readonly Layer[],
  selected: ReadonlySet<LayerId>,
  field: "locked" | "hidden",
  unlockAll: boolean,
) {
  const targets = unlockAll ? nodes : nodes.filter((layer) => selected.has(layer.id));
  const value = !unlockAll && targets.some((layer) => !layer[field]);
  const edits = new Map<LayerId, Patch>();

  for (const layer of targets) {
    if (layer[field] !== value) edits.set(layer.id, { [field]: value });
  }

  return edits;
}

/**
 * A drag selects the top-level layers it touches. A top-level frame with content is selected only
 * when the drag covers it. Otherwise the drag selects the frame's children, each as a unit. A deep
 * drag selects every layer it touches, except the frames around them.
 */
export function marqueeSelection(
  scene: Scene,
  start: Point,
  end: Point,
  deep: boolean,
  base: ReadonlySet<LayerId>,
) {
  const selected = new Set(base);
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  const right = Math.max(start.x, end.x);
  const bottom = Math.max(start.y, end.y);

  const covers = (layer: Layer) => {
    const box = enclosingBox([layer]);

    return (
      box.x >= left && box.y >= top && box.x + box.width <= right && box.y + box.height <= bottom
    );
  };

  for (const id of marqueeHits(scene, start, end)) {
    if (deep && hasContent(scene, id)) continue;
    const path = ancestry(scene, id);
    const root = path.at(-1);

    if (root === undefined) continue;

    const inside =
      root.kind === "Frame" && root.group !== true && hasContent(scene, root.id) && !covers(root);

    const unit = deep ? path[0] : inside ? path.at(-2) : root;

    if (unit !== undefined && pointerTarget(scene, unit.id, selected, "deep") !== undefined)
      selected.add(unit.id);
  }

  return new Set(editableRoots([...scene.byId.values()], selected).map((layer) => layer.id));
}
