import { Predicate } from "effect";
import type { Box } from "@draftroom/core";

type Target = { readonly axis: "width" | "height"; readonly pixels: number };

export type RasterSize = number | Target;

export type ExportSize = 1 | 2 | 3 | Target;

/** Resolve against the final rotated bounds so the inspector, clipboard and file agree. */
export function imageDimensions(bounds: Pick<Box, "width" | "height">, size: RasterSize) {
  if (Predicate.isNumber(size))
    return { width: Math.round(bounds.width * size), height: Math.round(bounds.height * size) };

  const { axis, pixels } = size;
  const other = axis === "width" ? "height" : "width";
  const linked = Math.max(1, Math.round(pixels * (bounds[other] / bounds[axis])));

  return axis === "width" ? { width: pixels, height: linked } : { width: linked, height: pixels };
}

export function sizeLabel(size: ExportSize) {
  return Predicate.isNumber(size)
    ? String(size) + "×"
    : String(size.pixels) + (size.axis === "width" ? " px wide" : " px high");
}
