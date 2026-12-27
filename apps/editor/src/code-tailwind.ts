import { Predicate } from "effect";
import type { Layer } from "@draftroom/core";

const EPSILON = 1e-6;

function cleanNumber(value: number): number {
  const rounded = Number(value.toFixed(4));

  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Format a pixel number cleanly without trailing zeroes. */
export function formatPxNumber(value: number): string {
  return String(cleanNumber(value));
}

/**
 * Convert a pixel length to Tailwind v4's spacing scale (`px / 4`, quarters allowed).
 * Returns `undefined` when the length is not an integer pixel count.
 */
export function twSpacing(px: number): string | undefined {
  if (!Number.isFinite(px)) return undefined;

  if (Math.abs(px) < EPSILON) return "0";
  const nearest = Math.round(px);

  if (Math.abs(px - nearest) >= EPSILON) return undefined;

  return String(cleanNumber(nearest / 4));
}

/** Emit a length utility such as `w-20`, `-top-10.75`, or `w-[13.5px]`. */
export function twLength(prefix: string, px: number): string {
  const scale = twSpacing(px);

  if (scale !== undefined) {
    return scale.startsWith("-") ? "-" + prefix + scale : prefix + "-" + scale;
  }

  return prefix + "-[" + formatPxNumber(px) + "px]";
}

/** Emit `size-*` for equal square dimensions, otherwise individual `w-*` / `h-*` utilities. */
export function twSize(
  width: number | string | undefined,
  height: number | string | undefined,
): readonly string[] {
  if (width === "100%" && height === "100%") return ["size-full"];

  if (
    Predicate.isNumber(width) &&
    Predicate.isNumber(height) &&
    Math.abs(width - height) < EPSILON
  ) {
    return [twLength("size", width)];
  }

  const classes: string[] = [];

  if (width !== undefined) {
    if (width === "100%") classes.push("w-full");
    else if (width === "max-content") classes.push("w-max");
    else if (width === "auto") classes.push("w-auto");
    else if (Predicate.isNumber(width)) classes.push(twLength("w", width));
    else classes.push("w-[" + encodeArbitrary(width) + "]");
  }

  if (height !== undefined) {
    if (height === "100%") classes.push("h-full");
    else if (height === "max-content") classes.push("h-max");
    else if (height === "auto") classes.push("h-auto");
    else if (Predicate.isNumber(height)) classes.push(twLength("h", height));
    else classes.push("h-[" + encodeArbitrary(height) + "]");
  }

  return classes;
}

/** Emit minimal Tailwind v4 padding shorthands (`p-*`, `px-*`, `py-*`, `pt-*`..`pl-*`). */
export function twPadding(
  top: number,
  right: number,
  bottom: number,
  left: number,
): readonly string[] {
  if (top === 0 && right === 0 && bottom === 0 && left === 0) return [];

  if (top === right && right === bottom && bottom === left) return [twLength("p", top)];

  const classes: string[] = [];

  if (left === right && left !== 0) classes.push(twLength("px", left));

  if (top === bottom && top !== 0) classes.push(twLength("py", top));

  if (left !== right) {
    if (left !== 0) classes.push(twLength("pl", left));

    if (right !== 0) classes.push(twLength("pr", right));
  }

  if (top !== bottom) {
    if (top !== 0) classes.push(twLength("pt", top));

    if (bottom !== 0) classes.push(twLength("pb", bottom));
  }

  return classes;
}

const namedRadii: ReadonlyMap<number, string> = new Map([
  [2, "xs"],
  [4, "sm"],
  [6, "md"],
  [8, "lg"],
  [12, "xl"],
  [16, "2xl"],
  [24, "3xl"],
  [32, "4xl"],
]);

function twRadiusToken(prefix: string, px: number): string {
  if (px >= 9999) return prefix + "-full";
  const rounded = Math.round(px);

  if (Math.abs(px - rounded) < EPSILON) {
    const named = namedRadii.get(rounded);

    if (named !== undefined) return prefix + "-" + named;
  }

  return prefix + "-[" + formatPxNumber(px) + "px]";
}

/** Emit named or arbitrary border-radius utilities, omitting zero radii. */
export function twRadius(radius: Layer["radius"], ellipse: boolean): readonly string[] {
  if (ellipse) return ["rounded-[50%]"];

  if (Predicate.isNumber(radius)) {
    return radius === 0 ? [] : [twRadiusToken("rounded", radius)];
  }

  const { topLeft, topRight, bottomRight, bottomLeft } = radius;

  if (topLeft === 0 && topRight === 0 && bottomRight === 0 && bottomLeft === 0) return [];

  if (topLeft === topRight && topRight === bottomRight && bottomRight === bottomLeft) {
    return [twRadiusToken("rounded", topLeft)];
  }

  const classes: string[] = [];

  if (topLeft === topRight && topLeft !== 0) classes.push(twRadiusToken("rounded-t", topLeft));
  else {
    if (topLeft !== 0) classes.push(twRadiusToken("rounded-tl", topLeft));

    if (topRight !== 0) classes.push(twRadiusToken("rounded-tr", topRight));
  }

  if (bottomLeft === bottomRight && bottomLeft !== 0)
    classes.push(twRadiusToken("rounded-b", bottomLeft));
  else {
    if (bottomRight !== 0) classes.push(twRadiusToken("rounded-br", bottomRight));

    if (bottomLeft !== 0) classes.push(twRadiusToken("rounded-bl", bottomLeft));
  }

  return classes;
}

const namedWeights: ReadonlyMap<number, string> = new Map([
  [100, "font-thin"],
  [200, "font-extralight"],
  [300, "font-light"],
  [400, "font-normal"],
  [500, "font-medium"],
  [600, "font-semibold"],
  [700, "font-bold"],
  [800, "font-extrabold"],
  [900, "font-black"],
]);

/** Emit a named Tailwind v4 font-weight utility or `font-[N]`, omitting 400 by default. */
export function twFontWeight(weight: number, includeNormal = false): string | undefined {
  if (weight === 400 && !includeNormal) return undefined;

  return namedWeights.get(weight) ?? "font-[" + String(weight) + "]";
}

/** Encode a CSS value for use inside Tailwind arbitrary `[...]` syntax. */
export function encodeArbitrary(value: string): string {
  return value.trim().replace(/,\s+/g, ",").replace(/\s+/g, "_");
}

/** Emit a named (`white`, `black`, `transparent`) or arbitrary Tailwind color utility. */
export function twColor(prefix: string, color: string, named = true): string {
  const trimmed = color.trim();

  if (trimmed === "transparent") return prefix + "-transparent";

  if (named) {
    if (trimmed === "#FFFFFF") return prefix + "-white";

    if (trimmed === "#000000") return prefix + "-black";
  }

  return prefix + "-[" + encodeArbitrary(trimmed) + "]";
}

const namedTextSizes: ReadonlyMap<number, { readonly name: string; readonly leadingPx: number }> =
  new Map([
    [12, { name: "xs", leadingPx: 16 }],
    [14, { name: "sm", leadingPx: 20 }],
    [16, { name: "base", leadingPx: 24 }],
    [18, { name: "lg", leadingPx: 28 }],
    [20, { name: "xl", leadingPx: 28 }],
    [24, { name: "2xl", leadingPx: 32 }],
    [30, { name: "3xl", leadingPx: 36 }],
    [36, { name: "4xl", leadingPx: 40 }],
    [48, { name: "5xl", leadingPx: 48 }],
    [60, { name: "6xl", leadingPx: 60 }],
    [72, { name: "7xl", leadingPx: 72 }],
    [96, { name: "8xl", leadingPx: 96 }],
    [128, { name: "9xl", leadingPx: 128 }],
  ]);

/** Combine font size and line height into a single Tailwind v4 `text-<size>/<leading>` class. */
export function twFontSizeAndLineHeight(fontSize: number, lineHeight: string): string {
  const roundedSize = Math.round(fontSize);

  const named =
    Math.abs(fontSize - roundedSize) < EPSILON ? namedTextSizes.get(roundedSize) : undefined;

  const sizePart =
    named !== undefined ? "text-" + named.name : "text-[" + formatPxNumber(fontSize) + "px]";

  const pxMatch = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))px$/.exec(lineHeight.trim());

  if (pxMatch?.[1] !== undefined) {
    const px = Number.parseFloat(pxMatch[1]);

    if (named !== undefined && Math.abs(px - named.leadingPx) < EPSILON) return sizePart;
    const scale = twSpacing(px);

    return scale !== undefined
      ? sizePart + "/" + scale
      : sizePart + "/[" + formatPxNumber(px) + "px]";
  }

  return sizePart + "/[" + encodeArbitrary(lineHeight) + "]";
}

