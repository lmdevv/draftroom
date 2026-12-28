import { Array as Arr, Effect, Option, Predicate, Schema } from "effect";
import {
  blurFilter,
  designSchema,
  type LayerFilter,
  negativeGapProperty,
  newLayer,
  OtherStyles,
  PageId,
  SafeUrl,
  styleRange,
  typographyOf,
  validTextRuns,
  type BasicAlign,
  type BlendMode,
  type Border,
  type BorderEdge,
  type Box,
  type DesignFile,
  type FillPaint,
  type ImageFill,
  type Layer,
  type LayerId,
  type Point,
  type RowAlign,
  type Shadow,
  type TextRun,
  type TextStylePatch,
  type Typography,
} from "@draftroom/core";
import { borderInsets } from "./borders.ts";
import { parseContours } from "./svg-contours.ts";
import { webFontFor } from "./web-fonts.ts";

/** Tagged error emitted when Figma JSON or translated scene data cannot be imported. */
export class FigmaImportError extends Schema.TaggedError<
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

const stop = Schema.Struct({ position: Schema.Finite, color });

const paint = Schema.Struct({
  type: Schema.NonEmptyString,
  visible: flag,
  opacity: optional(unit),
  color: optional(color),
  gradientStops: optional(Schema.Array(stop)),
  gradientHandlePositions: optional(Schema.Array(point)),
  imageRef: string,
  scaleMode: string,
  blendMode: string,
});

const typography = {
  fontFamily: string,
  fontSize: optional(positive),
  fontWeight: number,
  italic: flag,
  lineHeightPx: optional(positive),
  lineHeightPercentFontSize: optional(positive),
  letterSpacing: number,
  letterSpacingUnit: string,
  textAlignHorizontal: string,
  textAlignVertical: string,
  textCase: string,
  textDecoration: string,
  hyperlink: optional(Schema.Struct({ url: string })),
};

const styleOverride = Schema.Struct({
  ...typography,
  fills: optional(Schema.Array(paint)),
});

const effectItem = Schema.Struct({
  type: string,
  visible: flag,
  color: optional(color),
  offset: optional(point),
  radius: number,
  spread: number,
  blurType: string,
});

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
  minWidth: number,
  maxWidth: number,
  minHeight: number,
  maxHeight: number,
  primaryAxisAlignItems: string,
  counterAxisAlignItems: string,
  counterAxisAlignContent: string,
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
  strokeCap: string,
  strokeJoin: string,
  booleanOperation: string,
  individualStrokeWeights: optional(
    Schema.Struct({
      top: Schema.Finite,
      right: Schema.Finite,
      bottom: Schema.Finite,
      left: Schema.Finite,
    }),
  ),
  strokeTopWeight: number,
  strokeRightWeight: number,
  strokeBottomWeight: number,
  strokeLeftWeight: number,
  strokeDashes: optional(Schema.Array(Schema.Finite)),
  strokesIncludedInLayout: flag,
  characters: string,
  textAutoResize: string,
  textTruncation: string,
  maxLines: optional(Schema.Int),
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
  styleOverrideTable: optional(Schema.Record(Schema.String, styleOverride)),
});

/** Intermediate Figma scene node shared by JSON exports and decoded binary clipboard data. */
export type FigmaSceneNode = typeof node.Type;

type Node = FigmaSceneNode;

type Paint = typeof paint.Type;

type Layout = NonNullable<Layer["layout"]>;

type Omissions = Set<string>;

/** Missing Figma image fill kept in memory so the user can fetch it with a Figma token. */
export type MissingFigmaImage = {
  readonly layerId: LayerId;
  readonly layerName: string;
  readonly imageRef: string;
  readonly fit: ImageFill["fit"];
  readonly opacity: number;
  readonly visible: boolean;
  readonly blendMode?: BlendMode;
};

/** Result of converting Figma scene data into Draftroom layers. */
export type FigmaImportResult = {
  readonly design: DesignFile;
  readonly omissions: string[];
  readonly missingImages: readonly MissingFigmaImage[];
};

const decodeNode = Schema.decodeUnknownEffect(node);

const decodeEffectItem = Schema.decodeUnknownOption(effectItem);

const decodeSafeUrl = Schema.decodeUnknownOption(SafeUrl);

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

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function normalizedStops(stops: readonly (typeof stop.Type)[]) {
  const mapped = stops.map(({ position, color: value }) => ({
    position: clamp(position * 100, 0, 100),
    color: hex(value),
    opacity: value.a ?? 1,
  }));

  mapped.sort((a, b) => a.position - b.position);

  return mapped;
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
      position: clamp(percent, 0, 100),
      color: hex(value),
      opacity: value.a ?? 1,
    };
  });

  stops.sort((a, b) => a.position - b.position);

  return { kind: "linear", angle: ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360, stops };
}

