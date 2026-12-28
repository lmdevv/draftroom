import {
  applyMatrix,
  decomposeOrthogonal,
  dropShadows,
  hasFlexItemSizing,
  invertOrthogonal,
  layerItemStyles,
  layerMatrix,
  movableLayer,
  mulMatrix,
  newLayer,
  outlineOutset,
  setLayoutAlign,
  setLayoutDirection,
  visibleStroke,
  relativePercent,
  relativeSizing,
  type Layer,
  type LayerId,
  type Point,
  type Box,
  type Command,
  type DimensionPatch,
  type Patch,
  type ReparentPlacement,
  type Sheet,
  standInSides,
  wrapperStyles,
} from "@draftroom/core";
import { borderInsets, borderOutsets } from "./borders.ts";
import { fixedDimensions, freezeFill } from "./sizing.ts";
import {
  ancestry,
  axis,
  contentOffset,
  flowAxis,
  insideParent,
  isDrawing,
  worldMatrix,
  type Scene,
} from "./geometry.ts";

type Pose = Pick<Layer, "x" | "y" | "rotation"> & Partial<Pick<Layer, "flipX" | "flipY">>;

/** Project a content point and its local axes through ancestor scroll, borders, flips and rotation. */
export function worldPose(scene: Scene, parent: LayerId | null, point: Point): Pose {
  let { x, y } = point;

  for (const frame of ancestry(scene, parent)) {
    const offset = contentOffset(scene, frame);

    const local = applyMatrix(layerMatrix(frame), {
      x: x - frame.width / 2 - offset.x,
      y: y - frame.height / 2 - offset.y,
    });

    x = frame.x + frame.width / 2 + local.x;
    y = frame.y + frame.height / 2 + local.y;
  }

  const matrix = worldMatrix(scene, parent);
  const decomposed = decomposeOrthogonal(matrix);
  let pose: Pose = { x, y, rotation: decomposed.rotation };

  if (decomposed.flipX) pose = { ...pose, flipX: true };

  if (decomposed.flipY) pose = { ...pose, flipY: true };

  return pose;
}

/** Converts a layer's center through world space, keeping its orientation and pointer offset. */
export function relativePose(
  scene: Scene,
  item: Layer,
  parent: LayerId | null,
  delta: Point,
): Pose {
  const { x, y } = worldPose(scene, item.parent, {
    x: item.x + item.width / 2,
    y: item.y + item.height / 2,
  });

  const local = insideParent(scene, parent, { x: x + delta.x, y: y + delta.y });

  if (parent === item.parent) {
    let pose: Pose = {
      x: local.x - item.width / 2,
      y: local.y - item.height / 2,
      rotation: item.rotation,
    };

    if (item.flipX !== undefined) pose = { ...pose, flipX: item.flipX };

    if (item.flipY !== undefined) pose = { ...pose, flipY: item.flipY };

    return pose;
  }

  const worldLinear = mulMatrix(worldMatrix(scene, item.parent), layerMatrix(item));
  const localLinear = mulMatrix(invertOrthogonal(worldMatrix(scene, parent)), worldLinear);
  const decomposed = decomposeOrthogonal(localLinear);

  return {
    x: local.x - item.width / 2,
    y: local.y - item.height / 2,
    rotation: decomposed.rotation,
    flipX: decomposed.flipX,
    flipY: decomposed.flipY,
  };
}

type Drop = {
  readonly moving?: Iterable<LayerId>;
  readonly snap?: (position: Point) => Point;
  readonly before?: LayerId | null;
  readonly absolute?: boolean;
};

const defaultAbsolutePins = { horizontal: "start", vertical: "start" } as const;

function editableTarget(
  layers: ReadonlyMap<LayerId, Layer>,
  id: LayerId,
  parent: LayerId | null,
  allowSameParent: boolean,
): Layer | undefined {
  if (!allowSameParent) return movableLayer(layers, id, parent);
  const source = layers.get(id);

  if (source === undefined || source.locked || source.hidden) return undefined;

  for (let cursor of [source.parent, parent]) {
    while (cursor !== null) {
      const frame = layers.get(cursor);

      if (frame?.kind !== "Frame" || frame.locked || frame.hidden || cursor === id)
        return undefined;
      cursor = frame.parent;
    }
  }

  return source;
}

