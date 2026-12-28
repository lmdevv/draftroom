import {
  LayerId,
  indexBranches,
  isInstanceContentSlot,
  toWorld,
  type Camera,
  type ComponentId,
  type DesignFile,
  type Layer,
  type PageId,
  type Point,
} from "@draftroom/core";
import { drawnBefore, drawnFlow, drawnPlace } from "./flow-insertion.ts";
import { ancestry, axis, insideParent, paddingBox, type Scene } from "./geometry.ts";
import { worldPose } from "./hierarchy.ts";
import { pixelSnapping } from "./pixel-snapping.ts";

/** One main component in the file, with its page and layer branch for previews. */
export type ComponentEntry = {
  readonly main: Layer;
  readonly pageId: PageId;
  readonly branch: readonly Layer[];
  /** The whole top-level branch around a main that takes its size from its parent. */
  readonly surroundings: readonly Layer[] | undefined;
};

/** Live insertion marker when dragging a component row into a row or column stack. */
type StackDropInsertion = {
  readonly parent: LayerId;
  readonly direction: "row" | "column";
  readonly before: LayerId | null;
};

/** Resolved canvas destination for dropping a component instance. */
export type ComponentDropTarget = {
  readonly parent: LayerId | null;
  readonly x: number;
  readonly y: number;
  readonly before: LayerId | null;
  readonly insertion: StackDropInsertion | undefined;
};

function fillsParent(layer: Layer): boolean {
  return (
    layer.parent !== null &&
    (layer.widthSizing?.mode === "fill" || layer.heightSizing?.mode === "fill")
  );
}

function rootOf(layers: readonly Layer[], start: Layer): Layer {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  let root = start;

  while (root.parent !== null) {
    const parent = byId.get(root.parent);

    if (parent === undefined) break;
    root = parent;
  }

  return root;
}

/** Collect every main component across all pages in document order. */
export function listComponents(design: DesignFile): readonly ComponentEntry[] {
  const branchOf = indexBranches(design);
  const entries: ComponentEntry[] = [];

  for (const page of design.pages) {
    for (const layer of page.layers) {
      if (layer.componentId === undefined) continue;
      entries.push({
        main: layer,
        pageId: page.id,
        branch: branchOf(layer.id) ?? [layer],
        surroundings: fillsParent(layer) ? branchOf(rootOf(page.layers, layer).id) : undefined,
      });
    }
  }

  return entries;
}

/** The component that `source` belongs to, and every component drawn somewhere inside it. */
export function componentsWithin(design: DesignFile, source: Layer): ReadonlySet<ComponentId> {
  const uses = new Map<ComponentId, ComponentId[]>();

  for (const page of design.pages) {
    const owners = new Map<LayerId, ComponentId>();

    for (const layer of page.layers) {
      const outer = layer.parent === null ? undefined : owners.get(layer.parent);
      const own = layer.componentId ?? layer.variantOf;
      const used = own ?? layer.instanceOf;

      if (outer !== undefined && used !== undefined)
        uses.set(outer, [...(uses.get(outer) ?? []), used]);

      const owner = own ?? outer;

      if (owner !== undefined) owners.set(layer.id, owner);
    }
  }

  const start = source.componentId ?? source.variantOf;
  const found = new Set(start === undefined ? [] : [start]);

  // A set also visits the values that are added to it on the way.
  for (const id of found) for (const used of uses.get(id) ?? []) found.add(used);

  return found;
}

/**
 * Whether a frame on the active page can receive an instance.
 *
 * @param within - Components that the instance draws. None of them can contain the instance.
 */
export function canDropComponentIn(
  scene: Scene,
  within: ReadonlySet<ComponentId>,
  container: Layer,
): boolean {
  if (container.kind !== "Frame" || container.group === true) return false;

  if (
    container.instanceOf !== undefined ||
    (container.sourceNodeId !== undefined && !isInstanceContentSlot(container))
  )
    return false;

  for (const frame of ancestry(scene, container.id)) {
    if (frame.hidden || frame.locked) return false;

    const component = frame.componentId ?? frame.variantOf ?? frame.instanceOf;

    if (component !== undefined && within.has(component)) return false;
  }

  return true;
}

