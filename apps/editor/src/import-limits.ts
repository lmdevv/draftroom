import type { Layer } from "@draftroom/core";
import { nestsColorMixes } from "@draftroom/page-snapshot";
import { hasSlowDirections, slowDirections } from "./direction-work.ts";

/**
 * Most layers that one paste or file adds, wherever it comes from. The storage of a browser holds
 * about 9,000 simple ones, and a room or the desktop app can hold more. Moving one of 10,000 takes
 * half a second, twice as long as with 5,000.
 */
export const maxImportedLayers = 10_000;

/** Most characters that these layers take when they are saved or sent to a room. */
const maxImportedChars = 32 * 1024 * 1024;

const countText = maxImportedLayers.toLocaleString("en-US");

/** Told when markup would add too many layers. */
export const tooManyLayers =
  "This has more than " + countText + " layers. Nothing was added. Use a smaller part.";

/** Told about a file of several that no longer fits beside the ones before it. */
export const tooManyTogether =
  "These files have more than " + countText + " layers together. Add this one on its own.";

/** Told when reading the styles of markup would keep the browser busy for minutes. */
export const slowStyles = "These styles would take too long to read. Nothing was added.";

/** Look at markup from outside before the browser reads it. */
export const readsSlowly = (markup: string) => nestsColorMixes(markup);

/** Reason to refuse layers that are too many or too large. It stops to count as soon as it knows. */
export function importProblem(layers: readonly Layer[]): string | undefined {
  if (layers.length > maxImportedLayers) return tooManyLayers;

  if (hasSlowDirections(layers)) return slowDirections;
  let chars = 0;

  for (const layer of layers) {
    chars += JSON.stringify(layer).length;

    if (chars > maxImportedChars)
      return "This is too large to save. Nothing was added. Use a smaller part.";
  }

  return undefined;
}
