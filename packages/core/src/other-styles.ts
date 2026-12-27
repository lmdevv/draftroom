import { Predicate, Schema } from "effect";
import { parseCssColor } from "./color-input.ts";
import { isRasterDataUrl } from "./raster-data.ts";

/** Maximum number of extra CSS declarations allowed on a single layer. */
export const maxOtherStyleCount = 32;

/** Maximum length in characters of a standard extra CSS declaration value. */
export const maxOtherStyleValueLength = 256;

/** Maximum length in characters of a `clip-path` or `shape-outside` declaration value. */
const maxClipPathValueLength = 1024;

/** Maximum length in characters of a `mask-image` declaration value (including embedded raster data). */
const maxMaskImageValueLength = 2 * 1024 * 1024;

/** Maximum combined character length of all non-`mask-image` extra CSS declarations on one layer. */
export const maxOtherStylesTotalChars = 2048;

const keywordSets: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "cursor",
    new Set([
      "auto",
      "default",
      "pointer",
      "grab",
      "grabbing",
      "text",
      "move",
      "crosshair",
      "not-allowed",
      "help",
      "wait",
      "progress",
      "cell",
      "copy",
      "alias",
      "zoom-in",
      "zoom-out",
      "ew-resize",
      "ns-resize",
      "nesw-resize",
      "nwse-resize",
      "col-resize",
      "row-resize",
      "none",
    ]),
  ],
  ["user-select", new Set(["auto", "none", "text", "all"])],
  ["text-wrap", new Set(["wrap", "nowrap", "balance", "pretty", "stable"])],
  ["word-break", new Set(["normal", "break-all", "keep-all", "break-word"])],
  ["hyphens", new Set(["none", "manual", "auto"])],
  ["line-break", new Set(["auto", "loose", "normal", "strict", "anywhere"])],
  ["text-align-last", new Set(["auto", "start", "end", "left", "right", "center", "justify"])],
  ["text-justify", new Set(["auto", "none", "inter-word", "inter-character"])],
  [
    "text-rendering",
    new Set(["auto", "optimizespeed", "optimizelegibility", "geometricprecision"]),
  ],
  ["font-kerning", new Set(["auto", "normal", "none"])],
  [
    "font-variant-caps",
    new Set([
      "normal",
      "small-caps",
      "all-small-caps",
      "petite-caps",
      "all-petite-caps",
      "unicase",
      "titling-caps",
    ]),
  ],
  ["writing-mode", new Set(["horizontal-tb", "vertical-rl", "vertical-lr"])],
  ["text-orientation", new Set(["mixed", "upright", "sideways"])],
  ["direction", new Set(["ltr", "rtl"])],
  ["isolation", new Set(["auto", "isolate"])],
  [
    "align-self",
    new Set([
      "auto",
      "normal",
      "stretch",
      "center",
      "start",
      "end",
      "self-start",
      "self-end",
      "flex-start",
      "flex-end",
      "baseline",
      "first baseline",
      "last baseline",
    ]),
  ],
  [
    "justify-self",
    new Set([
      "auto",
      "normal",
      "stretch",
      "center",
      "start",
      "end",
      "self-start",
      "self-end",
      "flex-start",
      "flex-end",
      "left",
      "right",
      "baseline",
      "first baseline",
      "last baseline",
    ]),
  ],
  ["box-decoration-break", new Set(["slice", "clone"])],
  ["break-inside", new Set(["auto", "avoid", "avoid-page", "avoid-column", "avoid-region"])],
  ["clear", new Set(["none", "left", "right", "both", "inline-start", "inline-end"])],
  ["container-type", new Set(["normal", "size", "inline-size"])],
  ["float", new Set(["none", "left", "right", "inline-start", "inline-end"])],
  ["image-rendering", new Set(["auto", "crisp-edges", "pixelated", "smooth"])],
  ["shape-rendering", new Set(["auto", "optimizespeed", "crispedges", "geometricprecision"])],
  ["object-fit", new Set(["fill", "contain", "cover", "none", "scale-down"])],
  ["quotes", new Set(["auto", "none"])],
  ["resize", new Set(["none", "both", "horizontal", "vertical", "block", "inline"])],
  ["scroll-behavior", new Set(["auto", "smooth"])],
  ["overscroll-behavior", new Set(["auto", "contain", "none"])],
  ["touch-action", new Set(["auto", "none", "pan-x", "pan-y", "manipulation", "pinch-zoom"])],
  ["transform-style", new Set(["flat", "preserve-3d"])],
  ["backface-visibility", new Set(["visible", "hidden"])],
  [
    "list-style-type",
    new Set([
      "none",
      "disc",
      "circle",
      "square",
      "decimal",
      "lower-alpha",
      "upper-alpha",
      "lower-roman",
      "upper-roman",
    ]),
  ],
  ["list-style-position", new Set(["inside", "outside"])],
  ["column-rule-style", new Set(["none", "solid", "dashed", "dotted", "double"])],
  ["-webkit-font-smoothing", new Set(["auto", "antialiased", "subpixel-antialiased"])],
  ["-moz-osx-font-smoothing", new Set(["auto", "grayscale"])],
]);

const multiKeywordSets: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    "font-variant-numeric",
    new Set([
      "ordinal",
      "slashed-zero",
      "lining-nums",
      "oldstyle-nums",
      "proportional-nums",
      "tabular-nums",
      "diagonal-fractions",
      "stacked-fractions",
    ]),
  ],
  [
    "font-variant-ligatures",
    new Set([
      "common-ligatures",
      "no-common-ligatures",
      "discretionary-ligatures",
      "no-discretionary-ligatures",
      "historical-ligatures",
      "no-historical-ligatures",
      "contextual",
      "no-contextual",
    ]),
  ],
]);

const structuredProperties = new Set([
  "text-shadow",
  "word-spacing",
  "text-indent",
  "tab-size",
  "aspect-ratio",
  "column-count",
  "column-rule-width",
  "column-rule-color",
  "accent-color",
  "caret-color",
  "object-position",
  "perspective",
  "vertical-align",
  "font-stretch",
  "mask-image",
  "mask-size",
  "mask-position",
  "mask-repeat",
  "mask-composite",
  "mask-mode",
  "clip-path",
  "shape-outside",
  "corner-shape",
  "counter-reset",
  "initial-letter",
  "orphans",
  "scroll-snap-type",
  "text-emphasis-style",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-inline-start",
  "margin-inline-end",
  "margin-block-start",
  "margin-block-end",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "order",
  "z-index",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "translate",
  "transform",
]);