/** The grabbed layer determines when a drag crosses a parent boundary and how the set snaps. */
export function relocate(
  scene: Scene,
  id: LayerId,
  parent: LayerId | null,
  delta: Point,
  drop?: Drop,
): Extract<Command, { kind: "reparent" }> | null {
  const grabbed = editableTarget(
    scene.byId,
    id,
    parent,
    // An Absolute layer in its own stack has nothing to leave, so it only moves.
    drop?.before !== undefined || (drop?.absolute === true && scene.byId.get(id)?.pins == null),
  );

  if (grabbed === undefined) return null;

  const anchor = relativePose(scene, grabbed, parent, delta);
  const snapped = drop?.snap?.(anchor) ?? anchor;
  const dx = snapped.x - anchor.x;
  const dy = snapped.y - anchor.y;
  const placements = new Map<LayerId, ReparentPlacement>();
  const anchorPins = drop?.absolute === true ? (grabbed.pins ?? defaultAbsolutePins) : undefined;

  const placedAnchor: ReparentPlacement = {
    ...anchor,
    x: snapped.x,
    y: snapped.y,
    ...(anchorPins !== undefined && { pins: anchorPins }),
  };

  // Out of the flow, nothing gives a layer the size that it filled.
  const keepsSizing = (item: Layer) => item.parent === parent && drop?.absolute !== true;

  placements.set(
    id,
    keepsSizing(grabbed) ? placedAnchor : { ...freezeFill(grabbed), ...placedAnchor },
  );

  const ancestors = new Set(ancestry(scene, parent).map((frame) => frame.id));

  for (const other of drop?.moving ?? []) {
    if (other === id) continue;
    const item = scene.byId.get(other);

    if (item === undefined || item.locked || item.hidden || ancestors.has(other)) return null;
    const pose = relativePose(scene, item, parent, delta);
    const itemPins = drop?.absolute === true ? (item.pins ?? defaultAbsolutePins) : undefined;

    const placed: ReparentPlacement = {
      ...pose,
      x: pose.x + dx,
      y: pose.y + dy,
      ...(itemPins !== undefined && { pins: itemPins }),
    };

    placements.set(other, keepsSizing(item) ? placed : { ...freezeFill(item), ...placed });
  }

  return drop?.before === undefined
    ? { kind: "reparent", parent, placements }
    : { kind: "reparent", parent, placements, before: drop.before };
}

/**
 * Move layer list rows to another place in the tree, keeping them where they are on the canvas.
 * Without a sibling to go before, a row that is already in the parent keeps its place.
 */
export function moveRows(
  scene: Scene,
  rows: readonly Layer[],
  parent: LayerId | null,
  before?: LayerId | null,
): Extract<Command, { kind: "reparent" }> | null {
  // A row that is already in the parent cannot start a move into it.
  const anchor = rows.find((row) => row.parent !== parent) ?? rows[0];

  if (anchor === undefined) return null;

  return relocate(
    scene,
    anchor.id,
    parent,
    { x: 0, y: 0 },
    { moving: rows.map((row) => row.id), ...(before !== undefined && { before }) },
  );
}

/** How far the strokes of a drawing's paths reach beyond the box around their points. */
function drawingOutsets(node: Layer, scene: Scene | undefined) {
  const paths = isDrawing(node, scene?.byId)
    ? (scene?.children.get(node.id) ?? []).filter((child) => !child.hidden)
    : [];

  if (paths.length === 0) return { top: 0, right: 0, bottom: 0, left: 0 };
  const inset = borderInsets(node.border);
  const boxes = paths.map((child) => exportBounds(scene?.byId.get(child.id) ?? child));

  return {
    top: Math.max(0, ...boxes.map((box) => -(box.y + inset.top))),
    right: Math.max(0, ...boxes.map((box) => box.x + inset.left + box.width - node.width)),
    bottom: Math.max(0, ...boxes.map((box) => box.y + inset.top + box.height - node.height)),
    left: Math.max(0, ...boxes.map((box) => -(box.x + inset.left))),
  };
}

