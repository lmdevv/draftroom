import {
  applyMatrix,
  layerMatrix,
  orderedFills,
  type DesignFile,
  type Layer,
  type LayerId,
  type Point,
  type Sheet,
} from "@draftroom/core";
import { ancestry, insideParent, isDrawing, localPoint, type Scene } from "./geometry.ts";
import { enclosingBox } from "./hierarchy.ts";
import { hasStack } from "./stack-style.ts";

/** Smaller differences are rounding, and fitting again would never settle. */
const tolerance = 1e-6;

/** How far beyond its drawing, in screen pixels, a path is dropped before it leaves. */
const leaveDistance = 24;

function contents(sheet: Sheet, drawings: ReadonlySet<LayerId>) {
  const children = new Map<LayerId, Layer[]>();

  for (const layer of sheet.layers) {
    if (layer.parent === null || !drawings.has(layer.parent)) continue;
    const siblings = children.get(layer.parent);

    if (siblings === undefined) children.set(layer.parent, [layer]);
    else siblings.push(layer);
  }

  return children;
}

function same(first: readonly Layer[], second: readonly Layer[]) {
  return first.length === second.length && first.every((layer, index) => layer === second[index]);
}

function hasOwnSize(layer: Layer) {
  return (
    (layer.widthSizing?.mode ?? "fixed") === "fixed" &&
    (layer.heightSizing?.mode ?? "fixed") === "fixed" &&
    layer.numberBindings === undefined
  );
}

/** The container and its paths, with the container around them. No path moves on the canvas. */
function fitted(drawing: Layer, paths: readonly Layer[]): readonly Layer[] | undefined {
  if (
    !hasOwnSize(drawing) ||
    !paths.every((path) => path.path !== undefined && path.pins == null && hasOwnSize(path))
  )
    return undefined;
  const box = enclosingBox(paths);

  if (
    Math.abs(box.x) < tolerance &&
    Math.abs(box.y) < tolerance &&
    Math.abs(box.width - drawing.width) < tolerance &&
    Math.abs(box.height - drawing.height) < tolerance
  )
    return undefined;

  const shift = applyMatrix(layerMatrix(drawing), {
    x: box.x + (box.width - drawing.width) / 2,
    y: box.y + (box.height - drawing.height) / 2,
  });

  return [
    {
      ...drawing,
      x: drawing.x + (drawing.width - box.width) / 2 + shift.x,
      y: drawing.y + (drawing.height - box.height) / 2 + shift.y,
      width: box.width,
      height: box.height,
    },
    ...paths.map((path) => ({ ...path, x: path.x - box.x, y: path.y - box.y })),
  ];
}

/**
 * Drawings follow what an edit did to their paths. One that the edit changed fits its paths again,
 * and one that lost its last path goes away with it.
 */
export function tidyDrawings(before: Sheet, after: Sheet): Sheet {
  if (before.layers === after.layers) return after;
  const byId = new Map(after.layers.map((layer) => [layer.id, layer]));

  const drawings = after.layers.filter(
    (layer) => isDrawing(layer, byId) && layer.sourceNodeId === undefined,
  );

  if (drawings.length === 0) return after;
  const ids = new Set(drawings.map((drawing) => drawing.id));
  const old = contents(before, ids);
  const now = contents(after, ids);
  const emptied = new Set<LayerId>();
  const changes = new Map<LayerId, Layer>();

  for (const drawing of drawings) {
    const paths = now.get(drawing.id) ?? [];
    const previous = old.get(drawing.id);

    if (previous === undefined || same(previous, paths)) continue;

    if (paths.length === 0) emptied.add(drawing.id);
    else for (const layer of fitted(drawing, paths) ?? []) changes.set(layer.id, layer);
  }

  if (emptied.size === 0 && changes.size === 0) return after;

  return {
    ...after,
    layers: after.layers.flatMap((layer) =>
      emptied.has(layer.id) ? [] : [changes.get(layer.id) ?? layer],
    ),
  };
}

