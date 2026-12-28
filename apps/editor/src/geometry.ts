import { borderInsets } from "./borders.ts";
import {
  applyMatrix,
  copyLayers,
  descendants,
  drawnLayer,
  identityMatrix,
  invertOrthogonal,
  layerMatrix,
  mulMatrix,
  svgGroupIds,
  type Layer,
  type Matrix2D,
  type Sheet,
  type Point,
  LayerId,
} from "@draftroom/core";

/** Artboard captions are siblings of the artwork so that transparent frames keep visible titles. */
export function canvasLayer(element: Element) {
  const caption = element.closest<HTMLElement>("[data-artboard]");
  const id = caption?.dataset.artboard;

  if (id === undefined) return element.closest<HTMLElement>("[data-id]");

  return (
    caption?.closest(".camera")?.querySelector<HTMLElement>('[data-id="' + CSS.escape(id) + '"]') ??
    null
  );
}

/** A gesture snapshot includes browser offsets only when measured at pointer down. */
export type Scene = {
  readonly children: ReadonlyMap<LayerId | null, readonly Layer[]>;
  readonly byId: ReadonlyMap<LayerId, Layer>;
  readonly scroll: ReadonlyMap<LayerId, Point>;
  readonly svgGroups: ReadonlySet<LayerId>;
};

export { axis, flowAxis } from "@draftroom/core";

const drawnScenes = new WeakMap<Scene, Scene>();

/** The scene as the canvas and the exports draw it, without the styles that no group shows. */
export function drawnScene(scene: Scene): Scene {
  const cached = drawnScenes.get(scene);

  if (cached !== undefined) return cached;
  const changed = new Map<LayerId, Layer>();
  const parents = new Set<LayerId | null>();

  for (const [id, layer] of scene.byId) {
    const drawn = drawnLayer(layer, scene.svgGroups);

    if (drawn === layer) continue;
    changed.set(id, drawn);
    parents.add(layer.parent);
  }

  if (changed.size === 0) {
    drawnScenes.set(scene, scene);

    return scene;
  }

  const children = new Map(scene.children);

  for (const parent of parents) {
    const siblings = scene.children.get(parent) ?? [];
    children.set(
      parent,
      siblings.map((sibling) => drawnLayer(sibling, scene.svgGroups)),
    );
  }

  const drawn: Scene = { ...scene, byId: new Map([...scene.byId, ...changed]), children };
  drawnScenes.set(scene, drawn);
  drawnScenes.set(drawn, drawn);

  return drawn;
}

/**
 * The SVG container that the pen puts around its paths. It fits them and exists only for them, also
 * inside another group. An imported SVG has a view box of its own (`overflow: "hidden"`). Any other
 * group omits `fillEnabled`, or states `drawing: false` while it has a fill.
 */
export function isDrawing(layer: Layer | undefined): boolean {
  return (
    layer?.kind === "Frame" &&
    layer.group === true &&
    layer.fillEnabled !== undefined &&
    layer.drawing !== false &&
    layer.overflow === "visible"
  );
}

/** Layout guides and CSS gradients both span the area inside the visible border. */
export function paddingBox(layer: Layer) {
  const inset = borderInsets(layer.border);

  return {
    width: Math.max(0, layer.width - inset.left - inset.right),
    height: Math.max(0, layer.height - inset.top - inset.bottom),
  };
}