/** Expand a local-coordinate painted box `[left, top, right, bottom]` to cover outer shadows. */
function expandForShadows(
  node: Layer,
  base: { left: number; top: number; right: number; bottom: number },
) {
  let { left, top, right, bottom } = base;

  if (node.shadowType === "drop") {
    for (const shadow of dropShadows(node)) {
      const reach = Math.ceil(shadow.blur * 3);
      const curLeft = left;
      const curTop = top;
      const curRight = right;
      const curBottom = bottom;
      left = Math.min(curLeft, curLeft + shadow.x - reach);
      top = Math.min(curTop, curTop + shadow.y - reach);
      right = Math.max(curRight, curRight + shadow.x + reach);
      bottom = Math.max(curBottom, curBottom + shadow.y + reach);
    }

    return { left, top, right, bottom };
  }

  for (const shadow of node.shadows ?? []) {
    if (!shadow.visible || shadow.inset) continue;
    const reach = Math.ceil(shadow.blur * 1.5) + Math.max(0, shadow.spread);
    left = Math.min(left, shadow.x - reach);
    top = Math.min(top, shadow.y - reach);
    right = Math.max(right, node.width + shadow.x + reach);
    bottom = Math.max(bottom, node.height + shadow.y + reach);
  }

  return { left, top, right, bottom };
}

/**
 * A raster includes the full outer stroke, outline and shadows, rotated about the layer center.
 *
 * @param scene - Holds the paths of a drawing, whose strokes belong to the picture too.
 */
export function exportBounds(node: Layer, scene?: Scene): Box {
  const extra = outlineOutset(node.outline);

  if (node.path) {
    const pad = Math.max((visibleStroke(node.border)?.width ?? 0) / 2, extra);

    const painted = expandForShadows(node, {
      left: -pad,
      top: -pad,
      right: node.width + pad,
      bottom: node.height + pad,
    });

    const left = Math.max(0, -painted.left);
    const top = Math.max(0, -painted.top);
    const right = Math.max(0, painted.right - node.width);
    const bottom = Math.max(0, painted.bottom - node.height);

    if (left === pad && top === pad && right === pad && bottom === pad) {
      const box = enclosingBox([node]);

      return {
        x: box.x - pad,
        y: box.y - pad,
        width: box.width + 2 * pad,
        height: box.height + 2 * pad,
      };
    }

    const shift = applyMatrix(layerMatrix(node), {
      x: (right - left) / 2,
      y: (bottom - top) / 2,
    });

    const width = node.width + left + right;
    const height = node.height + top + bottom;

    return enclosingBox([
      {
        x: node.x + (node.width - width) / 2 + shift.x,
        y: node.y + (node.height - height) / 2 + shift.y,
        width,
        height,
        rotation: node.rotation,
      },
    ]);
  }

  const border = borderOutsets(node.border);
  const strokes = drawingOutsets(node, scene);

  const painted = expandForShadows(node, {
    left: -Math.max(border.left, strokes.left, extra),
    top: -Math.max(border.top, strokes.top, extra),
    right: node.width + Math.max(border.right, strokes.right, extra),
    bottom: node.height + Math.max(border.bottom, strokes.bottom, extra),
  });

  const top = Math.max(0, -painted.top);
  const right = Math.max(0, painted.right - node.width);
  const bottom = Math.max(0, painted.bottom - node.height);
  const left = Math.max(0, -painted.left);

  if (!(top || right || bottom || left)) return enclosingBox([node]);

  const shift = applyMatrix(layerMatrix(node), {
    x: (right - left) / 2,
    y: (bottom - top) / 2,
  });

  const width = node.width + left + right;
  const height = node.height + top + bottom;

  return enclosingBox([
    {
      x: node.x + (node.width - width) / 2 + shift.x,
      y: node.y + (node.height - height) / 2 + shift.y,
      width,
      height,
      rotation: node.rotation,
    },
  ]);
}

