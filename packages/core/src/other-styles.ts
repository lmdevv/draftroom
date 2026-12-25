import { Predicate, Schema } from "effect";
import { parseCssColor } from "./color-input.ts";

/** Maximum number of extra CSS declarations allowed on a single layer. */
export const maxOtherStyleCount = 32;

/** Maximum length in characters of a single extra CSS declaration value. */
export const maxOtherStyleValueLength = 256;

/** Maximum combined character length of all extra CSS property names and values on one layer. */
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
  ["box-decoration-break", new Set(["slice", "clone"])],
  ["image-rendering", new Set(["auto", "crisp-edges", "pixelated", "smooth"])],
  ["shape-rendering", new Set(["auto", "optimizespeed", "crispedges", "geometricprecision"])],
  ["object-fit", new Set(["fill", "contain", "cover", "none", "scale-down"])],
  ["scroll-behavior", new Set(["auto", "smooth"])],
  ["overscroll-behavior", new Set(["auto", "contain", "none"])],
  ["touch-action", new Set(["auto", "none", "pan-x", "pan-y", "manipulation", "pinch-zoom"])],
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
  "transform-origin",
  "object-position",
  "perspective",
  "vertical-align",
  "font-stretch",
]);

/** Canonical kebab-case CSS properties allowed in `Layer.otherStyles`. */
export const allowedOtherStyleProperties: ReadonlySet<string> = new Set([
  ...keywordSets.keys(),
  ...multiKeywordSets.keys(),
  ...structuredProperties,
]);

/** Extra CSS properties that must not override editor canvas interaction cursors or drag selection. */
export const canvasExcludedOtherStyles: ReadonlySet<string> = new Set([
  "cursor",
  "user-select",
  "touch-action",
]);

const forbiddenSyntax =
  /[;{}<>\\"'`]|\/\*|\*\/|!important|@|(?:\b(?:url|image-set|cross-fade|element|src|expression|var|env|attr)\s*\()|(?:\b(?:javascript|vbscript|data)\s*:)/i;

const safeValueChars = /^[A-Za-z0-9\s.,%#()/+_-]+$/;

const signedLengthPattern = /^(?:0|[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|%|ch))$/i;

const nonNegativeLengthPattern = /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|%|ch))$/i;

const positiveNumberPattern = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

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

function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;

    if (code < 32 || code === 127) return true;
  }

  return false;
}

function balancedParens(value: string): boolean {
  let depth = 0;

  for (const char of value) {
    if (char === "(") {
      depth += 1;

      if (depth > 2) return false;
    } else if (char === ")") {
      depth -= 1;

      if (depth < 0) return false;
    }
  }

  return depth === 0;
}

function splitTopLevel(input: string, delimiter: "," | " "): readonly string[] | undefined {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (ch === "(") depth += 1;
    else if (ch === ")") {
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

  if (depth !== 0) return undefined;
  const tail = input.slice(start).trim();

  if (delimiter === "," || tail.length > 0) parts.push(tail);

  return parts;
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

    case "aspect-ratio": {
      if (lower === "auto") return true;
      const parts = value.split("/").map((part) => part.trim());

      if (parts.length !== 1 && parts.length !== 2) return false;

      return parts.every((part) => positiveNumberPattern.test(part) && Number(part) > 0);
    }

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
    case "transform-origin":
    case "object-position": {
      const tokens = value.split(/\s+/);
      const maxTokens = property === "transform-origin" ? 3 : 4;

      if (tokens.length === 0 || tokens.length > maxTokens) return false;

      return tokens.every(
        (token) => positionKeywords.has(token.toLowerCase()) || signedLengthPattern.test(token),
      );
    }

    case "perspective":
      return lower === "none" || (nonNegativeLengthPattern.test(value) && value !== "0");
    case "vertical-align":
      return verticalAlignKeywords.has(lower) || signedLengthPattern.test(value);
    case "font-stretch": {
      if (fontStretchKeywords.has(lower)) return true;

      if (!value.endsWith("%")) return false;
      const pct = Number(value.slice(0, -1));

      return positiveNumberPattern.test(value.slice(0, -1)) && pct >= 50 && pct <= 200;
    }

    default:
      return false;
  }
}

/** Validate a single extra CSS property/value pair against the strict security allowlist. */
export function isValidOtherStyle(property: string, value: string): boolean {
  if (!allowedOtherStyleProperties.has(property)) return false;

  if (
    value.length === 0 ||
    value.length > maxOtherStyleValueLength ||
    value !== value.trim() ||
    hasControlChar(value) ||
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

/** Normalize camelCase React CSS keys (including Webkit/Moz) to canonical kebab-case. */
export function normalizeOtherStyleProperty(raw: string): string | undefined {
  const trimmed = raw.trim();

  if (trimmed.length === 0 || trimmed.startsWith("--")) return undefined;

  if (/^(?:-(?:webkit|moz)-)?[a-z]+(?:-[a-z]+)*$/.test(trimmed)) return trimmed;

  if (/^(?:[a-z]|(?:Webkit|Moz)[A-Z])[a-zA-Z]*$/.test(trimmed)) {
    const kebab = trimmed.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());

    return kebab.startsWith("webkit-") || kebab.startsWith("moz-") ? "-" + kebab : kebab;
  }

  return undefined;
}

/** Validate and normalize one extra CSS declaration from MCP or HTML/CSS import. */
export function parseOtherStyleDeclaration(
  rawProperty: string,
  rawValue: string | number,
): { readonly property: string; readonly value: string } | undefined {
  const property = normalizeOtherStyleProperty(rawProperty);

  if (property === undefined || !allowedOtherStyleProperties.has(property)) return undefined;

  const text = Predicate.isNumber(rawValue)
    ? Number.isFinite(rawValue)
      ? String(Object.is(rawValue, -0) ? 0 : rawValue)
      : ""
    : rawValue.trim().replace(/\s+/g, " ");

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

const OtherStyleValue = Schema.NonEmptyString.check(Schema.isMaxLength(maxOtherStyleValueLength));

/**
 * Validated, bounded map of safe extra CSS declarations that do not have a dedicated
 * inspector control. Enforces property allowlist, value grammar, no remote `url()`,
 * no custom properties, no layout/interface escape, and strict size limits.
 */
export const OtherStyles = Schema.Record(Schema.String, OtherStyleValue).check(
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
      totalChars += property.length + value.length;

      if (totalChars > maxOtherStylesTotalChars) return false;
    }

    return true;
  }),
);

/** Saved map of safe extra CSS declarations on a layer. */
export type OtherStyles = typeof OtherStyles.Type;