/** Properties that place a layer in its parent. Apps before room version 5 refuse them. */
export const itemStyleProperties: ReadonlySet<string> = new Set([
  "align-self",
  "justify-self",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-inline-start",
  "margin-inline-end",
  "margin-block-start",
  "margin-block-end",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "order",
  "z-index",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "translate",
  "transform",
]);

/** Canonical kebab-case CSS properties allowed in `Layer.otherStyles`. */
export const allowedOtherStyleProperties: ReadonlySet<string> = new Set([
  ...keywordSets.keys(),
  ...multiKeywordSets.keys(),
  ...structuredProperties,
]);

/** Extra CSS properties that must not override editor canvas interaction cursors, handles or drag selection. */
export const canvasExcludedOtherStyles: ReadonlySet<string> = new Set([
  "cursor",
  "user-select",
  "touch-action",
  "resize",
]);

const webkitMaskAliases: ReadonlyMap<string, string> = new Map([
  ["-webkit-mask-image", "mask-image"],
  ["-webkit-mask-size", "mask-size"],
  ["-webkit-mask-position", "mask-position"],
  ["-webkit-mask-repeat", "mask-repeat"],
  ["-webkit-mask-composite", "mask-composite"],
  ["-webkit-mask-mode", "mask-mode"],
]);

const webkitMaskCompositeMap: ReadonlyMap<string, string> = new Map([
  ["source-over", "add"],
  ["source-in", "intersect"],
  ["source-out", "subtract"],
  ["xor", "exclude"],
]);