function radial(
  fill: Paint,
  box: Box,
  omitted: Omissions,
  isDiamond: boolean,
): Layer["fill"] | undefined {
  if (!fill.gradientStops || fill.gradientStops.length < 2) return undefined;

  const [start, end, widthHandle] = fill.gradientHandlePositions ?? [
    { x: 0.5, y: 0.5 },
    { x: 1, y: 0.5 },
    { x: 0.5, y: 1 },
  ];

  const center = start ?? { x: 0.5, y: 0.5 };
  const primary = end ?? { x: 1, y: 0.5 };
  const dx = (primary.x - center.x) * box.width;
  const dy = (primary.y - center.y) * box.height;
  const r1 = Math.hypot(dx, dy);

  const r2 = widthHandle
    ? Math.hypot((widthHandle.x - center.x) * box.width, (widthHandle.y - center.y) * box.height)
    : r1;

  const contour =
    r1 === 0 || Math.abs(r1 - r2) <= Math.max(1, r1 * 0.05) ? "circle" : ("ellipse" as const);

  // Drop radial rotation because CSS radial gradients are axis-aligned.
  if (contour === "ellipse" && Math.abs(dx) > 1e-3 && Math.abs(dy) > 1e-3) {
    omitted.add("radial gradient rotation");
  }

  if (isDiamond) omitted.add("diamond gradients");

  return {
    kind: "radial",
    contour,
    x: clamp(center.x * 100, 0, 100),
    y: clamp(center.y * 100, 0, 100),
    stops: normalizedStops(fill.gradientStops),
  };
}

function angular(fill: Paint, box: Box): Layer["fill"] | undefined {
  if (!fill.gradientStops || fill.gradientStops.length < 2) return undefined;

  const [start, end] = fill.gradientHandlePositions ?? [
    { x: 0.5, y: 0.5 },
    { x: 1, y: 0.5 },
  ];

  const center = start ?? { x: 0.5, y: 0.5 };
  const handle = end ?? { x: 1, y: 0.5 };
  const dx = (handle.x - center.x) * box.width;
  const dy = (handle.y - center.y) * box.height;
  const angle = dx === 0 && dy === 0 ? 0 : ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;

  return {
    kind: "conic",
    angle,
    x: clamp(center.x * 100, 0, 100),
    y: clamp(center.y * 100, 0, 100),
    stops: normalizedStops(fill.gradientStops),
  };
}

function imageFit(scaleMode: string | undefined, omitted: Omissions): ImageFill["fit"] {
  if (scaleMode === "FIT") return "contain";

  if (scaleMode === "STRETCH") return "fill";

  if (scaleMode === "TILE") omitted.add("tiled image fill");

  return "cover";
}

function strokeWeights(input: Node) {
  const fallback = Math.max(0, input.strokeWeight ?? 1);
  const grouped = input.individualStrokeWeights;

  const top = Math.max(0, grouped?.top ?? input.strokeTopWeight ?? fallback);
  const right = Math.max(0, grouped?.right ?? input.strokeRightWeight ?? fallback);
  const bottom = Math.max(0, grouped?.bottom ?? input.strokeBottomWeight ?? fallback);
  const left = Math.max(0, grouped?.left ?? input.strokeLeftWeight ?? fallback);
  const independent = top !== right || top !== bottom || top !== left;

  return { top, right, bottom, left, independent };
}

function surface(
  input: Node,
  layer: Layer,
  omitted: Omissions,
  missingImages: MissingFigmaImage[],
): Layer | undefined {
  const paints: FillPaint[] = [];

  for (const item of input.fills ?? []) {
    const fillBlendMode = fillBlendModeOf(item.blendMode, omitted);

    if (item.type === "IMAGE") {
      if (item.imageRef !== undefined && item.imageRef !== "") {
        missingImages.push({
          layerId: layer.id,
          layerName: layer.name,
          imageRef: item.imageRef,
          fit: imageFit(item.scaleMode, omitted),
          opacity: item.opacity ?? 1,
          visible: item.visible !== false,
          ...(fillBlendMode !== undefined && { blendMode: fillBlendMode }),
        });
      } else {
        omitted.add("unsupported fills");
      }

      continue;
    }

    let fill: Layer["fill"] | undefined;

    if (item.type === "SOLID") {
      fill = item.color ? hex(item.color) : undefined;
    } else if (item.type === "GRADIENT_LINEAR") {
      fill = linear(item, layer, omitted);
    } else if (item.type === "GRADIENT_RADIAL") {
      fill = radial(item, layer, omitted, false);
    } else if (item.type === "GRADIENT_DIAMOND") {
      fill = radial(item, layer, omitted, true);
    } else if (item.type === "GRADIENT_ANGULAR") {
      fill = angular(item, layer);
    } else {
      omitted.add("unsupported fills");
      continue;
    }

    if (fill === undefined) return undefined;
    paints.push({
      fill,
      fillEnabled: item.visible !== false,
      fillOpacity: (item.opacity ?? 1) * (item.color?.a ?? 1),
      ...(fillBlendMode !== undefined && { fillBlendMode }),
    });
  }

  // Figma stores the backmost paint first.
  const [primary, ...below] = paints.toReversed();

  let result: Layer = primary
    ? { ...layer, ...primary }
    : { ...layer, fillEnabled: input.fills === undefined && layer.kind === "Text" };

  if (below.length > 0) result = { ...result, fillStack: { above: [], below } };
  const strokes = input.strokes ?? [];

  if (strokes.some((item) => item.type.startsWith("GRADIENT_"))) {
    omitted.add("gradient strokes");
  }

  const stroke =
    strokes.findLast((item) => item.type === "SOLID" && item.visible !== false) ??
    strokes.findLast((item) => item.type === "SOLID");

  const nonGradientStrokes = strokes.filter((item) => !item.type.startsWith("GRADIENT_"));

  if (nonGradientStrokes.length > (stroke ? 1 : 0)) omitted.add("unsupported strokes");

  if (!stroke) return result;

  if (!stroke.color) return undefined;

  const hasDashes = (input.strokeDashes ?? []).some((dash) => dash > 0);

  if (hasDashes) omitted.add("arbitrary dash lengths");
  const weights = strokeWeights(input);

  const line = {
    color: hex(stroke.color),
    opacity: (stroke.color.a ?? 1) * (stroke.opacity ?? 1),
    enabled: stroke.visible !== false,
    width: weights.top,
  };

  if (layer.kind === "Text") return { ...result, textStroke: line };

  const placement = input.strokeAlign?.toLowerCase();

  const resolvedPlacement: Border["placement"] =
    placement === "inside" || placement === "outside" ? placement : "center";

  const makeEdge = (width: number): BorderEdge => ({
    color: line.color,
    opacity: line.opacity,
    width,
    ...(hasDashes && { style: "dashed" as const }),
  });

  if (
    weights.independent &&
    input.strokesIncludedInLayout === false &&
    (input.layoutMode === "HORIZONTAL" || input.layoutMode === "VERTICAL")
  ) {
    omitted.add("independent strokes excluded from layout");
  }

  const border: Border = weights.independent
    ? {
        ...makeEdge(weights.top),
        enabled: line.enabled,
        placement: resolvedPlacement,
        sides: {
          right: makeEdge(weights.right),
          bottom: makeEdge(weights.bottom),
          left: makeEdge(weights.left),
        },
      }
    : {
        ...makeEdge(weights.top),
        enabled: line.enabled,
        placement: resolvedPlacement,
      };

  return { ...result, border };
}

