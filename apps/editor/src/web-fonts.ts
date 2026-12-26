import { webFontFor, webFonts, type Typography } from "@draftroom/core";

export { webFontFor, webFonts, type WebFamily } from "@draftroom/core";

/** Keep weight edits within the face's axis and the standard presets for generic fonts. */
export function editedWeight(family: Typography["family"], weight: number) {
  const face = webFontFor(family);
  const { min, max } = face === undefined ? { min: 100, max: 900 } : webFonts[face];

  return Math.min(max, Math.max(min, weight));
}
