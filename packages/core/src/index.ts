import { Effect, Schema } from "effect";
import { Typography } from "./typography.ts";

export { typographyOf, isTypeMetric, Typography } from "./typography.ts";

export const LayerId = Schema.NonEmptyString.pipe(Schema.brand("LayerId"));

export type LayerId = typeof LayerId.Type;

const dimension = Schema.Finite.check(Schema.isGreaterThan(0));

const sizing = Schema.Struct({
  mode: Schema.Literals(["fixed", "hug", "fill"]),
  min: Schema.NullOr(dimension),
  max: Schema.NullOr(dimension),
}).check(Schema.makeFilter(({ min, max }) => min === null || max === null || min <= max));

const color = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/i));

const spacing = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

const pin = Schema.Literals(["start", "center", "end", "stretch"]);

const pins = Schema.Struct({ horizontal: pin, vertical: pin });

const layout = Schema.Struct({
  direction: Schema.Literals(["free", "row", "column"]),
  gap: spacing,
  padding: spacing,
  align: Schema.Literals(["start", "center", "end"]),
  justify: Schema.Literals(["start", "center", "end", "space-between"]),
});

/** Freeform layer coordinates are retained while a parent arranges its children in flow. */
export const Layer = Schema.Struct({
  widthSizing: Schema.optionalKey(sizing),
  heightSizing: Schema.optionalKey(sizing),
  fillEnabled: Schema.optionalKey(Schema.Boolean),
  border: Schema.optionalKey(Schema.Struct({ width: spacing, color })),
  group: Schema.optionalKey(Schema.Literal(true)),
  pins: Schema.optionalKey(Schema.NullOr(pins)),
  layout: Schema.optionalKey(layout),
  overflow: Schema.optionalKey(Schema.Literals(["hidden", "visible", "scroll"])),
  id: LayerId,
  parent: Schema.NullOr(LayerId),
  kind: Schema.Literals(["Frame", "Rectangle", "Ellipse", "Text"]),
  name: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  width: dimension,
  height: dimension,
  rotation: Schema.Finite,
  fill: color,
  opacity: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  radius: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  text: Schema.String,
  typography: Schema.optionalKey(Typography),
  fontSize: dimension,
  bold: Schema.Boolean,
  hidden: Schema.Boolean,
  locked: Schema.Boolean,
});

export type Layer = typeof Layer.Type;

export type Box = Pick<Layer, "x" | "y" | "width" | "height">;

export type Point = Pick<Layer, "x" | "y">;

export type Camera = Point & { readonly zoom: number };

const sheet = Schema.Struct({
  version: Schema.Literal(1),
  name: Schema.String,
  layers: Schema.Array(Layer),
});

export type Sheet = typeof sheet.Type;

export type DimensionPatch = Partial<
  Pick<Layer, "width" | "height" | "widthSizing" | "heightSizing">
>;

export type Patch = Partial<Omit<Layer, "id" | "parent" | "kind">>;

/** An insertion moves a subtree before a sibling, or to the end for a null target. */
export type Command =
  | ({ readonly kind: "reparent"; readonly dimensions?: DimensionPatch } & Pick<
      Layer,
      "id" | "parent" | "x" | "y" | "rotation"
    >)
  | {
      readonly kind: "wrap";
      readonly frame: Layer;
      readonly members: ReadonlyMap<LayerId, Point & DimensionPatch>;
    }
  | {
      readonly kind: "ungroup";
      readonly id: LayerId;
      readonly placements: ReadonlyMap<
        LayerId,
        Pick<Layer, "x" | "y" | "rotation"> & DimensionPatch
      >;
    }
  | { readonly kind: "insert"; readonly id: LayerId; readonly before: LayerId | null }
  | { readonly kind: "add"; readonly layers: readonly Layer[] }
  | { readonly kind: "change"; readonly edits: ReadonlyMap<LayerId, Patch> }
  | { readonly kind: "remove"; readonly ids: ReadonlySet<LayerId> }
  | { readonly kind: "rename"; readonly name: string }
  | { readonly kind: "order"; readonly id: LayerId; readonly direction: "front" | "back" };

function validTree(doc: Sheet) {
  const frames = new Set<LayerId>();
  const ids = new Set<LayerId>();

  for (const layer of doc.layers) {
    if (ids.has(layer.id) || (layer.parent !== null && !frames.has(layer.parent))) return false;

    if (layer.parent === null && layer.pins != null) return false;

    if (layer.kind !== "Text" && layer.typography !== undefined) return false;
    ids.add(layer.id);

    if (layer.kind === "Frame") frames.add(layer.id);
    else if (
      layer.layout !== undefined ||
      layer.overflow !== undefined ||
      layer.fillEnabled !== undefined ||
      layer.group !== undefined
    )
      return false;
  }

  return true;
}