/** Format a CSS font-family stack as a compact Tailwind v4 `font-[...]` class. */
export function twFontFamily(stack: string): string {
  const parts = stack
    .split(",")
    .map((part) => {
      const trimmed = part.trim();
      const unquoted = trimmed.replace(/^["']|["']$/g, "");
      const wasQuoted = trimmed.startsWith('"') || trimmed.startsWith("'");

      if (wasQuoted || /\s/.test(unquoted)) return "'" + unquoted.replace(/\s+/g, "_") + "'";

      return unquoted;
    })
    .filter((part) => part.length > 0);

  return "font-[" + parts.join(",") + "]";
}

/** Emit a Tailwind v4 opacity utility, omitting `1`. */
export function twOpacity(opacity: number): string | undefined {
  if (Math.abs(opacity - 1) < EPSILON) return undefined;
  const pct = opacity * 100;
  const rounded = Math.round(pct);

  if (Math.abs(pct - rounded) < 1e-4) return "opacity-" + String(rounded);

  return "opacity-[" + formatPxNumber(opacity) + "]";
}

/** Emit a Tailwind v4 border-width utility (`border`, `border-t`, `border-2`, `border-t-[1.5px]`). */
export function twBorderWidth(prefix: string, width: number): string {
  if (Math.abs(width - 1) < EPSILON) return prefix;
  const rounded = Math.round(width);

  if (Math.abs(width - rounded) < EPSILON) return prefix + "-" + String(rounded);

  return prefix + "-[" + formatPxNumber(width) + "px]";
}

/** Emit an arbitrary `[property:value]` Tailwind v4 class. */
export function twArbitrary(property: string, value: string): string {
  return "[" + property + ":" + encodeArbitrary(value).replaceAll('"', "'") + "]";
}

// ---------------------------------------------------------------------------
// Reverse Tailwind v4 decoder for pasting copied Tailwind back into Draftroom
// ---------------------------------------------------------------------------

const reverseKeywords: ReadonlyMap<string, readonly (readonly [string, string])[]> = new Map([
  ["box-border", [["box-sizing", "border-box"]]],
  ["relative", [["position", "relative"]]],
  ["absolute", [["position", "absolute"]]],
  ["block", [["display", "block"]]],
  ["flex", [["display", "flex"]]],
  ["grid", [["display", "grid"]]],
  ["flex-row", [["flex-direction", "row"]]],
  ["flex-col", [["flex-direction", "column"]]],
  ["flex-wrap", [["flex-wrap", "wrap"]]],
  ["flex-1", [["flex", "1 1 0%"]]],
  ["flex-none", [["flex", "none"]]],
  ["shrink-0", [["flex-shrink", "0"]]],
  ["self-stretch", [["align-self", "stretch"]]],
  ["justify-self-stretch", [["justify-self", "stretch"]]],
  ["items-start", [["align-items", "start"]]],
  ["items-center", [["align-items", "center"]]],
  ["items-end", [["align-items", "end"]]],
  ["items-baseline", [["align-items", "baseline"]]],
  ["items-baseline-last", [["align-items", "last baseline"]]],
  ["justify-start", [["justify-content", "start"]]],
  ["justify-center", [["justify-content", "center"]]],
  ["justify-end", [["justify-content", "end"]]],
  ["justify-between", [["justify-content", "space-between"]]],
  ["justify-around", [["justify-content", "space-around"]]],
  ["justify-evenly", [["justify-content", "space-evenly"]]],
  ["justify-stretch", [["justify-content", "stretch"]]],
  ["content-start", [["align-content", "start"]]],
  ["content-center", [["align-content", "center"]]],
  ["content-end", [["align-content", "end"]]],
  ["content-between", [["align-content", "space-between"]]],
  ["content-around", [["align-content", "space-around"]]],
  ["content-evenly", [["align-content", "space-evenly"]]],
  ["content-stretch", [["align-content", "stretch"]]],
  ["overflow-clip", [["overflow", "clip"]]],
  ["overflow-hidden", [["overflow", "hidden"]]],
  ["overflow-visible", [["overflow", "visible"]]],
  ["overflow-auto", [["overflow", "auto"]]],
  ["w-full", [["width", "100%"]]],
  ["w-auto", [["width", "auto"]]],
  ["w-max", [["width", "max-content"]]],
  ["h-full", [["height", "100%"]]],
  ["h-auto", [["height", "auto"]]],
  ["h-max", [["height", "max-content"]]],
  [
    "size-full",
    [
      ["width", "100%"],
      ["height", "100%"],
    ],
  ],
  ["max-h-full", [["max-height", "100%"]]],
  ["italic", [["font-style", "italic"]]],
  ["not-italic", [["font-style", "normal"]]],
  ["text-left", [["text-align", "left"]]],
  ["text-center", [["text-align", "center"]]],
  ["text-right", [["text-align", "right"]]],
  ["text-justify", [["text-align", "justify"]]],
  ["normal-case", [["text-transform", "none"]]],
  ["uppercase", [["text-transform", "uppercase"]]],
  ["lowercase", [["text-transform", "lowercase"]]],
  ["capitalize", [["text-transform", "capitalize"]]],
  ["no-underline", [["text-decoration", "none"]]],
  ["underline", [["text-decoration", "underline"]]],
  ["line-through", [["text-decoration", "line-through"]]],
  ["decoration-solid", [["text-decoration-style", "solid"]]],
  ["decoration-double", [["text-decoration-style", "double"]]],
  ["decoration-dotted", [["text-decoration-style", "dotted"]]],
  ["decoration-dashed", [["text-decoration-style", "dashed"]]],
  ["decoration-wavy", [["text-decoration-style", "wavy"]]],
  ["whitespace-pre-wrap", [["white-space", "pre-wrap"]]],
  ["whitespace-pre", [["white-space", "pre"]]],
  ["whitespace-nowrap", [["white-space", "nowrap"]]],
  ["wrap-break-word", [["overflow-wrap", "break-word"]]],
  ["wrap-anywhere", [["overflow-wrap", "anywhere"]]],
  ["text-ellipsis", [["text-overflow", "ellipsis"]]],
  ["text-pretty", [["text-wrap", "pretty"]]],
  ["text-balance", [["text-wrap", "balance"]]],
  ["break-keep", [["word-break", "keep-all"]]],
  [
    "antialiased",
    [
      ["-webkit-font-smoothing", "antialiased"],
      ["-moz-osx-font-smoothing", "grayscale"],
    ],
  ],
  ["origin-top-left", [["transform-origin", "0 0"]]],
  ["bg-cover", [["background-size", "cover"]]],
  ["bg-contain", [["background-size", "contain"]]],
  ["bg-center", [["background-position", "center"]]],
  ["bg-no-repeat", [["background-repeat", "no-repeat"]]],
  ["bg-origin-border", [["background-origin", "border-box"]]],
  ["bg-clip-text", [["background-clip", "text"]]],
  ["border-solid", [["border-style", "solid"]]],
  ["border-dashed", [["border-style", "dashed"]]],
  ["border-dotted", [["border-style", "dotted"]]],
  ["border-double", [["border-style", "double"]]],
  ["grid-flow-col", [["grid-auto-flow", "column"]]],
  ["grid-flow-dense", [["grid-auto-flow", "row dense"]]],
  ["grid-flow-col-dense", [["grid-auto-flow", "column dense"]]],
  ["auto-cols-min", [["grid-auto-columns", "min-content"]]],
  ["auto-cols-max", [["grid-auto-columns", "max-content"]]],
  ["auto-cols-fr", [["grid-auto-columns", "minmax(0, 1fr)"]]],
  ["auto-rows-min", [["grid-auto-rows", "min-content"]]],
  ["auto-rows-max", [["grid-auto-rows", "max-content"]]],
  ["auto-rows-fr", [["grid-auto-rows", "minmax(0, 1fr)"]]],
  ["text-inherit", [["color", "inherit"]]],
  ["border-transparent", [["border-color", "transparent"]]],
  ["pointer-events-none", [["pointer-events", "none"]]],
  [
    "inset-0",
    [
      ["top", "0px"],
      ["right", "0px"],
      ["bottom", "0px"],
      ["left", "0px"],
    ],
  ],
]);

const reverseWeights: ReadonlyMap<string, string> = new Map(
  Array.from(namedWeights, ([weight, cls]) => [cls, String(weight)]),
);

const reverseRadii: ReadonlyMap<string, string> = new Map([
  ...Array.from(namedRadii, ([px, name]) => [name, String(px) + "px"] as const),
  ["full", "9999px"],
]);

const reverseTextSizes: ReadonlyMap<string, { readonly size: string; readonly leading: string }> =
  new Map(
    Array.from(namedTextSizes, ([px, entry]) => [
      entry.name,
      { size: String(px) + "px", leading: String(entry.leadingPx) + "px" },
    ]),
  );

const reverseColors: ReadonlyMap<string, string> = new Map([
  ["white", "#FFFFFF"],
  ["black", "#000000"],
  ["transparent", "transparent"],
]);

function decodeArbitrary(raw: string): string {
  return raw.replaceAll("_", " ");
}

function parseSpacingToken(raw: string, negative: boolean): string | undefined {
  if (raw.startsWith("[") && raw.endsWith("]")) {
    const inner = decodeArbitrary(raw.slice(1, -1));

    return negative && !inner.startsWith("-") ? "-" + inner : inner;
  }

  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const px = cleanNumber(Number.parseFloat(raw) * 4) * (negative ? -1 : 1);

    return formatPxNumber(px) + "px";
  }

  return undefined;
}

function decodeColorToken(raw: string): string | undefined {
  const named = reverseColors.get(raw);

  if (named !== undefined) return named;

  if (raw.startsWith("[") && raw.endsWith("]")) {
    const inner = raw.slice(1, -1).replace(/^color:/, "");

    return decodeArbitrary(inner);
  }

  return undefined;
}

const spacingProps: ReadonlyMap<string, readonly string[]> = new Map([
  ["w", ["width"]],
  ["h", ["height"]],
  ["size", ["width", "height"]],
  ["min-w", ["min-width"]],
  ["min-h", ["min-height"]],
  ["max-w", ["max-width"]],
  ["max-h", ["max-height"]],
  ["left", ["left"]],
  ["top", ["top"]],
  ["right", ["right"]],
  ["bottom", ["bottom"]],
  ["p", ["padding-top", "padding-right", "padding-bottom", "padding-left"]],
  ["px", ["padding-left", "padding-right"]],
  ["py", ["padding-top", "padding-bottom"]],
  ["pt", ["padding-top"]],
  ["pr", ["padding-right"]],
  ["pb", ["padding-bottom"]],
  ["pl", ["padding-left"]],
  ["m", ["margin"]],
  ["gap", ["gap"]],
  ["gap-x", ["column-gap"]],
  ["gap-y", ["row-gap"]],
]);

const borderSideProps: ReadonlyMap<string, readonly string[]> = new Map([
  ["border", ["border-top", "border-right", "border-bottom", "border-left"]],
  ["border-x", ["border-left", "border-right"]],
  ["border-y", ["border-top", "border-bottom"]],
  ["border-t", ["border-top"]],
  ["border-r", ["border-right"]],
  ["border-b", ["border-bottom"]],
  ["border-l", ["border-left"]],
]);

const radiusProps: ReadonlyMap<string, readonly string[]> = new Map([
  ["rounded", ["border-radius"]],
  ["rounded-t", ["border-top-left-radius", "border-top-right-radius"]],
  ["rounded-b", ["border-bottom-right-radius", "border-bottom-left-radius"]],
  ["rounded-l", ["border-top-left-radius", "border-bottom-left-radius"]],
  ["rounded-r", ["border-top-right-radius", "border-bottom-right-radius"]],
  ["rounded-tl", ["border-top-left-radius"]],
  ["rounded-tr", ["border-top-right-radius"]],
  ["rounded-br", ["border-bottom-right-radius"]],
  ["rounded-bl", ["border-bottom-left-radius"]],
]);

function applyBorderUtility(target: Map<string, string>, token: string): boolean {
  const exact = borderSideProps.get(token);

  if (exact !== undefined) {
    for (const side of exact) {
      target.set(side + "-width", "1px");

      if (!target.has(side + "-style")) target.set(side + "-style", "solid");
    }

    return true;
  }

  for (const [prefix, sides] of borderSideProps) {
    if (!token.startsWith(prefix + "-")) continue;
    const rest = token.slice(prefix.length + 1);

    if (rest === "solid" || rest === "dashed" || rest === "dotted" || rest === "double") {
      for (const side of sides) target.set(side + "-style", rest);

      return true;
    }

    if (/^\d+$/.test(rest)) {
      for (const side of sides) {
        target.set(side + "-width", rest + "px");

        if (!target.has(side + "-style")) target.set(side + "-style", "solid");
      }

      return true;
    }

    if (rest.startsWith("[") && rest.endsWith("]")) {
      const inner = decodeArbitrary(rest.slice(1, -1));

      if (/^(?:length:)?\d+(?:\.\d+)?px$/.test(inner)) {
        const px = inner.replace(/^length:/, "");

        for (const side of sides) {
          target.set(side + "-width", px);

          if (!target.has(side + "-style")) target.set(side + "-style", "solid");
        }

        return true;
      }

      for (const side of sides) target.set(side + "-color", inner.replace(/^color:/, ""));

      return true;
    }

    const color = reverseColors.get(rest);

    if (color !== undefined) {
      for (const side of sides) target.set(side + "-color", color);

      return true;
    }
  }

  return false;
}

/**
 * Decode Tailwind v4 utility classes emitted by Draftroom back into CSS declarations
 * so copied Tailwind components round-trip cleanly on paste.
 */
export function tailwindClassesToCss(className: string): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  const tokens = className.trim().split(/\s+/).filter(Boolean);

  for (const token of tokens) {
    const keyword = reverseKeywords.get(token);

    if (keyword !== undefined) {
      for (const [prop, val] of keyword) result.set(prop, val);
      continue;
    }

    const weight = reverseWeights.get(token);

    if (weight !== undefined) {
      result.set("font-weight", weight);
      continue;
    }

    // Arbitrary `[property:value]`
    if (token.startsWith("[") && token.endsWith("]")) {
      const inner = token.slice(1, -1);
      const colon = inner.indexOf(":");

      if (colon > 0) {
        result.set(inner.slice(0, colon), decodeArbitrary(inner.slice(colon + 1)));
        continue;
      }
    }

    // `mix-blend-*`
    if (token.startsWith("mix-blend-")) {
      result.set("mix-blend-mode", token.slice("mix-blend-".length));
      continue;
    }

    // `filter-[...]` and `backdrop-filter-[...]`
    if (token.startsWith("filter-[") && token.endsWith("]")) {
      result.set("filter", decodeArbitrary(token.slice("filter-[".length, -1)));
      continue;
    }

    if (token.startsWith("backdrop-filter-[") && token.endsWith("]")) {
      const val = decodeArbitrary(token.slice("backdrop-filter-[".length, -1));
      result.set("backdrop-filter", val);
      result.set("-webkit-backdrop-filter", val);
      continue;
    }

    // `opacity-*`
    if (token.startsWith("opacity-")) {
      const rest = token.slice("opacity-".length);

      if (rest.startsWith("[") && rest.endsWith("]")) {
        result.set("opacity", rest.slice(1, -1));
      } else if (/^\d+$/.test(rest)) {
        result.set("opacity", String(cleanNumber(Number(rest) / 100)));
      }

      continue;
    }

    // `z-*`
    if (token.startsWith("z-")) {
      const rest = token.slice(2);
      result.set("z-index", rest.startsWith("[") && rest.endsWith("]") ? rest.slice(1, -1) : rest);
      continue;
    }

    // `line-clamp-*`
    if (token.startsWith("line-clamp-")) {
      const rest = token.slice("line-clamp-".length);
      const count = rest.startsWith("[") && rest.endsWith("]") ? rest.slice(1, -1) : rest;
      result.set("overflow", "hidden");
      result.set("display", "-webkit-box");
      result.set("-webkit-box-orient", "vertical");
      result.set("-webkit-line-clamp", count);
      continue;
    }

    // `font-[...]` (weight or family)
    if (token.startsWith("font-[") && token.endsWith("]")) {
      const inner = decodeArbitrary(token.slice("font-[".length, -1));

      if (/^\d+$/.test(inner)) result.set("font-weight", inner);
      else result.set("font-family", inner);
      continue;
    }

    // `tracking-[...]`
    if (token.startsWith("tracking-[") && token.endsWith("]")) {
      result.set("letter-spacing", decodeArbitrary(token.slice("tracking-[".length, -1)));
      continue;
    }

    // `leading-*`
    if (token.startsWith("leading-")) {
      const parsed = parseSpacingToken(token.slice("leading-".length), false);

      if (parsed !== undefined) result.set("line-height", parsed);
      continue;
    }

    // `underline-offset-*`
    if (token.startsWith("underline-offset-")) {
      const rest = token.slice("underline-offset-".length);

      if (rest.startsWith("[") && rest.endsWith("]"))
        result.set("text-underline-offset", decodeArbitrary(rest.slice(1, -1)));
      else if (/^\d+$/.test(rest)) result.set("text-underline-offset", rest + "px");
      continue;
    }

    // `outline-offset-*`
    if (token.startsWith("outline-offset-")) {
      const rest = token.slice("outline-offset-".length);

      if (rest.startsWith("[") && rest.endsWith("]"))
        result.set("outline-offset", decodeArbitrary(rest.slice(1, -1)));
      else if (/^-?\d+$/.test(rest)) result.set("outline-offset", rest + "px");
      continue;
    }

    // `decoration-*` (thickness or color)
    if (token.startsWith("decoration-")) {
      const rest = token.slice("decoration-".length);

      if (/^\d+$/.test(rest)) {
        result.set("text-decoration-thickness", rest + "px");
        continue;
      }

      if (rest.startsWith("[") && rest.endsWith("]")) {
        const inner = decodeArbitrary(rest.slice(1, -1));

        if (/^\d+(?:\.\d+)?px$/.test(inner)) result.set("text-decoration-thickness", inner);
        else result.set("text-decoration-color", inner);
        continue;
      }

      const color = reverseColors.get(rest);

      if (color !== undefined) {
        result.set("text-decoration-color", color);
        continue;
      }
    }

    // `bg-*` (size or color)
    if (token.startsWith("bg-size-[") && token.endsWith("]")) {
      result.set("background-size", decodeArbitrary(token.slice("bg-size-[".length, -1)));
      continue;
    }

    if (token.startsWith("bg-[length:") && token.endsWith("]")) {
      result.set("background-size", decodeArbitrary(token.slice("bg-[length:".length, -1)));
      continue;
    }

    if (token.startsWith("bg-")) {
      const color = decodeColorToken(token.slice(3));

      if (color !== undefined) {
        result.set("background-color", color);
        continue;
      }
    }

    // `text-*` (font-size[/line-height] or color)
    if (token.startsWith("text-")) {
      const rest = token.slice(5);
      const slash = rest.indexOf("/");
      const sizePart = slash >= 0 ? rest.slice(0, slash) : rest;
      const leadingPart = slash >= 0 ? rest.slice(slash + 1) : undefined;
      const namedSize = reverseTextSizes.get(sizePart);

      if (namedSize !== undefined) {
        result.set("font-size", namedSize.size);
        result.set(
          "line-height",
          leadingPart === undefined
            ? namedSize.leading
            : (parseSpacingToken(leadingPart, false) ?? leadingPart),
        );
        continue;
      }

      if (sizePart.startsWith("[") && sizePart.endsWith("]")) {
        const inner = decodeArbitrary(sizePart.slice(1, -1));

        if (/^\d+(?:\.\d+)?px$/.test(inner)) {
          result.set("font-size", inner);

          if (leadingPart !== undefined) {
            const lh = parseSpacingToken(leadingPart, false);

            if (lh !== undefined) result.set("line-height", lh);
          }

          continue;
        }
      }

      const color = decodeColorToken(rest);

      if (color !== undefined) {
        result.set("color", color);
        continue;
      }
    }

    // `grid-cols-*`, `grid-rows-*`, `col-*`, `row-*`, `auto-cols-*`, `auto-rows-*`
    if (token.startsWith("grid-cols-")) {
      const rest = token.slice("grid-cols-".length);
      result.set(
        "grid-template-columns",
        rest.startsWith("[") && rest.endsWith("]")
          ? decodeArbitrary(rest.slice(1, -1))
          : "repeat(" + rest + ", minmax(0, 1fr))",
      );
      continue;
    }

    if (token.startsWith("grid-rows-")) {
      const rest = token.slice("grid-rows-".length);
      result.set(
        "grid-template-rows",
        rest.startsWith("[") && rest.endsWith("]")
          ? decodeArbitrary(rest.slice(1, -1))
          : "repeat(" + rest + ", minmax(0, 1fr))",
      );
      continue;
    }

    if (token.startsWith("col-[") && token.endsWith("]")) {
      result.set("grid-column", decodeArbitrary(token.slice("col-[".length, -1)));
      continue;
    }

    if (token.startsWith("row-[") && token.endsWith("]")) {
      result.set("grid-row", decodeArbitrary(token.slice("row-[".length, -1)));
      continue;
    }

    if (token.startsWith("auto-cols-[") && token.endsWith("]")) {
      result.set("grid-auto-columns", decodeArbitrary(token.slice("auto-cols-[".length, -1)));
      continue;
    }

    if (token.startsWith("auto-rows-[") && token.endsWith("]")) {
      result.set("grid-auto-rows", decodeArbitrary(token.slice("auto-rows-[".length, -1)));
      continue;
    }

    // `rounded*`
    let matchedRadius = false;

    for (const [prefix, props] of radiusProps) {
      if (!token.startsWith(prefix + "-")) continue;
      const rest = token.slice(prefix.length + 1);

      const val =
        reverseRadii.get(rest) ??
        (rest.startsWith("[") && rest.endsWith("]")
          ? decodeArbitrary(rest.slice(1, -1))
          : undefined);

      if (val !== undefined) {
        for (const prop of props) result.set(prop, val);
        matchedRadius = true;
        break;
      }
    }

    if (matchedRadius) continue;

    // `border*`
    if (applyBorderUtility(result, token)) continue;

    // Spacing & length utilities (including negative `-left-*`, `-top-*`)
    const negative = token.startsWith("-");
    const bare = negative ? token.slice(1) : token;

    for (const [prefix, props] of spacingProps) {
      if (!bare.startsWith(prefix + "-")) continue;
      const val = parseSpacingToken(bare.slice(prefix.length + 1), negative);

      if (val !== undefined) {
        for (const prop of props) result.set(prop, val);
        break;
      }
    }
  }

  return result;
}
