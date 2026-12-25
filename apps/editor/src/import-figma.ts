import { Array as Arr, Effect, Option, Schema } from "effect";
import {
  blurFilter,
  designSchema,
  type LayerFilter,
  type LayerId,
  newLayer,
  PageId,
  typographyOf,
  type Box,
  type DesignFile,
  type FillPaint,
  type Layer,
  type Point,
  type Typography,
} from "@draftroom/core";
import { borderInsets } from "./borders.ts";
import { parseContours } from "./svg-contours.ts";
import { webFontFor } from "./web-fonts.ts";

class FigmaImportError extends Schema.TaggedError<
  FigmaImportError,
  { readonly brand: unique symbol }
>()("FigmaImportError", { reason: Schema.String }) {}

function invalid() {
  return new FigmaImportError({ reason: "Invalid Figma data. No layers changed." });
}

/** Recognize even truncated markers so a broken payload never imports its HTML wrapper. */
export function figmaMarkup(source: string): boolean {
  return /<!--\s*\(fig(?:ma|meta)\)/i.test(source);
}

const decodeBase64 = Schema.decodeEffect(Schema.StringFromBase64);

/** Read the design marker in preference to metadata. Never insert clipboard HTML into the DOM. */
export const figmaPayload = Effect.fn("figma.payload")(function* (source: string) {
  if (/^\s*[{[]/.test(source)) return source;

  const match = /<!--\s*\(figma\)/i.test(source)
    ? /<!--\s*\(figma\)([\s\S]*?)\(\/figma\)\s*-->/i.exec(source)
    : /<!--\s*\(figmeta\)([\s\S]*?)\(\/figmeta\)\s*-->/i.exec(source);

  const payload = match?.[1]?.trim();

  if (payload === undefined || payload === "") return yield* invalid();

  if (/^[{[<]/.test(payload)) return payload;

  const decoded = yield* decodeBase64(payload.replace(/\s/g, "")).pipe(Effect.mapError(invalid));

  if (!/^\s*[{[<]/.test(decoded))
    return yield* new FigmaImportError({
      reason: "Unsupported Figma clipboard data. Open a Figma JSON export or copy as SVG.",
    });

  return decoded;
});

const optional = Schema.optionalKey;

const number = optional(Schema.Finite);

const string = optional(Schema.String);

const flag = optional(Schema.Boolean);

const unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

const positive = Schema.Finite.check(Schema.isGreaterThan(0));

const point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });

const color = Schema.Struct({ r: unit, g: unit, b: unit, a: optional(unit) });

const stop = Schema.Struct({ position: unit, color });

const paint = Schema.Struct({
  type: Schema.NonEmptyString,
  visible: flag,
  opacity: optional(unit),
  color: optional(color),
  gradientStops: optional(Schema.Array(stop)),
  gradientHandlePositions: optional(Schema.Array(point)),
});

const typography = {
  fontFamily: string,
  fontSize: optional(positive),
  fontWeight: number,
  italic: flag,
  lineHeightPx: optional(positive),
  letterSpacing: number,
  textAlignHorizontal: string,
};

const geometry = optional(
  Schema.Array(Schema.Struct({ path: Schema.NonEmptyString, windingRule: string })),
);

const row = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]);

// Decode descendants one at a time to bound recursion and keep unknown node types traversable.
const node = Schema.Struct({
  type: Schema.NonEmptyString,
  name: string,
  children: optional(Schema.Array(Schema.Unknown)),
  x: number,
  y: number,
  width: optional(positive),
  height: optional(positive),
  absoluteBoundingBox: optional(
    Schema.NullOr(Schema.Struct({ ...point.fields, width: Schema.Finite, height: Schema.Finite })),
  ),
  relativeTransform: optional(Schema.Tuple([row, row])),
  size: optional(point),
  visible: flag,
  locked: flag,
  opacity: optional(unit),
  rotation: number,
  clipsContent: flag,
  layoutMode: string,
  layoutPositioning: string,
  layoutSizingHorizontal: string,
  layoutSizingVertical: string,
  primaryAxisAlignItems: string,
  counterAxisAlignItems: string,
  itemSpacing: number,
  paddingTop: number,
  paddingRight: number,
  paddingBottom: number,
  paddingLeft: number,
  horizontalPadding: number,
  verticalPadding: number,
  padding: number,
  constraints: optional(Schema.Struct({ horizontal: string, vertical: string })),
  cornerRadius: number,
  rectangleCornerRadii: optional(
    Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]),
  ),
  fills: optional(Schema.Array(paint)),
  strokes: optional(Schema.Array(paint)),
  strokeWeight: number,
  strokeAlign: string,
  characters: string,
  style: optional(Schema.Struct(typography)),
  ...typography,
  fillGeometry: geometry,
  strokeGeometry: geometry,
  vectorPaths: optional(
    Schema.Array(Schema.Struct({ data: Schema.NonEmptyString, windingRule: string })),
  ),
  effects: optional(Schema.Array(Schema.Unknown)),
  isMask: flag,
  blendMode: string,
  layoutWrap: string,
  counterAxisSpacing: number,
  characterStyleOverrides: optional(Schema.Array(Schema.Unknown)),
});