const documentSchema = sheet.check(Schema.makeFilter(validTree));

export const readSheet = Schema.decodeUnknownEffect(Schema.fromJsonString(documentSchema));

export const writeSheet = Schema.encodeEffect(Schema.fromJsonString(documentSchema));

export function descendants(doc: Sheet, ids: ReadonlySet<LayerId>) {
  const result = new Set(ids);

  for (const item of doc.layers)
    if (item.parent !== null && result.has(item.parent)) result.add(item.id);

  return result;
}

function pinnedAxis(mode: typeof pin.Type, origin: number, length: number, delta: number) {
  switch (mode) {
    case "start":
      return { origin, length };
    case "end":
      return { origin: origin + delta, length };
    case "center":
      return { origin: origin + delta / 2, length };
    case "stretch":
      return { origin, length: Math.max(1, length + delta) };
  }

  return mode satisfies never;
}

/** Fixed dimensions remain editable even when the resulting size is clamped. */
export function constrained(value: number, limits: typeof sizing.Type | undefined) {
  return Math.min(limits?.max ?? Infinity, Math.max(limits?.min ?? 1, value));
}

function change(doc: Sheet, edits: ReadonlyMap<LayerId, Patch>): Sheet {
  const resized = new Map<LayerId, { width: number; height: number }>();

  const layers = doc.layers.map((layer) => {
    const parent = layer.parent === null ? undefined : resized.get(layer.parent);
    const edit = edits.get(layer.id);
    let next = layer;

    if (parent !== undefined && layer.pins != null) {
      const across = pinnedAxis(layer.pins.horizontal, layer.x, layer.width, parent.width);
      const down = pinnedAxis(layer.pins.vertical, layer.y, layer.height, parent.height);
      next = {
        ...layer,
        x: across.origin,
        y: down.origin,
        width: across.length,
        height: down.length,
      };
    }

    if (edit !== undefined) next = { ...next, ...edit };

    if (
      layer.kind === "Frame" &&
      (next.width !== layer.width ||
        next.height !== layer.height ||
        next.widthSizing !== layer.widthSizing ||
        next.heightSizing !== layer.heightSizing)
    ) {
      resized.set(layer.id, {
        width:
          constrained(next.width, next.widthSizing) - constrained(layer.width, layer.widthSizing),
        height:
          constrained(next.height, next.heightSizing) -
          constrained(layer.height, layer.heightSizing),
      });
    }

    return next;
  });

  return { ...doc, layers };
}