/** {@link tidyDrawings} for every page that an edit of the whole file changed. */
export function tidyFileDrawings(before: DesignFile, after: DesignFile): DesignFile {
  const old = new Map(before.pages.map((page) => [page.id, page.layers]));
  const [first, ...rest] = after.pages;

  const tidy = (page: typeof first) => {
    const layers = old.get(page.id);

    if (layers === undefined || layers === page.layers) return page;
    const sheet = { version: 1, name: after.name, layers: page.layers } as const;
    const next = tidyDrawings({ ...sheet, layers }, sheet).layers;

    return next === page.layers ? page : { ...page, layers: next };
  };

  const pages = [tidy(first), ...rest.map(tidy)] as const;

  return pages.every((page, index) => page === after.pages[index]) ? after : { ...after, pages };
}

/** Whether a dragged path is still close enough to its drawing to stay in it. */
export function staysInDrawing(scene: Scene, path: LayerId, world: Point, zoom: number): boolean {
  const parent = scene.byId.get(path)?.parent ?? null;
  const drawing = parent === null ? undefined : scene.byId.get(parent);

  if (drawing === undefined || !isDrawing(drawing, scene.byId)) return false;
  const at = insideParent(scene, drawing.id, world);

  const beyond = Math.max(-at.x, at.x - drawing.width, -at.y, at.y - drawing.height);

  return beyond * zoom <= leaveDistance;
}

/** The nearest frame that takes other layers. A drawing holds only its own paths. */
export function outsideDrawing(scene: Scene, id: LayerId | null): LayerId | null {
  return ancestry(scene, id).find((frame) => !isDrawing(frame, scene.byId))?.id ?? null;
}

/** The path that Enter opens for a selected drawing. With several, the person chooses one first. */
export function onlyPath(scene: Scene, drawing: Layer): Layer | undefined {
  if (!isDrawing(drawing, scene.byId)) return undefined;
  const [path, second] = (scene.children.get(drawing.id) ?? []).filter((child) => !child.hidden);

  return second === undefined && path?.path !== undefined ? path : undefined;
}

/** Whether the pen may add a path to a group: a drawing, or an SVG that holds nothing but paths. */
function takesPaths(scene: Scene, layer: Layer) {
  if (layer.kind !== "Frame" || layer.group !== true || layer.sourceNodeId !== undefined)
    return false;
  const children = scene.children.get(layer.id) ?? [];

  return (
    isDrawing(layer, scene.byId) ||
    layer.name === "SVG" ||
    scene.svgGroups.has(layer.id) ||
    (children.length > 0 && children.every((child) => child.path !== undefined))
  );
}

function paints(layer: Layer, svgGroups: ReadonlySet<LayerId>) {
  if (layer.opacity === 0) return false;

  if (layer.kind === "Text") return true;

  if (layer.group === true) {
    return (
      svgGroups.has(layer.id) &&
      orderedFills(layer).some((row) => row.fillEnabled && row.fillOpacity !== 0)
    );
  }

  return hasStack(layer) || (layer.fillEnabled !== false && layer.fillOpacity !== 0);
}

/**
 * The SVG container that the person sees at a point, or undefined when something covers it. The
 * browser cannot tell, because an empty part of a container and a locked layer let the pointer through.
 *
 * @param hit - The layer that the pointer hit. Only the browser knows the exact shape of a path.
 */
export function visibleContainerAt(
  scene: Scene,
  world: Point,
  hit: LayerId | undefined,
): LayerId | undefined {
  /** What is on top at the point among the children: a container, something that covers, or nothing. */
  function top(parent: LayerId | null, locked: boolean): LayerId | "covered" | undefined {
    const at = insideParent(scene, parent, world);

    for (const child of (scene.children.get(parent) ?? []).toReversed()) {
      const layer = scene.byId.get(child.id) ?? child;

      if (layer.hidden || layer.opacity === 0) continue;
      const closed = locked || layer.locked;
      const own = localPoint(layer)(at);
      const inside = own.x >= 0 && own.y >= 0 && own.x <= layer.width && own.y <= layer.height;

      if (layer.kind === "Frame" && (inside || layer.overflow === "visible")) {
        const found = top(layer.id, closed);

        if (found !== undefined) return found;
      }

      if (!inside) continue;

      if (!closed && takesPaths(scene, layer)) return layer.id;

      if (
        paints(layer, scene.svgGroups) &&
        (layer.path === undefined || closed || layer.id === hit)
      )
        return "covered";
    }

    return undefined;
  }

  const found = top(null, false);

  return found === "covered" ? undefined : found;
}