function uniformBlur(kind: string | undefined): boolean {
  return kind === undefined || kind === "NORMAL";
}

/** Figma shadows follow glyphs and vector outlines. A drop shadow's CSS blur is a deviation. */
function figmaShadows(
  { kind }: Layer,
  shadows: readonly Shadow[],
): Pick<Layer, "shadows" | "shadowType"> {
  if (kind !== "Text" && kind !== "Path") return { shadows };

  return {
    shadowType: "drop",
    shadows: shadows.map((shadow) => {
      const blur = shadow.inset ? shadow.blur : Number((shadow.blur / 2).toFixed(4));

      return Object.assign({}, shadow, { blur });
    }),
  };
}

function applyEffects(input: Node, layer: Layer, omitted: Omissions): Layer {
  if (input.effects === undefined || input.effects.length === 0) return layer;
  const shadows: Shadow[] = [];
  const filters: LayerFilter[] = [];

  // Figma blur radius is 2x CSS standard deviation.
  const addBlur = (radius: number, target: "layer" | "backdrop", visible: boolean) =>
    filters.push(blurFilter(Number((radius / 2).toFixed(4)), target, visible));

  for (const raw of input.effects) {
    const parsed = decodeEffectItem(raw);

    if (Option.isNone(parsed)) {
      omitted.add("effects");
      continue;
    }

    const item = parsed.value;
    const kind = item.type;

    if (kind === "DROP_SHADOW" || kind === "INNER_SHADOW") {
      if (
        item.color === undefined ||
        (item.offset === undefined && item.radius === undefined) ||
        layer.group === true
      ) {
        omitted.add("effects");
        continue;
      }

      shadows.push({
        inset: kind === "INNER_SHADOW",
        visible: item.visible !== false,
        x: item.offset?.x ?? 0,
        y: item.offset?.y ?? 0,
        blur: Math.max(0, item.radius ?? 0),
        spread: item.spread ?? 0,
        color: hex(item.color),
        opacity: item.color.a ?? 1,
      });
    } else if (kind === "LAYER_BLUR" || kind === "FOREGROUND_BLUR") {
      if (item.radius === undefined || item.radius < 0 || !uniformBlur(item.blurType)) {
        omitted.add("effects");
        continue;
      }

      addBlur(item.radius, "layer", item.visible !== false);
    } else if (kind === "BACKGROUND_BLUR") {
      if (item.radius === undefined || item.radius < 0 || !uniformBlur(item.blurType)) {
        omitted.add("effects");
        continue;
      }

      addBlur(item.radius, "backdrop", item.visible !== false);
    } else if (kind === "GLASS") {
      omitted.add("glass effects");

      addBlur(Math.max(0, item.radius ?? 24), "backdrop", item.visible !== false);
    } else if (kind === "NOISE") {
      omitted.add("noise");
    } else if (kind === "TEXTURE") {
      omitted.add("texture");
    } else if (kind === "REPEAT") {
      omitted.add("repeat effects");
    } else if (kind === "SYMMETRY") {
      omitted.add("symmetry effects");
    } else {
      omitted.add("effects");
    }
  }

  let next = layer;

  if (shadows.length > 0) next = { ...next, ...figmaShadows(layer, shadows) };

  if (filters.length > 0) next = { ...next, filters };

  return next;
}