const forbiddenSyntax =
  /[;{}<>\\"'`]|\/\*|\*\/|!important|@|(?:\b(?:url|image-set|cross-fade|element|src|expression|var|env|attr)\s*\()|(?:\b(?:javascript|vbscript|data)\s*:)/i;

const safeValueChars = /^[A-Za-z0-9\s.,%#()/+_*-]+$/;

const lengthUnitSource = "px|em|rem|%|ch|ex|vw|vh|vmin|vmax|svw|svh|dvw|dvh|lvw|lvh|lh|rlh";

const lengthUnitNoPercentSource = "px|em|rem|ch|ex|vw|vh|vmin|vmax|svw|svh|dvw|dvh|lvw|lvh|lh|rlh";

const signedLengthPattern = new RegExp(
  `^(?:0|[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:${lengthUnitSource}))$`,
  "i",
);

const nonNegativeLengthPattern = new RegExp(
  `^(?:0|(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:${lengthUnitSource}))$`,
  "i",
);

const signedLengthNoPercentPattern = new RegExp(
  `^(?:0|[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:${lengthUnitNoPercentSource}))$`,
  "i",
);

const nonNegativeLengthNoPercentPattern = new RegExp(
  `^(?:0|(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:${lengthUnitNoPercentSource}))$`,
  "i",
);

const mathFunctionPattern = /^(calc|min|max|clamp)\((.+)\)$/i;

const mathTokenPattern = new RegExp(
  `\\s*(?:((?:calc|min|max|clamp)\\()|(\\()|(\\))|([+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:${lengthUnitSource})?)|([+*/-]))`,
  "iy",
);

const maxIntegerBound = 10_000;

const maxFlexFactor = 10_000;

const intrinsicSizeKeywords = new Set(["min-content", "max-content", "fit-content"]);

const flexBasisKeywords = new Set(["auto", "content", ...intrinsicSizeKeywords]);

function isValidCssMathExpr(expr: string, allowPercent: boolean, depth: number): boolean {
  const trimmed = expr.trim();

  if (trimmed.length === 0 || depth > 4) return false;
  let pos = 0;
  let expectOperand = true;
  let parenDepth = 0;

  while (pos < trimmed.length) {
    while (pos < trimmed.length && (trimmed[pos] === " " || trimmed[pos] === "\t")) pos += 1;

    if (pos >= trimmed.length) break;

    const rest = trimmed.slice(pos);
    const fnMatch = /^(calc|min|max|clamp)\(/i.exec(rest);

    if (fnMatch !== null) {
      if (!expectOperand) return false;
      const openPos = pos + fnMatch[0].length - 1;
      let nested = 1;
      let cursor = openPos + 1;

      while (cursor < trimmed.length && nested > 0) {
        if (trimmed[cursor] === "(") nested += 1;
        else if (trimmed[cursor] === ")") nested -= 1;
        cursor += 1;
      }

      if (nested !== 0) return false;
      const call = trimmed.slice(pos, cursor);

      if (!isValidCssMathFunction(call, allowPercent, depth + 1)) return false;
      pos = cursor;
      expectOperand = false;
      continue;
    }

    const ch = trimmed[pos];

    if (ch === "(") {
      if (!expectOperand) return false;
      parenDepth += 1;

      if (depth + parenDepth > 4) return false;
      pos += 1;
      continue;
    }

    if (ch === ")") {
      if (expectOperand || parenDepth === 0) return false;
      parenDepth -= 1;
      pos += 1;
      continue;
    }

    if (!expectOperand && (ch === "+" || ch === "-" || ch === "*" || ch === "/")) {
      pos += 1;
      expectOperand = true;
      continue;
    }

    if (!expectOperand) return false;

    mathTokenPattern.lastIndex = pos;
    const match = mathTokenPattern.exec(trimmed);

    if (match?.[4] === undefined) return false;
    const valueToken = match[4];

    if (!allowPercent && valueToken.endsWith("%")) return false;
    pos = mathTokenPattern.lastIndex;
    expectOperand = false;
  }

  return !expectOperand && parenDepth === 0;
}

function isValidCssMathFunction(value: string, allowPercent: boolean, depth = 0): boolean {
  if (depth > 4) return false;
  const match = mathFunctionPattern.exec(value.trim());

  if (match?.[1] === undefined || match[2] === undefined) return false;
  const fn = match[1].toLowerCase();
  const args = splitTopLevel(match[2].trim(), ",");

  if (args === undefined || args.length === 0) return false;

  if (fn === "calc" && args.length !== 1) return false;

  if (fn === "clamp" && args.length !== 3) return false;

  if ((fn === "min" || fn === "max") && args.length > 8) return false;

  return args.every((arg) => isValidCssMathExpr(arg, allowPercent, depth + 1));
}

function isCssLength(
  token: string,
  options: { readonly allowNegative: boolean; readonly allowPercent: boolean },
): boolean {
  const { allowNegative, allowPercent } = options;

  if (/^(?:calc|min|max|clamp)\(/i.test(token)) return isValidCssMathFunction(token, allowPercent);

  if (allowNegative) {
    return allowPercent
      ? signedLengthPattern.test(token)
      : signedLengthNoPercentPattern.test(token);
  }

  return allowPercent
    ? nonNegativeLengthPattern.test(token)
    : nonNegativeLengthNoPercentPattern.test(token);
}

/** Validate a CSS translation-only `transform` declaration (`translate`, `translateX`, `translateY`, `translate3d`, `translateZ`). */
export function isValidTranslationTransform(value: string): boolean {
  const tokens = splitTopLevel(value.trim(), " ");

  if (tokens === undefined || tokens.length === 0 || tokens.length > 4) return false;

  for (const token of tokens) {
    const open = token.indexOf("(");

    if (open < 1 || !token.endsWith(")")) return false;
    const fn = token.slice(0, open).toLowerCase();
    const args = splitTopLevel(token.slice(open + 1, -1).trim(), ",");

    if (args === undefined || args.length === 0) return false;

    if (fn === "translate") {
      if (args.length !== 1 && args.length !== 2) return false;

      if (!args.every((arg) => isCssLength(arg, { allowNegative: true, allowPercent: true })))
        return false;
    } else if (fn === "translatex" || fn === "translatey") {
      if (args.length !== 1) return false;

      if (!isCssLength(args[0] ?? "", { allowNegative: true, allowPercent: true })) return false;
    } else if (fn === "translatez") {
      if (args.length !== 1) return false;

      if (!isCssLength(args[0] ?? "", { allowNegative: true, allowPercent: false })) return false;
    } else if (fn === "translate3d") {
      if (args.length !== 3) return false;

      if (
        !isCssLength(args[0] ?? "", { allowNegative: true, allowPercent: true }) ||
        !isCssLength(args[1] ?? "", { allowNegative: true, allowPercent: true }) ||
        !isCssLength(args[2] ?? "", { allowNegative: true, allowPercent: false })
      )
        return false;
    } else {
      return false;
    }
  }

  return true;
}

function isValidTranslateValue(value: string): boolean {
  if (value.toLowerCase() === "none") return true;
  const tokens = splitTopLevel(value.trim(), " ");

  if (tokens === undefined || tokens.length === 0 || tokens.length > 3) return false;

  if (!isCssLength(tokens[0] ?? "", { allowNegative: true, allowPercent: true })) return false;

  if (
    tokens[1] !== undefined &&
    !isCssLength(tokens[1], { allowNegative: true, allowPercent: true })
  )
    return false;

  if (
    tokens[2] !== undefined &&
    !isCssLength(tokens[2], { allowNegative: true, allowPercent: false })
  )
    return false;

  return true;
}

function isValidBoundedInt(value: string): boolean {
  if (!/^[+-]?\d+$/.test(value)) return false;
  const parsed = Number.parseInt(value, 10);

  return Number.isSafeInteger(parsed) && Math.abs(parsed) <= maxIntegerBound;
}

function isValidFlexFactor(value: string): boolean {
  if (!positiveNumberPattern.test(value)) return false;
  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed >= 0 && parsed <= maxFlexFactor;
}

function isValidAspectRatio(value: string): boolean {
  const lower = value.toLowerCase();

  if (lower === "auto") return true;
  let rest = value.trim();

  if (/^auto\s+/i.test(rest)) rest = rest.replace(/^auto\s+/i, "");
  else if (/\s+auto$/i.test(rest)) rest = rest.replace(/\s+auto$/i, "");

  const parts = rest.split("/").map((part) => part.trim());

  if (parts.length !== 1 && parts.length !== 2) return false;

  return parts.every((part) => positiveNumberPattern.test(part) && Number(part) > 0);
}

const signedAnglePattern = /^(?:0|[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:deg|rad|grad|turn))$/i;

const positiveNumberPattern = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

const signedNumberPattern = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

const positionKeywords = new Set(["left", "center", "right", "top", "bottom"]);

const verticalAlignKeywords = new Set([
  "baseline",
  "sub",
  "super",
  "top",
  "text-top",
  "middle",
  "bottom",
  "text-bottom",
]);

const fontStretchKeywords = new Set([
  "normal",
  "ultra-condensed",
  "extra-condensed",
  "condensed",
  "semi-condensed",
  "semi-expanded",
  "expanded",
  "extra-expanded",
  "ultra-expanded",
]);

const maskRepeatSingleKeywords = new Set(["repeat-x", "repeat-y"]);

const maskRepeatTokens = new Set(["repeat", "space", "round", "no-repeat"]);

const maskCompositeKeywords = new Set(["add", "subtract", "intersect", "exclude"]);

const maskModeKeywords = new Set(["alpha", "luminance", "match-source"]);

const clipReferenceBoxes = new Set([
  "margin-box",
  "border-box",
  "padding-box",
  "content-box",
  "fill-box",
  "stroke-box",
  "view-box",
]);

const floatOutsideBoxes = new Set(["margin-box", "border-box", "padding-box", "content-box"]);

const clipRadiusKeywords = new Set(["closest-side", "farthest-side"]);

const cornerContourKeywords = new Set(["round", "scoop", "bevel", "notch", "square", "squircle"]);

const scrollSnapAxes = new Set(["x", "y", "block", "inline", "both"]);

const scrollSnapStrictness = new Set(["mandatory", "proximity"]);

const emphasisFillKeywords = new Set(["filled", "open"]);

const emphasisMarkKeywords = new Set(["dot", "circle", "double-circle", "triangle", "sesame"]);

const gradientSpaces = new Set([
  "srgb",
  "srgb-linear",
  "display-p3",
  "a98-rgb",
  "prophoto-rgb",
  "rec2020",
  "lab",
  "oklab",
  "xyz",
  "xyz-d50",
  "xyz-d65",
  "hsl",
  "hwb",
  "lch",
  "oklch",
]);

const hueMethods = new Set(["shorter", "longer", "increasing", "decreasing"]);

const radialExtentKeywords = new Set([
  "closest-side",
  "farthest-side",
  "closest-corner",
  "farthest-corner",
]);

const reservedCounterNames = new Set(["none", "initial", "inherit", "unset", "revert"]);

const counterNamePattern = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

const svgPathDataPattern = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/;

function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;

    if (code < 32 || code === 127) return true;
  }

  return false;
}

function balancedParens(value: string, maxDepth = 4): boolean {
  let depth = 0;

  for (const char of value) {
    if (char === "(") {
      depth += 1;

      if (depth > maxDepth) return false;
    } else if (char === ")") {
      depth -= 1;

      if (depth < 0) return false;
    }
  }

  return depth === 0;
}

/** Split CSS on a delimiter outside parentheses and quotes, or fail on unmatched delimiters. */
export function splitTopLevel(input: string, delimiter: "," | " "): readonly string[] | undefined {
  const parts: string[] = [];
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let start = 0;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;

      if (depth < 0) return undefined;
    } else if (depth === 0) {
      const isBreak = delimiter === "," ? ch === "," : ch === " " || ch === "\t";

      if (isBreak) {
        const piece = input.slice(start, i).trim();

        if (delimiter === "," || piece.length > 0) parts.push(piece);
        start = i + 1;
      }
    }
  }

  if (depth !== 0 || quote !== null) return undefined;
  const tail = input.slice(start).trim();

  if (delimiter === "," || tail.length > 0) parts.push(tail);

  return parts;
}