/** Axis-aligned envelope of rotated rectangles in the same coordinate system. */
export function enclosingBox(items: readonly (Box & { readonly rotation: number })[]): Box {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;

  for (const item of items) {
    const angle = (item.rotation * Math.PI) / 180;

    const sin = Math.abs(Math.sin(angle)),
      cos = Math.abs(Math.cos(angle));

    const halfWidth = (item.width * cos + item.height * sin) / 2;
    const halfHeight = (item.height * cos + item.width * sin) / 2;

    const x = item.x + item.width / 2,
      y = item.y + item.height / 2;

    left = Math.min(left, x - halfWidth);
    right = Math.max(right, x + halfWidth);
    top = Math.min(top, y - halfHeight);
    bottom = Math.max(bottom, y + halfHeight);
  }

  return { x: left, y: top, width: right - left, height: bottom - top };
}

type Direction = "row" | "column";

type WrapMode = "group" | "frame" | "flex";

function spread(values: readonly number[]) {
  return Math.max(...values) - Math.min(...values);
}

/** Free space between items along one axis. Overlapping items give a negative value. */
function room(items: readonly Layer[], start: "x" | "y", length: "width" | "height") {
  const span =
    Math.max(...items.map((item) => item[start] + item[length])) -
    Math.min(...items.map((item) => item[start]));

  return span - items.reduce((sum, item) => sum + item[length], 0);
}

/**
 * Follow the axis with more room between items, and prefer a column on a tie. Preserve aligned
 * cross edges. The gap is the average distance.
 */
function inferStack(
  items: readonly Layer[],
  parentAxis: Direction | undefined,
): NonNullable<Layer["layout"]> {
  const across = room(items, "x", "width");
  const down = room(items, "y", "height");
  const direction = parentAxis ?? (across > down ? "row" : "column");
  const row = direction === "row";
  const cross = row ? "y" : "x";
  const breadth = row ? "height" : "width";
  const edges = items.map((item) => item[cross]);
  const centers = items.map((item) => item[cross] + item[breadth] / 2);
  const ends = items.map((item) => item[cross] + item[breadth]);
  let align: "start" | "center" | "end" = "start";

  if (spread(centers) < spread(edges)) align = "center";

  if (spread(ends) < Math.min(spread(edges), spread(centers))) align = "end";

  const gap = items.length === 1 ? 0 : Math.max(0, (row ? across : down) / (items.length - 1));

  return { direction, gap, padding: 0, align, justify: "start" };
}

const hug = { mode: "hug", min: null, max: null } as const;

/** Items in reading order along a flow. */
function along(items: readonly Layer[], direction: Direction) {
  const start = direction === "row" ? "x" : "y";

  return items.toSorted((a, b) => a[start] - b[start]);
}

