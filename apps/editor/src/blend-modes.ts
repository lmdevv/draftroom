import { blendModes, type BlendMode } from "@draftroom/core";
import type { Choice } from "./inspector-fields.tsx";

/** Display label for a CSS blend mode in Title Case, matching the inspector menus. */
export function blendModeLabel(mode: BlendMode): string {
  return mode
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** Shared 17-mode list used by both the layer blend mode select and per-fill blend menus. */
export const blendModeChoices: readonly Choice<BlendMode>[] = blendModes.map((value) => ({
  value,
  label: blendModeLabel(value),
}));