function isPositionToken(token: string): boolean {
  return (
    positionKeywords.has(token.toLowerCase()) ||
    isCssLength(token, { allowNegative: true, allowPercent: true })
  );
}

function isPositionList(tokens: readonly string[]): boolean {
  return tokens.length >= 1 && tokens.length <= 4 && tokens.every(isPositionToken);
}

function isValidBorderRadiusList(tokens: readonly string[]): boolean {
  if (tokens.length === 0) return false;
  const slashIndex = tokens.indexOf("/");

  if (slashIndex === -1) {
    return (
      tokens.length <= 4 &&
      tokens.every((token) => isCssLength(token, { allowNegative: false, allowPercent: true }))
    );
  }

  const left = tokens.slice(0, slashIndex);
  const right = tokens.slice(slashIndex + 1);

  return (
    left.length >= 1 &&
    left.length <= 4 &&
    right.length >= 1 &&
    right.length <= 4 &&
    !right.includes("/") &&
    left.every((token) => isCssLength(token, { allowNegative: false, allowPercent: true })) &&
    right.every((token) => isCssLength(token, { allowNegative: false, allowPercent: true }))
  );
}

function isValidTextShadow(value: string): boolean {
  if (value.toLowerCase() === "none") return true;
  const shadows = splitTopLevel(value, ",");

  if (shadows === undefined || shadows.length === 0 || shadows.length > 6) return false;

  for (const shadow of shadows) {
    if (shadow.length === 0) return false;
    const tokens = splitTopLevel(shadow, " ");

    if (tokens === undefined || tokens.length < 2 || tokens.length > 4) return false;

    const lengths: string[] = [];
    let colorToken: string | undefined;

    for (const token of tokens) {
      if (signedLengthPattern.test(token)) {
        lengths.push(token);
      } else if (colorToken === undefined) {
        colorToken = token;
      } else {
        return false;
      }
    }

    if (lengths.length < 2 || lengths.length > 3) return false;

    if (lengths[2] !== undefined && !nonNegativeLengthPattern.test(lengths[2])) return false;

    if (
      colorToken !== undefined &&
      colorToken.toLowerCase() !== "currentcolor" &&
      parseCssColor(colorToken) === undefined
    )
      return false;
  }

  return true;
}

function isValidColorProp(value: string, allowAuto: boolean): boolean {
  const lower = value.toLowerCase();

  if (lower === "currentcolor" || (allowAuto && lower === "auto")) return true;

  return parseCssColor(value) !== undefined;
}

function isValidColorInterpolation(tokens: readonly string[]): boolean {
  if (tokens.length === 1) {
    const space = tokens[0]?.toLowerCase();

    return space !== undefined && gradientSpaces.has(space);
  }

  if (tokens.length === 3) {
    const [space, method, hue] = tokens;

    return (
      space !== undefined &&
      gradientSpaces.has(space.toLowerCase()) &&
      method !== undefined &&
      hueMethods.has(method.toLowerCase()) &&
      hue?.toLowerCase() === "hue"
    );
  }

  return false;
}

function isValidGradientPreamble(kind: "linear" | "radial" | "conic", preamble: string): boolean {
  const tokens = splitTopLevel(preamble, " ");

  if (tokens === undefined || tokens.length === 0) return false;
  const lower = tokens.map((token) => token.toLowerCase());
  let rest = lower;

  const inIndex = lower.indexOf("in");

  if (inIndex !== -1) {
    const afterIn = lower.slice(inIndex + 1);
    const beforeIn = lower.slice(0, inIndex);

    // `in <space> [method hue]` can appear before or after direction/geometry.
    const spaceLen = afterIn.length >= 3 && afterIn[2] === "hue" ? 3 : afterIn.length >= 1 ? 1 : 0;

    if (spaceLen === 0 || !isValidColorInterpolation(afterIn.slice(0, spaceLen))) return false;
    rest = [...beforeIn, ...afterIn.slice(spaceLen)];

    if (rest.length === 0) return true;
  }

  if (kind === "linear") {
    if (rest.length === 1) return signedAnglePattern.test(rest[0] ?? "");

    if (rest[0] === "to" && (rest.length === 2 || rest.length === 3)) {
      const sides = rest.slice(1);

      return sides.every(
        (side) => side === "top" || side === "bottom" || side === "left" || side === "right",
      );
    }

    return false;
  }

  if (kind === "conic") {
    let cursor = 0;

    if (rest[cursor] === "from") {
      const angle = rest[cursor + 1];

      if (angle === undefined || !signedAnglePattern.test(angle)) return false;
      cursor += 2;
    }

    if (rest[cursor] === "at") {
      const pos = rest.slice(cursor + 1);

      return isPositionList(pos);
    }

    return cursor === rest.length && cursor > 0;
  }

  // radial
  const atIndex = rest.indexOf("at");
  const geometryPart = atIndex === -1 ? rest : rest.slice(0, atIndex);

  if (atIndex !== -1 && !isPositionList(rest.slice(atIndex + 1))) return false;

  if (geometryPart.length === 0) return atIndex !== -1;

  for (const token of geometryPart) {
    if (
      token !== "circle" &&
      token !== "ellipse" &&
      !radialExtentKeywords.has(token) &&
      !nonNegativeLengthPattern.test(token)
    )
      return false;
  }

  return geometryPart.length <= 3;
}

function isValidGradientStopOrHint(part: string, isConic: boolean): boolean {
  const tokens = splitTopLevel(part, " ");

  if (tokens === undefined || tokens.length === 0 || tokens.length > 3) return false;

  const posPattern = (token: string) =>
    signedLengthPattern.test(token) || (isConic && signedAnglePattern.test(token));

  if (tokens.length === 1) {
    const only = tokens[0];

    if (only === undefined) return false;

    return (
      posPattern(only) || only.toLowerCase() === "currentcolor" || parseCssColor(only) !== undefined
    );
  }

  const [first, ...rest] = tokens;

  if (first === undefined) return false;

  if (first.toLowerCase() !== "currentcolor" && parseCssColor(first) === undefined) return false;

  return rest.every(posPattern);
}

function gradientKind(raw: string): "linear" | "radial" | "conic" | undefined {
  const lower = raw.toLowerCase();

  if (lower === "linear" || lower === "radial" || lower === "conic") return lower;

  return undefined;
}

