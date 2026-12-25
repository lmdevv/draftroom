import { Predicate, Struct } from "effect";
import type { Patch } from "./index.ts";
import type { Layer, LayerId } from "./model.ts";
import { outlineOf, visibleOutline } from "./outline.ts";

const defaultStroke: NonNullable<Layer["border"]> = { color: "#202124", width: 0 };

/** Returns the stroke only when it is enabled and has a positive width. */
export function visibleStroke(stroke: Layer["border"]): Layer["border"] {
  if (
    stroke === undefined ||
    stroke.enabled === false ||
    (stroke.width <= 0 && !Object.values(stroke.sides ?? {}).some((side) => side.width > 0))
  )
    return undefined;

  return stroke;
}

/** Reads a layer's outline paint (`textStroke` for text, `border` otherwise), defaulting to a zero-width stroke. */
export function strokeOf(layer: Layer): NonNullable<Layer["border"]> {
  return (layer.kind === "Text" ? layer.textStroke : layer.border) ?? defaultStroke;
}

/** Builds a sparse patch targeting the layer's stroke field without touching text box borders. */
export function strokePatch(layer: Layer, stroke: NonNullable<Layer["border"]>): Patch {
  return layer.kind === "Text"
    ? { textStroke: Struct.omit(stroke, ["placement", "style", "sides"]) }
    : { border: stroke };
}

/**
 * Computes sparse paint-swap patches for already-filtered editable roots, exchanging solid fill
 * and stroke colors, opacities and visibility while preserving positive stroke widths.
 * Layers with gradient fills are skipped without losing their gradient data.
 */
export function swapPaints(layers: readonly Layer[]): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();

  for (const layer of layers) {
    if (layer.group === true || layer.locked || layer.hidden || !Predicate.isString(layer.fill))
      continue;

    const stroke = strokeOf(layer);
    const fillVisible = layer.fillEnabled !== false;
    const strokeVisible = visibleStroke(stroke) !== undefined;

    if (!fillVisible && !strokeVisible) continue;

    if (
      fillVisible &&
      strokeVisible &&
      layer.fill.toLowerCase() === stroke.color.toLowerCase() &&
      (layer.fillOpacity ?? 1) === (stroke.opacity ?? 1)
    ) {
      continue;
    }

    const width = fillVisible && stroke.width === 0 && !stroke.sides ? 1 : stroke.width;

    const base = {
      ...Struct.omit(stroke, ["opacity"]),
      color: layer.fill,
      width,
      enabled: fillVisible,
    };

    const nextStroke =
      layer.fillOpacity === undefined ? base : { ...base, opacity: layer.fillOpacity };

    const patch = {
      fill: stroke.color,
      fillEnabled: strokeVisible,
      ...strokePatch(layer, nextStroke),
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
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();

  for (const layer of layers) {
    if (layer.group === true || layer.hidden || layer.locked) continue;

    if (channel === "fill") {
      if (
        layer.fillEnabled === false ||
        !Predicate.isString(layer.fill) ||
        layer.fill.toLowerCase() !== color.toLowerCase()
      )
        edits.set(layer.id, { fill: color, fillEnabled: true });
    } else if (channel === "outline") {
      const outline = outlineOf(layer.outline);

      if (
        visibleOutline(outline)?.color.toLowerCase() !== color.toLowerCase() ||
        outline.width === 0
      ) {
        edits.set(layer.id, {
          outline: { ...outline, width: outline.width || 1, color, enabled: true },
        });
      }
    } else if (channel !== "stroke") {
      const border = layer.border;

      if (!border?.sides || layer.kind === "Text") continue;
      const side = border.sides[channel];

      if (
        side.color.toLowerCase() !== color.toLowerCase() ||
        side.width === 0 ||
        border.enabled === false
      )
        edits.set(layer.id, {
          border: {
            ...border,
            enabled: true,
            sides: { ...border.sides, [channel]: { ...side, color, width: side.width || 1 } },
          },
        });
    } else {
      const stroke = strokeOf(layer);

      if (
        visibleStroke(stroke)?.color.toLowerCase() !== color.toLowerCase() ||
        stroke.width === 0
      ) {
        const width = stroke.width || 1;

        const nextStroke = { ...Struct.omit(stroke, ["enabled"]), width, color };

        edits.set(layer.id, strokePatch(layer, nextStroke));
      }
    }
  }

  return edits;
}
