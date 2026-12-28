import { Predicate, Struct } from "effect";
import type { Patch } from "./index.ts";
import type { Border, BorderEdge, Layer, LayerId, TextStroke, TextStrokeOrder } from "./model.ts";
import { outlineOf, visibleOutline } from "./outline.ts";
import { canStyleLayer, isFillEnabled } from "./svg-group.ts";

const defaultStroke: Border = { color: "#000000", width: 0 };

/** Resolve a text stroke's paint order relative to the glyph fill. Omitted means below. */
export function textStrokeOrderOf(stroke: Layer["textStroke"]): TextStrokeOrder {
  return stroke?.order === "above" ? "above" : "below";
}

/** Whether a single border edge is visible and has a positive width. */
export function edgeVisible(edge: Pick<BorderEdge, "width" | "visible">): boolean {
  return edge.visible !== false && edge.width > 0;
}

/** Returns the stroke only when it is enabled and at least one side is visible with positive width. */
export function visibleStroke<T extends Border | TextStroke>(stroke: T | undefined): T | undefined {
  if (stroke === undefined || stroke.enabled === false) return undefined;

  if (!("sides" in stroke)) return edgeVisible(stroke) ? stroke : undefined;

  if (
    !edgeVisible(stroke) &&
    !edgeVisible(stroke.sides.right) &&
    !edgeVisible(stroke.sides.bottom) &&
    !edgeVisible(stroke.sides.left)
  )
    return undefined;

  return stroke;
}

/** Reads a layer's outline paint (`textStroke` for text, `border` otherwise), defaulting to a zero-width stroke. */
export function strokeOf(layer: Layer): Border & { readonly order?: TextStrokeOrder } {
  return (layer.kind === "Text" ? layer.textStroke : layer.border) ?? defaultStroke;
}

/** Builds a sparse patch targeting the layer's stroke field without touching text box borders. */
export function strokePatch(
  layer: Layer,
  stroke: Border & { readonly order?: TextStrokeOrder },
): Patch {
  if (layer.kind === "Text") {
    const picked = Struct.omit(stroke, ["placement", "style", "sides", "visible", "order"]);

    return {
      textStroke: stroke.order === "above" ? { ...picked, order: "above" } : picked,
    };
  }

  return { border: Struct.omit(stroke, ["order"]) };
}

/** The fields that borders and outlines share. */
function linePaint({ width, color, colorToken, opacity, enabled }: Border): Border {
  return {
    width,
    color,
    ...(colorToken !== undefined && { colorToken }),
    ...(opacity !== undefined && { opacity }),
    ...(enabled !== undefined && { enabled }),
  };
}

/**
 * Paper strokes with an outline, which keeps the layout still, unless the layer has a border. A
 * border that an earlier swap turned off still counts, so that the next swap restores it. A path
 * always strokes its border.
 */
function swapTarget(layer: Layer) {
  const { border, outline } = layer;
  const drawn = border && visibleStroke(Struct.omit(border, ["enabled"]));

  const outlined =
    layer.kind !== "Text" &&
    layer.path === undefined &&
    drawn === undefined &&
    (border === undefined || visibleOutline(outline) !== undefined);

  if (!outlined)
    return {
      stroke: strokeOf(layer),
      patch: (stroke: Border & { readonly order?: TextStrokeOrder }) => strokePatch(layer, stroke),
    };

  return {
    stroke: linePaint(layer.outline ?? defaultStroke),
    patch: (stroke: Border): Patch => ({
      outline: {
        ...Struct.omit(outlineOf(layer.outline), ["opacity", "colorToken"]),
        ...linePaint(stroke),
      },
    }),
  };
}

/**
 * Computes sparse paint-swap patches for already-filtered editable roots, exchanging solid fill
 * and stroke colors, opacities and visibility while preserving positive stroke widths.
 * Layers with gradient fills are skipped without losing their gradient data.
 */
