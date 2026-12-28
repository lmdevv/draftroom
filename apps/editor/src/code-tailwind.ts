import { Predicate } from "effect";
import type { Layer } from "@draftroom/core";
import {
  tailwindColors,
  tailwindContainers,
  tailwindFonts,
  tailwindLeadings,
  tailwindRadii,
  tailwindShadows,
  tailwindTextSizes,
  tailwindTrackings,
  tailwindWeights,
} from "./tailwind-theme.ts";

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

/**
 * Emit a percentage utility such as `w-1/2`, `left-full`, or `w-[33.5%]`. Zero stays a percentage,
 * because `left-0` is a length and would not come back as a part of the parent.
 */
function twPercent(prefix: string, percent: string): string {
  const value = Number.parseFloat(percent);

  if (value === 100) return prefix + "-full";

  const parts = [2, 4, 5].find((count) => Number.isInteger((value * count) / 100));

  return parts === undefined || value <= 0 || value > 100
    ? prefix + "-[" + percent + "]"
    : prefix + "-" + String((value * parts) / 100) + "/" + String(parts);
}

/** Emit a length utility such as `w-20`, `-top-10.75`, `w-[13.5px]`, `w-1/2`, or `w-[var(--…,80px)]`. */
export function twLength(prefix: string, length: number | string): string {
  if (Predicate.isString(length))
    return /^-?[\d.]+%$/.test(length)
      ? twPercent(prefix, length)
      : prefix + "-[" + encodeArbitrary(length) + "]";
  const px = length;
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
    if (width === "max-content") classes.push("w-max");
    else if (width === "auto") classes.push("w-auto");
    else if (Predicate.isNumber(width)) classes.push(twLength("w", width));
    else if (width.endsWith("%")) classes.push(twPercent("w", width));
    else classes.push("w-[" + encodeArbitrary(width) + "]");
  }

  if (height !== undefined) {
    if (height === "max-content") classes.push("h-max");
    else if (height === "auto") classes.push("h-auto");
    else if (Predicate.isNumber(height)) classes.push(twLength("h", height));
    else if (height.endsWith("%")) classes.push(twPercent("h", height));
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

const namedRadii: ReadonlyMap<number, string> = new Map(
  Array.from(tailwindRadii, ([name, px]) => [px, name]),
);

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

const namedWeights: ReadonlyMap<number, string> = new Map(
  Array.from(tailwindWeights, ([name, weight]) => [weight, "font-" + name]),
);

/** Emit a named Tailwind v4 font-weight utility or `font-[N]`, omitting 400 by default. */
export function twFontWeight(weight: number, includeNormal = false): string | undefined {
  if (weight === 400 && !includeNormal) return undefined;

  return namedWeights.get(weight) ?? "font-[" + String(weight) + "]";
}

/** Encode a CSS value for use inside Tailwind arbitrary `[...]` syntax, where `_` is a space. */
export function encodeArbitrary(value: string): string {
  return splitUrls(value.trim())
    .map((part, index) =>
      index % 2 === 1
        ? part.replaceAll(/\s/g, "%20")
        : part.replaceAll("_", "\\_").replace(/,\s+/g, ",").replace(/\s+/g, "_"),
    )
    .join("");
}

/** Every second part is a `url()`, where Tailwind reads underscores as they are. */
function splitUrls(value: string): readonly string[] {
  return value.split(/(url\((?:"[^"]*"|'[^']*'|[^)"']*)\))/i);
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

const namedTextSizes: ReadonlyMap<number, { readonly name: string; readonly leading: number }> =
  new Map(Array.from(tailwindTextSizes, ([name, { size, leading }]) => [size, { name, leading }]));

/** Combine font size and line height into a single Tailwind v4 `text-<size>/<leading>` class. */
export function twFontSizeAndLineHeight(fontSize: number | string, lineHeight: string): string {
  // Tailwind takes a variable of an unknown kind for a color.
  if (Predicate.isString(fontSize))
    return twTextSize("text-[length:" + encodeArbitrary(fontSize) + "]", lineHeight);
  const roundedSize = Math.round(fontSize);

  const named =
    Math.abs(fontSize - roundedSize) < EPSILON ? namedTextSizes.get(roundedSize) : undefined;

  const sizePart =
    named !== undefined ? "text-" + named.name : "text-[" + formatPxNumber(fontSize) + "px]";

  return twTextSize(sizePart, lineHeight, named?.leading);
}

function twTextSize(sizePart: string, lineHeight: string, ownLeading?: number): string {
  const pxMatch = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))px$/.exec(lineHeight.trim());

  if (pxMatch?.[1] !== undefined) {
    const px = Number.parseFloat(pxMatch[1]);

    if (ownLeading !== undefined && Math.abs(px - ownLeading) < EPSILON) return sizePart;
    const scale = twSpacing(px);

    return scale !== undefined
      ? sizePart + "/" + scale
      : sizePart + "/[" + formatPxNumber(px) + "px]";
  }

  return sizePart + "/[" + encodeArbitrary(lineHeight) + "]";
}

/** Format a CSS font-family stack as a compact Tailwind v4 `font-[...]` class. */
export function twFontFamily(stack: string): string {
  if (stack.startsWith("var("))
    return "font-[family-name:" + encodeArbitrary(stack).replaceAll('"', "'") + "]";

  const parts = stack
    .split(",")
    .map((part) => {
      const trimmed = part.trim();
      const unquoted = trimmed.replace(/^["']|["']$/g, "");
      const wasQuoted = trimmed.startsWith('"') || trimmed.startsWith("'");
      const name = encodeArbitrary(unquoted);

      return wasQuoted || /\s/.test(unquoted) ? "'" + name + "'" : name;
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
  ["flex-auto", [["flex", "1 1 auto"]]],
  ["flex-initial", [["flex", "0 1 auto"]]],
  ["flex-none", [["flex", "none"]]],
  ["grow", [["flex-grow", "1"]]],
  ["grow-0", [["flex-grow", "0"]]],
  ["shrink", [["flex-shrink", "1"]]],
  ["shrink-0", [["flex-shrink", "0"]]],
  ["basis-auto", [["flex-basis", "auto"]]],
  ["basis-full", [["flex-basis", "100%"]]],
  ["self-auto", [["align-self", "auto"]]],
  ["self-start", [["align-self", "flex-start"]]],
  ["self-end", [["align-self", "flex-end"]]],
  ["self-center", [["align-self", "center"]]],
  ["self-stretch", [["align-self", "stretch"]]],
  ["self-baseline", [["align-self", "baseline"]]],
  ["self-baseline-last", [["align-self", "last baseline"]]],
  ["justify-self-auto", [["justify-self", "auto"]]],
  ["justify-self-start", [["justify-self", "start"]]],
  ["justify-self-end", [["justify-self", "end"]]],
  ["justify-self-center", [["justify-self", "center"]]],
  ["justify-self-stretch", [["justify-self", "stretch"]]],
  ["order-first", [["order", "-9999"]]],
  ["order-last", [["order", "9999"]]],
  ["order-none", [["order", "0"]]],
  ["z-auto", [["z-index", "auto"]]],
  ["isolate", [["isolation", "isolate"]]],
  ["isolation-auto", [["isolation", "auto"]]],
  ["aspect-auto", [["aspect-ratio", "auto"]]],
  ["aspect-square", [["aspect-ratio", "1 / 1"]]],
  ["aspect-video", [["aspect-ratio", "16 / 9"]]],
  ["translate-none", [["translate", "none"]]],
  ["perspective-none", [["perspective", "none"]]],
  ["min-w-full", [["min-width", "100%"]]],
  ["min-w-min", [["min-width", "min-content"]]],
  ["min-w-max", [["min-width", "max-content"]]],
  ["min-w-fit", [["min-width", "fit-content"]]],
  ["min-h-full", [["min-height", "100%"]]],
  ["min-h-min", [["min-height", "min-content"]]],
  ["min-h-max", [["min-height", "max-content"]]],
  ["min-h-fit", [["min-height", "fit-content"]]],
  ["max-w-none", [["max-width", "none"]]],
  ["max-w-full", [["max-width", "100%"]]],
  ["max-w-min", [["max-width", "min-content"]]],
  ["max-w-max", [["max-width", "max-content"]]],
  ["max-w-fit", [["max-width", "fit-content"]]],
  ["max-h-none", [["max-height", "none"]]],
  ["max-h-min", [["max-height", "min-content"]]],
  ["max-h-max", [["max-height", "max-content"]]],
  ["max-h-fit", [["max-height", "fit-content"]]],
  ["m-auto", [["margin", "auto"]]],
  [
    "mx-auto",
    [
      ["margin-left", "auto"],
      ["margin-right", "auto"],
    ],
  ],
  [
    "my-auto",
    [
      ["margin-top", "auto"],
      ["margin-bottom", "auto"],
    ],
  ],
  ["mt-auto", [["margin-top", "auto"]]],
  ["mr-auto", [["margin-right", "auto"]]],
  ["mb-auto", [["margin-bottom", "auto"]]],
  ["ml-auto", [["margin-left", "auto"]]],
  ["ms-auto", [["margin-inline-start", "auto"]]],
  ["me-auto", [["margin-inline-end", "auto"]]],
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
  ["wrap-normal", [["overflow-wrap", "normal"]]],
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
  ["bg-clip-padding", [["background-clip", "padding-box"]]],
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

const reverseRadii: ReadonlyMap<string, string> = new Map([
  ...Array.from(tailwindRadii, ([name, px]) => [name, String(px) + "px"] as const),
  // The class without a name, and the two names that are not in the theme.
  ["", "4px"],
  ["none", "0px"],
  ["full", "9999px"],
]);

function decodeArbitrary(raw: string): string {
  return splitUrls(raw)
    .map((part, index) =>
      index % 2 === 1 ? part : part.replace(/\\_|_/g, (mark) => (mark === "_" ? " " : "_")),
    )
    .join("");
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

const hexColor = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;

/** The color with a part of its opacity, as Tailwind mixes it with transparent. */
function fadedColor(color: string, share: number): string {
  if (share === 1) return color;

  if (color.startsWith("oklch(") && !color.includes("/"))
    return color.replace(/\)$/, ` / ${String(share)})`);

  if (hexColor.test(color)) {
    const pairs = color.length === 4 ? color.replace(/[\da-f]/gi, "$&$&") : color;
    const channel = (at: number) => String(Number.parseInt(pairs.slice(at, at + 2), 16));

    return `rgb(${channel(1)} ${channel(3)} ${channel(5)} / ${String(share)})`;
  }

  return `color-mix(in oklab, ${color} ${String(cleanNumber(share * 100))}%, transparent)`;
}

/** The opacity of `/50`, `/[0.35]` or `/[35%]` after a color. */
function parseOpacity(raw: string): number | undefined {
  const inner = arbitrary(raw);
  const percent = /^(\d+(?:\.\d+)?)%?$/.exec(inner ?? raw)?.[1];

  if (percent === undefined || (inner === undefined && raw.endsWith("%"))) return undefined;
  const value = Number(percent);
  const share = inner === undefined || inner.endsWith("%") ? value / 100 : value;

  return share <= 1 ? cleanNumber(share) : undefined;
}

function decodeColorToken(raw: string): string | undefined {
  // A slash inside the brackets belongs to the color.
  const slash = raw.indexOf("/", raw.startsWith("[") ? raw.indexOf("]") : 0);
  const name = slash < 0 ? raw : raw.slice(0, slash);
  const share = slash < 0 ? 1 : parseOpacity(raw.slice(slash + 1));

  if (share === undefined) return undefined;

  if (name === "transparent") return name;

  if (name === "current") return share === 1 ? "currentcolor" : undefined;

  if (name === "inherit") return slash < 0 ? name : undefined;
  const color = tailwindColors.get(name) ?? arbitrary(name)?.replace(/^color:/, "");

  return color === undefined ? undefined : fadedColor(color, share);
}

const spacingProps: ReadonlyMap<string, readonly string[]> = new Map([
  ["w", ["width"]],
  ["h", ["height"]],
  ["size", ["width", "height"]],
  ["min-w", ["min-width"]],
  ["min-h", ["min-height"]],
  ["max-w", ["max-width"]],
  ["max-h", ["max-height"]],
  ["basis", ["flex-basis"]],
  ["left", ["left"]],
  ["top", ["top"]],
  ["right", ["right"]],
  ["bottom", ["bottom"]],
  ["m", ["margin-top", "margin-right", "margin-bottom", "margin-left"]],
  ["mx", ["margin-left", "margin-right"]],
  ["my", ["margin-top", "margin-bottom"]],
  ["mt", ["margin-top"]],
  ["mr", ["margin-right"]],
  ["mb", ["margin-bottom"]],
  ["ml", ["margin-left"]],
  ["ms", ["margin-inline-start"]],
  ["me", ["margin-inline-end"]],
  ["p", ["padding-top", "padding-right", "padding-bottom", "padding-left"]],
  ["px", ["padding-left", "padding-right"]],
  ["py", ["padding-top", "padding-bottom"]],
  ["pt", ["padding-top"]],
  ["pr", ["padding-right"]],
  ["pb", ["padding-bottom"]],
  ["pl", ["padding-left"]],
  ["gap", ["gap"]],
  ["gap-x", ["column-gap"]],
  ["gap-y", ["row-gap"]],
  // Margins between children. A gap draws the same, and it stays with the parent.
  ["space-x", ["column-gap"]],
  ["space-y", ["row-gap"]],
]);

/** Utilities that take a part of the parent, such as `w-1/2` and `-left-1/4`. */
const fractionPrefixes: ReadonlySet<string> = new Set([
  "w",
  "h",
  "size",
  "min-w",
  "min-h",
  "max-w",
  "max-h",
  "basis",
  "left",
  "top",
  "right",
  "bottom",
]);

/** Utilities that take a named width, such as `max-w-md`. */
const containerPrefixes: ReadonlySet<string> = new Set(["w", "min-w", "max-w", "basis"]);

function containerWidth(name: string): string | undefined {
  const px = tailwindContainers.get(name);

  return px === undefined ? undefined : String(px) + "px";
}

function parseFraction(raw: string, negative: boolean): string | undefined {
  const [, part, whole] = /^(\d+)\/([1-9]\d*)$/.exec(raw) ?? [];
  const share = raw === "full" ? 1 : Number(part) / Number(whole);

  if (Number.isNaN(share)) return undefined;

  return String(cleanNumber(share * (negative ? -100 : 100))) + "%";
}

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

    const color = decodeColorToken(rest);

    if (color !== undefined) {
      for (const side of sides) target.set(side + "-color", color);

      return true;
    }
  }

  return false;
}

/** Content of an arbitrary `[value]`, or undefined for a named value. */
function arbitrary(raw: string): string | undefined {
  return raw.startsWith("[") && raw.endsWith("]") ? decodeArbitrary(raw.slice(1, -1)) : undefined;
}

type ClassReader = (value: string) => readonly (readonly [string, string])[] | undefined;

function single(property: string, value: string | undefined): ReturnType<ClassReader> {
  return value === undefined ? undefined : [[property, value]];
}

const pixelLength = /^\d+(?:\.\d+)?px$/;

const wholeNumber = /^\d+$/;

const pixelsOf = (value: string) => (wholeNumber.test(value) ? value + "px" : arbitrary(value));

const tracks = (value: string) =>
  wholeNumber.test(value) ? "repeat(" + value + ", minmax(0, 1fr))" : arbitrary(value);

function readFontSize(value: string): ReturnType<ClassReader> {
  // A slash inside the brackets belongs to the size.
  const slash = value.indexOf("/", value.startsWith("[") ? value.indexOf("]") : 0);
  const size = slash >= 0 ? value.slice(0, slash) : value;
  const leading = slash >= 0 ? parseSpacingToken(value.slice(slash + 1), false) : undefined;
  const named = tailwindTextSizes.get(size);
  const pixels = (named && String(named.size) + "px") ?? arbitrary(size)?.replace(/^length:/, "");

  if (pixels === undefined || !(pixelLength.test(pixels) || value.startsWith("[length:")))
    return undefined;
  const lineHeight = leading ?? (named && String(named.leading) + "px");

  return lineHeight === undefined
    ? [["font-size", pixels]]
    : [
        ["font-size", pixels],
        ["line-height", lineHeight],
      ];
}

const tintName = "--tw-shadow-color";

function readShadow(value: string): ReturnType<ClassReader> {
  if (value === "none") return [["box-shadow", "none"]];
  const layers = tailwindShadows.get(value);

  if (layers !== undefined)
    return [
      [
        "box-shadow",
        layers
          .map(([lengths, share]) => `${lengths} var(${tintName}, rgb(0 0 0 / ${String(share)}))`)
          .join(", "),
      ],
    ];
  const css = arbitrary(value);

  // Brackets hold a shadow or the color of one.
  return css !== undefined && /^(?:inset )?-?[\d.]/.test(css)
    ? [["box-shadow", css]]
    : single(tintName, decodeColorToken(value));
}

/** Put the color of `shadow-blue-500`, or the usual black, into the named shadow. */
function tintShadow(css: Map<string, string>) {
  const tint = css.get(tintName);
  const shadow = css.get("box-shadow");
  css.delete(tintName);

  if (shadow === undefined) return;

  css.set(
    "box-shadow",
    shadow.replace(
      /var\(--tw-shadow-color, (rgb\([^)]*\))\)/g,
      (_, black: string) => tint ?? black,
    ),
  );
}

function readBackground(value: string): ReturnType<ClassReader> {
  const css = arbitrary(value);

  return css !== undefined && /^(?:url|[a-z-]+-gradient)\(/.test(css)
    ? single("background-image", css)
    : single("background-color", decodeColorToken(value));
}

/** Utilities that take a value, longest prefix first where one starts another. */
const valueReaders: readonly (readonly [string, ClassReader])[] = [
  ["mix-blend-", (value) => single("mix-blend-mode", value)],
  ["filter-", (value) => single("filter", arbitrary(value))],
  [
    "backdrop-filter-",
    (value) => {
      const css = arbitrary(value);

      return css === undefined
        ? undefined
        : [
            ["backdrop-filter", css],
            ["-webkit-backdrop-filter", css],
          ];
    },
  ],
  [
    "opacity-",
    (value) =>
      single(
        "opacity",
        wholeNumber.test(value) ? String(cleanNumber(Number(value) / 100)) : arbitrary(value),
      ),
  ],
  ["z-", (value) => single("z-index", wholeNumber.test(value) ? value : arbitrary(value))],
  ["-z-", (value) => single("z-index", wholeNumber.test(value) ? "-" + value : arbitrary(value))],
  ["order-", (value) => single("order", wholeNumber.test(value) ? value : arbitrary(value))],
  ["-order-", (value) => single("order", wholeNumber.test(value) ? "-" + value : arbitrary(value))],
  [
    "grow-",
    (value) => single("flex-grow", /^\d+(?:\.\d+)?$/.test(value) ? value : arbitrary(value)),
  ],
  [
    "shrink-",
    (value) => single("flex-shrink", /^\d+(?:\.\d+)?$/.test(value) ? value : arbitrary(value)),
  ],
  ["flex-", (value) => single("flex", arbitrary(value))],
  ["aspect-", (value) => single("aspect-ratio", arbitrary(value))],
  ["perspective-", (value) => single("perspective", arbitrary(value))],
  [
    "line-clamp-",
    (value) => {
      const count = wholeNumber.test(value) ? value : arbitrary(value);

      return count === undefined
        ? undefined
        : [
            ["overflow", "hidden"],
            ["display", "-webkit-box"],
            ["-webkit-box-orient", "vertical"],
            ["-webkit-line-clamp", count],
          ];
    },
  ],
  [
    "font-",
    (value) => {
      const stack = tailwindFonts.get(value);

      if (stack !== undefined) return [["font-family", stack]];
      const weight = tailwindWeights.get(value);

      if (weight !== undefined) return [["font-weight", String(weight)]];
      const css = arbitrary(value);

      return css?.startsWith("number:") === true || (css !== undefined && wholeNumber.test(css))
        ? single("font-weight", css.replace(/^number:/, ""))
        : single("font-family", css?.replace(/^family-name:/, ""));
    },
  ],
  [
    "tracking-",
    (value) => {
      const percent = tailwindTrackings.get(value);

      return single(
        "letter-spacing",
        percent === undefined ? arbitrary(value) : String(percent / 100) + "em",
      );
    },
  ],
  [
    "leading-",
    (value) => {
      const percent = value === "none" ? 100 : tailwindLeadings.get(value);

      return single(
        "line-height",
        percent === undefined ? parseSpacingToken(value, false) : String(percent / 100),
      );
    },
  ],
  ["underline-offset-", (value) => single("text-underline-offset", pixelsOf(value))],
  ["outline-offset-", (value) => single("outline-offset", pixelsOf(value))],
  [
    "decoration-",
    (value) => {
      const thickness = pixelsOf(value);

      return thickness !== undefined && pixelLength.test(thickness)
        ? [["text-decoration-thickness", thickness]]
        : single("text-decoration-color", decodeColorToken(value));
    },
  ],
  ["fill-", (value) => single("fill", decodeColorToken(value))],
  [
    "stroke-",
    (value) =>
      wholeNumber.test(value)
        ? [["stroke-width", value]]
        : single("stroke", decodeColorToken(value)),
  ],
  ["shadow", (value) => (value === "" ? readShadow("sm") : undefined)],
  ["shadow-", readShadow],
  ["bg-size-", (value) => single("background-size", arbitrary(value))],
  [
    "bg-[length:",
    (value) =>
      value.endsWith("]") ? single("background-size", arbitrary("[" + value)) : undefined,
  ],
  ["bg-", readBackground],
  ["text-", (value) => readFontSize(value) ?? single("color", decodeColorToken(value))],
  ["grid-cols-", (value) => single("grid-template-columns", tracks(value))],
  ["grid-rows-", (value) => single("grid-template-rows", tracks(value))],
  ["col-", (value) => single("grid-column", arbitrary(value))],
  ["row-", (value) => single("grid-row", arbitrary(value))],
  ["auto-cols-", (value) => single("grid-auto-columns", arbitrary(value))],
  ["auto-rows-", (value) => single("grid-auto-rows", arbitrary(value))],
];

/** `[property:value]`. A second declaration inside the value would not survive real Tailwind. */
const arbitraryDeclaration = /^\[(-{0,2}[a-z][a-z0-9-]*):([^;{}]+)\]$/;

function applyClass(target: Map<string, string>, token: string): boolean {
  const declaration = arbitraryDeclaration.exec(token);

  const fixed =
    reverseKeywords.get(token) ??
    (declaration?.[1] === undefined || declaration[2] === undefined
      ? undefined
      : ([[declaration[1], decodeArbitrary(declaration[2])]] as const));

  if (fixed !== undefined) {
    for (const [property, value] of fixed) target.set(property, value);

    return true;
  }

  // Real Tailwind drops a class whose value would end its declaration.
  if (/[;{}]/.test(token)) return false;

  for (const [prefix, read] of valueReaders) {
    const found = token.startsWith(prefix) ? read(token.slice(prefix.length)) : undefined;

    if (found === undefined) continue;

    for (const [property, value] of found) target.set(property, value);

    return true;
  }

  for (const [prefix, properties] of radiusProps) {
    if (token !== prefix && !token.startsWith(prefix + "-")) continue;
    const value = token.slice(prefix.length + 1);
    const radius = reverseRadii.get(value) ?? arbitrary(value);

    if (radius === undefined) continue;

    for (const property of properties) target.set(property, radius);

    return true;
  }

  if (applyBorderUtility(target, token)) return true;

  // A leading minus belongs to the length: `-left-4`.
  const negative = token.startsWith("-");
  const bare = negative ? token.slice(1) : token;

  if (bare.startsWith("translate-x-") || bare.startsWith("translate-y-")) {
    const isX = bare.startsWith("translate-x-");
    const raw = bare.slice("translate-x-".length);
    const length = parseSpacingToken(raw, negative) ?? parseFraction(raw, negative);

    if (length !== undefined) {
      const existing = target.get("translate")?.trim().split(/\s+/) ?? [];
      const curX = existing[0] !== undefined && existing[0] !== "none" ? existing[0] : "0px";
      const curY = existing[1] ?? "0px";
      target.set("translate", isX ? length + " " + curY : curX + " " + length);

      return true;
    }
  }

  for (const [prefix, properties] of spacingProps) {
    if (!bare.startsWith(prefix + "-")) continue;
    const value = bare.slice(prefix.length + 1);

    const length =
      parseSpacingToken(value, negative) ??
      (fractionPrefixes.has(prefix) ? parseFraction(value, negative) : undefined) ??
      (negative || !containerPrefixes.has(prefix) ? undefined : containerWidth(value));

    if (length === undefined) continue;

    for (const property of properties) target.set(property, length);

    return true;
  }

  return false;
}

/** CSS declarations of a class list, and the classes that this decoder does not know. */
export type TailwindClasses = {
  readonly css: ReadonlyMap<string, string>;
  readonly ignored: readonly string[];
};

/** Decode the Tailwind v4 utilities that copied code uses back into CSS declarations. */
export function readTailwindClasses(className: string): TailwindClasses {
  const css = new Map<string, string>();
  const tokens = className.trim().split(/\s+/).filter(Boolean);
  const ignored = new Set(tokens.filter((token) => !applyClass(css, token)));

  // A line height of its own counts wherever it stands, because `text-sm` brings only a usual one.
  for (const token of tokens) if (token.startsWith("leading-")) applyClass(css, token);
  tintShadow(css);

  return { css, ignored: tokens.filter((token) => ignored.has(token)) };
}
