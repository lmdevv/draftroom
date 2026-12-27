import { useEffect, useState } from "react";
import type { MeasureRowText } from "./layer-list.ts";

/** Enough for the names of the largest files. A document with more starts to measure again. */
const maxCachedTexts = 20_000;

/** Weights and sizes of the texts in a row, as `style.css` and `layer-tree.css` set them. */
const fonts = { name: "500 12px ", slot: "500 10px " } as const;

function createMeasure(): MeasureRowText {
  const { fontFamily } = getComputedStyle(document.documentElement);
  const context = document.createElement("canvas").getContext("2d");
  const widths = { name: new Map<string, number>(), slot: new Map<string, number>() };

  return (text, font) => {
    const cache = widths[font];
    const known = cache.get(text);

    if (known !== undefined) return known;

    if (context === null) return 0;
    context.font = fonts[font] + fontFamily;
    const { width } = context.measureText(text);

    if (cache.size >= maxCachedTexts) cache.clear();
    cache.set(text, width);

    return width;
  };
}

/** Measures row texts without layout. The function changes when a font arrives. */
export function useRowTextMeasure(): MeasureRowText {
  const [measure, setMeasure] = useState(createMeasure);

  useEffect(() => {
    const refresh = () => setMeasure(createMeasure);
    document.fonts.addEventListener("loadingdone", refresh);

    return () => document.fonts.removeEventListener("loadingdone", refresh);
  }, []);

  return measure;
}