/** Turn a free frame into a flow that keeps its children's spacing and drops the space after them. */
export function addAutoLayout(scene: Scene, frame: Layer): Command | null {
  if (frame.kind !== "Frame" || axis(frame) !== undefined || frame.locked || frame.hidden)
    return null;

  // A locked child keeps its pins, so it stays outside the flow.
  const children = (scene.children.get(frame.id) ?? [])
    .filter((child) => !child.hidden && !(child.locked && child.pins != null))
    .map((child) => scene.byId.get(child.id) ?? child);

  if (children.length === 0)
    return {
      kind: "stack",
      id: frame.id,
      children: [],
      patch: {
        layout: { direction: "row", gap: 16, padding: 16, align: "start", justify: "start" },
        widthSizing: hug,
        heightSizing: hug,
      },
    };

  const inferred = inferStack(children, undefined);
  const direction = inferred.direction === "row" ? "row" : "column";
  const inline = Math.max(0, Math.min(...children.map((child) => child.x)));
  const block = Math.max(0, Math.min(...children.map((child) => child.y)));
  const widest = Math.max(...children.map((child) => child.width));
  const gap = children.length === 1 ? block : inferred.gap;

  // Removing the flow keeps its baseline setting, which positions alone cannot show.
  const kept = frame.layout?.direction === "free" ? frame.layout.baseline : undefined;
  const spaced = { ...inferred, gap, padding: block };

  const even =
    direction === "row" && kept !== undefined ? (setLayoutAlign(spaced, kept) ?? spaced) : spaced;

  const layout =
    inline === block
      ? even
      : { ...even, paddingSides: { right: inline, bottom: block, left: inline } };

  const patch: Patch = {
    layout,
    ...(direction === "row"
      ? { widthSizing: hug }
      : fixedDimensions(frame, inline * 2 + widest, undefined)),
    heightSizing: hug,
  };

  const childEdits = new Map<LayerId, Patch>();

  // The padding leaves less room for a percentage, so it changes to keep the width on screen. The
  // sides that fit their content take the sizes of their children, which turn Fixed on their own.
  if (direction === "column") {
    for (const item of scene.children.get(frame.id) ?? []) {
      const child = scene.byId.get(item.id) ?? item;

      if (child.widthSizing?.mode !== "relative") continue;
      const inFlow = children.includes(child);
      const percent = relativePercent(child.width, { ...frame, ...patch }, "width", inFlow);
      childEdits.set(child.id, { widthSizing: relativeSizing(percent, child.widthSizing) });
    }
  }

  return {
    kind: "stack",
    id: frame.id,
    children: along(children, direction).map((child) => child.id),
    ...(childEdits.size > 0 && { childEdits }),
    patch,
  };
}

/**
 * A frame drawn around whole siblings takes them in, unless they share a stack. The scene comes
 * from the start of the drag, so a sibling that has changed in the live sheet since stays outside.
 */
export function adoptEnclosed(
  scene: Scene,
  live: Sheet,
  command: Extract<Command, { kind: "add" }>,
): Extract<Command, { kind: "add" | "wrap" }> {
  const [frame] = command.layers;

  if (frame?.kind !== "Frame") return command;
  const parent = frame.parent === null ? undefined : scene.byId.get(frame.parent);

  if (flowAxis(parent, frame) !== undefined || parent?.layout?.direction === "grid") return command;
  const members = new Map<LayerId, Point & DimensionPatch>();
  const current = new Map(live.layers.map((layer) => [layer.id, layer]));

  for (const child of scene.children.get(frame.parent) ?? []) {
    const item = scene.byId.get(child.id) ?? child;
    const now = current.get(child.id);
    const box = enclosingBox([item]);

    if (
      now?.parent === frame.parent &&
      !now.hidden &&
      !now.locked &&
      box.x >= frame.x &&
      box.y >= frame.y &&
      box.x + box.width <= frame.x + frame.width &&
      box.y + box.height <= frame.y + frame.height
    )
      members.set(item.id, { ...freezeFill(item), x: item.x - frame.x, y: item.y - frame.y });
  }

  return members.size === 0 ? command : { kind: "wrap", frame, members, front: true };
}

/**
 * CSS never shrinks a stack or a text below its content, up to its own size. A frame without
 * automatic layout has nothing that stops it, so what replaces them gets the size on screen as its
 * lower limit.
 */
function shrinkLimit(layer: Layer, measured: Layer, parent: Layer | undefined): DimensionPatch {
  const direction = flowAxis(parent, layer);
  const styles = layerItemStyles(layer);

  if (
    direction === undefined ||
    parent?.layout?.direction === "grid" ||
    !(layer.kind === "Text" || axis(layer) !== undefined) ||
    !hasFlexItemSizing(styles) ||
    styles.flexShrink === 0
  )
    return {};
  const side = direction === "row" ? "width" : "height";
  const key = direction === "row" ? "widthSizing" : "heightSizing";
  const { mode, min, max } = layer[key] ?? { mode: "fixed", min: null, max: null };

  return mode === "fixed" && min === null && measured[side] <= layer[side]
    ? { [key]: { mode, min: Math.floor(measured[side]), max } }
    : {};
}

