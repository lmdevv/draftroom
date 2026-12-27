import { Equal, Struct } from "effect";
import {
  copyLayers,
  descendants,
  movedLayer,
  sidesFromPlace,
  type Box,
  type Layer,
  type LayerId,
  type PasteMode,
  type Point,
  type Sheet,
} from "@draftroom/core";
import { axis, contentOffset, flowAxis, type Scene } from "./geometry.ts";
import { freezeFill } from "./sizing.ts";
import { enclosingBox, relativePose } from "./hierarchy.ts";

/** Detach only the editable roots. Descendants retain their saved layout, pins and protection. */
export function detachBranches(
  sheet: Sheet,
  scene: Scene,
  roots: readonly Layer[],
): readonly Layer[] {
  const ids = new Set(roots.map((root) => root.id));
  const included = descendants(sheet, ids);
  const siblings = roots.every((root) => root.parent === roots[0]?.parent);

  const layers: Layer[] = [];

  for (const item of sheet.layers) {
    if (!included.has(item.id)) continue;

    if (!ids.has(item.id)) {
      layers.push(item);
      continue;
    }

    const layer = scene.byId.get(item.id) ?? item;
    const pose = siblings ? {} : relativePose(scene, layer, null, { x: 0, y: 0 });
    // A copy has no component around it, so its frame is no slot.
    const { contentSlot: _slot, contentSlotCleared: _cleared, ...frame } = layer;
    layers.push({ ...frame, ...pose, parent: null });
  }

  return layers;
}

/**
 * A copied root with the placement styles that make sense in its new place. The clipboard can come
 * from another file, which no longer says how the layer lay there. A row is the best guess then.
 */
function arriving(
  scene: Scene,
  root: Layer,
  placed: Pick<Layer, "parent" | "pins"> & Layer,
): Layer {
  const original = scene.byId.get(root.id);
  const container = original?.parent == null ? undefined : scene.byId.get(original.parent);
  const parent = placed.parent === null ? undefined : scene.byId.get(placed.parent);

  const move = {
    from: original === undefined ? "row" : flowAxis(container, original),
    to: flowAxis(parent, placed),
    fromGrid: container?.layout?.direction === "grid",
    sameParent: original !== undefined && original.parent === placed.parent,
  } as const;

  const moved = movedLayer(root, move, root);

  // The clipboard has the size on screen. Beside the original the same styles work it out again, so
  // the copy starts from the same saved size.
  const saved = scene.children.get(original?.parent ?? null)?.find((layer) => layer.id === root.id);

  return moved === root && saved !== undefined && Equal.equals(saved.otherStyles, root.otherStyles)
    ? { ...root, ...Struct.pick(saved, [...sidesFromPlace(root, move)]) }
    : moved;
}

/** Paper leaves this much room between a frame and its copy on the page. */
const frameGap = 20;

type Placement = {
  readonly parent: LayerId | null;
  /** The sibling the copy goes behind, or null to put it in front. */
  readonly before: LayerId | null;
  /** How far the clipboard's envelope moves from where it was copied. */
  readonly delta: Point;
};

function meets(a: Box, b: Box) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** The place itself when it is free, or the next one to its right past every top-level layer. */
export function freePlace(scene: Scene, place: Box): Point {
  const taken = (scene.children.get(null) ?? [])
    // The page can show a fitted frame at another size than the saved one.
    .flatMap((layer) => (layer.hidden ? [] : [enclosingBox([scene.byId.get(layer.id) ?? layer])]))
    .toSorted((a, b) => a.x - b.x);

  let { x } = place;

  for (const box of taken)
    if (meets(box, { ...place, x })) x = Math.max(x, box.x + box.width + frameGap);

  return { x, y: place.y };
}

/** A selected frame holds the copy. Any other selected layer gets it as its next sibling. */
function destination(scene: Scene, selection: readonly Layer[], sources: readonly Layer[]) {
  const target = selection.at(-1);

  if (target === undefined) return { parent: null, before: null };

  if (
    selection.length === 1 &&
    target.kind === "Frame" &&
    target.group !== true &&
    !sources.some((source) => source.id === target.id)
  )
    return { parent: target.id, before: null };

  const siblings = scene.children.get(target.parent) ?? [];
  const next = siblings[siblings.findIndex((layer) => layer.id === target.id) + 1];

  return { parent: target.parent, before: next?.id ?? null };
}

