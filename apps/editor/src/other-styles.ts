import type { CSSProperties } from "react";
import { Schema } from "effect";
import {
  OtherStyles,
  canvasExcludedOtherStyles,
  maxOtherStyleCount,
  maxOtherStylesTotalChars,
  parseOtherStyleDeclaration,
} from "@draftroom/core";

const isOtherStyles = Schema.is(OtherStyles);

function matchLiteral<const T extends readonly string[]>(
  allowed: T,
  value: string,
): T[number] | undefined {
  const lower = value.toLowerCase();

  return allowed.find((item) => item.toLowerCase() === lower);
}

const userSelectValues = ["auto", "none", "text", "all"] as const;

const wordBreakValues = ["normal", "break-all", "keep-all", "break-word"] as const;

const hyphensValues = ["none", "manual", "auto"] as const;

const lineBreakValues = ["auto", "loose", "normal", "strict", "anywhere"] as const;

const textAlignLastValues = ["auto", "start", "end", "left", "right", "center", "justify"] as const;

const textJustifyValues = ["auto", "none", "inter-word", "inter-character"] as const;

const textRenderingValues = [
  "auto",
  "optimizeSpeed",
  "optimizeLegibility",
  "geometricPrecision",
] as const;

const fontKerningValues = ["auto", "normal", "none"] as const;

const fontVariantCapsValues = [
  "normal",
  "small-caps",
  "all-small-caps",
  "petite-caps",
  "all-petite-caps",
  "unicase",
  "titling-caps",
] as const;

const writingModeValues = ["horizontal-tb", "vertical-rl", "vertical-lr"] as const;

const textOrientationValues = ["mixed", "upright", "sideways"] as const;

const directionValues = ["ltr", "rtl"] as const;

const isolationValues = ["auto", "isolate"] as const;

const boxDecorationBreakValues = ["slice", "clone"] as const;

const imageRenderingValues = ["auto", "crisp-edges", "pixelated", "smooth"] as const;

const vectorRenderingValues = [
  "auto",
  "optimizeSpeed",
  "crispEdges",
  "geometricPrecision",
] as const;

const objectFitValues = ["fill", "contain", "cover", "none", "scale-down"] as const;

const scrollBehaviorValues = ["auto", "smooth"] as const;

const backfaceVisibilityValues = ["visible", "hidden"] as const;

const listStylePositionValues = ["inside", "outside"] as const;

const columnRuleStyleValues = ["none", "solid", "dashed", "dotted", "double"] as const;

type PropertyWriter = (target: CSSProperties, value: string) => void;

