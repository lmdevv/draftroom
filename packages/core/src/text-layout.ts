import type { Layer } from "./model.ts";
import { activeOtherStyles } from "./other-styles.ts";
import type { Typography } from "./typography.ts";

/** How lines break: never, by default, without orphans, or at an even length. */
export const textWraps = ["none", "normal", "pretty", "balance"] as const;

/** Where text sits in a box taller than its content. */
export const verticalAligns = ["top", "middle", "bottom"] as const;

/** Layer fields that arrange text within its box, apart from its type style. */
export type TextLayout = Pick<Layer, "textWrap" | "keepWords" | "verticalAlign">;

type LineBreakCss = {
  whiteSpace?: "pre";
  textWrap?: "pretty" | "balance";
  wordBreak?: "keep-all";
  overflowWrap?: "normal";
};

/** Line breaking for the element that holds the text. Ellipsis already keeps text on one line. */
export function textWrapCss(
  layout: TextLayout,
  { overflow }: Pick<Typography, "overflow">,
): LineBreakCss {
  const css: LineBreakCss = {};

  if (overflow !== "ellipsis") {
    if (layout.textWrap === "none") css.whiteSpace = "pre";
    else if (layout.textWrap === "pretty" || layout.textWrap === "balance")
      css.textWrap = layout.textWrap;
  }

  if (layout.keepWords === true) {
    css.wordBreak = "keep-all";
    css.overflowWrap = "normal";
  }

  return css;
}

/** Text taller than its box stays aligned to the top, so its first line remains visible. */
export function verticalAlignCss({
  verticalAlign,
}: Pick<TextLayout, "verticalAlign">): "safe center" | "safe end" | undefined {
  if (verticalAlign === "middle") return "safe center";

  return verticalAlign === "bottom" ? "safe end" : undefined;
}

const extraWraps: ReadonlyMap<string, NonNullable<TextLayout["textWrap"]>> = new Map([
  ["wrap", "normal"],
  ["nowrap", "none"],
  ["pretty", "pretty"],
  ["balance", "balance"],
]);

function extraStyle(layer: Layer, property: string): string | undefined {
  return activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled)?.[property];
}

/** Current wrapping, including `text-wrap` in the layer's extra CSS while it is switched on. */
export function textWrapOf(layer: Layer): NonNullable<TextLayout["textWrap"]> {
  return layer.textWrap ?? extraWraps.get(extraStyle(layer, "text-wrap") ?? "") ?? "normal";
}

/** Whether words stay whole, including `word-break` in the extra CSS while it is switched on. */
export function keepsWords(layer: Layer): boolean {
  return layer.keepWords ?? extraStyle(layer, "word-break") === "keep-all";
}

const replacedStyles = { textWrap: "text-wrap", keepWords: "word-break" } as const;

/** Set one line-breaking field and drop the extra CSS it replaces. */
export function lineBreakPatch(
  layer: Pick<Layer, "otherStyles">,
  change: Pick<TextLayout, "textWrap"> | Pick<TextLayout, "keepWords">,
): Pick<Layer, "textWrap" | "keepWords" | "otherStyles"> {
  const replaced = "textWrap" in change ? replacedStyles.textWrap : replacedStyles.keepWords;

  if (layer.otherStyles?.[replaced] === undefined) return change;

  return {
    ...change,
    otherStyles: Object.fromEntries(
      Object.entries(layer.otherStyles).filter(([property]) => property !== replaced),
    ),
  };
}