/** The content origin starts inside the border and moves opposite to scrolling. */
export function contentOffset(scene: Scene, layer: Layer): Point {
  const scroll = scene.scroll.get(layer.id);
  const inset = borderInsets(layer.border);

  return { x: (scroll?.x ?? 0) - inset.left, y: (scroll?.y ?? 0) - inset.top };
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

  const scene: Scene = { children, byId, scroll, svgGroups: svgGroupIds(doc.layers) };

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
      const left = Number.parseFloat(style.left);
      const top = Number.parseFloat(style.top);

      if (Number.isFinite(width) && Number.isFinite(height)) {
        const x = layer.pins?.horizontal === "scale" && Number.isFinite(left) ? left : layer.x;
        const y = layer.pins?.vertical === "scale" && Number.isFinite(top) ? top : layer.y;
        byId.set(layer.id, { ...layer, x, y, width, height });
      }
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
      const inverse = invertOrthogonal(worldMatrix(scene, id));

      for (const child of element.children) {
        if (!(child instanceof HTMLElement) || child.dataset.id === undefined) continue;
        const layer = byId.get(LayerId.make(child.dataset.id));

        if (layer === undefined || layer.pins != null) continue;
        const rect = child.getBoundingClientRect();

        const centerOffset = applyMatrix(inverse, {
          x: (rect.left - bounds.left + (rect.width - bounds.width) / 2) / zoom,
          y: (rect.top - bounds.top + (rect.height - bounds.height) / 2) / zoom,
        });

        const center = {
          x: centerOffset.x + frame.width / 2,
          y: centerOffset.y + frame.height / 2,
        };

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

/** Composes the linear 2x2 transform from `parent` content space into world space. */
export function worldMatrix(scene: Scene, parent: LayerId | null): Matrix2D {
  let matrix = identityMatrix;

  for (const frame of ancestry(scene, parent).toReversed()) {
    matrix = mulMatrix(matrix, layerMatrix(frame));
  }

  return matrix;
}

/** Maps points from parent content space into a layer's unflipped rotated box space. */
export function unflippedLocalPoint(layer: Layer): (point: Point) => Point {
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

/** Maps points from parent content space into a layer's local box space (including flips). */
export function localPoint(layer: Layer): (point: Point) => Point {
  const flipX = layer.flipX === true;
  const flipY = layer.flipY === true;

  if (layer.rotation === 0 && !flipX && !flipY) {
    return (point) => ({ x: point.x - layer.x, y: point.y - layer.y });
  }

  const inverse = invertOrthogonal(layerMatrix(layer));
  const halfWidth = layer.width / 2;
  const halfHeight = layer.height / 2;
  const centerX = layer.x + halfWidth;
  const centerY = layer.y + halfHeight;

  return (point) => {
    const local = applyMatrix(inverse, { x: point.x - centerX, y: point.y - centerY });

    return {
      x: local.x + halfWidth,
      y: local.y + halfHeight,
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

/** Previous root poses used to repeat a copy's translation and rotation step. */
export type DuplicateOrigins = ReadonlyMap<LayerId, Pick<Layer, "parent" | "x" | "y" | "rotation">>;

/** Records each copied root's source pose from parallel document-ordered arrays. */
export function duplicateOrigins(
  sources: readonly Layer[],
  roots: readonly LayerId[],
): DuplicateOrigins {
  if (sources.length !== roots.length) return new Map();

  const origins = new Map<LayerId, Pick<Layer, "parent" | "x" | "y" | "rotation">>();

  for (let index = 0; index < roots.length; index++) {
    const source = sources[index];
    const root = roots[index];

    if (source === undefined || root === undefined || origins.has(root)) return new Map();

    origins.set(root, {
      parent: source.parent,
      x: source.x,
      y: source.y,
      rotation: source.rotation,
    });
  }

  return origins;
}

/** Clones selected branches, in place or repeating a matching previous copy step. */
export function copies(
  doc: Sheet,
  selection: ReadonlySet<LayerId>,
  newId: () => LayerId,
  previous?: DuplicateOrigins,
): { layers: Layer[]; roots: LayerId[] } {
  const included = descendants(doc, selection);
  const source = doc.layers.filter((layer) => included.has(layer.id));

  const roots = source.filter((item) => item.parent === null || !included.has(item.parent));

  const repeat =
    previous?.size === selection.size &&
    roots.length === selection.size &&
    roots.every((item) => previous.get(item.id)?.parent === item.parent);

  return copyLayers(source, newId, (layer) => {
    const origin = repeat ? previous.get(layer.id) : undefined;

    return {
      parent: layer.parent,
      pins: layer.pins ?? null,
      x: layer.x + (origin === undefined ? 0 : layer.x - origin.x),
      y: layer.y + (origin === undefined ? 0 : layer.y - origin.y),
      rotation: layer.rotation + (origin === undefined ? 0 : layer.rotation - origin.rotation),
    };
  });
}