const writers: ReadonlyMap<string, PropertyWriter> = new Map<string, PropertyWriter>([
  ["cursor", (target, value) => (target.cursor = value)],
  ["user-select", (target, value) => (target.userSelect = matchLiteral(userSelectValues, value))],
  ["text-wrap", (target, value) => (target.textWrap = value)],
  ["word-break", (target, value) => (target.wordBreak = matchLiteral(wordBreakValues, value))],
  ["hyphens", (target, value) => (target.hyphens = matchLiteral(hyphensValues, value))],
  ["line-break", (target, value) => (target.lineBreak = matchLiteral(lineBreakValues, value))],
  [
    "text-align-last",
    (target, value) => (target.textAlignLast = matchLiteral(textAlignLastValues, value)),
  ],
  [
    "text-justify",
    (target, value) => (target.textJustify = matchLiteral(textJustifyValues, value)),
  ],
  [
    "text-rendering",
    (target, value) => (target.textRendering = matchLiteral(textRenderingValues, value)),
  ],
  [
    "font-kerning",
    (target, value) => (target.fontKerning = matchLiteral(fontKerningValues, value)),
  ],
  [
    "font-variant-caps",
    (target, value) => (target.fontVariantCaps = matchLiteral(fontVariantCapsValues, value)),
  ],
  ["font-variant-numeric", (target, value) => (target.fontVariantNumeric = value)],
  ["font-variant-ligatures", (target, value) => (target.fontVariantLigatures = value)],
  [
    "writing-mode",
    (target, value) => (target.writingMode = matchLiteral(writingModeValues, value)),
  ],
  [
    "text-orientation",
    (target, value) => (target.textOrientation = matchLiteral(textOrientationValues, value)),
  ],
  ["direction", (target, value) => (target.direction = matchLiteral(directionValues, value))],
  ["isolation", (target, value) => (target.isolation = matchLiteral(isolationValues, value))],
  [
    "box-decoration-break",
    (target, value) => (target.boxDecorationBreak = matchLiteral(boxDecorationBreakValues, value)),
  ],
  [
    "image-rendering",
    (target, value) => (target.imageRendering = matchLiteral(imageRenderingValues, value)),
  ],
  [
    "shape-rendering",
    (target, value) => (target.shapeRendering = matchLiteral(vectorRenderingValues, value)),
  ],
  ["object-fit", (target, value) => (target.objectFit = matchLiteral(objectFitValues, value))],
  ["object-position", (target, value) => (target.objectPosition = value)],
  [
    "scroll-behavior",
    (target, value) => (target.scrollBehavior = matchLiteral(scrollBehaviorValues, value)),
  ],
  ["overscroll-behavior", (target, value) => (target.overscrollBehavior = value)],
  ["touch-action", (target, value) => (target.touchAction = value)],
  [
    "backface-visibility",
    (target, value) => (target.backfaceVisibility = matchLiteral(backfaceVisibilityValues, value)),
  ],
  ["list-style-type", (target, value) => (target.listStyleType = value)],
  [
    "list-style-position",
    (target, value) => (target.listStylePosition = matchLiteral(listStylePositionValues, value)),
  ],
  [
    "column-rule-style",
    (target, value) => (target.columnRuleStyle = matchLiteral(columnRuleStyleValues, value)),
  ],
  ["column-rule-width", (target, value) => (target.columnRuleWidth = value)],
  ["column-rule-color", (target, value) => (target.columnRuleColor = value)],
  ["column-count", (target, value) => (target.columnCount = value)],
  ["text-shadow", (target, value) => (target.textShadow = value)],
  ["word-spacing", (target, value) => (target.wordSpacing = value)],
  ["text-indent", (target, value) => (target.textIndent = value)],
  ["tab-size", (target, value) => (target.tabSize = value)],
  ["aspect-ratio", (target, value) => (target.aspectRatio = value)],
  ["accent-color", (target, value) => (target.accentColor = value)],
  ["caret-color", (target, value) => (target.caretColor = value)],
  ["transform-origin", (target, value) => (target.transformOrigin = value)],
  ["perspective", (target, value) => (target.perspective = value)],
  ["vertical-align", (target, value) => (target.verticalAlign = value)],
  ["font-stretch", (target, value) => (target.fontStretch = value)],
  ["-webkit-font-smoothing", (target, value) => (target.WebkitFontSmoothing = value)],
  ["-moz-osx-font-smoothing", (target, value) => (target.MozOsxFontSmoothing = value)],
]);

/**
 * Project validated `Layer.otherStyles` into React `CSSProperties`.
 * On the live canvas (`canvas = true`), interaction-sensitive properties (`cursor`,
 * `user-select`, `touch-action`) are withheld so extra CSS never interferes with editing.
 */
export function otherStyleCssProperties(
  otherStyles: OtherStyles | undefined,
  canvas: boolean,
): CSSProperties {
  if (otherStyles === undefined) return {};
  const result: CSSProperties = {};

  for (const [property, value] of Object.entries(otherStyles)) {
    if (canvas && canvasExcludedOtherStyles.has(property)) continue;
    writers.get(property)?.(result, value);
  }

  return result;
}

/**
 * Extract allowlisted extra CSS declarations from an imported HTML element's inline style.
 * Native inspector properties and any unsafe/disallowed properties are ignored here.
 */
export function importOtherStyles(
  style: CSSStyleDeclaration,
  rawStyleAttribute: string | null,
): OtherStyles | undefined {
  const collected: Record<string, string> = {};
  let totalChars = 0;

  function tryAdd(rawProperty: string, rawValue: string) {
    const parsed = parseOtherStyleDeclaration(rawProperty, rawValue);

    if (parsed === undefined) return;
    const prev = collected[parsed.property];

    if (prev === undefined && Object.keys(collected).length >= maxOtherStyleCount) return;

    const delta =
      parsed.value.length + (prev === undefined ? parsed.property.length : -prev.length);

    if (totalChars + delta > maxOtherStylesTotalChars) return;
    collected[parsed.property] = parsed.value;
    totalChars += delta;
  }

  for (let index = 0; index < style.length; index += 1) {
    const property = style.item(index);

    if (property === "") continue;
    tryAdd(property, style.getPropertyValue(property));
  }

  // Also scan raw inline style text for vendor-prefixed properties that CSSOM may omit.
  if (rawStyleAttribute !== null) {
    for (const part of rawStyleAttribute.split(";")) {
      const colon = part.indexOf(":");

      if (colon < 0) continue;
      const property = part.slice(0, colon).trim().toLowerCase();
      const value = part.slice(colon + 1).trim();

      if (property !== "" && value !== "" && collected[property] === undefined) {
        tryAdd(property, value);
      }
    }
  }

  if (Object.keys(collected).length === 0) return undefined;

  return isOtherStyles(collected) ? collected : undefined;
}