type Node = typeof node.Type;

type Paint = typeof paint.Type;

type Layout = NonNullable<Layer["layout"]>;

type Omissions = Set<string>;

const decodeNode = Schema.decodeUnknownEffect(node);

const wrapped = Schema.Struct({ document: node, name: string });

const selectedNodes = Schema.Union([Schema.Array(node), Schema.Record(Schema.String, wrapped)]);

function isNodeList(nodes: typeof selectedNodes.Type): nodes is readonly Node[] {
  return Arr.isArray(nodes);
}

const exportData = Schema.Union([
  wrapped,
  Schema.Struct({
    nodes: selectedNodes,
    name: string,
  }),
  node,
  Schema.Array(node),
]);

const header = Schema.Struct({ type: Schema.String.check(Schema.isPattern(/^[A-Z][A-Z_0-9]*$/)) });

const detect = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ document: header }),
      Schema.Struct({
        nodes: Schema.Union([
          Schema.NonEmptyArray(header),
          Schema.Record(Schema.String, Schema.Struct({ document: header })),
        ]),
      }),
      header,
      Schema.NonEmptyArray(header),
    ]),
  ),
);

/** Distinguish exported scene data from native documents and ordinary clipboard text. */
export function figmaJson(source: string): boolean {
  return /^\s*[{[]/.test(source) && Option.isSome(detect(source));
}

const decodeExport = Schema.decodeEffect(Schema.fromJsonString(exportData));

function hex(value: typeof color.Type) {
  return (
    "#" +
    [value.r, value.g, value.b]
      .map((channel) =>
        Math.round(255 * channel)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

function linear(fill: Paint, box: Box, omitted: Omissions): Layer["fill"] | undefined {
  const [start, end] = fill.gradientHandlePositions ?? [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
  ];

  if (!start || !end || !fill.gradientStops || fill.gradientStops.length < 2) return undefined;
  const dx = (end.x - start.x) * box.width;
  const dy = (end.y - start.y) * box.height;
  const extent = Math.abs(dx) * box.width + Math.abs(dy) * box.height;

  if (extent === 0) return undefined;
  const offset = (start.x - 0.5) * box.width * dx + (start.y - 0.5) * box.height * dy;

  const stops = fill.gradientStops.map(({ position, color: value }) => {
    const percent = 50 + (100 * (offset + position * (dx * dx + dy * dy))) / extent;

    if (percent < -1e-6 || percent > 100.000001) omitted.add("gradient extent");

    return {
      position: Math.max(0, Math.min(100, percent)),
      color: hex(value),
      opacity: value.a ?? 1,
    };
  });

  return { kind: "linear", angle: ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360, stops };
}

function surface(input: Node, layer: Layer, omitted: Omissions): Layer | undefined {
  const paints: FillPaint[] = [];

  for (const item of input.fills ?? []) {
    if (item.type !== "SOLID" && item.type !== "GRADIENT_LINEAR") {
      omitted.add("unsupported fills");
      continue;
    }

    const fill =
      item.type === "SOLID" ? item.color && hex(item.color) : linear(item, layer, omitted);

    if (fill === undefined) return undefined;
    paints.push({
      fill,
      fillEnabled: item.visible !== false,
      fillOpacity: (item.opacity ?? 1) * (item.color?.a ?? 1),
    });
  }

  // Figma stores the backmost paint first.
  const [primary, ...below] = paints.toReversed();

  let result: Layer = primary
    ? { ...layer, ...primary }
    : { ...layer, fillEnabled: input.fills === undefined && layer.kind === "Text" };

  if (below.length > 0) result = { ...result, fillStack: { above: [], below } };
  const strokes = input.strokes ?? [];

  const stroke =
    strokes.findLast((item) => item.type === "SOLID" && item.visible !== false) ??
    strokes.findLast((item) => item.type === "SOLID");

  if (strokes.length > (stroke ? 1 : 0)) omitted.add("unsupported strokes");

  if (!stroke) return result;

  if (!stroke.color) return undefined;

  const line = {
    color: hex(stroke.color),
    opacity: (stroke.color.a ?? 1) * (stroke.opacity ?? 1),
    enabled: stroke.visible !== false,
    width: input.strokeWeight ?? 1,
  };

  if (layer.kind === "Text") return { ...result, textStroke: line };

  const placement = input.strokeAlign?.toLowerCase();

  return {
    ...result,
    border: {
      ...line,
      placement: placement === "inside" || placement === "outside" ? placement : "center",
    },
  };
}

function alignment(value: string | undefined, omitted: Omissions) {
  if (value === "CENTER") return "center";

  if (value === "MAX" || value === "RIGHT" || value === "BOTTOM") return "end";

  if (value !== undefined && !["MIN", "LEFT", "TOP"].includes(value)) omitted.add("alignment");

  return "start";
}

function pin(value: string | undefined, omitted: Omissions) {
  if (value === "LEFT_RIGHT" || value === "TOP_BOTTOM" || value === "STRETCH") return "stretch";

  if (value === "SCALE") {
    omitted.add("scale constraints");

    return "stretch";
  }

  return alignment(value, omitted);
}

const directions: ReadonlyMap<string, "row" | "column"> = new Map([
  ["HORIZONTAL", "row"],
  ["VERTICAL", "column"],
]);

function layout(input: Node, omitted: Omissions): Layout {
  const mode = input.layoutMode;

  if (mode !== undefined && !["NONE", "HORIZONTAL", "VERTICAL"].includes(mode))
    omitted.add("layout mode");

  const horizontal = input.horizontalPadding ?? input.padding ?? 0;
  const vertical = input.verticalPadding ?? input.padding ?? 0;
  const top = input.paddingTop ?? vertical;
  const right = input.paddingRight ?? horizontal;
  const bottom = input.paddingBottom ?? vertical;
  const left = input.paddingLeft ?? horizontal;
  const gap = input.itemSpacing ?? 0;

  if (gap < 0) omitted.add("negative spacing");

  let stack: Layout = {
    direction: directions.get(mode ?? "") ?? "free",
    gap: Math.max(0, gap),
    padding: top,
    align: alignment(input.counterAxisAlignItems, omitted),
    justify:
      input.primaryAxisAlignItems === "SPACE_BETWEEN"
        ? "space-between"
        : alignment(input.primaryAxisAlignItems, omitted),
  };

  if (input.layoutWrap === "WRAP") {
    const lineGap = input.counterAxisSpacing ?? gap;

    if (lineGap < 0) omitted.add("negative spacing");
    stack = { ...stack, wrap: { enabled: true, gap: Math.max(0, lineGap), align: "start" } };
  }

  return top === right && top === bottom && top === left
    ? stack
    : { ...stack, paddingSides: { right, bottom, left } };
}

function sizing(value: string | undefined, omitted: Omissions): NonNullable<Layer["widthSizing"]> {
  const mode = value?.toLowerCase();

  if (value !== undefined && !["HUG", "FILL", "FIXED"].includes(value)) omitted.add("sizing");

  return {
    mode: mode === "hug" || mode === "fill" ? mode : "fixed",
    min: null,
    max: null,
  };
}

function label(input: Node, base: Layer, omitted: Omissions): Layer | undefined {
  if (input.characters === undefined) return undefined;
  const style = { ...input, ...input.style };
  const family = style.fontFamily === undefined ? "Inter Variable" : webFontFor(style.fontFamily);

  if (family === undefined) omitted.add("unavailable fonts");

  if ((input.characterStyleOverrides?.length ?? 0) > 0) omitted.add("mixed text styles");
  const weight = style.fontWeight ?? 400;
  const align = style.textAlignHorizontal?.toLowerCase() ?? "left";

  if (!["left", "center", "right", "justify", "justified"].includes(align))
    omitted.add("text alignment");

  const horizontal = align === "justified" || align === "justify" ? "justify" : "left";

  const text: Typography = {
    ...typographyOf(base),
    family: family ?? "Inter Variable",
    weight,
    italic: style.italic ?? false,
    lineHeight: style.lineHeightPx === undefined ? "1.2" : String(style.lineHeightPx) + "px",
    letterSpacing: String(style.letterSpacing ?? 0) + "px",
    align: align === "center" || align === "right" ? align : horizontal,
  };

  return {
    ...base,
    text: input.characters,
    fontSize: style.fontSize ?? 16,
    bold: weight >= 700,
    typography: text,
  };
}

function vectorGeometry(input: Node) {
  return (input.fillGeometry?.length ?? 0) > 0 ? input.fillGeometry : input.strokeGeometry;
}

function vector(input: Node, base: Layer, omitted: Omissions): Layer | undefined {
  const paths =
    input.vectorPaths && input.vectorPaths.length > 0
      ? input.vectorPaths.map(({ data, windingRule }) => ({ path: data, windingRule }))
      : vectorGeometry(input);

  if (!paths || paths.length === 0) return undefined;
  const contours = [];

  for (const entry of paths) {
    const parsed = parseContours(entry.path);

    if (!parsed) return undefined;

    for (const contour of parsed) contours.push(contour);
  }

  const [first, ...subpaths] = contours;

  if (!first) return undefined;

  if (paths.some((path) => path.windingRule !== paths[0]?.windingRule))
    omitted.add("mixed winding rules");
  const fillRule = paths[0]?.windingRule === "EVENODD" ? "evenodd" : "nonzero";

  return {
    ...base,
    kind: "Path",
    path: { width: base.width, height: base.height, ...first, subpaths, fillRule },
  };
}

function convert(input: Node, base: Layer, omitted: Omissions) {
  const corners = input.rectangleCornerRadii;

  const radius = corners
    ? { topLeft: corners[0], topRight: corners[1], bottomRight: corners[2], bottomLeft: corners[3] }
    : (input.cornerRadius ?? 0);

  switch (input.type) {
    case "TEXT":
      return label(input, base, omitted);
    case "VECTOR":
      return vector(input, base, omitted);
    case "RECTANGLE":
      return { ...base, radius };
    case "ELLIPSE":
      return base;
    case "GROUP":
      if ((input.fills?.length ?? 0) > 0 || (input.strokes?.length ?? 0) > 0) {
        return { ...base, overflow: "visible" } as const;
      }

      return { ...base, group: true, overflow: "visible" } as const;
    default:
      if (input.type !== "FRAME") omitted.add("component links");

      return {
        ...base,
        radius,
        layout: layout(input, omitted),
        overflow: input.clipsContent === true ? "hidden" : "visible",
      } as const;
  }
}

const kinds: ReadonlyMap<string, Layer["kind"]> = new Map([
  ["FRAME", "Frame"],
  ["GROUP", "Frame"],
  ["COMPONENT", "Frame"],
  ["INSTANCE", "Frame"],
  ["RECTANGLE", "Rectangle"],
  ["ELLIPSE", "Ellipse"],
  ["TEXT", "Text"],
  ["VECTOR", "Path"],
]);

type Parent = { readonly layer: Layer; readonly origin: Point };

function poseOf(
  input: Node,
  parent: Parent | undefined,
  width: number,
  height: number,
  omitted: Omissions,
) {
  const box = input.absoluteBoundingBox;
  const matrix = input.relativeTransform;

  if (matrix) {
    const [[a, c, x], [b, d, y]] = matrix;

    if (Math.abs(a - d) > 1e-6 || Math.abs(b + c) > 1e-6 || Math.abs(Math.hypot(a, b) - 1) > 1e-6)
      omitted.add("non-rigid transforms");

    return {
      x: x + ((a - 1) * width + c * height) / 2,
      y: y + (b * width + (d - 1) * height) / 2,
      rotation: (Math.atan2(b, a) * 180) / Math.PI,
    };
  }

  // The REST API reports rotations in radians. Local-coordinate exports use degrees.
  const rotation = input.rotation ?? 0;

  return {
    x: box ? box.x - (parent?.origin.x ?? 0) + (box.width - width) / 2 : (input.x ?? 0),
    y: box ? box.y - (parent?.origin.y ?? 0) + (box.height - height) / 2 : (input.y ?? 0),
    rotation: box && Math.abs(rotation) <= Math.PI * 2 ? (rotation * 180) / Math.PI : rotation,
  };
}

const figmaBlurEffect = Schema.Struct({
  type: Schema.Literals(["LAYER_BLUR", "BACKGROUND_BLUR"]),
  radius: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  visible: flag,
  blurType: string,
});

const decodeBlurEffect = Schema.decodeUnknownOption(figmaBlurEffect);

function importEffects(
  effects: readonly unknown[] | undefined,
  omitted: Omissions,
): readonly LayerFilter[] | undefined {
  if (effects === undefined || effects.length === 0) return undefined;
  const filters: LayerFilter[] = [];

  for (const raw of effects) {
    const parsed = decodeBlurEffect(raw);

    if (
      Option.isNone(parsed) ||
      (parsed.value.blurType !== undefined && parsed.value.blurType !== "NORMAL")
    ) {
      omitted.add("effects");
      continue;
    }

    // Figma stores blur radius as 2x the CSS Gaussian stdDeviation.
    const radius = Number((parsed.value.radius / 2).toFixed(4));

    filters.push(
      blurFilter(
        radius,
        parsed.value.type === "BACKGROUND_BLUR" ? "backdrop" : "layer",
        parsed.value.visible !== false,
      ),
    );
  }

  return filters.length > 0 ? filters : undefined;
}

const pageLayers = Effect.fn("figma.layers")(function* (
  roots: readonly Node[],
  fresh: () => LayerId,
  omitted: Omissions,
) {
  const layers: Layer[] = [];

  const pending: { input: Node; parent?: Parent }[] = roots
    .map((input) => ({ input }))
    .toReversed();

  while (pending.length) {
    const entry = pending.pop();

    if (!entry) break;
    const { input, parent } = entry;
    const kind = kinds.get(input.type);
    let nextParent = parent;

    if (!kind) omitted.add("unsupported nodes");
    else if (
      input.type === "VECTOR" &&
      (input.vectorPaths?.length ?? 0) === 0 &&
      (vectorGeometry(input)?.length ?? 0) === 0
    )
      omitted.add("vectors without geometry");
    else {
      const box = input.absoluteBoundingBox;
      const width = input.size?.x ?? input.width ?? box?.width;
      const height = input.size?.y ?? input.height ?? box?.height;

      if (width === undefined || height === undefined || width <= 0 || height <= 0)
        return yield* invalid();

      const filters = importEffects(input.effects, omitted);

      if (input.isMask === true) omitted.add("masks");

      if (input.blendMode !== undefined && !["NORMAL", "PASS_THROUGH"].includes(input.blendMode))
        omitted.add("blend modes");
      const pose = poseOf(input, parent, width, height, omitted);
      const inset = borderInsets(parent?.layer.border);

      const base = newLayer(
        fresh(),
        kind === "Path" ? "Rectangle" : kind,
        { x: pose.x - inset.left, y: pose.y - inset.top, width, height },
        parent?.layer.id ?? null,
      );

      const pinned =
        parent !== undefined &&
        (input.layoutPositioning === "ABSOLUTE" ||
          (input.constraints !== undefined &&
            (parent.layer.layout?.direction ?? "free") === "free"));

      let properties: Layer = {
        ...base,
        name: input.name ?? kind,
        hidden: input.visible === false,
        locked: input.locked === true,
        rotation: pose.rotation,
        opacity: input.opacity ?? 1,
        widthSizing: sizing(input.layoutSizingHorizontal, omitted),
        heightSizing: sizing(input.layoutSizingVertical, omitted),
        pins: pinned
          ? {
              horizontal: pin(input.constraints?.horizontal, omitted),
              vertical: pin(input.constraints?.vertical, omitted),
            }
          : null,
      };

      if (filters !== undefined) properties = { ...properties, filters };

      const converted = convert(input, properties, omitted);

      if (!converted) return yield* invalid();
      const layer = surface(input, converted, omitted);

      if (!layer || (kind !== "Frame" && (input.children?.length ?? 0) > 0))
        return yield* invalid();
      layers.push(layer);
      nextParent = {
        layer,
        origin: box ?? { x: (parent?.origin.x ?? 0) + pose.x, y: (parent?.origin.y ?? 0) + pose.y },
      };
    }

    for (const child of (input.children ?? []).toReversed()) {
      const decoded = yield* decodeNode(child);
      pending.push(nextParent ? { input: decoded, parent: nextParent } : { input: decoded });
    }
  }

  return layers;
});

function sceneRoots(data: typeof exportData.Type): readonly Node[] {
  if ("document" in data) return [data.document];

  if ("type" in data) return [data];

  if (!("nodes" in data)) return data;
  const { nodes } = data;

  if (isNodeList(nodes)) return nodes;

  return Object.values(nodes).map((entry) => entry.document);
}

/** Convert a REST file, selected-node response or exported subtree before publishing any layers. */
export const importFigma = Effect.fn("figma.import")(
  function* (source: string, fresh: () => LayerId) {
    const data = yield* decodeExport(source);
    const omitted: Omissions = new Set();
    const pages: DesignFile["pages"][number][] = [];
    const roots = sceneRoots(data);
    const [root] = roots;
    const name = ("name" in data ? data.name : undefined) ?? root?.name ?? "Figma import";

    const children =
      root?.type === "DOCUMENT" && roots.length === 1
        ? yield* Effect.forEach(root.children ?? [], (child) => decodeNode(child))
        : roots;

    const canvases = children.every((item) => item.type === "CANVAS")
      ? yield* Effect.forEach(children, (canvas) =>
          Effect.forEach(canvas.children ?? [], (child) => decodeNode(child)).pipe(
            Effect.map((nodes) => ({ name: canvas.name?.trim() ?? "", nodes })),
          ),
        )
      : [{ name: "Canvas", nodes: children }];

    for (const canvas of canvases) {
      const id = PageId.make("page-" + String(pages.length + 1));
      const layers = yield* pageLayers(canvas.nodes, fresh, omitted);
      pages.push({ id, name: canvas.name || "Canvas", layers });
    }

    const active = pages.find((page) => page.layers.length > 0);

    if (!active || !Arr.isArrayNonEmpty(pages)) return yield* invalid();

    const design = yield* designSchema.makeEffect({
      version: 2,
      name,
      activePageId: active.id,
      pages,
    });

    return { design, omissions: [...omitted] };
  },
  Effect.catchTag("SchemaError", () => Effect.fail(invalid())),
);