export function swapPaints(
  layers: readonly Layer[],
  svgGroups?: ReadonlySet<LayerId>,
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();

  for (const layer of layers) {
    if (
      !canStyleLayer(layer, svgGroups) ||
      layer.locked ||
      layer.hidden ||
      !Predicate.isString(layer.fill)
    )
      continue;

    const { stroke, patch: writeStroke } = swapTarget(layer);
    const fillVisible = isFillEnabled(layer);
    const strokeVisible = visibleStroke(stroke) !== undefined;

    if (!fillVisible && !strokeVisible) continue;

    if (
      fillVisible &&
      strokeVisible &&
      layer.fill.toLowerCase() === stroke.color.toLowerCase() &&
      layer.fillToken === stroke.colorToken &&
      (layer.fillOpacity ?? 1) === (stroke.opacity ?? 1)
    ) {
      continue;
    }

    const width = fillVisible && stroke.width === 0 && !stroke.sides ? 1 : stroke.width;

    const base = {
      ...Struct.omit(stroke, ["opacity", "colorToken"]),
      color: layer.fill,
      ...(layer.fillToken !== undefined && { colorToken: layer.fillToken }),
      width,
      enabled: fillVisible,
    };

    const nextStroke =
      layer.fillOpacity === undefined ? base : { ...base, opacity: layer.fillOpacity };

    const patch: Patch = {
      fill: stroke.color,
      ...(stroke.colorToken !== undefined && { fillToken: stroke.colorToken }),
      fillEnabled: strokeVisible,
      ...writeStroke(nextStroke),
    };

    const nextFillOpacity = stroke.opacity ?? (layer.fillOpacity === undefined ? undefined : 1);
    edits.set(
      layer.id,
      nextFillOpacity === undefined ? patch : { ...patch, fillOpacity: nextFillOpacity },
    );
  }

  return edits;
}

export type PaintChannel = "fill" | "stroke" | "outline" | "right" | "bottom" | "left";

/** Set one solid color across editable roots without changing unrelated paint settings. */
export function paintEdits(
  layers: readonly Layer[],
  channel: PaintChannel,
  color: string,
  svgGroups?: ReadonlySet<LayerId>,
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();

  for (const layer of layers) {
    if (!canStyleLayer(layer, svgGroups) || layer.hidden || layer.locked) continue;

    if (channel === "fill") {
      if (
        !isFillEnabled(layer) ||
        !Predicate.isString(layer.fill) ||
        layer.fill.toLowerCase() !== color.toLowerCase()
      )
        edits.set(layer.id, { fill: color, fillEnabled: true });
    } else if (channel === "outline") {
      const outline = outlineOf(layer.outline);

      if (
        visibleOutline(outline)?.color.toLowerCase() !== color.toLowerCase() ||
        outline.width === 0 ||
        outline.colorToken !== undefined
      ) {
        edits.set(layer.id, {
          outline: {
            ...Struct.omit(outline, ["colorToken"]),
            width: outline.width || 1,
            color,
            enabled: true,
          },
        });
      }
    } else if (channel !== "stroke") {
      const border = layer.border;

      if (!border?.sides || layer.kind === "Text") continue;
      const side = border.sides[channel];

      if (
        side.color.toLowerCase() !== color.toLowerCase() ||
        side.width === 0 ||
        side.visible === false ||
        border.enabled === false ||
        side.colorToken !== undefined
      )
        edits.set(layer.id, {
          border: {
            ...border,
            enabled: true,
            sides: {
              ...border.sides,
              [channel]: {
                ...Struct.omit(side, ["visible", "colorToken"]),
                color,
                width: side.width || 1,
              },
            },
          },
        });
    } else {
      const stroke = strokeOf(layer);

      if (
        visibleStroke(stroke)?.color.toLowerCase() !== color.toLowerCase() ||
        stroke.width === 0 ||
        stroke.visible === false ||
        stroke.colorToken !== undefined
      ) {
        const width = stroke.width || 1;

        const nextStroke = {
          ...Struct.omit(stroke, ["enabled", "visible", "colorToken"]),
          width,
          color,
        };

        edits.set(layer.id, strokePatch(layer, nextStroke));
      }
    }
  }

  return edits;
}