/** Compute where a dropped instance lands inside `parent` (or on the root canvas when `null`). */
export function planComponentDrop(
  scene: Scene,
  source: Layer,
  parent: Layer | null,
  world: Point,
  snap: (point: Point) => Point,
): ComponentDropTarget {
  if (parent === null) {
    const at = snap({ x: world.x - source.width / 2, y: world.y - source.height / 2 });

    return { parent: null, x: at.x, y: at.y, before: null, insertion: undefined };
  }

  const direction = axis(parent);

  if (direction !== undefined) {
    const local = insideParent(scene, parent.id, world);

    const children = (scene.children.get(parent.id) ?? []).map(
      (item) => scene.byId.get(item.id) ?? item,
    );

    const before = drawnBefore(children, direction, local, parent);

    return {
      parent: parent.id,
      x: 0,
      y: 0,
      before,
      insertion: { parent: parent.id, direction, before },
    };
  }

  if (parent.layout?.direction === "grid") {
    return { parent: parent.id, x: 0, y: 0, before: null, insertion: undefined };
  }

  const local = insideParent(scene, parent.id, world);
  const at = snap({ x: local.x - source.width / 2, y: local.y - source.height / 2 });

  return { parent: parent.id, x: at.x, y: at.y, before: null, insertion: undefined };
}

/**
 * Where an instance goes without a pointer: at the end of the selected frame, or in the middle of a
 * frame without a layout. Another selected layer stands for the closest frame around it.
 */
export function planInsideSelection(
  scene: Scene,
  source: Layer,
  within: ReadonlySet<ComponentId>,
  selected: LayerId,
): ComponentDropTarget | undefined {
  const frame = ancestry(scene, selected).find((layer) => canDropComponentIn(scene, within, layer));

  if (frame === undefined) return undefined;
  const inside = paddingBox(frame);
  const free = axis(frame) === undefined && frame.layout?.direction !== "grid";

  return {
    parent: frame.id,
    x: free ? Math.round((inside.width - source.width) / 2) : 0,
    y: free ? Math.round((inside.height - source.height) / 2) : 0,
    before: null,
    insertion: undefined,
  };
}

/** A horizontal part of the canvas, measured from the left edge of the canvas. */
type VisibleCanvas = {
  readonly left: number;
  readonly width: number;
  readonly height: number;
};

/** The part of the canvas that a panel over its left side leaves free. */
export function visibleCanvas(
  canvas: Pick<DOMRect, "left" | "right" | "width" | "height">,
  panel: Pick<DOMRect, "left" | "right"> | undefined,
): VisibleCanvas {
  const covered =
    panel === undefined || panel.left >= canvas.right ? 0 : Math.max(0, panel.right - canvas.left);

  return covered >= canvas.width
    ? { left: 0, width: canvas.width, height: canvas.height }
    : { left: covered, width: canvas.width - covered, height: canvas.height };
}

/** Top-left world coordinate that centers `source` in the visible canvas viewport. */
export function centeredPlacement(
  viewport: VisibleCanvas | null,
  camera: Camera,
  source: Layer,
  fallbackX: number,
): Point {
  if (viewport === null || viewport.width <= 0 || viewport.height <= 0) {
    return { x: fallbackX, y: source.y };
  }

  const middle = toWorld(camera, {
    x: viewport.left + viewport.width / 2,
    y: viewport.height / 2,
  });

  return {
    x: Math.round(middle.x - source.width / 2),
    y: Math.round(middle.y - source.height / 2),
  };
}

/**
 * Find the innermost valid frame under `client` inside `stage`, `null` for empty canvas,
 * or `undefined` when the pointer lies outside the canvas.
 */
