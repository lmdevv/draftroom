import type { Layer, LayerId, Point, Patch } from "@draftroom/core";
import { enclosingBox, relativePose } from "./hierarchy.ts";
import { marqueeHits } from "./marquee.ts";
import { resizeFromCorner } from "./sizing.ts";
import { ancestry, flowAxis, type Scene } from "./geometry.ts";

/** Only the highest selected editable layer in each branch receives a command. */
export function editable(nodes: readonly Layer[], selected: ReadonlySet<LayerId>) {
  const blocked = new Set<LayerId>();
  const result: Layer[] = [];

  for (const layer of nodes) {
    if (layer.hidden || layer.locked || (layer.parent !== null && blocked.has(layer.parent))) {
      blocked.add(layer.id);
      continue;
    }

    if (selected.has(layer.id)) {
      blocked.add(layer.id);
      result.push(layer);
    }
  }

  return result;
}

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

/** Direct selection can inspect group members without detaching them. */
export function pointerTarget(
  scene: Scene,
  id: LayerId,
  selection: ReadonlySet<LayerId>,
  deep: boolean,
) {
  const item = scene.byId.get(id);

  if (item === undefined || item.hidden || item.locked) return undefined;
  const parents = ancestry(scene, item.parent);

  if (parents.some((layer) => layer.hidden || layer.locked)) return undefined;

  if (deep || selection.has(id)) return item;

  return parents.findLast((layer) => layer.group === true) ?? item;
}

type Navigation = "parent" | "children" | "all" | "others" | "next" | "previous";

/** Hierarchy navigation stays within the selected branches and skips protected subtrees. */
export function navigate(scene: Scene, selection: ReadonlySet<LayerId>, action: Navigation) {
  const scope = new Set<LayerId | null>();
  const result = new Set<LayerId>();

  if (selection.size === 0 && action === "all") scope.add(null);

  for (const id of selection) {
    const layer = scene.byId.get(id);

    if (layer === undefined) continue;

    if (action === "parent") {
      if (layer.parent !== null) result.add(layer.parent);
    } else scope.add(action === "children" ? id : layer.parent);
  }

  for (const parent of scope) {
    if (ancestry(scene, parent).some((layer) => layer.locked || layer.hidden)) continue;

    const siblings = (scene.children.get(parent) ?? []).filter(
      (layer) => !layer.locked && !layer.hidden,
    );

    if (action === "next" || action === "previous") {
      const current = siblings.findIndex((item) => selection.has(item.id));

      if (current < 0) continue;
      const step = action === "next" ? 1 : -1;
      const next = siblings[(current + step + siblings.length) % siblings.length];

      if (next !== undefined) result.add(next.id);
    } else {
      for (const sibling of siblings) {
        if (action !== "others" || !selection.has(sibling.id)) result.add(sibling.id);
      }
    }
  }

  return result;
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

/** Frames enclosing content require full containment. Deep drags target the contents. */
export function marqueeSelection(
  scene: Scene,
  start: Point,
  end: Point,
  deep: boolean,
  base: ReadonlySet<LayerId>,
) {
  const hits = marqueeHits(scene, start, end);
  const selected = new Set(base);

  const left = Math.min(start.x, end.x),
    top = Math.min(start.y, end.y);

  const right = Math.max(start.x, end.x),
    bottom = Math.max(start.y, end.y);

  for (const id of hits) {
    const item = scene.byId.get(id);

    if (item === undefined) continue;

    if (scene.children.has(id) && (deep || item.group !== true)) {
      if (deep) continue;
      const pose = relativePose(scene, item, null, { x: 0, y: 0 });
      const box = enclosingBox([{ ...pose, width: item.width, height: item.height }]);

      if (box.x < left || box.y < top || box.x + box.width > right || box.y + box.height > bottom)
        continue;
    }

    const target = pointerTarget(scene, id, selected, deep);

    if (target !== undefined) selected.add(target.id);
  }

  return new Set(editable([...scene.byId.values()], selected).map((layer) => layer.id));
}
