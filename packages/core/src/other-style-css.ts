import { canvasExcludedOtherStyles, type OtherStyles } from "./other-styles.ts";
import { alignSelfValues, justifySelfValues } from "./item-styles.ts";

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

const breakInsideValues = ["auto", "avoid", "avoid-page", "avoid-column", "avoid-region"] as const;

const clearValues = ["none", "left", "right", "both", "inline-start", "inline-end"] as const;

const containerTypeValues = ["normal", "size", "inline-size"] as const;

const floatValues = ["none", "left", "right", "inline-start", "inline-end"] as const;

const imageRenderingValues = ["auto", "crisp-edges", "pixelated", "smooth"] as const;

const vectorRenderingValues = [
  "auto",
  "optimizeSpeed",
  "crispEdges",
  "geometricPrecision",
] as const;

const objectFitValues = ["fill", "contain", "cover", "none", "scale-down"] as const;

const resizeValues = ["none", "both", "horizontal", "vertical", "block", "inline"] as const;

const scrollBehaviorValues = ["auto", "smooth"] as const;

const transformStyleValues = ["flat", "preserve-3d"] as const;

const backfaceVisibilityValues = ["visible", "hidden"] as const;

const listStylePositionValues = ["inside", "outside"] as const;

const columnRuleStyleValues = ["none", "solid", "dashed", "dotted", "double"] as const;

/** React-compatible properties that `Layer.otherStyles` can set. */
type OtherStyleCss = {
  cursor?: string | undefined;
  userSelect?: (typeof userSelectValues)[number] | undefined;
  textWrap?: string | undefined;
  wordBreak?: (typeof wordBreakValues)[number] | undefined;
  hyphens?: (typeof hyphensValues)[number] | undefined;
  lineBreak?: (typeof lineBreakValues)[number] | undefined;
  textAlignLast?: (typeof textAlignLastValues)[number] | undefined;
  textJustify?: (typeof textJustifyValues)[number] | undefined;
  textRendering?: (typeof textRenderingValues)[number] | undefined;
  fontKerning?: (typeof fontKerningValues)[number] | undefined;
  fontVariantCaps?: (typeof fontVariantCapsValues)[number] | undefined;
  fontVariantNumeric?: string | undefined;
  fontVariantLigatures?: string | undefined;
  writingMode?: (typeof writingModeValues)[number] | undefined;
  textOrientation?: (typeof textOrientationValues)[number] | undefined;
  direction?: (typeof directionValues)[number] | undefined;
  isolation?: (typeof isolationValues)[number] | undefined;
  boxDecorationBreak?: (typeof boxDecorationBreakValues)[number] | undefined;
  breakInside?: (typeof breakInsideValues)[number] | undefined;
  clear?: (typeof clearValues)[number] | undefined;
  containerType?: (typeof containerTypeValues)[number] | undefined;
  counterReset?: string | undefined;
  float?: (typeof floatValues)[number] | undefined;
  imageRendering?: (typeof imageRenderingValues)[number] | undefined;
  initialLetter?: string | undefined;
  maskImage?: string | undefined;
  maskSize?: string | undefined;
  maskPosition?: string | undefined;
  maskRepeat?: string | undefined;
  maskComposite?: string | undefined;
  maskMode?: string | undefined;
  clipPath?: string | undefined;
  objectFit?: (typeof objectFitValues)[number] | undefined;
  objectPosition?: string | undefined;
  orphans?: string | undefined;
  quotes?: string | undefined;
  resize?: (typeof resizeValues)[number] | undefined;
  scrollBehavior?: (typeof scrollBehaviorValues)[number] | undefined;
  scrollSnapType?: string | undefined;
  overscrollBehavior?: string | undefined;
  touchAction?: string | undefined;
  textEmphasisStyle?: string | undefined;
  transformStyle?: (typeof transformStyleValues)[number] | undefined;
  backfaceVisibility?: (typeof backfaceVisibilityValues)[number] | undefined;
  listStyleType?: string | undefined;
  listStylePosition?: (typeof listStylePositionValues)[number] | undefined;
  columnRuleStyle?: (typeof columnRuleStyleValues)[number] | undefined;
  columnRuleWidth?: string | undefined;
  columnRuleColor?: string | undefined;
  columnCount?: string | undefined;
  textShadow?: string | undefined;
  wordSpacing?: string | undefined;
  textIndent?: string | undefined;
  tabSize?: string | undefined;
  aspectRatio?: string | undefined;
  accentColor?: string | undefined;
  caretColor?: string | undefined;
  perspective?: string | undefined;
  verticalAlign?: string | undefined;
  fontStretch?: string | undefined;
  marginTop?: string | undefined;
  marginRight?: string | undefined;
  marginBottom?: string | undefined;
  marginLeft?: string | undefined;
  marginInlineStart?: string | undefined;
  marginInlineEnd?: string | undefined;
  marginBlockStart?: string | undefined;
  marginBlockEnd?: string | undefined;
  alignSelf?: (typeof alignSelfValues)[number] | undefined;
  justifySelf?: (typeof justifySelfValues)[number] | undefined;
  flexGrow?: number | string | undefined;
  flexShrink?: number | string | undefined;
  flexBasis?: string | undefined;
  order?: number | string | undefined;
  zIndex?: number | "auto" | undefined;
  minWidth?: string | undefined;
  maxWidth?: string | undefined;
  minHeight?: string | undefined;
  maxHeight?: string | undefined;
  translate?: string | undefined;
  transform?: string | undefined;
  WebkitFontSmoothing?: string | undefined;
  MozOsxFontSmoothing?: string | undefined;
} & Partial<Record<"shapeRendering", (typeof vectorRenderingValues)[number] | undefined>> &
  Partial<Record<"cornerShape" | "shapeOutside", string | undefined>>;