/** The size and limits that a frame around one layer of a flow needs to get the same room. */
function standInSize(saved: Layer, measured: Layer, parent: Layer | undefined): DimensionPatch {
  const sides = standInSides(saved, parent);
  const width = saved.widthSizing?.mode === "hug" ? measured.width : saved.width;
  const height = saved.heightSizing?.mode === "hug" ? measured.height : saved.height;

  const size = fixedDimensions(
    saved,
    sides.includes("width") ? width : undefined,
    sides.includes("height") ? height : undefined,
  );

  return { ...size, ...shrinkLimit({ ...saved, ...size }, measured, parent) };
}

/** Capture the measured contents before replacing siblings with a single branch. */
export function wrapLayers(
  scene: Scene,
  items: readonly Layer[],
  id: LayerId,
  mode: WrapMode,
): Extract<Command, { kind: "wrap" }> {
  const measured = items.map((layer) => scene.byId.get(layer.id) ?? layer);
  const first = measured[0];
  const parent = first?.parent ?? null;
  const outer = parent === null ? undefined : scene.byId.get(parent);
  const direction = axis(outer);
  const pinned = direction !== undefined && measured.every((layer) => layer.pins != null);
  const box = enclosingBox(measured);
  const [only] = items.length === 1 && direction !== undefined && !pinned ? items : [];
  const taken = only === undefined ? {} : standInSize(only, measured[0] ?? only, outer);

  const frame: Layer = {
    ...newLayer(id, "Frame", box, parent),
    ...taken,
    overflow: "visible",
    pins: pinned ? (first?.pins ?? null) : null,
    // The frame takes the place of its contents in the flow.
    ...(direction !== undefined &&
      !pinned &&
      wrapperStyles(
        along(
          measured.filter((item) => item.pins == null),
          direction,
        ),
        direction,
      )),
  };

  const members = new Map(
    measured.map((item) => [
      item.id,
      { ...freezeFill(item), x: item.x - box.x, y: item.y - box.y },
    ]),
  );

  if (mode === "group")
    return { kind: "wrap", frame: { ...frame, name: "Group", group: true }, members };
  const transparent = { ...frame, fillEnabled: false };

  if (mode === "frame") return { kind: "wrap", frame: transparent, members };
  const layout = inferStack(measured, pinned ? undefined : direction);
  const order = along(measured, layout.direction === "row" ? "row" : "column");

  return {
    kind: "wrap",
    members: new Map(
      order.flatMap(({ id: item }) => {
        const pose = members.get(item);

        return pose === undefined ? [] : [[item, pose] as const];
      }),
    ),
    frame: {
      ...transparent,
      layout,
      ...(taken.width === undefined && { widthSizing: hug }),
      ...(taken.height === undefined && { heightSizing: hug }),
    },
  };
}

/** Removing automatic layout freezes the currently visible composition, including stretched children. */
export function removeAutoLayout(scene: Scene, frame: Layer): Command | null {
  if (
    frame.layout === undefined ||
    frame.layout.direction === "free" ||
    frame.locked ||
    frame.hidden
  )
    return null;
  const measured = scene.byId.get(frame.id) ?? frame;
  const edits = new Map<LayerId, Patch>();

  const size = fixedDimensions(
    frame,
    frame.widthSizing?.mode === "hug" ? measured.width : undefined,
    frame.heightSizing?.mode === "hug" ? measured.height : undefined,
  );

  const parent = frame.parent === null ? undefined : scene.byId.get(frame.parent);
  edits.set(frame.id, {
    layout: setLayoutDirection(frame.layout, "free"),
    ...size,
    ...shrinkLimit({ ...frame, ...size }, measured, parent),
  });

  for (const item of scene.children.get(frame.id) ?? []) {
    const child = scene.byId.get(item.id) ?? item;

    if (child.pins != null) {
      // The shares of a Stretch pin keep its place, and the saved pixels can be older than that.
      edits.set(child.id, {
        ...(child.pins.horizontal !== "scale" && { x: item.x, width: item.width }),
        ...(child.pins.vertical !== "scale" && { y: item.y, height: item.height }),
      });
    } else if (!child.hidden) {
      edits.set(child.id, { x: child.x, y: child.y, ...freezeFill(child) });
    }
  }

  return { kind: "change", edits };
}