const figmaBlendModes: ReadonlyMap<string, NonNullable<Layer["blendMode"]>> = new Map([
  ["MULTIPLY", "multiply"],
  ["SCREEN", "screen"],
  ["OVERLAY", "overlay"],
  ["DARKEN", "darken"],
  ["LIGHTEN", "lighten"],
  ["COLOR_DODGE", "color-dodge"],
  ["COLOR_BURN", "color-burn"],
  ["HARD_LIGHT", "hard-light"],
  ["SOFT_LIGHT", "soft-light"],
  ["DIFFERENCE", "difference"],
  ["EXCLUSION", "exclusion"],
  ["HUE", "hue"],
  ["SATURATION", "saturation"],
  ["COLOR", "color"],
  ["LUMINOSITY", "luminosity"],
  ["LINEAR_DODGE", "plus-lighter"],
]);

function blendModeOf(
  value: string | undefined,
  omitted: Omissions,
): Layer["blendMode"] | undefined {
  if (value === undefined || value === "NORMAL" || value === "PASS_THROUGH") return undefined;
  const mapped = figmaBlendModes.get(value);

  if (mapped === undefined) omitted.add("blend modes");

  return mapped;
}

/** Plus Lighter exists only for whole layers here. Screen also adds light, but never past white. */
function fillBlendModeOf(
  value: string | undefined,
  omitted: Omissions,
): Layer["fillBlendMode"] | undefined {
  const mode = blendModeOf(value, omitted);

  if (mode !== "plus-lighter") return mode;
  omitted.add("blend modes");

  return "screen";
}

function alignment(value: string | undefined, omitted: Omissions): BasicAlign {
  if (value === "CENTER") return "center";

  if (value === "MAX" || value === "RIGHT" || value === "BOTTOM") return "end";

  if (value !== undefined && !["MIN", "LEFT", "TOP"].includes(value)) omitted.add("alignment");

  return "start";
}

function rowAlignment(value: string | undefined, omitted: Omissions): RowAlign {
  if (value === "BASELINE") return "baseline";

  return alignment(value, omitted);
}

function pin(value: string | undefined, omitted: Omissions) {
  if (value === "LEFT_RIGHT" || value === "TOP_BOTTOM" || value === "STRETCH") return "stretch";

  if (value === "SCALE") return "scale";

  return alignment(value, omitted);
}

const directions: ReadonlyMap<string, "row" | "column"> = new Map([
  ["HORIZONTAL", "row"],
  ["VERTICAL", "column"],
]);

type BuiltLayout = {
  readonly layout: Layout;
  readonly negativeGap?: number;
  readonly negativeLineGap?: number;
  readonly wrappedCompensated?: boolean;
};

function layout(input: Node, omitted: Omissions): BuiltLayout {
  const mode = input.layoutMode;

  if (mode !== undefined && !["NONE", "HORIZONTAL", "VERTICAL"].includes(mode))
    omitted.add("layout mode");

  const horizontal = input.horizontalPadding ?? input.padding ?? 0;
  const vertical = input.verticalPadding ?? input.padding ?? 0;
  let top = input.paddingTop ?? vertical;
  const right = input.paddingRight ?? horizontal;
  const bottom = input.paddingBottom ?? vertical;
  let left = input.paddingLeft ?? horizontal;
  const gap = input.itemSpacing ?? 0;

  const direction = directions.get(mode ?? "") ?? "free";

  const justify =
    input.primaryAxisAlignItems === "SPACE_BETWEEN"
      ? "space-between"
      : alignment(input.primaryAxisAlignItems, omitted);

  const isWrapped = input.layoutWrap === "WRAP";
  const lineGap = isWrapped ? (input.counterAxisSpacing ?? gap) : 0;
  let negativeGap: number | undefined;
  let negativeLineGap: number | undefined;
  let wrappedCompensated = false;

  if (direction === "row" || direction === "column") {
    if (!isWrapped) {
      if (gap < 0) negativeGap = gap;
    } else {
      if (gap < 0) {
        if (justify === "start") {
          negativeGap = gap;
          wrappedCompensated = true;

          if (direction === "row") left += Math.abs(gap);
          else top += Math.abs(gap);
        } else {
          omitted.add("negative spacing");
        }
      }

      if (lineGap < 0) {
        if (input.counterAxisAlignContent !== "SPACE_BETWEEN") {
          negativeLineGap = lineGap;
          wrappedCompensated = true;

          if (direction === "row") top += Math.abs(lineGap);
          else left += Math.abs(lineGap);
        } else {
          omitted.add("negative spacing");
        }
      }
    }
  }

  const wrap = isWrapped
    ? (() => {
        const wrapAlign =
          input.counterAxisAlignContent === "SPACE_BETWEEN" ? "space-between" : "start";

        return { enabled: true, gap: Math.max(0, lineGap), align: wrapAlign } as const;
      })()
    : undefined;

  const paddingSides =
    top === right && top === bottom && top === left ? undefined : { right, bottom, left };

  const result: Layout =
    direction === "row"
      ? {
          direction: "row",
          gap: Math.max(0, gap),
          padding: top,
          align: rowAlignment(input.counterAxisAlignItems, omitted),
          justify,
          ...(wrap !== undefined && { wrap }),
          ...(paddingSides !== undefined && { paddingSides }),
        }
      : {
          direction,
          gap: Math.max(0, gap),
          padding: top,
          align: alignment(input.counterAxisAlignItems, omitted),
          justify,
          ...(wrap !== undefined && { wrap }),
          ...(paddingSides !== undefined && { paddingSides }),
        };

  return {
    layout: result,
    ...(negativeGap !== undefined && { negativeGap }),
    ...(negativeLineGap !== undefined && { negativeLineGap }),
    ...(wrappedCompensated && { wrappedCompensated }),
  };
}