function isValidCssGradient(layer: string): boolean {
  if (
    layer.length > 1024 ||
    hasControlChar(layer) ||
    forbiddenSyntax.test(layer) ||
    !safeValueChars.test(layer) ||
    !balancedParens(layer, 2)
  )
    return false;

  const match = /^(?:repeating-)?(linear|radial|conic)-gradient\((.+)\)$/i.exec(layer);
  const kind = match?.[1] === undefined ? undefined : gradientKind(match[1]);

  if (kind === undefined || match?.[2] === undefined) return false;
  const args = splitTopLevel(match[2].trim(), ",");

  if (args === undefined || args.length < 2 || args.length > 32) return false;
  const first = args[0];

  if (first === undefined) return false;
  const isConic = kind === "conic";
  const hasPreamble = isValidGradientPreamble(kind, first);
  const stops = hasPreamble ? args.slice(1) : args;

  if (stops.length < 2) return false;

  return stops.every((part) => part.length > 0 && isValidGradientStopOrHint(part, isConic));
}

function extractMaskRasterUrl(layer: string): string | undefined {
  const match = /^url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)$/i.exec(layer);

  if (match === null) return undefined;
  const candidate = match[1] ?? match[2] ?? match[3];

  if (candidate === undefined || !isRasterDataUrl(candidate)) return undefined;

  return candidate;
}

function normalizeMaskImageLayer(layer: string): string | undefined {
  const trimmed = layer.trim();

  if (trimmed.length === 0) return undefined;

  if (trimmed.toLowerCase() === "none") return "none";

  const raster = extractMaskRasterUrl(trimmed);

  if (raster !== undefined) {
    const normalized = 'url("' + raster + '")';

    return normalized.length <= maxMaskImageValueLength ? normalized : undefined;
  }

  return isValidCssGradient(trimmed) ? trimmed : undefined;
}

function isValidMaskImage(value: string): boolean {
  if (value.length === 0 || value.length > maxMaskImageValueLength || hasControlChar(value))
    return false;

  const layers = splitTopLevel(value, ",");

  if (layers === undefined || layers.length === 0 || layers.length > 8) return false;

  for (const layer of layers) {
    if (layer.length === 0) return false;

    if (layer.toLowerCase() === "none") continue;

    if (/^url\(/i.test(layer)) {
      if (extractMaskRasterUrl(layer) === undefined) return false;
      continue;
    }

    if (!isValidCssGradient(layer)) return false;
  }

  return true;
}

function isValidMaskSize(value: string): boolean {
  const layers = splitTopLevel(value, ",");

  if (layers === undefined || layers.length === 0 || layers.length > 8) return false;

  for (const layer of layers) {
    const tokens = layer.toLowerCase().split(/\s+/);

    if (tokens.length === 1) {
      const only = tokens[0] ?? "";

      if (
        only === "auto" ||
        only === "cover" ||
        only === "contain" ||
        nonNegativeLengthPattern.test(only)
      )
        continue;

      return false;
    }

    if (tokens.length === 2) {
      if (tokens.every((token) => token === "auto" || nonNegativeLengthPattern.test(token)))
        continue;

      return false;
    }

    return false;
  }

  return true;
}

function isValidMaskPosition(value: string): boolean {
  const layers = splitTopLevel(value, ",");

  if (layers === undefined || layers.length === 0 || layers.length > 8) return false;

  return layers.every((layer) => isPositionList(layer.split(/\s+/)));
}

function isValidMaskRepeat(value: string): boolean {
  const layers = splitTopLevel(value, ",");

  if (layers === undefined || layers.length === 0 || layers.length > 8) return false;

  for (const layer of layers) {
    const tokens = layer.toLowerCase().split(/\s+/);

    if (tokens.length === 1) {
      const only = tokens[0] ?? "";

      if (maskRepeatSingleKeywords.has(only) || maskRepeatTokens.has(only)) continue;

      return false;
    }

    if (tokens.length === 2 && tokens.every((token) => maskRepeatTokens.has(token))) continue;

    return false;
  }

  return true;
}

function isValidMaskKeywordList(value: string, allowed: ReadonlySet<string>): boolean {
  const layers = splitTopLevel(value, ",");

  if (layers === undefined || layers.length === 0 || layers.length > 8) return false;

  return layers.every((layer) => allowed.has(layer.toLowerCase()));
}

function isValidInsetOrRectBox(fn: "inset" | "rect" | "xywh", body: string): boolean {
  const tokens = splitTopLevel(body, " ");

  if (tokens === undefined || tokens.length === 0) return false;
  const roundIndex = tokens.findIndex((token) => token.toLowerCase() === "round");
  const coords = roundIndex === -1 ? tokens : tokens.slice(0, roundIndex);

  if (roundIndex !== -1 && !isValidBorderRadiusList(tokens.slice(roundIndex + 1))) return false;

  if (fn === "inset") {
    return (
      coords.length >= 1 &&
      coords.length <= 4 &&
      coords.every((token) => isCssLength(token, { allowNegative: true, allowPercent: true }))
    );
  }

  if (fn === "rect") {
    return (
      coords.length === 4 &&
      coords.every(
        (token) =>
          token.toLowerCase() === "auto" ||
          isCssLength(token, { allowNegative: true, allowPercent: true }),
      )
    );
  }

  // xywh
  return (
    coords.length === 4 &&
    isCssLength(coords[0] ?? "", { allowNegative: true, allowPercent: true }) &&
    isCssLength(coords[1] ?? "", { allowNegative: true, allowPercent: true }) &&
    isCssLength(coords[2] ?? "", { allowNegative: false, allowPercent: true }) &&
    isCssLength(coords[3] ?? "", { allowNegative: false, allowPercent: true })
  );
}

function isClipRadiusToken(token: string): boolean {
  return (
    clipRadiusKeywords.has(token.toLowerCase()) ||
    isCssLength(token, { allowNegative: false, allowPercent: true })
  );
}

function isValidCircleOrEllipse(fn: "circle" | "ellipse", body: string): boolean {
  if (body.length === 0) return true;
  const tokens = splitTopLevel(body, " ");

  if (tokens === undefined || tokens.length === 0) return false;
  const atIndex = tokens.findIndex((token) => token.toLowerCase() === "at");
  const radii = atIndex === -1 ? tokens : tokens.slice(0, atIndex);

  if (atIndex !== -1 && !isPositionList(tokens.slice(atIndex + 1))) return false;

  if (fn === "circle") return radii.length <= 1 && radii.every(isClipRadiusToken);

  return (radii.length === 0 || radii.length === 2) && radii.every(isClipRadiusToken);
}

function isValidPolygon(body: string): boolean {
  const parts = splitTopLevel(body, ",");

  if (parts === undefined || parts.length < 3 || parts.length > 65) return false;
  const first = parts[0]?.toLowerCase();
  const hasRule = first === "nonzero" || first === "evenodd";
  const points = hasRule ? parts.slice(1) : parts;

  if (points.length < 3 || points.length > 64) return false;

  for (const point of points) {
    const coords = splitTopLevel(point, " ");

    if (
      coords === undefined ||
      coords.length !== 2 ||
      !isCssLength(coords[0] ?? "", { allowNegative: true, allowPercent: true }) ||
      !isCssLength(coords[1] ?? "", { allowNegative: true, allowPercent: true })
    )
      return false;
  }

  return true;
}

function extractClipPathSvgPath(
  body: string,
): { readonly rule: "nonzero" | "evenodd" | undefined; readonly data: string } | undefined {
  const parts = splitTopLevel(body, ",");

  if (parts === undefined || (parts.length !== 1 && parts.length !== 2)) return undefined;
  let rule: "nonzero" | "evenodd" | undefined;
  let rawPath: string | undefined;

  if (parts.length === 2) {
    const first = parts[0]?.toLowerCase();

    if (first !== "nonzero" && first !== "evenodd") return undefined;
    rule = first;
    rawPath = parts[1];
  } else {
    rawPath = parts[0];
  }

  if (rawPath === undefined) return undefined;
  const match = /^(?:"([^"]+)"|'([^']+)')$/.exec(rawPath.trim());
  const data = (match?.[1] ?? match?.[2])?.trim();

  if (
    data === undefined ||
    data.length === 0 ||
    data.length > maxClipPathValueLength - 32 ||
    !svgPathDataPattern.test(data)
  )
    return undefined;

  return { rule, data };
}

