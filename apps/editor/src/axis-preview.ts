import type { CSSProperties } from "react";
import type { Typography } from "@draftroom/core";
import type { InspectorAxis } from "./font-inspector.ts";
import { cssFontFamily } from "./typography.ts";

const fallbackSample = "Ag";

const maxSampleChars = 3;

/** Choose a short preview string from the selected text, or fall back to "Ag". */
export function axisPreviewSample(text: string | undefined): string {
  if (text === undefined) return fallbackSample;
  const normalized = text.replace(/\s+/g, " ").trim();

  if (normalized.length === 0) return fallbackSample;

  return Array.from(normalized).slice(0, maxSampleChars).join("");
}

/** Build inline typography styles for one endpoint (min or max) of a variable font axis slider. */
export function axisPreviewStyle(
  typography: Typography,
  axis: InspectorAxis,
  endpointValue: number,
): CSSProperties {
  const mergedAxes = new Map<string, number>(
    typography.axes === undefined ? [] : Object.entries(typography.axes),
  );

  mergedAxes.set(axis.tag, endpointValue);

  const variationEntries = Array.from(mergedAxes.entries())
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([tag, value]) => '"' + tag + '" ' + String(Number(value.toFixed(2))));

  const featureEntries =
    typography.features === undefined
      ? []
      : Object.entries(typography.features)
          .toSorted(([a], [b]) => a.localeCompare(b))
          .map(([tag, value]) => '"' + tag + '" ' + String(value));

  const fontWeight = axis.tag === "wght" ? endpointValue : typography.weight;

  const fontStyle =
    axis.tag === "ital"
      ? endpointValue >= 0.5
        ? "italic"
        : "normal"
      : typography.italic === true
        ? "italic"
        : "normal";

  const fontOpticalSizing = axis.tag === "opsz" ? "none" : (typography.opticalSizing ?? "auto");

  return {
    fontFamily: cssFontFamily(typography.family),
    fontWeight,
    fontStyle,
    fontOpticalSizing,
    fontVariationSettings: variationEntries.join(", "),
    ...(featureEntries.length > 0 && { fontFeatureSettings: featureEntries.join(", ") }),
  };
}