function sizing(
  value: string | undefined,
  minRaw: number | undefined,
  maxRaw: number | undefined,
  omitted: Omissions,
): NonNullable<Layer["widthSizing"]> {
  const mode = value?.toLowerCase();

  if (value !== undefined && !["HUG", "FILL", "FIXED"].includes(value)) omitted.add("sizing");

  const min = minRaw !== undefined && minRaw > 0 ? minRaw : null;

  const max = maxRaw !== undefined && maxRaw > 0 && (min === null || maxRaw >= min) ? maxRaw : null;

  return {
    mode: mode === "hug" || mode === "fill" ? mode : "fixed",
    min,
    max,
  };
}

function textTransformOf(value: string | undefined): Typography["transform"] {
  if (value === "UPPER") return "uppercase";

  if (value === "LOWER") return "lowercase";

  if (value === "TITLE") return "capitalize";

  return "none";
}

function textDecorationOf(value: string | undefined): Typography["decoration"] {
  if (value === "UNDERLINE") return "underline";

  if (value === "STRIKETHROUGH") return "line-through";

  return "none";
}

function buildTextRuns(
  characters: string,
  input: Node,
  baseFontSize: number,
  baseWeight: number,
  baseItalic: boolean,
  baseFamily: Typography["family"],
  omitted: Omissions,
): readonly TextRun[] | undefined {
  const overrides = input.characterStyleOverrides;

  if (overrides === undefined || overrides.length === 0) return undefined;
  const table = input.styleOverrideTable;

  if (table === undefined) {
    omitted.add("mixed text styles");

    return undefined;
  }

  let runs: readonly TextRun[] = [];
  let index = 0;

  while (index < characters.length && index < overrides.length) {
    const rawId = overrides[index];
    let end = index + 1;

    while (end < characters.length && end < overrides.length && overrides[end] === rawId) {
      end += 1;
    }

    const styleId = Predicate.isNumber(rawId) && Number.isInteger(rawId) ? rawId : 0;

    if (styleId > 0) {
      const entry = table[String(styleId)];

      if (entry === undefined) {
        omitted.add("mixed text styles");
      } else {
        const rounded =
          entry.fontWeight !== undefined ? Math.round(clamp(entry.fontWeight, 1, 1000)) : undefined;

        const weight = rounded !== undefined && rounded !== baseWeight ? rounded : undefined;

        const bold =
          rounded !== undefined && rounded >= 700 !== baseWeight >= 700
            ? rounded >= 700
            : undefined;

        const italic =
          entry.italic !== undefined && entry.italic !== baseItalic ? entry.italic : undefined;

        const decoration =
          entry.textDecoration !== undefined ? textDecorationOf(entry.textDecoration) : undefined;

        const solid = entry.fills?.findLast(
          (item) => item.type === "SOLID" && item.visible !== false,
        );

        const runColor = solid?.color !== undefined ? hex(solid.color) : undefined;

        const safeUrl =
          entry.hyperlink?.url !== undefined ? decodeSafeUrl(entry.hyperlink.url) : Option.none();

        const href = Option.isSome(safeUrl) ? safeUrl.value : undefined;

        if (
          (entry.fontSize !== undefined && entry.fontSize !== baseFontSize) ||
          (entry.fontFamily !== undefined && webFontFor(entry.fontFamily) !== baseFamily)
        ) {
          omitted.add("mixed text styles");
        }

        const stylePatch: TextStylePatch = {
          ...(weight !== undefined && { weight }),
          ...(bold !== undefined && { bold }),
          ...(italic !== undefined && { italic }),
          ...(decoration !== undefined && { decoration }),
          ...(runColor !== undefined && { color: runColor }),
          ...(href !== undefined && { href }),
        };

        runs = styleRange(characters, runs, index, end, stylePatch);
      }
    }

    index = end;
  }

  return runs.length > 0 && validTextRuns(characters, runs) ? runs : undefined;
}

const figmaVerticalAligns: ReadonlyMap<string, NonNullable<Layer["verticalAlign"]>> = new Map([
  ["CENTER", "middle"],
  ["BOTTOM", "bottom"],
]);

