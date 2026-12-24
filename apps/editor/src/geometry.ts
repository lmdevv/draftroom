import {
  descendants,
  type Layer,
  type Sheet,
  type Point,
  type Camera,
  type LayerId,
} from "@draftroom/core";

export function indexScene(doc: Sheet) {
  const children = new Map<LayerId | null, Layer[]>();
  const byId = new Map<LayerId, Layer>();

  for (const layer of doc.layers) {
    byId.set(layer.id, layer);
    const siblings = children.get(layer.parent);

    if (siblings === undefined) children.set(layer.parent, [layer]);
    else siblings.push(layer);
  }

  return { children, byId };
}

export type Scene = ReturnType<typeof indexScene>;

export function insideParent(scene: Scene, parent: LayerId | null, world: Point) {
  const ancestors: Layer[] = [];
  let node = parent === null ? undefined : scene.byId.get(parent);

  while (node !== undefined) {
    ancestors.push(node);
    node = node.parent === null ? undefined : scene.byId.get(node.parent);
  }

  let { x, y } = world;

  for (const group of ancestors.toReversed()) {
    const radians = (-group.rotation * Math.PI) / 180;
    const dx = x - group.x - group.width / 2;
    const dy = y - group.y - group.height / 2;
    x = dx * Math.cos(radians) - dy * Math.sin(radians) + group.width / 2;
    y = dx * Math.sin(radians) + dy * Math.cos(radians) + group.height / 2;
  }

  return { x, y };
}

export function fit(doc: Sheet, width: number, height: number): Camera {
  const roots = doc.layers.filter((item) => item.parent === null && !item.hidden);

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
