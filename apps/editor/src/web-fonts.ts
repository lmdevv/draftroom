import { matchFontWeight, webFontFor, webFonts, type Typography } from "@draftroom/core";

export { webFontFor, webFonts, type WebFamily } from "@draftroom/core";

/** Keep weight edits within the face's axis, static weights, or standard presets for generic fonts. */
export function editedWeight(family: Typography["family"], weight: number) {
  const face = webFontFor(family);

  if (face === undefined) return Math.min(900, Math.max(100, weight));
  const info = webFonts[face];
  const clamped = Math.min(info.max, Math.max(info.min, weight));

  return !info.variable && "weights" in info ? matchFontWeight(clamped, info.weights) : clamped;
}
