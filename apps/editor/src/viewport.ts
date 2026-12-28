import { Struct } from "effect";
import {
  applyMatrix,
  clampZoom,
  dropShadows,
  layerMatrix,
  totalLayerBlur,
  type Box,
  type Camera,
  type Layer,
  type LayerId,
} from "@draftroom/core";
import { ancestry, type Scene } from "./geometry.ts";
import { enclosingBox, exportBounds, relativePose } from "./hierarchy.ts";

/** Visible world bounds, including nested rotation, measured layout and scroll offsets. */
export function selectionBounds(scene: Scene, ids: ReadonlySet<LayerId>) {
  const boxes = [];

  for (const id of ids) {
    const layer = scene.byId.get(id);

    if (layer === undefined || ancestry(scene, id).some((ancestor) => ancestor.hidden)) continue;
    const pose = relativePose(scene, layer, null, { x: 0, y: 0 });
    boxes.push({ ...pose, width: layer.width, height: layer.height });
  }

  return boxes.length === 0 ? undefined : enclosingBox(boxes);
}

function pageBounds(scene: Scene) {
  const items = [...scene.byId.values()].filter((layer) => layer.parent === null && !layer.hidden);

  return items.length === 0 ? undefined : enclosingBox(items);
}

/** "page" is the opening view and never enlarges artwork. "all" fills the window with it. */
export type FitTarget = "page" | "all" | ReadonlySet<LayerId>;

// Doubling steps as whole percentages, which are also the numbers the zoom menu can show.
const zoomSteps = [0.02, 0.03, 0.06, 0.13, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256];

/** Next step in a direction, so 412% goes to 800% or 400%. */
export function nextZoom(zoom: number, direction: "in" | "out"): number {
  const next =
    direction === "in"
      ? zoomSteps.find((step) => step > zoom * 1.0001)
      : zoomSteps.findLast((step) => step < zoom * 0.9999);

  return next ?? clampZoom(zoom);
}

/** Fit rotated bounds in the measured scene. With nothing to fit, only opening a page moves the camera. */
export function fit(
  scene: Scene,
  width: number,
  height: number,
  target: FitTarget,
): Camera | undefined {
  const whole = target === "page" || target === "all";
  const box = whole ? pageBounds(scene) : selectionBounds(scene, target);

  if (box === undefined)
    return target === "page" ? { x: width / 2, y: height / 2, zoom: 1 } : undefined;

  return fitBox(box, width, height, target === "page" ? 1 : Infinity);
}

/** Center a box at the largest zoom that shows all of it, up to a limit. */
function fitBox(box: Box, width: number, height: number, limit: number): Camera {
  // Paper leaves 48 px at the sides and 50 px above and below.
  const scale = Math.min((width - 96) / box.width, (height - 100) / box.height);
  const zoom = clampZoom(Math.min(limit, scale));

  return {
    x: width / 2 - (box.x + box.width / 2) * zoom,
    y: height / 2 - (box.y + box.height / 2) * zoom,
    zoom,
  };
}

/** Pixels between a revealed box and the edge of the window. */
const revealMargin = 30;

/** How far an interval has to move to lie within the margins. */
function shift(start: number, length: number, room: number): number {
  return Math.max(revealMargin - start, 0) + Math.min(room - revealMargin - (start + length), 0);
}

/** Move the view just enough to show a box. A box that is too large for that is fitted instead. */
export function reveal(camera: Camera, box: Box, width: number, height: number): Camera {
  const { zoom } = camera;
  const wide = box.width * zoom;
  const tall = box.height * zoom;

  if (wide > width - 2 * revealMargin || tall > height - 2 * revealMargin)
    return fitBox(box, width, height, zoom);

  return {
    x: camera.x + shift(camera.x + box.x * zoom, wide, width),
    y: camera.y + shift(camera.y + box.y * zoom, tall, height),
    zoom,
  };
}

/** Project the viewport rectangle with a screen-pixel overscan margin into world coordinates. */
export function visibleWorldBounds(
  camera: Camera,
  width: number,
  height: number,
  marginPx?: number,
): Box | undefined {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(camera.zoom) ||
    width <= 0 ||
    height <= 0 ||
    camera.zoom <= 0
  )
    return undefined;

  const pad = marginPx ?? Math.max(160, Math.min(480, Math.max(width, height) * 0.25));
  const left = (-pad - camera.x) / camera.zoom;
  const top = (-pad - camera.y) / camera.zoom;
  const right = (width + pad - camera.x) / camera.zoom;
  const bottom = (height + pad - camera.y) / camera.zoom;

  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Nothing changes a layer in place, so its bounds hold for as long as the object exists. */
const paintedBounds = new WeakMap<Layer, Box>();