type PropertyWriter = (target: OtherStyleCss, value: string) => void;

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
    "break-inside",
    (target, value) => (target.breakInside = matchLiteral(breakInsideValues, value)),
  ],
  ["clear", (target, value) => (target.clear = matchLiteral(clearValues, value))],
  [
    "container-type",
    (target, value) => (target.containerType = matchLiteral(containerTypeValues, value)),
  ],
  ["corner-shape", (target, value) => (target["cornerShape"] = value)],
  ["counter-reset", (target, value) => (target.counterReset = value)],
  ["float", (target, value) => (target.float = matchLiteral(floatValues, value))],
  [
    "image-rendering",
    (target, value) => (target.imageRendering = matchLiteral(imageRenderingValues, value)),
  ],
  ["initial-letter", (target, value) => (target.initialLetter = value)],
  ["mask-image", (target, value) => (target.maskImage = value)],
  ["mask-size", (target, value) => (target.maskSize = value)],
  ["mask-position", (target, value) => (target.maskPosition = value)],
  ["mask-repeat", (target, value) => (target.maskRepeat = value)],
  ["mask-composite", (target, value) => (target.maskComposite = value)],
  ["mask-mode", (target, value) => (target.maskMode = value)],
  ["clip-path", (target, value) => (target.clipPath = value)],
  [
    "shape-rendering",
    (target, value) => (target.shapeRendering = matchLiteral(vectorRenderingValues, value)),
  ],
  ["object-fit", (target, value) => (target.objectFit = matchLiteral(objectFitValues, value))],
  ["object-position", (target, value) => (target.objectPosition = value)],
  ["orphans", (target, value) => (target.orphans = value)],
  ["quotes", (target, value) => (target.quotes = value)],
  ["resize", (target, value) => (target.resize = matchLiteral(resizeValues, value))],
  [
    "scroll-behavior",
    (target, value) => (target.scrollBehavior = matchLiteral(scrollBehaviorValues, value)),
  ],
  ["scroll-snap-type", (target, value) => (target.scrollSnapType = value)],
  ["shape-outside", (target, value) => (target["shapeOutside"] = value)],
  ["overscroll-behavior", (target, value) => (target.overscrollBehavior = value)],
  ["touch-action", (target, value) => (target.touchAction = value)],
  ["text-emphasis-style", (target, value) => (target.textEmphasisStyle = value)],
  [
    "transform-style",
    (target, value) => (target.transformStyle = matchLiteral(transformStyleValues, value)),
  ],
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
  ["perspective", (target, value) => (target.perspective = value)],
  ["vertical-align", (target, value) => (target.verticalAlign = value)],
  ["font-stretch", (target, value) => (target.fontStretch = value)],
  ["margin-top", (target, value) => (target.marginTop = value)],
  ["margin-right", (target, value) => (target.marginRight = value)],
  ["margin-bottom", (target, value) => (target.marginBottom = value)],
  ["margin-left", (target, value) => (target.marginLeft = value)],
  ["margin-inline-start", (target, value) => (target.marginInlineStart = value)],
  ["margin-inline-end", (target, value) => (target.marginInlineEnd = value)],
  ["margin-block-start", (target, value) => (target.marginBlockStart = value)],
  ["margin-block-end", (target, value) => (target.marginBlockEnd = value)],
  ["align-self", (target, value) => (target.alignSelf = matchLiteral(alignSelfValues, value))],
  [
    "justify-self",
    (target, value) => (target.justifySelf = matchLiteral(justifySelfValues, value)),
  ],
  ["flex-grow", (target, value) => (target.flexGrow = Number(value))],
  ["flex-shrink", (target, value) => (target.flexShrink = Number(value))],
  ["flex-basis", (target, value) => (target.flexBasis = value)],
  ["order", (target, value) => (target.order = Number.parseInt(value, 10))],
  [
    "z-index",
    (target, value) =>
      (target.zIndex = value.toLowerCase() === "auto" ? "auto" : Number.parseInt(value, 10)),
  ],
  ["min-width", (target, value) => (target.minWidth = value)],
  ["max-width", (target, value) => (target.maxWidth = value)],
  ["min-height", (target, value) => (target.minHeight = value)],
  ["max-height", (target, value) => (target.maxHeight = value)],
  ["translate", (target, value) => (target.translate = value)],
  ["transform", (target, value) => (target.transform = value)],
  ["-webkit-font-smoothing", (target, value) => (target.WebkitFontSmoothing = value)],
  ["-moz-osx-font-smoothing", (target, value) => (target.MozOsxFontSmoothing = value)],
]);

/**
 * Project validated `Layer.otherStyles` into React `CSSProperties`.
 * On the live canvas (`canvas = true`), interaction-sensitive properties (`cursor`,
 * `user-select`, `touch-action`, `resize`) are withheld so extra CSS never interferes with editing.
 */
export function otherStyleCssProperties(
  otherStyles: OtherStyles | undefined,
  canvas: boolean,
): OtherStyleCss {
  if (otherStyles === undefined) return {};
  const result: OtherStyleCss = {};

  for (const [property, value] of Object.entries(otherStyles)) {
    if (canvas && canvasExcludedOtherStyles.has(property)) continue;
    writers.get(property)?.(result, value);
  }

  return result;
}
