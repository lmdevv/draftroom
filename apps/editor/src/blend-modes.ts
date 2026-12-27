import { blendModes, fillBlendModes, type BlendMode } from "@draftroom/core";
import type { Choice } from "./inspector-fields.tsx";

/** Display label for a CSS blend mode in Title Case, matching the inspector menus. */
export function blendModeLabel(mode: BlendMode): string {
  return mode
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function blendModeChoice(value: BlendMode): Choice<BlendMode> {
  return { value, label: blendModeLabel(value) };
}

/** Modes of a whole layer. */
export const blendModeChoices = blendModes.map(blendModeChoice);

/** Modes of one fill. CSS cannot apply Plus Lighter between the fills of a layer. */
export const fillBlendModeChoices = fillBlendModes.map(blendModeChoice);