function label(input: Node, base: Layer, omitted: Omissions): Layer | undefined {
  if (input.characters === undefined) return undefined;
  const style = { ...input, ...input.style };
  const family = style.fontFamily === undefined ? "Inter Variable" : webFontFor(style.fontFamily);

  if (family === undefined) omitted.add("unavailable fonts");
  const resolvedFamily = family ?? "Inter Variable";
  const weight = Math.round(clamp(style.fontWeight ?? 400, 1, 1000));
  const italic = style.italic ?? false;
  const fontSize = style.fontSize ?? 16;
  const align = style.textAlignHorizontal?.toLowerCase() ?? "left";

  if (!["left", "center", "right", "justify", "justified"].includes(align))
    omitted.add("text alignment");

  const verticalAlign = figmaVerticalAligns.get(style.textAlignVertical ?? "TOP");
  const horizontal = align === "justified" || align === "justify" ? "justify" : "left";

  const lineHeight =
    style.lineHeightPx !== undefined
      ? String(style.lineHeightPx) + "px"
      : style.lineHeightPercentFontSize !== undefined
        ? String(style.lineHeightPercentFontSize) + "%"
        : "1.2";

  const letterSpacing =
    style.letterSpacingUnit === "PERCENT"
      ? String(style.letterSpacing ?? 0) + "%"
      : String(style.letterSpacing ?? 0) + "px";

  const text: Typography = {
    ...typographyOf(base),
    family: resolvedFamily,
    weight,
    italic,
    lineHeight,
    letterSpacing,
    align: align === "center" || align === "right" ? align : horizontal,
    transform: textTransformOf(style.textCase),
    decoration: textDecorationOf(style.textDecoration),
  };

  const runs = buildTextRuns(
    input.characters,
    input,
    fontSize,
    weight,
    italic,
    resolvedFamily,
    omitted,
  );

  // Truncated Figma text layers arrive with hug height per reference behaviour.
  const truncated =
    input.textTruncation === "ENDING" ||
    input.textAutoResize === "TRUNCATE" ||
    (input.maxLines !== undefined && input.maxLines > 0);

  const heightSizing = truncated
    ? {
        mode: "hug" as const,
        min: base.heightSizing?.min ?? null,
        max: base.heightSizing?.max ?? null,
      }
    : base.heightSizing;

  return {
    ...base,
    text: input.characters,
    fontSize,
    bold: weight >= 700,
    typography: text,
    ...(verticalAlign !== undefined && { verticalAlign }),
    ...(heightSizing !== undefined && { heightSizing }),
    ...(runs !== undefined && { runs }),
  };
}

function vectorGeometry(input: Node) {
  return (input.fillGeometry?.length ?? 0) > 0 ? input.fillGeometry : input.strokeGeometry;
}

const lineCaps = new Map([
  ["NONE", "butt"],
  ["ROUND", "round"],
  ["SQUARE", "square"],
  // The arrowhead is part of the outline.
  ["ARROW_LINES", "butt"],
] as const);

const lineJoins = new Map([
  ["MITER", "miter"],
  ["ROUND", "round"],
  ["BEVEL", "bevel"],
] as const);

/** Read a value whose key comes from outside data. */
function lookup<T>(table: ReadonlyMap<string, T>, key: string | undefined): T | undefined {
  return key === undefined ? undefined : table.get(key);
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
  const lineCap = lookup(lineCaps, input.strokeCap);
  const lineJoin = lookup(lineJoins, input.strokeJoin);

  if (input.strokeCap !== undefined && lineCap === undefined) omitted.add("line end shapes");

  if ((input.type === "STAR" || input.type === "REGULAR_POLYGON") && (input.cornerRadius ?? 0) > 0)
    omitted.add("rounded corners on stars and polygons");

  return {
    ...base,
    kind: "Path",
    path: {
      width: base.width,
      height: base.height,
      ...first,
      subpaths,
      fillRule,
      ...(lineCap !== undefined && { lineCap }),
      ...(lineJoin !== undefined && { lineJoin }),
    },
  };
}

function convert(input: Node, base: Layer, omitted: Omissions) {
  const corners = input.rectangleCornerRadii;

  const radius = corners
    ? {
        topLeft: Math.max(0, corners[0]),
        topRight: Math.max(0, corners[1]),
        bottomRight: Math.max(0, corners[2]),
        bottomLeft: Math.max(0, corners[3]),
      }
    : Math.max(0, input.cornerRadius ?? 0);

  switch (input.type) {
    case "TEXT":
      return label(input, base, omitted);
    case "VECTOR":
    case "LINE":
    case "STAR":
    case "REGULAR_POLYGON":
    case "BOOLEAN_OPERATION":
      return vector(input, base, omitted);
    case "RECTANGLE":
    case "ROUNDED_RECTANGLE":
      return { ...base, radius };
    case "ELLIPSE":
      return base;
    case "GROUP":
      if ((input.fills?.length ?? 0) > 0 || (input.strokes?.length ?? 0) > 0) {
        return { ...base, overflow: "visible" } as const;
      }

      return { ...base, group: true, overflow: "visible" } as const;
    default: {
      if (input.type !== "FRAME" && input.type !== "SLOT") omitted.add("component links");
      const built = layout(input, omitted);

      return {
        ...base,
        radius,
        layout: built.layout,
        overflow: input.clipsContent === true ? "hidden" : "visible",
      } as const;
    }
  }
}

