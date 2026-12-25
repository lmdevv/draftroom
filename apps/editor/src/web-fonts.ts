import { webFontFamilies, type Typography } from "@draftroom/core";

/** Bundled CSS family names, also used to index the lazy export modules. */
export type WebFamily = (typeof webFontFamilies)[number];

type WeightRange = { readonly min: number; readonly max: number };

/** Weight axes match the normal and italic faces shipped by Fontsource. */
export const webFonts = {
  "Inter Variable": { label: "Inter", min: 100, max: 900, stack: "Inter Variable" },
  "Source Serif 4 Variable": {
    label: "Source Serif 4",
    min: 200,
    max: 900,
    stack: '"Source Serif 4 Variable", serif',
  },
  "JetBrains Mono Variable": {
    label: "JetBrains Mono",
    min: 100,
    max: 800,
    stack: '"JetBrains Mono Variable", monospace',
  },
} satisfies Record<WebFamily, WeightRange & { readonly label: string; readonly stack: string }>;

/** Resolve an unquoted CSS name or picker label to the saved family. */
export function webFontFor(name: string) {
  const key = name.trim().toLowerCase();

  return webFontFamilies.find(
    (family) => family.toLowerCase() === key || webFonts[family].label.toLowerCase() === key,
  );
}

/** Keep weight edits within the face's axis and the standard presets for generic fonts. */
export function editedWeight(family: Typography["family"], weight: number) {
  const face = webFontFor(family);
  const { min, max } = face === undefined ? { min: 100, max: 900 } : webFonts[face];

  return Math.min(max, Math.max(min, weight));
}
