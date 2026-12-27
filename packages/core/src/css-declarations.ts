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
  "orphans",
]);

/** Use the same numeric units for JSX style objects coming into and out of the editor. */
export function cssDeclaration(name: string, value: number | string) {
  const css = name.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
  const unit = Predicate.isNumber(value) && !unitless.has(css) ? "px" : "";

  return [css, String(value) + unit] as const;
}

/** Style object keyed by camel-case property names, as renderers and exporters build it. */
type CssProperties = Readonly<Record<string, string | number | undefined>>;

/** Normalize the renderer’s React properties for CSS and Tailwind output. */
export function* cssDeclarations(properties: CssProperties) {
  for (const [name, value] of Object.entries(properties)) {
    if (value === undefined) continue;
    yield cssDeclaration(name, value);
  }
}