function isValidBasicGeometry(token: string, allowPath: boolean): boolean {
  const open = token.indexOf("(");

  if (open < 1 || !token.endsWith(")")) return false;
  const fn = token.slice(0, open).toLowerCase();
  const body = token.slice(open + 1, -1).trim();

  if (fn === "path") {
    return allowPath && extractClipPathSvgPath(body) !== undefined;
  }

  if (forbiddenSyntax.test(token) || !safeValueChars.test(token) || !balancedParens(token, 4))
    return false;

  switch (fn) {
    case "inset":
    case "rect":
    case "xywh":
      return isValidInsetOrRectBox(fn, body);
    case "circle":
    case "ellipse":
      return isValidCircleOrEllipse(fn, body);
    case "polygon":
      return isValidPolygon(body);
    default:
      return false;
  }
}

function isValidClipOrFloatOutside(
  value: string,
  boxes: ReadonlySet<string>,
  allowPath: boolean,
): boolean {
  if (value.length === 0 || value.length > maxClipPathValueLength || hasControlChar(value))
    return false;

  if (value.toLowerCase() === "none") return true;

  const tokens = splitTopLevel(value, " ");

  if (tokens === undefined || tokens.length === 0 || tokens.length > 2) return false;

  let seenGeometry = false;
  let seenBox = false;

  for (const token of tokens) {
    if (boxes.has(token.toLowerCase())) {
      if (seenBox) return false;
      seenBox = true;
    } else if (isValidBasicGeometry(token, allowPath)) {
      if (seenGeometry) return false;
      seenGeometry = true;
    } else {
      return false;
    }
  }

  return seenGeometry || seenBox;
}

function isValidCornerContour(value: string): boolean {
  const tokens = splitTopLevel(value, " ");

  if (tokens === undefined || tokens.length === 0 || tokens.length > 4) return false;

  for (const token of tokens) {
    const lower = token.toLowerCase();

    if (cornerContourKeywords.has(lower)) continue;

    const match = /^superellipse\(([^)]+)\)$/.exec(lower);

    if (match?.[1] === undefined) return false;
    const raw = match[1].trim();

    if (raw === "infinity" || raw === "-infinity") continue;

    if (!signedNumberPattern.test(raw) || !Number.isFinite(Number(raw))) return false;
  }

  return true;
}

function isValidCounterReset(value: string): boolean {
  if (value.toLowerCase() === "none") return true;
  const tokens = value.split(/\s+/);

  if (tokens.length === 0 || tokens.length > 16) return false;
  let count = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const name = tokens[i];

    if (
      name === undefined ||
      !counterNamePattern.test(name) ||
      reservedCounterNames.has(name.toLowerCase())
    )
      return false;
    count += 1;

    if (count > 8) return false;
    const next = tokens[i + 1];

    if (next !== undefined && /^[+-]?\d+$/.test(next)) {
      const parsed = Number.parseInt(next, 10);

      if (!Number.isSafeInteger(parsed) || Math.abs(parsed) > 10000) return false;
      i += 1;
    }
  }

  return count > 0;
}

function isValidInitialLetter(value: string): boolean {
  const lower = value.toLowerCase();

  if (lower === "normal") return true;
  const tokens = lower.split(/\s+/);

  if (tokens.length === 0 || tokens.length > 2) return false;
  const first = tokens[0] ?? "";

  if (!positiveNumberPattern.test(first)) return false;
  const size = Number(first);

  if (!Number.isFinite(size) || size < 1 || size > 20) return false;
  const second = tokens[1];

  if (second === undefined) return true;

  if (second === "drop" || second === "raise") return true;

  if (!/^[1-9]\d*$/.test(second)) return false;
  const sink = Number.parseInt(second, 10);

  return sink >= 1 && sink <= 20;
}

function isValidScrollSnapType(value: string): boolean {
  const lower = value.toLowerCase();

  if (lower === "none") return true;
  const tokens = lower.split(/\s+/);

  if (tokens.length === 1) return scrollSnapAxes.has(tokens[0] ?? "");

  if (tokens.length === 2)
    return scrollSnapAxes.has(tokens[0] ?? "") && scrollSnapStrictness.has(tokens[1] ?? "");

  return false;
}

function isValidTextEmphasisStyle(value: string): boolean {
  const lower = value.toLowerCase();

  if (lower === "none") return true;
  const tokens = lower.split(/\s+/);

  if (tokens.length === 0 || tokens.length > 2) return false;
  let seenFill = false;
  let seenMark = false;

  for (const token of tokens) {
    if (emphasisFillKeywords.has(token)) {
      if (seenFill) return false;
      seenFill = true;
    } else if (emphasisMarkKeywords.has(token)) {
      if (seenMark) return false;
      seenMark = true;
    } else {
      return false;
    }
  }

  return seenFill || seenMark;
}