/** Bounds of a layer of the document. A pose made for one question is not worth keeping. */
function knownPaintedBounds(layer: Layer): Box {
  const known = paintedBounds.get(layer) ?? paintedLayerBounds(layer);
  paintedBounds.set(layer, known);

  return known;
}

/** Effects are painted before the layer turns, so their offsets turn with it. */
function paintedLayerBounds(layer: Layer): Box {
  const painted = uprightBounds({ ...Struct.omit(layer, ["flipX", "flipY"]), rotation: 0 });

  if (layer.rotation === 0 && layer.flipX !== true && layer.flipY !== true) return painted;
  const matrix = layerMatrix(layer);
  const center = { x: layer.x + layer.width / 2, y: layer.y + layer.height / 2 };

  const corners = [
    { x: painted.x, y: painted.y },
    { x: painted.x + painted.width, y: painted.y },
    { x: painted.x, y: painted.y + painted.height },
    { x: painted.x + painted.width, y: painted.y + painted.height },
  ].map((corner) => applyMatrix(matrix, { x: corner.x - center.x, y: corner.y - center.y }));

  const left = Math.min(...corners.map(({ x }) => x));
  const top = Math.min(...corners.map(({ y }) => y));

  return {
    x: center.x + left,
    y: center.y + top,
    width: Math.max(...corners.map(({ x }) => x)) - left,
    height: Math.max(...corners.map(({ y }) => y)) - top,
  };
}

function uprightBounds(layer: Layer): Box {
  const base = exportBounds(layer);
  const blurPad = totalLayerBlur(layer.filters) * 3;

  // Filters run in order, so each drop shadow also follows the shadows before it.
  if (layer.shadowType === "drop") {
    let painted = base;

    for (const shadow of dropShadows(layer)) {
      const reach = shadow.blur * 3;

      painted = mergeBounds(painted, {
        x: painted.x + shadow.x - reach,
        y: painted.y + shadow.y - reach,
        width: painted.width + reach * 2,
        height: painted.height + reach * 2,
      });
    }

    return {
      x: painted.x - blurPad,
      y: painted.y - blurPad,
      width: painted.width + blurPad * 2,
      height: painted.height + blurPad * 2,
    };
  }

  let left = base.x - blurPad;
  let top = base.y - blurPad;
  let right = base.x + base.width + blurPad;
  let bottom = base.y + base.height + blurPad;

  for (const shadow of layer.shadows ?? []) {
    if (!shadow.visible || shadow.inset) continue;
    const reach = shadow.blur * 3 + Math.max(0, shadow.spread);
    left = Math.min(left, base.x + shadow.x - reach);
    top = Math.min(top, base.y + shadow.y - reach);
    right = Math.max(right, base.x + base.width + shadow.x + reach);
    bottom = Math.max(bottom, base.y + base.height + shadow.y + reach);
  }

  return { x: left, y: top, width: right - left, height: bottom - top };
}

function mergeBounds(first: Box, second: Box): Box {
  const left = Math.min(first.x, second.x);
  const top = Math.min(first.y, second.y);
  const right = Math.max(first.x + first.width, second.x + second.width);
  const bottom = Math.max(first.y + first.height, second.y + second.height);

  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Conservative world-space paint bounds for one root branch, including borders, shadows,
 * blurs, rotation, and descendants of unclipped frames (`overflow === "visible"`).
 */
export function branchBounds(scene: Scene, root: Layer): Box {
  let bounds = knownPaintedBounds(root);

  if (root.kind !== "Frame" || root.overflow !== "visible") return bounds;

  const stack: Layer[] = [...(scene.children.get(root.id) ?? [])];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || current.hidden) continue;
    const pose = relativePose(scene, current, null, { x: 0, y: 0 });
    bounds = mergeBounds(bounds, paintedLayerBounds({ ...current, ...pose }));

    if (current.kind === "Frame" && current.overflow === "visible") {
      for (const child of scene.children.get(current.id) ?? []) stack.push(child);
    }
  }

  return bounds;
}

function intersects(first: Box, second: Box): boolean {
  return (
    first.x <= second.x + second.width &&
    first.x + first.width >= second.x &&
    first.y <= second.y + second.height &&
    first.y + first.height >= second.y
  );
}

/**
 * Determine which visible root layers intersect the world viewport or must remain mounted.
 *
 * Roots in `pinned` (selected, edited, drag targets, or responsive/scrolling containers) stay
 * mounted regardless of viewport position so measurements and editing gestures remain exact.
 */
export function visibleRootIds(
  scene: Scene,
  viewport: Box,
  pinned: ReadonlySet<LayerId>,
): ReadonlySet<LayerId> {
  const visible = new Set<LayerId>();

  for (const root of scene.children.get(null) ?? []) {
    if (root.hidden) continue;

    if (pinned.has(root.id) || intersects(branchBounds(scene, root), viewport)) {
      visible.add(root.id);
    }
  }

  return visible;
}
