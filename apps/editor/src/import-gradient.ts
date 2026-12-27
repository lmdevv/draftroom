import { parseGradientCss, type GradientBox } from "@draftroom/core";
import { importColor } from "./import-paint.ts";
import type { Gradient } from "./gradients.ts";

/** Decode CSS gradient syntax, resolving browser colors and optional pixel radial radii against `box`. */
export function importGradient(image: string, box?: GradientBox): Gradient | undefined {
  return parseGradientCss(image, importColor, box);
}