function isValidStructuredValue(property: string, value: string): boolean {
  const lower = value.toLowerCase();

  switch (property) {
    case "text-shadow":
      return isValidTextShadow(value);
    case "word-spacing":
      return lower === "normal" || signedLengthPattern.test(value);
    case "text-indent":
      return signedLengthPattern.test(value);
    case "tab-size": {
      if (nonNegativeLengthPattern.test(value)) return true;

      if (!positiveNumberPattern.test(value)) return false;
      const n = Number(value);

      return Number.isFinite(n) && n >= 0 && n <= 32;
    }

    case "aspect-ratio":
      return isValidAspectRatio(value);

    case "column-count": {
      if (lower === "auto") return true;

      if (!/^[1-9]\d*$/.test(value)) return false;
      const n = Number.parseInt(value, 10);

      return n >= 1 && n <= 12;
    }

    case "column-rule-width":
      return (
        lower === "thin" ||
        lower === "medium" ||
        lower === "thick" ||
        nonNegativeLengthPattern.test(value)
      );
    case "column-rule-color":
      return isValidColorProp(value, false);
    case "accent-color":
    case "caret-color":
      return isValidColorProp(value, true);
    case "object-position":
      return isPositionList(value.split(/\s+/));
    case "perspective":
      return (
        lower === "none" ||
        (isCssLength(value, { allowNegative: false, allowPercent: false }) && value !== "0")
      );
    case "vertical-align":
      return verticalAlignKeywords.has(lower) || signedLengthPattern.test(value);
    case "font-stretch": {
      if (fontStretchKeywords.has(lower)) return true;

      if (!value.endsWith("%")) return false;
      const pct = Number(value.slice(0, -1));

      return positiveNumberPattern.test(value.slice(0, -1)) && pct >= 50 && pct <= 200;
    }

    case "mask-image":
      return isValidMaskImage(value);
    case "mask-size":
      return isValidMaskSize(value);
    case "mask-position":
      return isValidMaskPosition(value);
    case "mask-repeat":
      return isValidMaskRepeat(value);
    case "mask-composite":
      return isValidMaskKeywordList(value, maskCompositeKeywords);
    case "mask-mode":
      return isValidMaskKeywordList(value, maskModeKeywords);
    case "clip-path":
      return isValidClipOrFloatOutside(value, clipReferenceBoxes, true);
    case "shape-outside":
      return isValidClipOrFloatOutside(value, floatOutsideBoxes, false);
    case "corner-shape":
      return isValidCornerContour(value);
    case "counter-reset":
      return isValidCounterReset(value);
    case "initial-letter":
      return isValidInitialLetter(value);
    case "orphans": {
      if (!/^[1-9]\d*$/.test(value)) return false;
      const n = Number.parseInt(value, 10);

      return n >= 1 && n <= 100;
    }

    case "scroll-snap-type":
      return isValidScrollSnapType(value);
    case "text-emphasis-style":
      return isValidTextEmphasisStyle(value);
    case "margin-top":
    case "margin-right":
    case "margin-bottom":
    case "margin-left":
    case "margin-inline-start":
    case "margin-inline-end":
    case "margin-block-start":
    case "margin-block-end":
      return lower === "auto" || isCssLength(value, { allowNegative: true, allowPercent: true });
    case "flex-grow":
    case "flex-shrink":
      return isValidFlexFactor(value);
    case "flex-basis":
      return (
        flexBasisKeywords.has(lower) ||
        isCssLength(value, { allowNegative: false, allowPercent: true })
      );
    case "order":
      return isValidBoundedInt(value);
    case "z-index":
      return lower === "auto" || isValidBoundedInt(value);
    case "min-width":
    case "min-height":
      return (
        lower === "auto" ||
        intrinsicSizeKeywords.has(lower) ||
        isCssLength(value, { allowNegative: false, allowPercent: true })
      );
    case "max-width":
    case "max-height":
      return (
        lower === "none" ||
        intrinsicSizeKeywords.has(lower) ||
        isCssLength(value, { allowNegative: false, allowPercent: true })
      );
    case "translate":
      return isValidTranslateValue(value);
    case "transform":
      return isValidTranslationTransform(value);
    default:
      return false;
  }
}

/** Validate a single extra CSS property/value pair against the strict security allowlist. */
export function isValidOtherStyle(property: string, value: string): boolean {
  if (!allowedOtherStyleProperties.has(property)) return false;

  if (value.length === 0 || value !== value.trim() || hasControlChar(value)) return false;

  if (property === "mask-image") return isValidMaskImage(value);

  if (property === "clip-path") return isValidClipOrFloatOutside(value, clipReferenceBoxes, true);

  if (property === "shape-outside")
    return isValidClipOrFloatOutside(value, floatOutsideBoxes, false);

  if (
    value.length > maxOtherStyleValueLength ||
    forbiddenSyntax.test(value) ||
    !safeValueChars.test(value) ||
    !balancedParens(value)
  )
    return false;

  const keywords = keywordSets.get(property);

  if (keywords !== undefined) return keywords.has(value.toLowerCase());

  const multi = multiKeywordSets.get(property);

  if (multi !== undefined) {
    const lower = value.toLowerCase();

    if (lower === "normal" || (property === "font-variant-ligatures" && lower === "none"))
      return true;
    const tokens = lower.split(/\s+/);

    if (tokens.length === 0 || tokens.length > 4) return false;
    const seen = new Set<string>();

    for (const token of tokens) {
      if (!multi.has(token) || seen.has(token)) return false;
      seen.add(token);
    }

    return true;
  }

  return isValidStructuredValue(property, value);
}

/** Normalize camelCase React CSS keys (including Webkit/Moz and mask aliases) to canonical kebab-case. */
export function normalizeOtherStyleProperty(raw: string): string | undefined {
  const trimmed = raw.trim();

  if (trimmed.length === 0 || trimmed.startsWith("--")) return undefined;

  let canonical: string | undefined;

  if (/^(?:-(?:webkit|moz)-)?[a-z]+(?:-[a-z]+)*$/.test(trimmed)) {
    canonical = trimmed;
  } else if (/^(?:[a-z]|(?:Webkit|Moz)[A-Z])[a-zA-Z]*$/.test(trimmed)) {
    const kebab = trimmed.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
    canonical = kebab.startsWith("webkit-") || kebab.startsWith("moz-") ? "-" + kebab : kebab;
  }

  if (canonical === undefined) return undefined;

  return webkitMaskAliases.get(canonical) ?? canonical;
}

function normalizeMaskImageValue(raw: string): string | undefined {
  const layers = splitTopLevel(raw.trim(), ",");

  if (layers === undefined || layers.length === 0 || layers.length > 8) return undefined;
  const normalized: string[] = [];

  for (const layer of layers) {
    const item = normalizeMaskImageLayer(layer);

    if (item === undefined) return undefined;
    normalized.push(item);
  }

  return normalized.join(", ");
}