const kinds: ReadonlyMap<string, Layer["kind"]> = new Map([
  ["FRAME", "Frame"],
  ["GROUP", "Frame"],
  ["COMPONENT", "Frame"],
  ["COMPONENT_SET", "Frame"],
  ["SYMBOL", "Frame"],
  ["INSTANCE", "Frame"],
  ["SLOT", "Frame"],
  ["RECTANGLE", "Rectangle"],
  ["ROUNDED_RECTANGLE", "Rectangle"],
  ["ELLIPSE", "Ellipse"],
  ["TEXT", "Text"],
  ["VECTOR", "Path"],
  ["LINE", "Path"],
  ["STAR", "Path"],
  ["REGULAR_POLYGON", "Path"],
  ["BOOLEAN_OPERATION", "Path"],
]);

type Parent = {
  readonly layer: Layer;
  readonly origin: Point;
  readonly negativeGap?: number;
  readonly negativeLineGap?: number;
  readonly wrappedCompensated?: boolean;
  inFlowSeen: number;
};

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

const combinable = new Set([
  "RECTANGLE",
  "ROUNDED_RECTANGLE",
  "ELLIPSE",
  "VECTOR",
  "LINE",
  "STAR",
  "REGULAR_POLYGON",
  "TEXT",
  "BOOLEAN_OPERATION",
]);

/** A copied boolean shape has no outline of its own, only its pieces. */
function isUnresolvedBoolean(input: Node) {
  return (
    input.type === "BOOLEAN_OPERATION" &&
    (input.vectorPaths?.length ?? 0) === 0 &&
    (vectorGeometry(input)?.length ?? 0) === 0 &&
    (input.children?.length ?? 0) > 0
  );
}

/** Paint a piece like the combined shape. Figma ignores the piece's own paint. */
function booleanPiece(input: Node, piece: Node, index: number): Node {
  if (!combinable.has(piece.type)) return piece;
  // Without an outline, leaving out the cut is closer than painting the cutter.
  const cut = input.booleanOperation === "SUBTRACT" && index > 0;

  return {
    ...piece,
    fills: input.fills ?? [],
    strokes: [],
    effects: [],
    opacity: 1,
    blendMode: "NORMAL",
    visible: !cut && piece.visible !== false,
  };
}

/** Keep a boolean shape as a group in the right place, with editable pieces. */
function booleanGroup(input: Node, omitted: Omissions): Node {
  if (input.booleanOperation !== "UNION") omitted.add("subtracted, intersected or excluded shapes");

  if (input.strokes?.some((stroke) => stroke.visible !== false) === true)
    omitted.add("strokes on combined shapes");

  return { ...input, type: "GROUP", fills: [], strokes: [] };
}

type PendingEntry = {
  readonly input: Node;
  readonly parent?: Parent;
  readonly hiddenByMask: boolean;
};

function queueChildren(children: readonly Node[], parent: Parent | undefined): PendingEntry[] {
  const entries: PendingEntry[] = [];
  let maskActive = false;

  for (const child of children) {
    if (child.isMask === true) maskActive = true;
    entries.push(
      parent
        ? { input: child, parent, hiddenByMask: maskActive }
        : { input: child, hiddenByMask: maskActive },
    );
  }

  return entries.toReversed();
}

function formatNegativePx(value: number): string {
  const clean = Number(value.toFixed(4));

  return String(Object.is(clean, -0) ? 0 : clean) + "px";
}

function applyParentNegativeSpacing(layer: Layer, parent: Parent | undefined): Layer {
  if (parent === undefined || layer.hidden || layer.pins != null) return layer;

  const direction = parent.layer.layout?.direction;

  if (direction !== "row" && direction !== "column") return layer;

  const index = parent.inFlowSeen;
  parent.inFlowSeen += 1;

  const entries = new Map<string, string>(Object.entries(layer.otherStyles ?? {}));
  let changed = false;

  if (parent.negativeGap !== undefined && (parent.wrappedCompensated === true || index > 0)) {
    entries.set(negativeGapProperty(direction), formatNegativePx(parent.negativeGap));
    changed = true;
  }

  if (parent.negativeLineGap !== undefined && parent.wrappedCompensated === true) {
    const crossProp = direction === "row" ? "margin-top" : "margin-left";
    entries.set(crossProp, formatNegativePx(parent.negativeLineGap));
    changed = true;
  }

  if (!changed) return layer;
  const next = Object.fromEntries(entries);

  if (!Schema.is(OtherStyles)(next)) return layer;

  return { ...layer, otherStyles: next };
}