function findDropFrame(
  stage: HTMLElement,
  scene: Scene,
  within: ReadonlySet<ComponentId>,
  client: Point,
): Layer | null | undefined {
  const rect = stage.getBoundingClientRect();

  if (
    client.x < rect.left ||
    client.x > rect.right ||
    client.y < rect.top ||
    client.y > rect.bottom
  )
    return undefined;

  const elements = document.elementsFromPoint(client.x, client.y);

  // In small windows a panel lies over the canvas. The tools on the canvas belong to it.
  const [top] = elements;

  if (top === undefined || !(stage.closest("main") ?? stage).contains(top)) return undefined;

  for (const element of elements) {
    if (element === stage) return null;

    if (!stage.contains(element)) continue;
    const frame = element.closest<HTMLElement>(".frame");

    if (frame?.dataset.id === undefined) continue;
    const candidate = scene.byId.get(LayerId.make(frame.dataset.id));

    if (candidate !== undefined && canDropComponentIn(scene, within, candidate)) return candidate;
  }

  return null;
}

/** Resolve a pointer drop over `stage` into a concrete component placement command target. */
export function resolveComponentDrop(
  stage: HTMLElement,
  scene: Scene,
  camera: Camera,
  source: Layer,
  within: ReadonlySet<ComponentId>,
  client: Point,
  snapPixels: boolean,
): ComponentDropTarget | null {
  const parent = findDropFrame(stage, scene, within, client);

  if (parent === undefined) return null;
  const rect = stage.getBoundingClientRect();
  const world = toWorld(camera, { x: client.x - rect.left, y: client.y - rect.top });

  return planComponentDrop(scene, source, parent, world, pixelSnapping(snapPixels).point);
}

/** World-space rectangle for the stack insertion bar while dragging a component row. */
export function stackDropLine(
  scene: Scene,
  insertion: StackDropInsertion,
  zoom: number,
):
  | {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly rotation: number;
    }
  | undefined {
  const frame = scene.byId.get(insertion.parent);

  if (frame === undefined) return undefined;

  const siblings = scene.children.get(insertion.parent) ?? [];
  const children = drawnFlow(siblings).map((child) => scene.byId.get(child.id) ?? child);
  const place = drawnPlace(siblings, insertion.before);
  const before = place?.side === "before" ? place.id : null;

  const thickness = 3 / zoom;
  const padTop = frame.layout?.padding ?? 8;
  const padLeft = frame.layout?.paddingSides?.left ?? padTop;
  const padRight = frame.layout?.paddingSides?.right ?? padTop;
  const padBottom = frame.layout?.paddingSides?.bottom ?? padTop;

  let localX: number;
  let localY: number;
  let width: number;
  let height: number;

  if (insertion.direction === "row") {
    width = thickness;

    if (children.length === 0) {
      localX = padLeft;
      localY = padTop;
      height = Math.max(16, frame.height - padTop - padBottom);
    } else if (before !== null) {
      const index = children.findIndex((child) => child.id === before);
      const next = index >= 0 ? children[index] : undefined;
      const prev = index > 0 ? children[index - 1] : undefined;

      if (next === undefined) return undefined;
      localX =
        prev !== undefined && prev.x + prev.width <= next.x + 1
          ? (prev.x + prev.width + next.x) / 2 - thickness / 2
          : next.x - thickness - 2 / zoom;
      localY = next.y;
      height = Math.max(12, next.height);
    } else {
      const last = children.at(-1);

      if (last === undefined) return undefined;
      localX = last.x + last.width + 2 / zoom;
      localY = last.y;
      height = Math.max(12, last.height);
    }
  } else {
    height = thickness;

    if (children.length === 0) {
      localX = padLeft;
      localY = padTop;
      width = Math.max(16, frame.width - padLeft - padRight);
    } else if (before !== null) {
      const index = children.findIndex((child) => child.id === before);
      const next = index >= 0 ? children[index] : undefined;
      const prev = index > 0 ? children[index - 1] : undefined;

      if (next === undefined) return undefined;
      localX = next.x;
      localY =
        prev !== undefined && prev.y + prev.height <= next.y + 1
          ? (prev.y + prev.height + next.y) / 2 - thickness / 2
          : next.y - thickness - 2 / zoom;
      width = Math.max(12, next.width);
    } else {
      const last = children.at(-1);

      if (last === undefined) return undefined;
      localX = last.x;
      localY = last.y + last.height + 2 / zoom;
      width = Math.max(12, last.width);
    }
  }

  const pose = worldPose(scene, insertion.parent, { x: localX, y: localY });

  return { x: pose.x, y: pose.y, width, height, rotation: pose.rotation };
}