function normalizeMaskCompositeValue(raw: string): string | undefined {
  const layers = splitTopLevel(raw.trim(), ",");

  if (layers === undefined || layers.length === 0 || layers.length > 8) return undefined;

  const mapped = layers.map((layer) => {
    const lower = layer.toLowerCase();

    return webkitMaskCompositeMap.get(lower) ?? lower;
  });

  return mapped.every((item) => maskCompositeKeywords.has(item)) ? mapped.join(", ") : undefined;
}

function normalizeClipPathValue(raw: string): string | undefined {
  const trimmed = raw.trim();

  if (trimmed.length === 0 || trimmed.length > maxClipPathValueLength || hasControlChar(trimmed))
    return undefined;

  const tokens = splitTopLevel(trimmed, " ");

  if (tokens === undefined || tokens.length === 0 || tokens.length > 2) return undefined;

  const normalized = tokens.map((token) => {
    if (!/^path\(/i.test(token)) return token.replace(/\s+/g, " ");
    const open = token.indexOf("(");

    if (open < 0 || !token.endsWith(")")) return token;
    const parsed = extractClipPathSvgPath(token.slice(open + 1, -1).trim());

    if (parsed === undefined) return token;
    const cleanData = parsed.data.replace(/\s+/g, " ");

    return parsed.rule === undefined
      ? 'path("' + cleanData + '")'
      : "path(" + parsed.rule + ', "' + cleanData + '")';
  });

  const joined = normalized.join(" ");

  return isValidClipOrFloatOutside(joined, clipReferenceBoxes, true) ? joined : undefined;
}

/** Validate and normalize one extra CSS declaration from MCP or HTML/CSS import. */
export function parseOtherStyleDeclaration(
  rawProperty: string,
  rawValue: string | number,
): { readonly property: string; readonly value: string } | undefined {
  const property = normalizeOtherStyleProperty(rawProperty);

  if (property === undefined || !allowedOtherStyleProperties.has(property)) return undefined;

  const rawText = Predicate.isNumber(rawValue)
    ? Number.isFinite(rawValue)
      ? String(Object.is(rawValue, -0) ? 0 : rawValue)
      : ""
    : rawValue.trim();

  if (property === "mask-image") {
    const normalized = normalizeMaskImageValue(rawText);

    return normalized !== undefined && isValidOtherStyle(property, normalized)
      ? { property, value: normalized }
      : undefined;
  }

  if (property === "mask-composite") {
    const normalized = normalizeMaskCompositeValue(rawText);

    return normalized !== undefined && isValidOtherStyle(property, normalized)
      ? { property, value: normalized }
      : undefined;
  }

  if (property === "clip-path") {
    const normalized = normalizeClipPathValue(rawText);

    return normalized !== undefined ? { property, value: normalized } : undefined;
  }

  const text = rawText.replace(/\s+/g, " ");

  if (!isValidOtherStyle(property, text)) return undefined;

  return { property, value: text };
}

/** Convert a validated canonical kebab-case property name into its React `CSSProperties` key. */
export function otherStyleReactKey(property: string): string {
  if (property.startsWith("-webkit-")) {
    return (
      "Webkit" + property.slice(8).replace(/(?:^|-)([a-z])/g, (_, ch: string) => ch.toUpperCase())
    );
  }

  if (property.startsWith("-moz-")) {
    return (
      "Moz" + property.slice(5).replace(/(?:^|-)([a-z])/g, (_, ch: string) => ch.toUpperCase())
    );
  }

  return property.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

/**
 * Validated, bounded map of safe extra CSS declarations that do not have a dedicated
 * inspector control. Enforces property allowlist, value grammar, no remote `url()`,
 * no custom properties, no layout/interface escape, and strict size limits.
 */
export const OtherStyles = Schema.Record(Schema.String, Schema.NonEmptyString).check(
  Schema.makeFilter((record) => {
    const entries = Object.entries(record);

    if (entries.length > maxOtherStyleCount) return false;
    let totalChars = 0;

    for (const [property, value] of entries) {
      if (
        property === "__proto__" ||
        property === "constructor" ||
        property === "prototype" ||
        !isValidOtherStyle(property, value)
      )
        return false;

      if (property !== "mask-image") {
        totalChars += property.length + value.length;

        if (totalChars > maxOtherStylesTotalChars) return false;
      }
    }

    return true;
  }),
);

/** Saved map of safe extra CSS declarations on a layer. */
export type OtherStyles = typeof OtherStyles.Type;

/** Validated, non-empty list of disabled property names stored alongside `Layer.otherStyles`. */
export const OtherStylesDisabled = Schema.Array(Schema.NonEmptyString).check(
  Schema.makeFilter((properties) => {
    if (properties.length === 0 || properties.length > maxOtherStyleCount) return false;
    const seen = new Set<string>();

    for (const property of properties) {
      if (!allowedOtherStyleProperties.has(property) || seen.has(property)) return false;
      seen.add(property);
    }

    return true;
  }),
);

/** List of switched-off property names in `Layer.otherStyles`. */
export type OtherStylesDisabled = typeof OtherStylesDisabled.Type;

/**
 * Canonicalize a list of switched-off property names against `otherStyles`, removing stale keys
 * and sorting by name. Returns `undefined` when every style is enabled.
 */
export function normalizeOtherStylesDisabled(
  otherStyles: OtherStyles | undefined,
  disabled: readonly string[] | undefined,
): OtherStylesDisabled | undefined {
  if (otherStyles === undefined || disabled === undefined || disabled.length === 0)
    return undefined;

  const unique = Array.from(
    new Set(disabled.filter((property) => Object.hasOwn(otherStyles, property))),
  ).toSorted((left, right) => left.localeCompare(right));

  return unique.length === 0 ? undefined : unique;
}

/**
 * Return only the enabled declarations in `otherStyles`, omitting any property listed in
 * `disabled`. Returns `undefined` when no declarations are active.
 */
export function activeOtherStyles(
  otherStyles: OtherStyles | undefined,
  disabled: readonly string[] | undefined,
): OtherStyles | undefined {
  if (otherStyles === undefined) return undefined;

  if (disabled === undefined || disabled.length === 0) {
    return Object.keys(otherStyles).length === 0 ? undefined : otherStyles;
  }

  const off = new Set(disabled);
  const active: Record<string, string> = {};
  let count = 0;

  for (const [property, value] of Object.entries(otherStyles)) {
    if (off.has(property)) continue;
    active[property] = value;
    count += 1;
  }

  return count === 0 ? undefined : active;
}
