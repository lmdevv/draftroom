import {
  descendants,
  type Layer,
  type Sheet,
  type Point,
  type Camera,
  LayerId,
} from "@draftroom/core";

/** A gesture snapshot includes browser offsets only when measured at pointer down. */
export type Scene = {
  readonly children: ReadonlyMap<LayerId | null, readonly Layer[]>;
  readonly byId: ReadonlyMap<LayerId, Layer>;
  readonly scroll: ReadonlyMap<LayerId, Point>;
};

/** Returns the flow axis for direct children, or undefined for free positioning. */
export function axis(frame: Layer | undefined): "row" | "column" | undefined {
  const direction = frame?.layout?.direction;

  return direction === "free" ? undefined : direction;
}

/** Pinned children use parent coordinates even in a flow container. */
export function flowAxis(parent: Layer | undefined, child: Layer): "row" | "column" | undefined {
  return child.pins == null ? axis(parent) : undefined;
}

/** The content origin starts inside the border and moves opposite to scrolling. */
export function contentOffset(scene: Scene, layer: Layer): Point {
  const scroll = scene.scroll.get(layer.id);
  const inset = layer.border?.width ?? 0;

  return { x: (scroll?.x ?? 0) - inset, y: (scroll?.y ?? 0) - inset };
}

/** Optional geometry comes from the rendered parent before a gesture changes its tree. */
export function indexScene(doc: Sheet, stage?: HTMLElement): Scene {
  const children = new Map<LayerId | null, Layer[]>();
  const byId = new Map<LayerId, Layer>();

  for (const layer of doc.layers) {
    byId.set(layer.id, layer);
    const siblings = children.get(layer.parent);

    if (siblings === undefined) children.set(layer.parent, [layer]);
    else siblings.push(layer);
  }

  const scroll = new Map<LayerId, Point>();

  const scene = { children, byId, scroll };

  if (stage !== undefined) {
    const camera = stage.querySelector(".camera");
    const zoom = camera === null ? 1 : new DOMMatrixReadOnly(getComputedStyle(camera).transform).a;

    for (const element of stage.querySelectorAll<HTMLElement>("[data-responsive]")) {
      if (element.dataset.id === undefined) continue;
      const layer = byId.get(LayerId.make(element.dataset.id));

      if (layer === undefined) continue;
      const style = getComputedStyle(element);
      const width = Number.parseFloat(style.width);
      const height = Number.parseFloat(style.height);

      if (Number.isFinite(width) && Number.isFinite(height))
        byId.set(layer.id, { ...layer, width, height });
    }

    for (const element of stage.querySelectorAll<HTMLElement>(
      ".contents[data-layout],.contents[data-overflow=scroll]",
    )) {
      const container = element.parentElement;

      if (container?.dataset.id === undefined) continue;
      const id = LayerId.make(container.dataset.id);

      if (element.scrollLeft !== 0 || element.scrollTop !== 0)
        scroll.set(id, { x: element.scrollLeft, y: element.scrollTop });

      if (element.dataset.layout === undefined) continue;
      const frame = byId.get(id);

      if (frame === undefined) continue;
      // offsetLeft and offsetTop round half-pixel positions. Project rendered centers instead.
      const offset = contentOffset(scene, frame);
      const bounds = container.getBoundingClientRect();
      const rotation = ancestry(scene, id).reduce((total, node) => total + node.rotation, 0);
      const toLocal = localPoint({ ...frame, x: -frame.width / 2, y: -frame.height / 2, rotation });

      for (const child of element.children) {
        if (!(child instanceof HTMLElement) || child.dataset.id === undefined) continue;
        const layer = byId.get(LayerId.make(child.dataset.id));

        if (layer === undefined || layer.pins != null) continue;
        const rect = child.getBoundingClientRect();

        const center = toLocal({
          x: (rect.left - bounds.left + (rect.width - bounds.width) / 2) / zoom,
          y: (rect.top - bounds.top + (rect.height - bounds.height) / 2) / zoom,
        });

        byId.set(layer.id, {
          ...layer,
          x: center.x + offset.x - layer.width / 2,
          y: center.y + offset.y - layer.height / 2,
        });
      }
    }
  }

  return scene;
}

/** Returns the enclosing frames, starting with the immediate parent. */
export function ancestry(scene: Scene, parent: LayerId | null) {
  const ancestors: Layer[] = [];
  let node = parent === null ? undefined : scene.byId.get(parent);

  while (node !== undefined) {
    ancestors.push(node);
    node = node.parent === null ? undefined : scene.byId.get(node.parent);
  }

  return ancestors;
}

/** Maps points from parent content space into a layer's local box space. */
export function localPoint(layer: Layer): (point: Point) => Point {
  if (layer.rotation === 0) {
    return (point) => ({ x: point.x - layer.x, y: point.y - layer.y });
  }

  const radians = (-layer.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const halfWidth = layer.width / 2;
  const halfHeight = layer.height / 2;
  const centerX = layer.x + halfWidth;
  const centerY = layer.y + halfHeight;

  return (point) => {
    const dx = point.x - centerX;
    const dy = point.y - centerY;

    return {
      x: dx * cos - dy * sin + halfWidth,
      y: dx * sin + dy * cos + halfHeight,
    };
  };
}

/** Applies ancestor rotations and scroll offsets in order from root to target. */
export function insideParent(scene: Scene, parent: LayerId | null, world: Point): Point {
  let point = world;

  for (const group of ancestry(scene, parent).toReversed()) {
    const local = localPoint(group)(point);
    const offset = contentOffset(scene, group);
    point = { x: local.x + offset.x, y: local.y + offset.y };
  }

  return point;
}

export function fit(scene: Scene, width: number, height: number): Camera {
  const roots = [...scene.byId.values()].filter((item) => item.parent === null && !item.hidden);

  if (roots.length === 0) return { x: width / 2, y: height / 2, zoom: 1 };
  const left = Math.min(...roots.map((item) => item.x));
  const right = Math.max(...roots.map((item) => item.x + item.width));
  const top = Math.min(...roots.map((item) => item.y));
  const bottom = Math.max(...roots.map((item) => item.y + item.height));

  const zoom = Math.max(
    0.05,
    Math.min(1, (width - 110) / (right - left), (height - 145) / (bottom - top)),
  );

  return {
    x: (width - (left + right) * zoom) / 2,
    y: (height - (bottom + top) * zoom) / 2 - 18,
    zoom,
  };
}

export function copies(doc: Sheet, selection: ReadonlySet<LayerId>, newId: () => LayerId) {
  const included = descendants(doc, selection);
  const next = new Map<LayerId, LayerId>();
  const layers: Layer[] = [];
  const roots: LayerId[] = [];

  for (const layer of doc.layers) {
    if (!included.has(layer.id)) continue;
    const id = newId();
    next.set(layer.id, id);
    const container = layer.parent === null ? undefined : next.get(layer.parent);

    if (container === undefined) roots.push(id);
    const offset = container === undefined ? 20 : 0;
    layers.push({
      ...layer,
      id,
      parent: container ?? layer.parent,
      x: layer.x + offset,
      y: layer.y + offset,
    });
  }

  return { roots, layers };
}