/** Returns the source only for a move between editable branches of a validated tree. */
export function movableLayer(
  layers: ReadonlyMap<LayerId, Layer>,
  id: LayerId,
  parent: LayerId | null,
): Layer | undefined {
  const source = layers.get(id);

  if (source === undefined || source.parent === parent || source.locked || source.hidden)
    return undefined;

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

function reparent(doc: Sheet, command: Extract<Command, { kind: "reparent" }>): Sheet {
  const { id, parent, x, y, rotation } = command;
  const layers = new Map(doc.layers.map((layer) => [layer.id, layer]));
  const original = movableLayer(layers, id, parent);

  if (original === undefined) return doc;
  const target = parent === null ? undefined : layers.get(parent);
  const subtree = descendants(doc, new Set([id]));
  const inStack = target?.layout !== undefined && target.layout.direction !== "free";

  const nextPins =
    parent === null
      ? null
      : (original.pins ?? (inStack ? ({ horizontal: "start", vertical: "start" } as const) : null));

  const root = { ...original, ...command.dimensions, parent, x, y, rotation, pins: nextPins };
  const remaining = doc.layers.filter((layer) => !subtree.has(layer.id));
  const children = doc.layers.filter((layer) => layer.id !== id && subtree.has(layer.id));

  return { ...doc, layers: [...remaining, root, ...children] };
}

function wrap(doc: Sheet, command: Extract<Command, { kind: "wrap" }>): Sheet {
  const { frame, members } = command;

  if (frame.kind !== "Frame" || members.size === 0 || (frame.group === true && members.size < 2))
    return doc;
  const byId = new Map(doc.layers.map((layer) => [layer.id, layer]));

  if (byId.has(frame.id)) return doc;

  for (const id of members.keys()) {
    const item = byId.get(id);

    if (item === undefined || item.hidden || item.locked || item.parent !== frame.parent)
      return doc;
  }

  let parent = frame.parent;

  while (parent !== null) {
    const node = byId.get(parent);

    if (node === undefined || node.locked || node.hidden) return doc;
    parent = node.parent;
  }

  const tree = descendants(doc, new Set(members.keys()));
  const rest: Layer[] = [];
  const moved: Layer[] = [];
  const flex = frame.layout !== undefined && frame.layout.direction !== "free";
  let at = 0;

  for (const layer of doc.layers) {
    const pose = members.get(layer.id);

    if (pose !== undefined) {
      at = rest.length;
      const child = { ...layer, ...pose, parent: frame.id };
      moved.push(flex ? { ...child, pins: null } : child);
    } else if (tree.has(layer.id)) moved.push(layer);
    else rest.push(layer);
  }

  return { ...doc, layers: [...rest.slice(0, at), frame, ...moved, ...rest.slice(at)] };
}

function ungroup(doc: Sheet, command: Extract<Command, { kind: "ungroup" }>): Sheet {
  const frame = doc.layers.find((layer) => layer.id === command.id);

  if (frame?.group !== true || frame.locked) return doc;
  const children: Layer[] = [];
  const rest: Layer[] = [];
  const tree = descendants(doc, new Set([frame.id]));
  let at = 0;

  for (const layer of doc.layers) {
    if (layer.id === frame.id) at = rest.length;
    else if (layer.parent === frame.id) {
      const placement = command.placements.get(layer.id);

      if (placement === undefined) return doc;
      children.push({
        ...layer,
        ...placement,
        parent: frame.parent,
        pins: frame.parent === null ? null : (layer.pins ?? null),
      });
    } else if (tree.has(layer.id)) children.push(layer);
    else rest.push(layer);
  }

  return { ...doc, layers: [...rest.slice(0, at), ...children, ...rest.slice(at)] };
}

/** Computes the next document for both interactive previews and validated commits. */
export function apply(doc: Sheet, command: Command): Sheet {
  switch (command.kind) {
    case "reparent":
      return reparent(doc, command);
    case "wrap":
      return wrap(doc, command);
    case "ungroup":
      return ungroup(doc, command);
    case "rename":
      return { ...doc, name: command.name };
    case "add":
      return { ...doc, layers: [...doc.layers, ...command.layers] };
    case "remove": {
      const removing = descendants(doc, command.ids);

      return { ...doc, layers: doc.layers.filter((layer) => !removing.has(layer.id)) };
    }

    case "change":
      return change(doc, command.edits);
    case "insert":
    case "order": {
      const group = descendants(doc, new Set([command.id]));
      const moving = doc.layers.filter((item) => group.has(item.id));
      const first = moving[0];

      if (first === undefined) return doc;
      const remaining = doc.layers.filter((item) => !group.has(item.id));

      const target =
        first.parent === null ? 0 : remaining.findIndex((item) => item.id === first.parent) + 1;

      let position = remaining.length;

      if (command.kind === "insert") {
        if (command.before !== null) {
          position = remaining.findIndex(
            (item) => item.id === command.before && item.parent === first.parent,
          );

          if (position < 0) return doc;
        }
      } else if (command.direction === "back") position = target;
      remaining.splice(position, 0, ...moving);

      return { ...doc, layers: remaining };
    }
  }

  return command satisfies never;
}

export const commit = Effect.fnUntraced(function* (doc: Sheet, command: Command) {
  const next = apply(doc, command);

  return yield* Schema.decodeEffect(documentSchema)(next);
});

export function toWorld(camera: Camera, at: Point): Point {
  return { x: (at.x - camera.x) / camera.zoom, y: (at.y - camera.y) / camera.zoom };
}

export function zoomAt(camera: Camera, at: Point, factor: number): Camera {
  const world = toWorld(camera, at);
  const zoom = Math.min(8, Math.max(0.05, camera.zoom * factor));

  return { zoom, x: at.x - world.x * zoom, y: at.y - world.y * zoom };
}

export function newLayer(
  id: LayerId,
  kind: Layer["kind"],
  box: Box,
  parent: LayerId | null = null,
): Layer {
  return {
    id,
    kind,
    parent,
    ...box,
    name: kind,
    fill: { Frame: "#ffffff", Text: "#22222a", Rectangle: "#9d9bff", Ellipse: "#9d9bff" }[kind],
    rotation: 0,
    opacity: 1,
    radius: 0,
    text: "Text",
    fontSize: 28,
    bold: false,
    hidden: false,
    locked: false,
  };
}
