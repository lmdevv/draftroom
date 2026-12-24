import { Predicate } from "effect";
import type { Patch } from "./index.ts";
import type { Layer, LayerId } from "./model.ts";

const defaultStroke: NonNullable<Layer["border"]> = { color: "#202124", width: 0 };

/** Returns the stroke only when it is enabled and has a positive width. */
export function visibleStroke(stroke: Layer["border"]): Layer["border"] {
  if (stroke === undefined || stroke.enabled === false || stroke.width <= 0) return undefined;

  return stroke;
}

/** Reads a layer's outline paint (`textStroke` for text, `border` otherwise), defaulting to a zero-width stroke. */
export function strokeOf(layer: Layer): NonNullable<Layer["border"]> {
  return (layer.kind === "Text" ? layer.textStroke : layer.border) ?? defaultStroke;
}

/** Builds a sparse patch targeting the layer's stroke field without touching text box borders. */
export function strokePatch(layer: Layer, stroke: NonNullable<Layer["border"]>): Patch {
  return layer.kind === "Text" ? { textStroke: stroke } : { border: stroke };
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

    const width = fillVisible ? (stroke.width > 0 ? stroke.width : 1) : stroke.width;

    const base = { color: layer.fill, width, enabled: fillVisible };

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

export type PaintChannel = "fill" | "stroke";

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
    } else {
      const stroke = strokeOf(layer);

      if (visibleStroke(stroke)?.color.toLowerCase() !== color.toLowerCase()) {
        const width = stroke.width > 0 ? stroke.width : 1;

        const nextStroke: NonNullable<Layer["border"]> =
          stroke.opacity === undefined
            ? { width, color }
            : { width, color, opacity: stroke.opacity };

        edits.set(layer.id, strokePatch(layer, nextStroke));
      }
    }
  }

  return edits;
}
