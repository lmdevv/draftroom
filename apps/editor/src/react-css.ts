import { Predicate } from "effect";

const unitless = new Set([
  "opacity",
  "z-index",
  "font-weight",
  "line-height",
  "-webkit-line-clamp",
  "flex",
  "flex-grow",
  "flex-shrink",
  "order",
  "grid-row",
  "grid-column",
  "grid-row-start",
  "grid-row-end",
  "grid-column-start",
  "grid-column-end",
  "scale",
  "aspect-ratio",
  "tab-size",
  "column-count",
]);

/** Use the same numeric units for JSX style objects coming into and out of the editor. */
export function cssDeclaration(name: string, value: number | string) {
  const css = name.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
  const unit = Predicate.isNumber(value) && !unitless.has(css) ? "px" : "";

  return [css, String(value) + unit] as const;
}