const pageLayers = Effect.fn("figma.layers")(function* (
  roots: readonly Node[],
  fresh: () => LayerId,
  omitted: Omissions,
  missingImages: MissingFigmaImage[],
) {
  const layers: Layer[] = [];
  const pending: PendingEntry[] = queueChildren(roots, undefined);

  while (pending.length) {
    const entry = pending.pop();

    if (!entry) break;
    const { input: source, parent, hiddenByMask } = entry;
    const unresolved = isUnresolvedBoolean(source);
    const input = unresolved ? booleanGroup(source, omitted) : source;
    const kind = kinds.get(input.type);
    let nextParent = parent;

    if (!kind) omitted.add("unsupported nodes");
    else if (
      kind === "Path" &&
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

      if (input.isMask === true) omitted.add("masks");
      const blendMode = blendModeOf(input.blendMode, omitted);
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

      const properties: Layer = {
        ...base,
        name: input.name ?? kind,
        hidden: input.visible === false || hiddenByMask,
        locked: input.locked === true,
        rotation: pose.rotation,
        opacity: input.opacity ?? 1,
        ...(blendMode !== undefined && { blendMode }),
        widthSizing: sizing(input.layoutSizingHorizontal, input.minWidth, input.maxWidth, omitted),
        heightSizing: sizing(input.layoutSizingVertical, input.minHeight, input.maxHeight, omitted),
        pins: pinned
          ? {
              horizontal: pin(input.constraints?.horizontal, omitted),
              vertical: pin(input.constraints?.vertical, omitted),
            }
          : null,
      };

      const converted = convert(input, properties, omitted);

      if (!converted) return yield* invalid();
      const painted = surface(input, converted, omitted, missingImages);

      if (!painted || (kind !== "Frame" && (input.children?.length ?? 0) > 0))
        return yield* invalid();
      const layer = applyParentNegativeSpacing(applyEffects(input, painted, omitted), parent);
      layers.push(layer);

      const frameSpacing =
        kind === "Frame" && input.type !== "GROUP" ? layout(input, new Set()) : undefined;

      nextParent = {
        layer,
        origin: box ?? { x: (parent?.origin.x ?? 0) + pose.x, y: (parent?.origin.y ?? 0) + pose.y },
        ...(frameSpacing?.negativeGap !== undefined && { negativeGap: frameSpacing.negativeGap }),
        ...(frameSpacing?.negativeLineGap !== undefined && {
          negativeLineGap: frameSpacing.negativeLineGap,
        }),
        ...(frameSpacing?.wrappedCompensated === true && { wrappedCompensated: true }),
        inFlowSeen: 0,
      };
    }

    const decodedChildren = yield* Effect.forEach(input.children ?? [], (child) =>
      decodeNode(child),
    );

    const children = unresolved
      ? decodedChildren.map((piece, index) => booleanPiece(source, piece, index))
      : decodedChildren;

    for (const queued of queueChildren(children, nextParent)) {
      pending.push(queued);
    }
  }

  return layers;
});

function summarizeMissingImages(missingImages: readonly MissingFigmaImage[], omitted: Omissions) {
  if (missingImages.length === 0) return;
  const uniqueNames: string[] = [];
  const seen = new Set<string>();

  for (const item of missingImages) {
    const labelName = item.layerName.trim() || "Image";

    if (!seen.has(labelName)) {
      seen.add(labelName);
      uniqueNames.push(labelName);
    }
  }

  const preview =
    uniqueNames.length <= 3
      ? uniqueNames.join(", ")
      : uniqueNames.slice(0, 3).join(", ") + " and " + String(uniqueNames.length - 3) + " more";

  omitted.add("missing images (" + preview + ")");
}

function sceneRoots(data: typeof exportData.Type): readonly Node[] {
  if ("document" in data) return [data.document];

  if ("type" in data) return [data];

  if (!("nodes" in data)) return data;
  const { nodes } = data;

  if (isNodeList(nodes)) return nodes;

  return Object.values(nodes).map((entry) => entry.document);
}

/** Shared converter turning normalized Figma scene roots into Draftroom pages and diagnostics. */
export const importFigmaRoots = Effect.fn("figma.importRoots")(
  function* (
    roots: readonly FigmaSceneNode[],
    fresh: () => LayerId,
    options?: { readonly name?: string; readonly initialOmissions?: readonly string[] },
  ) {
    const omitted: Omissions = new Set(options?.initialOmissions);
    const missingImages: MissingFigmaImage[] = [];
    const pages: DesignFile["pages"][number][] = [];
    const [root] = roots;
    const name = options?.name ?? root?.name ?? "Figma import";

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
      const layers = yield* pageLayers(canvas.nodes, fresh, omitted, missingImages);
      pages.push({ id, name: canvas.name || "Canvas", layers });
    }

    summarizeMissingImages(missingImages, omitted);
    const active = pages.find((page) => page.layers.length > 0);

    if (!active || !Arr.isArrayNonEmpty(pages)) return yield* invalid();

    const design = yield* designSchema
      .makeEffect({
        version: 2,
        name,
        activePageId: active.id,
        pages,
      })
      .pipe(Effect.mapError(invalid));

    const result: FigmaImportResult = { design, omissions: [...omitted], missingImages };

    return result;
  },
  Effect.catchTag("SchemaError", () => Effect.fail(invalid())),
);

/** Convert a REST file, selected-node response or exported subtree before publishing any layers. */
export const importFigma = Effect.fn("figma.import")(
  function* (source: string, fresh: () => LayerId) {
    const data = yield* decodeExport(source);
    const roots = sceneRoots(data);
    const name = "name" in data ? data.name : undefined;

    return yield* importFigmaRoots(roots, fresh, name === undefined ? undefined : { name });
  },
  Effect.catchTag("SchemaError", () => Effect.fail(invalid())),
);
