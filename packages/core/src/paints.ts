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
 * and stroke colors together with their visibility while preserving positive stroke widths.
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

    if (fillVisible && strokeVisible && layer.fill.toLowerCase() === stroke.color.toLowerCase()) {
      continue;
    }

    const nextStroke: NonNullable<Layer["border"]> = {
      color: layer.fill,
      width: fillVisible ? (stroke.width > 0 ? stroke.width : 1) : stroke.width,
      enabled: fillVisible,
    };

    edits.set(layer.id, {
      fill: stroke.color,
      fillEnabled: strokeVisible,
      ...strokePatch(layer, nextStroke),
    });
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

      if (visibleStroke(stroke)?.color.toLowerCase() !== color.toLowerCase())
        edits.set(
          layer.id,
          strokePatch(layer, { width: stroke.width > 0 ? stroke.width : 1, color }),
        );
    }
  }

  return edits;
}