/** A copied artboard lands beside the original when the selected artboard has the same size. */
function framePlacement(
  scene: Scene,
  selection: readonly Layer[],
  roots: readonly Layer[],
): Placement | undefined {
  const [root, ...others] = roots;
  const [target, ...rest] = selection.map((layer) => scene.byId.get(layer.id) ?? layer);
  const source = root === undefined ? undefined : scene.byId.get(root.id);

  if (root === undefined || others.length > 0 || target === undefined || rest.length > 0)
    return undefined;

  const matches = [root, source, target].every(
    (layer) =>
      layer?.kind === "Frame" &&
      layer.group !== true &&
      layer.parent === null &&
      layer.width === target.width &&
      layer.height === target.height,
  );

  if (source === undefined || !matches) return undefined;
  const { x, y } = freePlace(scene, { ...source, x: source.x + source.width + frameGap });
  const { before } = destination(scene, selection, [target]);

  return { parent: null, before, delta: { x: x - root.x, y: y - root.y } };
}

function placement(
  scene: Scene,
  selection: readonly Layer[],
  roots: readonly Layer[],
  view: Box,
): Placement {
  const beside = framePlacement(scene, selection, roots);

  if (beside !== undefined) return beside;

  const sources = roots.flatMap((root) => scene.byId.get(root.id) ?? []);
  const { parent, before } = destination(scene, selection, sources);
  const bounds = enclosingBox(roots);

  const visible = () =>
    meets(
      view,
      enclosingBox(
        sources.map((layer) => ({
          ...layer,
          ...relativePose(scene, layer, null, { x: 0, y: 0 }),
        })),
      ),
    );

  let area = view;

  if (sources.length === roots.length && sources.every((layer) => layer.parent === parent)) {
    if (visible()) area = enclosingBox(sources);
  }

  const frame = parent === null ? undefined : scene.byId.get(parent);

  if (area === view && frame !== undefined) {
    const { x, y } = contentOffset(scene, frame);
    area = { x, y, width: frame.width, height: frame.height };
  }

  return {
    parent,
    before,
    delta: {
      x: area.x + (area.width - bounds.width) / 2 - bounds.x,
      y: area.y + (area.height - bounds.height) / 2 - bounds.y,
    },
  };
}

/**
 * Move the clipboard's entire envelope as one unit, then remap all internal links. A copy that stays
 * beside its original covers it exactly. Anywhere else it goes to the middle of the frame or view.
 */
export function placeBranches(
  layers: readonly Layer[],
  scene: Scene,
  selection: readonly Layer[],
  view: Box,
  fresh: () => LayerId,
) {
  const roots = layers.filter((layer) => layer.parent === null);
  const { parent, before, delta } = placement(scene, selection, roots, view);
  const pinsOf = (root: Layer) => (parent === null ? null : (root.pins ?? null));

  const settled = layers.map((layer) =>
    layer.parent === null
      ? arriving(scene, layer, { ...layer, parent, pins: pinsOf(layer) })
      : layer,
  );

  // The new parent resolves fill and percentages against another box, except beside a sibling.
  const beside = selection.at(-1)?.parent === parent;

  const copied = copyLayers(settled, fresh, (root) => ({
    ...((parent === null || !beside) && freezeFill(root)),
    x: root.x + delta.x,
    y: root.y + delta.y,
    parent,
    pins: pinsOf(root),
  }));

  return { ...copied, before };
}

export const styleCommands = [
  { action: "copyStyles", label: "Copy styles", key: "C" },
  { action: "pasteStyles", label: "Paste styles", key: "V" },
] as const;

export type StyleAction = (typeof styleCommands)[number]["action"];

export type TransferAction = "copy" | "cut" | PasteMode | StyleAction;

export function styleKeys(key: (typeof styleCommands)[number]["key"]) {
  return "Meta+Alt+" + key + " Alt+Shift+" + key;
}

/** Each independent copy starts at its target's top left corner, in the target's coordinates. */
export function targetedCopies(
  source: readonly Layer[],
  scene: Scene,
  mode: PasteMode,
  fresh: () => LayerId,
) {
  const roots = source.filter((layer) => layer.parent === null);
  const left = Math.min(...roots.map((root) => root.x));
  const top = Math.min(...roots.map((root) => root.y));

  return (target: Layer) => {
    const measured = scene.byId.get(target.id) ?? target;
    const parent = target.parent === null ? undefined : scene.byId.get(target.parent);
    const overlayInStack = mode === "overlay" && axis(parent) !== undefined;

    const pins =
      target.pins ??
      (overlayInStack ? ({ horizontal: "start", vertical: "start" } as const) : null);

    const settled = source.map((layer) =>
      layer.parent === null
        ? arriving(scene, layer, { ...layer, parent: target.parent, pins })
        : layer,
    );

    return copyLayers(settled, fresh, (root) => ({
      ...freezeFill(root),
      x: root.x + measured.x - left,
      y: root.y + measured.y - top,
      parent: target.parent,
      pins,
    }));
  };
}
