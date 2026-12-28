import {
  codeMarker,
  ignoredAttribute,
  inline,
  isCloneTag,
  isImportTag,
  isInstanceTag,
  isSlotTag,
  resetMarker,
  referenceSelector,
  variablesAttribute,
} from "./html-tags.ts";
import { mergeBlockMargins, type BlockParent } from "./block-margins.ts";
import { resolveVariables } from "./css-variables.ts";
import { arrangeDrawings } from "./import-inline-drawings.ts";
import { importWrappedImage } from "./import-code-fills.ts";
import {
  importProblem,
  maxImportedLayers,
  readsSlowly,
  slowStyles,
  tooManyLayers,
} from "./import-limits.ts";
import { importSvg, isDrawingStyle, svgMarkup } from "./import-svg.ts";
import { importStack } from "./stack-style.ts";
import { importImagePaint } from "./image-fill.ts";
import { importShaderPaint } from "./shader-render.ts";
import { importBorder } from "./import-border.ts";
import { importOtherStyles, splitInlineDeclarations } from "./other-styles.ts";
import { importOutline } from "./import-outline.ts";
import {
  Array as Arr,
  Effect,
  Equal,
  Exit,
  Option,
  Predicate,
  Result,
  Schema,
  Struct,
} from "effect";
import {
  sliceTextRuns,
  SafeUrl,
  Typography,
  type ColorTokenId,
  type FillPaint,
  type ImageFill,
  type TextRun,
  GridDefinition,
  GridPlacement,
  automaticLineHeight,
  automaticLineHeightCss,
  axis,
  blendModes,
  borderInsets,
  colorSpaceOf,
  ContentSlotName,
  apply,
  copyLayers,
  fixedSizing,
  indexBranches,
  instanceContentSlots,
  newLayer,
  OtherStyles,
  parentContentBox,
  hasSizingOtherStyle,
  justifySelfValues,
  marginProperties,
  parseAspectRatioValue,
  parseFilterCss,
  relativeSizing,
  sharedPins,
  sizingLimits,
  sizingWithMode,
  addTranslateCss,
  placeFree,
  layerItemStyles,
  omitOtherStyles,
  placingProperties,
  pixels,
  resolveCssPixels,
  settleCssLengths,
  splitTransformCss,
  type CssLengthContext,
  stretchSpan,
  transformOriginShift,
  variantValue,
  type BasicAlign,
  type DesignFile,
  type Layer,
  type LayerId,
  type Patch,
  type Point,
  type RowAlign,
  type Sheet,
  type SlotOverrides,
  type StretchShares,
  type TextLayout,
  type TextUnderline,
} from "@draftroom/core";
import { importColor, importShadows } from "./import-paint.ts";
import { importBackgrounds, type ImportedBackgrounds } from "./import-backgrounds.ts";
import { declaredVariables, linkVariables } from "./import-variables.ts";
import {
  buildDetailsTriangle,
  buildFormControlChildren,
  controlAppearance as appearanceOf,
  describeFormControl,
} from "./import-forms.ts";
import { applyUaInlineDefaults, hasInlineBoxLook } from "./import-inline-flow.ts";
import { importGradient } from "./import-gradient.ts";
import { cleanMarkup } from "./html-clean.ts";
import { foldOverlaps, statedGap } from "./html-overlap.ts";
import { markupProblem } from "./html-limits.ts";
import { prepareMarkup } from "./html-prepare.ts";
import {
  extractCssBackgroundUrl,
  imageUrlLabel,
  normalizeImageUrl,
  type FailedImage,
  type ImageFailureKind,
  type ResolvedRemoteImage,
} from "./import-remote-images.ts";
import { parseRadius } from "./corners.ts";
import { measureSheet } from "./measure-sheet.tsx";
import { importedType, textProperties, type ImportedType } from "./import-type.ts";

class HtmlImportError extends Schema.TaggedError<
  HtmlImportError,
  { readonly brand: unique symbol }
>()("HtmlImportError", { reason: Schema.String }) {}

type Layout = NonNullable<Layer["layout"]>;

/** These only do something on the children of a flex or grid container. */
const flexItemStyles = [
  "align-self",
  "justify-self",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "order",
];

/** Whether the element starts on a line of its own, so that its margins can meet others. */
function isBlockLevel(element: HTMLElement | SVGSVGElement): boolean {
  const { display } = element.style;

  if (display !== "") return !display.startsWith("inline") && display !== "contents";

  return (
    element instanceof HTMLElement &&
    !inline.has(element.tagName) &&
    !replacedTags.has(element.tagName)
  );
}

const replacedTags = new Set(["BUTTON", "IMG", "INPUT", "METER", "PROGRESS", "SELECT", "TEXTAREA"]);

/** Height of one line in pixels. */
function lineHeightOf({ typography: { lineHeight }, fontSize }: ImportedType): number {
  if (lineHeight === "auto") return automaticLineHeight(fontSize);
  const size = Number.parseFloat(lineHeight);

  if (lineHeight.endsWith("px")) return size;

  return (lineHeight.endsWith("%") ? size / 100 : size) * fontSize;
}

/** A radius that is larger than any layer. */
const fullyRound = 9999;

const inPixels = (value: number) => String(value) + "px";

type Sizing = NonNullable<Layer["widthSizing"]>;

const cssPercentPattern =
  /^(?:(\d+(?:\.\d+)?|\.\d+)%|round\(\s*(?:nearest\s*,\s*)?(\d+(?:\.\d+)?|\.\d+)%\s*,\s*1px\s*\))$/i;

const signedCssPercentPattern =
  /^(?:([+-]?(?:\d+(?:\.\d+)?|\.\d+))%|round\(\s*(?:nearest\s*,\s*)?([+-]?(?:\d+(?:\.\d+)?|\.\d+))%\s*,\s*(?:0\.5|1)px\s*\))$/i;

function percentage(value: string): number | undefined {
  const match = cssPercentPattern.exec(value.trim());
  const raw = match?.[1] ?? match?.[2];

  if (raw === undefined) return undefined;
  const n = Number.parseFloat(raw);

  return Number.isFinite(n) && n >= 0 ? n + 0 : undefined;
}

function signedPercentage(value: string): number | undefined {
  const match = signedCssPercentPattern.exec(value.trim());
  const raw = match?.[1] ?? match?.[2];

  if (raw === undefined) return undefined;
  const n = Number.parseFloat(raw);

  return Number.isFinite(n) ? n + 0 : undefined;
}

function inlineStyleValue(element: HTMLElement, property: string): string {
  const fromCssom = element.style.getPropertyValue(property).trim();

  if (fromCssom !== "") return fromCssom;
  const raw = element.getAttribute("style");

  if (raw === null) return "";

  for (const part of splitInlineDeclarations(raw)) {
    const colon = part.indexOf(":");

    if (colon < 0) continue;

    if (part.slice(0, colon).trim().toLowerCase() === property) return part.slice(colon + 1).trim();
  }

  return "";
}

/** Only empty boxes are ambiguous. A shape hint must never discard children. */
function emptyKind(
  element: HTMLElement,
  hint: string | null,
  painted: boolean,
  code: boolean,
): Layer["kind"] {
  if (hint === "Rectangle" || hint === "Ellipse" || hint === "Frame") return hint;

  // Copied code gives overflow to every frame and to no other box.
  if (code && element.tagName === "DIV") {
    if (element.style.overflow !== "") return "Frame";

    return element.style.borderRadius === "50%" ? "Ellipse" : "Rectangle";
  }

  if (!painted) return "Frame";

  if (element.style.borderRadius === "50%") return "Ellipse";

  return element.tagName === "DIV" ? "Rectangle" : "Frame";
}

const textJustifyMap: ReadonlyMap<string, BasicAlign> = new Map([
  ["center", "center"],
  ["right", "end"],
]);

function textJustifyOf(align: string): BasicAlign {
  return textJustifyMap.get(align) ?? "start";
}

function basicAlignment(value: string): BasicAlign {
  if (value === "center") return "center";

  return value === "end" || value === "flex-end" || value === "self-end" ? "end" : "start";
}

function rowAlignment(value: string): RowAlign {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");

  if (normalized === "baseline" || normalized === "first baseline") return "baseline";

  if (normalized === "last baseline") return "last baseline";

  return basicAlignment(normalized);
}

function lineAlignment(value: string): NonNullable<Layout["wrap"]>["align"] {
  switch (value) {
    case "space-around":
    case "space-between":
    case "space-evenly":
      return value;
    case "normal":
    case "stretch":
    case "":
      return "stretch";
    default:
      return basicAlignment(value);
  }
}

function gridDisplay(style: CSSStyleDeclaration) {
  return style.display === "grid" || style.display === "inline-grid";
}

// CSSOM leaves the shorthand empty when only one edge was authored.
function gridPlacement(start: string, end: string) {
  const from = start || "auto";

  return end === "" || end === "auto" ? from : from + " / " + end;
}

/** A browser keeps logical padding apart from the physical sides. */
function paddingOf(style: CSSStyleDeclaration) {
  return {
    top: style.paddingTop || style.paddingBlockStart,
    right: style.paddingRight || style.paddingInlineEnd,
    bottom: style.paddingBottom || style.paddingBlockEnd,
    left: style.paddingLeft || style.paddingInlineStart,
  };
}

function parsePaddingSides(style: CSSStyleDeclaration, ctx: CssLengthContext) {
  const raw = paddingOf(style);
  const top = Math.max(0, resolveCssPixels(raw.top, ctx) ?? 0);
  const right = Math.max(0, resolveCssPixels(raw.right, ctx) ?? 0);
  const bottom = Math.max(0, resolveCssPixels(raw.bottom, ctx) ?? 0);
  const left = Math.max(0, resolveCssPixels(raw.left, ctx) ?? 0);

  if (top === right && right === bottom && bottom === left) return { padding: top };

  return { padding: top, paddingSides: { right, bottom, left } };
}

function hasInvalidPadding(style: CSSStyleDeclaration, ctx: CssLengthContext): boolean {
  for (const side of Object.values(paddingOf(style))) {
    if (side !== "" && side !== "0px" && side !== "0" && resolveCssPixels(side, ctx) === undefined)
      return true;
  }

  return false;
}

function hasPadding(style: CSSStyleDeclaration, ctx: CssLengthContext): boolean {
  return Object.values(paddingOf(style)).some((side) => (resolveCssPixels(side, ctx) ?? 0) !== 0);
}

function combinedTransformCss(element: HTMLElement): string {
  const parts: string[] = [];
  const rawRotate = inlineStyleValue(element, "rotate");

  if (rawRotate !== "" && rawRotate.toLowerCase() !== "none") {
    parts.push("rotate(" + rawRotate + ")");
  }

  const rawScale = inlineStyleValue(element, "scale");

  if (rawScale !== "" && rawScale.toLowerCase() !== "none") {
    const tokens = rawScale.trim().split(/\s+/);

    if (tokens.length === 1 && tokens[0] !== undefined) parts.push("scale(" + tokens[0] + ")");
    else if (tokens.length === 2 && tokens[0] !== undefined && tokens[1] !== undefined)
      parts.push("scale(" + tokens[0] + ", " + tokens[1] + ")");
  }

  const transform = element.style.transform.trim();

  if (transform !== "" && transform.toLowerCase() !== "none") parts.push(transform);

  return parts.join(" ");
}

function extractColorTokenId(raw: string, file: DesignFile): ColorTokenId | undefined {
  const match = /var\(\s*--color-([a-z0-9-]+)\s*,/i.exec(raw);
  const candidate = match?.[1];

  if (candidate === undefined) return undefined;
  const found = file.colorTokens?.find((token) => token.id === candidate);

  return found?.id;
}

function layoutOf(
  element: HTMLElement,
  children: readonly (HTMLElement | SVGSVGElement)[],
  code: boolean,
  ctx: CssLengthContext,
): Layout {
  const { style } = element;
  const flex = style.display === "flex" || style.display === "inline-flex";

  const positioned =
    (code || children.length > 0) && children.every((child) => child.style.position === "absolute");

  const column = flex ? style.flexDirection === "column" : !positioned;
  const stated = statedGap(element);
  const inRow = flex && !column;

  const rowGap =
    (inRow ? stated?.across : stated?.along) ??
    Math.max(0, resolveCssPixels(style.rowGap, ctx) ?? 0);

  const columnGap =
    (inRow ? stated?.along : stated?.across) ??
    Math.max(0, resolveCssPixels(style.columnGap, ctx) ?? 0);

  const paddingProps = parsePaddingSides(style, ctx);
  const alignItems = inlineStyleValue(element, "align-items");

  const justify =
    style.justifyContent === "space-between"
      ? "space-between"
      : basicAlignment(style.justifyContent);

  if (gridDisplay(style)) {
    const grid = Schema.decodeUnknownOption(GridDefinition)({
      packColumns: lineAlignment(style.justifyContent),
      packRows: lineAlignment(style.alignContent),
      columns: style.gridTemplateColumns || "none",
      rows: style.gridTemplateRows || "none",
      rowGap,
      autoFlow: style.gridAutoFlow || "row",
      autoColumns: style.gridAutoColumns || "auto",
      autoRows: style.gridAutoRows || "auto",
    });

    if (Option.isSome(grid))
      return {
        direction: "grid",
        align: rowAlignment(alignItems),
        justify,
        gap: columnGap,
        ...paddingProps,
        grid: grid.value,
      };
  }

  const wrap =
    flex && style.flexWrap === "wrap"
      ? {
          enabled: true,
          gap: column ? columnGap : rowGap,
          align: lineAlignment(style.alignContent),
        }
      : undefined;

  if (flex && !column) {
    return {
      direction: "row",
      align: rowAlignment(alignItems),
      justify,
      gap: columnGap,
      ...paddingProps,
      ...(wrap !== undefined && { wrap }),
    };
  }

  return {
    direction: column ? "column" : "free",
    align: basicAlignment(alignItems),
    justify,
    gap: column ? rowGap : columnGap,
    ...paddingProps,
    ...(wrap !== undefined && { wrap }),
  };
}

type ParentAlignContext = {
  /** Authored CSS `align-items` on the parent flex/grid container (empty = CSS default `normal`). */
  readonly alignItems: string;
  /** Authored CSS `justify-items` on the parent grid container (empty = CSS default `normal`). */
  readonly justifyItems: string;
};

type SizeContext = {
  readonly parent: Layout | undefined;
  /** The part of its parent that the element takes, if the parent has a size. */
  readonly percent: number | undefined;
  readonly intrinsic: boolean;
  /** Alignment declared on the enclosing HTML flex/grid container. */
  readonly parentAlign: ParentAlignContext | undefined;
  /** Length resolution context for non-px authored sizes. */
  readonly lengthCtx: CssLengthContext;
  /** Whether the parent lays out CSS blocks, where the styles of flex items do nothing. */
  readonly inBlock: boolean;
  /** Whether the element keeps a ratio between its sides. */
  readonly hasRatio: boolean;
};

const validJustifySelfValues: ReadonlySet<string> = new Set(justifySelfValues);

function normalizeJustifyItems(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^legacy\s+/, "")
    .replace(/\s+/g, " ");
}

function isStretchAlign(value: string): boolean {
  return value === "" || value === "normal" || value === "stretch";
}

function hasAutoMarginOnAxis(style: CSSStyleDeclaration, horizontal: boolean): boolean {
  const sides = horizontal
    ? [style.marginLeft, style.marginRight, style.marginInlineStart, style.marginInlineEnd]
    : [style.marginTop, style.marginBottom, style.marginBlockStart, style.marginBlockEnd];

  return sides.some((value) => value.trim().toLowerCase() === "auto");
}

/** Whether the element uses Draftroom's canonical `flex: 1` (`1 1 0%` / `1 1 0px`) shorthand. */
function isStandardFlexFill(style: CSSStyleDeclaration): boolean {
  const grow = style.flexGrow.trim();
  const shrink = style.flexShrink.trim();
  const basis = style.flexBasis.trim();

  return (
    grow === "1" &&
    (shrink === "1" || shrink === "") &&
    (basis === "0%" || basis === "0px" || basis === "0")
  );
}

/** An item without its own size fills a grid cell only where CSS stretches it. */
function fillsCell(
  style: CSSStyleDeclaration,
  horizontal: boolean,
  parent: Layout,
  parentAlign: ParentAlignContext | undefined,
) {
  if (hasAutoMarginOnAxis(style, horizontal)) return false;
  const own = (horizontal ? style.justifySelf : style.alignSelf).trim().toLowerCase();

  const inherited = horizontal
    ? normalizeJustifyItems(parentAlign?.justifyItems ?? "")
    : (parentAlign?.alignItems ?? parent.align).trim().toLowerCase();

  return isStretchAlign(own === "" || own === "auto" ? inherited : own);
}

/**
 * A grid cell stretches the width of a box with a ratio when neither side has a size. Otherwise only
 * an explicit `stretch` does, and the ratio gives the other side.
 */
function ratioFillsCell(
  element: HTMLElement,
  horizontal: boolean,
  parent: Layout,
  parentAlign: ParentAlignContext | undefined,
): boolean {
  if (hasAutoMarginOnAxis(element.style, horizontal)) return false;
  const { style } = element;
  const ownAlign = style.alignSelf.trim().toLowerCase();
  const inheritedAlign = (parentAlign?.alignItems ?? parent.align).trim().toLowerCase();
  const effectiveAlign = ownAlign === "" || ownAlign === "auto" ? inheritedAlign : ownAlign;
  const stretchY = effectiveAlign === "stretch";

  if (!horizontal) return stretchY;

  const ownJustify = style.justifySelf.trim().toLowerCase();
  const inheritedJustify = normalizeJustifyItems(parentAlign?.justifyItems ?? "");

  const effectiveJustify =
    ownJustify === "" || ownJustify === "auto" ? inheritedJustify : ownJustify;

  return (
    effectiveJustify === "stretch" ||
    (!stretchY &&
      isStretchAlign(effectiveJustify) &&
      (style.height === "" || style.height === "auto"))
  );
}

function instanceAxisSizing(
  mode: "fill" | "hug",
  limits: Layer["widthSizing"],
): NonNullable<Layer["widthSizing"]> {
  return {
    mode,
    min: limits?.min ?? null,
    max: limits?.max ?? null,
  };
}

function instanceAxisOverride(px: number | undefined, mode: Layer["widthSizing"]) {
  return { px, sizing: mode };
}

interface SizingResult {
  readonly sizing: Sizing;
  readonly usedStandardFlexFill: boolean;
  readonly usedAlignSelfStretch: boolean;
  readonly usedJustifySelfStretch: boolean;
}

function sizing(
  element: HTMLElement,
  side: "width" | "height",
  { parent, percent, intrinsic, parentAlign, lengthCtx, inBlock, hasRatio }: SizeContext,
): SizingResult {
  const { style } = element;
  const horizontal = side === "width";
  const along = parent?.direction === (horizontal ? "row" : "column");

  const unauthoredAxis =
    (style[side] === "" || style[side] === "auto") &&
    givenSize(element, side) === undefined &&
    percent === undefined;

  const standardFlex = along && !inBlock && isStandardFlexFill(style);
  const ownAlign = style.alignSelf.trim().toLowerCase();
  const ownJustify = style.justifySelf.trim().toLowerCase();

  const inheritedFlexAlign = (parentAlign?.alignItems ?? "start").trim().toLowerCase();
  const effectiveFlexAlign = ownAlign === "" || ownAlign === "auto" ? inheritedFlexAlign : ownAlign;

  const flexCrossStretch =
    parent !== undefined &&
    !inBlock &&
    style.position !== "absolute" &&
    parent.direction !== "grid" &&
    parent.direction !== "free" &&
    !along &&
    unauthoredAxis &&
    !hasAutoMarginOnAxis(style, horizontal) &&
    isStretchAlign(effectiveFlexAlign);

  const usedAlignSelfStretch =
    parent !== undefined &&
    !inBlock &&
    style.position !== "absolute" &&
    ((parent.direction === "grid" && !horizontal && unauthoredAxis && ownAlign === "stretch") ||
      (flexCrossStretch && ownAlign === "stretch"));

  const usedJustifySelfStretch =
    parent !== undefined &&
    style.position !== "absolute" &&
    parent.direction === "grid" &&
    horizontal &&
    unauthoredAxis &&
    ownJustify === "stretch";

  const flowFill =
    parent !== undefined &&
    !inBlock &&
    style.position !== "absolute" &&
    (parent.direction === "grid"
      ? unauthoredAxis &&
        (hasRatio
          ? ratioFillsCell(element, horizontal, parent, parentAlign)
          : fillsCell(style, horizontal, parent, parentAlign))
      : along
        ? standardFlex || (Number(style.flexGrow) > 0 && unauthoredAxis)
        : flexCrossStretch);

  const min = resolveCssPixels(horizontal ? style.minWidth : style.minHeight, lengthCtx);
  const max = resolveCssPixels(horizontal ? style.maxWidth : style.maxHeight, lengthCtx);
  const minVal = min !== undefined && min > 0 ? min : null;
  const maxVal = max !== undefined && max > 0 ? max : null;

  const meta = {
    usedStandardFlexFill: flowFill && standardFlex,
    usedAlignSelfStretch,
    usedJustifySelfStretch,
  };

  if (flowFill) return { sizing: { mode: "fill", min: minVal, max: maxVal }, ...meta };

  if (percent !== undefined)
    return {
      sizing: relativeSizing(percent, { mode: "fixed", min: minVal, max: maxVal }),
      ...meta,
    };

  // CSS ignores a percentage of a parent that fits its content, and Fill draws the same there.
  if (parent !== undefined && percentage(style[side]) === 100)
    return { sizing: { mode: "fill", min: minVal, max: maxVal }, ...meta };

  return {
    sizing: {
      mode: intrinsic && resolveCssPixels(style[side], lengthCtx) === undefined ? "hug" : "fixed",
      min: minVal,
      max: maxVal,
    },
    ...meta,
  };
}

/** Percentage insets that leave room between them. */
function percentShares(
  start: number | undefined,
  end: number | undefined,
  inner: number | undefined,
): StretchShares | undefined {
  return start === undefined ||
    end === undefined ||
    start + end >= 100 ||
    inner === undefined ||
    inner <= 0
    ? undefined
    : { start, end };
}

/** New sizes for the children of one stack whose percentages do not fit in it. */
function shrinkStack(
  stack: Layer,
  all: readonly Layer[],
  shrinkable: ReadonlySet<LayerId>,
): ReadonlyMap<LayerId, Patch> {
  const edits = new Map<LayerId, Patch>();
  const direction = stack.layout?.direction;

  if (direction !== "row" && direction !== "column") return edits;

  if (stack.layout?.wrap != null) return edits;
  const side = direction === "row" ? "width" : "height";
  const field = direction === "row" ? "widthSizing" : "heightSizing";
  const children = all.filter((layer) => layer.pins == null && !layer.hidden);
  const shrinks = (layer: Layer) => layer[field]?.mode === "relative" && shrinkable.has(layer.id);
  const parts = children.filter(shrinks);

  if (parts.length === 0) return edits;
  const gaps = (stack.layout?.gap ?? 0) * (children.length - 1);

  // Nothing has measured content that fits itself, but it takes some room.
  const others = children.reduce((sum, layer) => {
    if (shrinks(layer)) return sum;
    const mode = layer[field]?.mode;

    return sum + (mode === "hug" || mode === "fill" ? 1 : layer[side]);
  }, 0);

  const room = parentContentBox(stack, true)[side] - gaps - others;
  const wanted = parts.reduce((sum, layer) => sum + layer[side], 0);

  // Each size was rounded to a pixel.
  if (wanted <= room + parts.length / 2) return edits;

  for (const layer of parts) {
    const rule = layer[field];
    const whole = rule?.mode === "relative" && rule.percent === 100;

    edits.set(
      layer.id,
      whole
        ? { [field]: sizingWithMode(rule, "fill") }
        : {
            [side]: Math.max(1, Math.round((room * layer[side]) / wanted)),
            [field]: fixedSizing(rule),
          },
    );
  }

  return edits;
}

/**
 * CSS shrinks percentages that do not fit beside their siblings, and the canvas does not. Such
 * layers share the room that the others leave, as Fill for 100% and otherwise as a Fixed size.
 *
 * @param stacks - Imported stacks from the outside in, each with the children that may shrink.
 */
function shrinkPercents(
  layers: readonly Layer[],
  stacks: ReadonlyMap<LayerId, ReadonlySet<LayerId>>,
): readonly Layer[] {
  let sheet: Sheet = { version: 1, name: "", layers };
  let byId = new Map(layers.map((layer) => [layer.id, layer]));
  const inside = Map.groupBy(layers, (layer) => layer.parent);
  const levels = new Map<LayerId, number>();

  for (const [id] of stacks) {
    const parent = byId.get(id)?.parent;
    levels.set(id, parent == null ? 0 : (levels.get(parent) ?? 0) + 1);
  }

  // Stacks beside each other do not change each other, so each level needs one edit of the sheet.
  for (const [, level] of Map.groupBy(stacks, ([id]) => levels.get(id) ?? 0)) {
    const edits = new Map<LayerId, Patch>();

    for (const [id, shrinkable] of level) {
      const stack = byId.get(id);

      if (stack === undefined) continue;

      const children = (inside.get(id) ?? []).flatMap((layer) => byId.get(layer.id) ?? []);

      for (const [child, patch] of shrinkStack(stack, children, shrinkable))
        edits.set(child, patch);
    }

    if (edits.size === 0) continue;
    sheet = apply(sheet, { kind: "change", edits });
    byId = new Map(sheet.layers.map((layer) => [layer.id, layer]));
  }

  return sheet.layers;
}

function origin(
  style: CSSStyleDeclaration,
  center: Point,
  parent: Layer | undefined,
  width: number,
  height: number,
  ctx: CssLengthContext = {},
) {
  const inner = parent === undefined ? { width: 0, height: 0 } : parentContentBox(parent, false);

  return parent === undefined
    ? { x: Math.round(center.x - width / 2), y: Math.round(center.y - height / 2) }
    : {
        x: resolveCssPixels(style.left, { ...ctx, percentBasis: inner.width }) ?? 0,
        y: resolveCssPixels(style.top, { ...ctx, percentBasis: inner.height }) ?? 0,
      };
}

function htmlDimension(element: HTMLElement, attr: "width" | "height"): number | undefined {
  const raw = element.getAttribute(attr)?.trim();

  if (raw === undefined || raw === "") return undefined;

  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const value = Number.parseFloat(raw);

    return Number.isFinite(value) && value > 0 ? value : undefined;
  }

  const parsed = pixels(raw);

  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

/** An image states its size in attributes. A drawing passes the size of its viewport. */
function givenSize(element: HTMLElement, side: "width" | "height"): number | undefined {
  if (element instanceof HTMLImageElement) return htmlDimension(element, side);

  return element.dataset[side] === undefined ? undefined : Number(element.dataset[side]);
}

function objectFitToImageFit(value: string): ImageFill["fit"] {
  if (value === "contain") return "contain";

  if (value === "cover") return "cover";

  return "fill";
}

function backgroundSizeToImageFit(value: string): ImageFill["fit"] {
  const lower = value.trim().toLowerCase();

  if (lower === "contain") return "contain";

  if (lower === "100% 100%") return "fill";

  return "cover";
}

/**
 * Turn paints, front to back, into the fill fields of a layer. Copied code does not say which paint
 * was the main one, so a color with a token or any solid color takes that place.
 */
function stackPaints(
  { paints = [], linked }: ImportedBackgrounds,
  colorBelow: FillPaint | undefined,
  code: boolean,
) {
  if (paints.length === 0) return undefined;
  const rows = colorBelow === undefined ? paints : [...paints, colorBelow];
  const solid = code ? rows.findIndex(({ fill }) => Predicate.isString(fill)) : 0;
  const main = linked?.index ?? Math.max(0, solid);
  const row = rows[main];

  if (row === undefined) return undefined;

  return {
    ...row,
    ...(rows.length > 1 && {
      fillStack: { above: rows.slice(0, main), below: rows.slice(main + 1) },
    }),
    ...(linked !== undefined && { fillToken: linked.token }),
  };
}

const placeholderBorder: NonNullable<Layer["border"]> = {
  width: 1,
  color: "#94a3b8",
  style: "dashed",
};

const placeholderFill = "#e2e8f0";

const InstancePropsSchema = Schema.fromJsonString(
  Schema.Record(
    Schema.NonEmptyString,
    Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]),
  ),
);

const decodeInstanceProps = Schema.decodeUnknownOption(InstancePropsSchema);

/** Values of a size limit that limit nothing. */
const idleLimits = { min: new Set(["0px", "auto"]), max: new Set(["none"]) } as const;

/** Placement and size styles accepted inline on a component instance tag. */
const instanceStyles = new Set([
  "position",
  "left",
  "top",
  "opacity",
  "display",
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
]);

function normalizeComponentName(value: string): string {
  return value.replaceAll(/[^A-Za-z0-9]+/g, "").toLowerCase();
}

function findComponentMain(
  file: DesignFile,
  componentId: string | null,
  componentName: string | null,
): { readonly main: Layer; readonly variants: readonly Layer[] } | HtmlImportError {
  const mains: Layer[] = [];
  const allLayers: Layer[] = [];

  for (const page of file.pages) {
    for (const layer of page.layers) {
      allLayers.push(layer);

      if (layer.componentId !== undefined) mains.push(layer);
    }
  }

  let matched: Layer | undefined;

  if (componentId !== null && componentId.trim() !== "") {
    matched = mains.find((layer) => layer.componentId === componentId.trim());

    if (matched === undefined) {
      return new HtmlImportError({ reason: "Component not found in this file" });
    }
  } else if (componentName !== null && componentName.trim() !== "") {
    const requested = componentName.trim();

    const exact = mains.filter(
      (layer) => layer.name === requested || layer.componentLink?.exportName === requested,
    );

    if (exact.length === 1) {
      matched = exact[0];
    } else if (exact.length > 1) {
      return new HtmlImportError({
        reason: "Ambiguous component name; pass component-id",
      });
    } else {
      const normalized = normalizeComponentName(requested);

      const loose = mains.filter(
        (layer) =>
          normalizeComponentName(layer.name) === normalized ||
          (layer.componentLink !== undefined &&
            normalizeComponentName(layer.componentLink.exportName) === normalized),
      );

      if (loose.length === 1) matched = loose[0];
      else if (loose.length > 1) {
        return new HtmlImportError({
          reason: "Ambiguous component name; pass component-id",
        });
      } else {
        return new HtmlImportError({
          reason: "Component not found in this file: " + requested,
        });
      }
    }
  } else {
    return new HtmlImportError({ reason: "A component instance needs a name or component-id" });
  }

  const targetId = matched?.componentId;

  if (matched === undefined || targetId === undefined) {
    return new HtmlImportError({ reason: "Component not found in this file" });
  }

  const variants = allLayers.filter((layer) => layer.variantOf === targetId);

  return { main: matched, variants };
}

/**
 * Import of one element. It hands out the import of each child instead of calling it, so markup of
 * any depth fits on the stack.
 */
interface Visit extends Generator<
  Visit,
  HtmlImportError | undefined,
  HtmlImportError | undefined
> {}

/** Run an import with all the imports inside it. */
function runVisit(first: Visit): HtmlImportError | undefined {
  const open = [first];
  let result: HtmlImportError | undefined;

  for (let current = open.at(-1); current !== undefined; current = open.at(-1)) {
    const step = current.next(result);
    result = undefined;

    if (step.done === true) {
      open.pop();
      result = step.value;
    } else open.push(step.value);
  }

  return result;
}

type HtmlImportOptions = {
  /** The markup is a part of a web page, so box sizes and margins count as a browser draws them. */
  readonly page?: boolean;
  readonly images?: ReadonlyMap<string, ResolvedRemoteImage>;
  /** Enclosing parent frame when inserting directly into an existing container (e.g. MCP write_html). */
  readonly parent?: Layer;
  /** Read `data-content-slot` markers on frames (used by `write_jsx_component`). */
  readonly allowContentSlots?: boolean;
};

/** Keep HTML nodes inert. Clone references only resolve against the original file. */
function parse(
  source: string,
  center: Point,
  fresh: () => LayerId,
  file: DesignFile,
  options?: HtmlImportOptions,
) {
  if (readsSlowly(source)) return new HtmlImportError({ reason: slowStyles });
  const template = document.createElement("template");
  template.innerHTML = source;

  for (const element of template.content.querySelectorAll<HTMLElement>('[style*="var("]')) {
    const { style, variables } = resolveVariables(element.getAttribute("style") ?? "");

    if (variables.length === 0) continue;
    element.style.cssText = style;
    element.setAttribute(variablesAttribute, JSON.stringify(variables));
  }

  const code = source.startsWith(codeMarker);
  const page = !code && options?.page === true;
  let skipped = cleanMarkup(template.content, { code, page });
  const failedImages: FailedImage[] = [];
  const notes: string[] = [];
  let branch: ReturnType<typeof indexBranches> | undefined;
  const images = options?.images;

  // JSX already dropped its indentation, so every other space in copied code is content.
  const hasText = (text: Text) =>
    code ? /[^ \t\r\n\f]/.test(text.data) || isPreserved(text) : text.data.trim() !== "";

  function childrenOf(group: HTMLElement | DocumentFragment) {
    const result: (HTMLElement | SVGSVGElement)[] = [];

    for (const child of group.childNodes) {
      if (child instanceof Text && hasText(child)) {
        const label = document.createElement("span");
        label.textContent = child.data;
        result.push(label);
      } else if (child instanceof SVGSVGElement) {
        result.push(child);
      } else if (child instanceof HTMLElement && isImportTag(child.tagName)) {
        result.push(child);
      }
    }

    return result;
  }

  const roots = childrenOf(template.content);
  const layers: Layer[] = [];
  const stacks = new Map<LayerId, ReadonlySet<LayerId>>();
  const blockParents = new Map<LayerId, BlockParent>();
  const unplaced = new Map<LayerId, UnplacedLayer>();

  const first = roots[0];

  if (first === undefined) return { layers, skipped, failedImages, notes, unplaced };
  const root = roots.length === 1 ? first : template.content.ownerDocument.createElement("div");

  if (root !== first) root.append(...roots);
  const around = options?.parent;
  const tooMuch = root instanceof SVGSVGElement ? undefined : markupProblem(root);

  if (tooMuch !== undefined) return new HtmlImportError({ reason: tooMuch });

  const prepared =
    root instanceof SVGSVGElement
      ? undefined
      : prepareMarkup(root, {
          width:
            around === undefined || around.widthSizing?.mode === "hug"
              ? undefined
              : parentContentBox(around, true).width,
          reset: source.includes(resetMarker),
          page,
          pictureSize: (picture) => {
            const url = normalizeImageUrl(picture.getAttribute("src") ?? "");
            const loaded = url === undefined ? undefined : images?.get(url);

            if (loaded?.ok === true) return loaded.fill;

            return picture.getAttribute("src") === null ? undefined : { width: 160, height: 120 };
          },
        });

  // The drawing needed the margins. A layer keeps one gap in their place.
  foldOverlaps(root === first ? template.content : root);

  if (prepared?.split() === true)
    notes.push("Wrapped text around inline boxes was split into editable lines");

  const boxLooks = new WeakMap<Element, boolean>();

  /** Each element asks the same about everything inside it, so an answer is kept. */
  const hasBoxLook = (
    element: HTMLElement,
    ctx: CssLengthContext,
    current: { readonly color: string; readonly opacity: number },
  ): boolean => {
    const known = boxLooks.get(element) ?? hasInlineBoxLook(element, ctx, current);
    boxLooks.set(element, known);

    return known;
  };

  function* visit(
    element: HTMLElement | SVGSVGElement,
    parent?: Layer,
    inherited?: ImportedType,
    parentAlign?: ParentAlignContext,
  ): Visit {
    // Clones, instances and drawings each add many layers for a few letters of markup.
    if (layers.length > maxImportedLayers) return new HtmlImportError({ reason: tooManyLayers });

    if (element instanceof SVGSVGElement) {
      const { drawing, box } = splitDrawing(element);

      const readDrawing = () =>
        Effect.runSyncExit(importSvg(drawing.outerHTML, { x: 0, y: 0 }, fresh));

      const natural = readDrawing();

      if (Exit.isFailure(natural)) {
        skipped = true;

        return undefined;
      }

      const [own] = natural.value.layers;

      if (pixels(box.style.width) === undefined) box.dataset["width"] = String(own.width);

      if (pixels(box.style.height) === undefined) box.dataset["height"] = String(own.height);
      yield visit(box, parent, inherited, parentAlign);
      const placed = layers.pop();

      if (placed === undefined) return undefined;
      let imported = natural.value.layers;

      // A drawing that is a part of its parent gets its size from the box.
      if (placed.width !== own.width || placed.height !== own.height) {
        drawing.setAttribute("width", String(placed.width));
        drawing.setAttribute("height", String(placed.height));
        const resized = readDrawing();

        if (Exit.isSuccess(resized)) imported = resized.value.layers;
      }

      const [svgRoot] = imported;
      const path = code ? singlePath(imported) : undefined;
      const painted = placed.fillEnabled !== false;

      // Only a path cannot hold a box border; an SVG group keeps its box styles.
      if (path !== undefined && placed.border !== undefined) skipped = true;
      const { name: _name, fill: _fill, fillEnabled: _enabled, ...place } = placed;

      const label =
        element.getAttribute("layer-name") ?? element.getAttribute("aria-label") ?? element.id;

      const whole: Layer = {
        ...(path === undefined
          ? svgRoot
          : { ...Struct.omit(svgRoot, ["group", "overflow"]), ...path }),
        ...Struct.omit(
          place,
          path === undefined
            ? ["id", "kind", "fillOpacity", "layout"]
            : ["id", "kind", "radius", "fillOpacity", "border", "layout"],
        ),
        opacity: placed.opacity * svgRoot.opacity,
        hidden: placed.hidden || svgRoot.hidden,
        ...(label.trim() !== "" && { name: label }),
        ...(painted
          ? {
              ...Struct.pick(placed, [
                "fill",
                "fillEnabled",
                "fillOpacity",
                "fillBlendMode",
                "fillStack",
                "fillToken",
              ]),
              ...(path === undefined && { fillEnabled: true }),
            }
          : path === undefined && { fillEnabled: false }),
      };

      layers.push(whole);

      if (path === undefined) layers.push(...imported.slice(1));

      return undefined;
    }

    const { style, tagName } = element;
    const ignored = element.getAttribute(ignoredAttribute);

    if (ignored !== null) {
      skipped = true;
      notes.push("Not supported: " + ignored);
    }

    const positioned = parent !== undefined && style.position === "absolute";

    const labelName = [
      element.getAttribute("layer-name"),
      element.getAttribute("aria-label"),
      element.id,
    ].find((candidate) => candidate !== null && candidate.trim() !== "");

    const hidden = element.hasAttribute("hidden") || style.display === "none";

    const locked =
      element.hasAttribute("data-paper-locked") || element.hasAttribute("data-draftroom-locked");

    if (isCloneTag(tagName)) {
      const id = element.getAttribute("node-id");

      if (id === null || id.trim() === "")
        return new HtmlImportError({ reason: "A clone needs a node ID" });

      if (element.childElementCount > 0 || element.textContent.trim() !== "")
        return new HtmlImportError({ reason: "Use an empty clone element with a closing tag" });
      branch ??= indexBranches(file);
      const sourceLayers = branch(id);

      if (sourceLayers === undefined)
        return new HtmlImportError({ reason: "Clone source not found in this file" });

      const copied = copyLayers(sourceLayers, fresh, (item) => ({
        parent: parent?.id ?? null,
        ...origin(style, center, parent, item.width, item.height),
        pins: positioned ? { horizontal: "start", vertical: "start" } : null,
      }));

      for (const item of copied.layers) {
        if (item.id === copied.roots[0])
          layers.push({
            ...item,
            name: labelName ?? item.name,
            hidden: hidden || item.hidden,
            locked: locked || item.locked,
          });
        else layers.push(item);
      }

      return undefined;
    }

    if (isInstanceTag(tagName)) {
      const slotSpecs: {
        readonly name: string;
        readonly cleared: boolean;
        readonly nodes: readonly (HTMLElement | SVGSVGElement)[];
      }[] = [];

      const seenSlotSpecNames = new Set<string>();
      const implicitChildren: (HTMLElement | SVGSVGElement)[] = [];

      for (const child of childrenOf(element)) {
        if (child instanceof HTMLElement && isSlotTag(child.tagName)) {
          const slotName = child.getAttribute("name")?.trim() ?? "";

          if (slotName === "")
            return new HtmlImportError({ reason: "Component slot requires a name" });
          const lower = slotName.toLowerCase();

          if (seenSlotSpecNames.has(lower))
            return new HtmlImportError({ reason: "Duplicate component slot: " + slotName });
          seenSlotSpecNames.add(lower);

          const cleared = child.getAttribute("cleared") === "true";
          const nodes = childrenOf(child);

          if (cleared && nodes.length > 0)
            return new HtmlImportError({ reason: "Cleared slot cannot contain children" });

          slotSpecs.push({ name: slotName, cleared, nodes });
        } else {
          implicitChildren.push(child);
        }
      }

      if (implicitChildren.length > 0) {
        if (seenSlotSpecNames.has("children"))
          return new HtmlImportError({ reason: "Duplicate component slot: children" });
        seenSlotSpecNames.add("children");
        slotSpecs.push({ name: "children", cleared: false, nodes: implicitChildren });
      }

      const found = findComponentMain(
        file,
        element.getAttribute("component-id"),
        element.getAttribute("component-name"),
      );

      if (found instanceof HtmlImportError) {
        if (!code) return found;

        // Code from another project may use components that this file does not have.
        skipped = true;
        notes.push(found.reason);

        return undefined;
      }

      const { main, variants } = found;
      const definitions = main.componentProps ?? [];
      const rawProps = element.getAttribute("data-props");
      const variantValues = new Map<string, string>();
      const slotOverrides = new Map<LayerId, SlotOverrides>();

      if (rawProps !== null && rawProps.trim() !== "") {
        const parsedProps = decodeInstanceProps(rawProps);

        if (Option.isNone(parsedProps))
          return new HtmlImportError({ reason: "Invalid component instance props" });

        const seenPropIds = new Set<string>();

        for (const [key, value] of Object.entries(parsedProps.value)) {
          const spelled = normalizeComponentName(key);

          // JSX cannot spell every name, so "Show dot" also answers to showDot.
          const alike = definitions.filter(
            (item) => spelled !== "" && normalizeComponentName(item.name) === spelled,
          );

          const prop =
            definitions.find((item) => item.id === key) ??
            definitions.find((item) => item.name === key) ??
            definitions.find((item) => item.name.toLowerCase() === key.toLowerCase()) ??
            (alike.length === 1 ? alike[0] : undefined);

          if (prop === undefined)
            return new HtmlImportError({
              reason:
                (alike.length > 1
                  ? "Ambiguous component property: "
                  : "Unknown component property: ") +
                key +
                ". Available: " +
                definitions.map((item) => item.name).join(", "),
            });

          if (seenPropIds.has(prop.id))
            return new HtmlImportError({ reason: "Duplicate component property: " + prop.name });
          seenPropIds.add(prop.id);

          if (prop.kind === "variant") {
            if (!Predicate.isString(value))
              return new HtmlImportError({ reason: "Variant property requires a string value" });
            variantValues.set(prop.id, value);
          } else if (prop.kind === "text") {
            if (!Predicate.isString(value) && !Predicate.isNumber(value))
              return new HtmlImportError({ reason: "Text property requires a string value" });
            const prev = slotOverrides.get(prop.slot);
            slotOverrides.set(prop.slot, { ...prev, text: String(value) });
          } else {
            if (!Predicate.isBoolean(value))
              return new HtmlImportError({ reason: "Boolean property requires a boolean value" });
            const prev = slotOverrides.get(prop.slot);
            slotOverrides.set(prop.slot, { ...prev, hidden: !value });
          }
        }
      }

      const ownOpacity = style.opacity === "" ? undefined : Number(style.opacity);

      if (ownOpacity !== undefined)
        slotOverrides.set(main.id, { ...slotOverrides.get(main.id), opacity: ownOpacity });

      const unused = Array.from(style).filter((name) => !instanceStyles.has(name));

      const frames = [main, ...variants];

      const matchingFrames = frames.filter((frame) =>
        definitions.every(
          (prop) =>
            prop.kind !== "variant" ||
            variantValue(frame, prop) === (variantValues.get(prop.id) ?? prop.defaultValue),
        ),
      );

      const [matchedFrame] = matchingFrames;

      if (matchedFrame === undefined || matchingFrames.length !== 1)
        return new HtmlImportError({ reason: "No matching variant for requested properties" });

      branch ??= indexBranches(file);
      const sourceLayers = branch(matchedFrame.id);

      if (sourceLayers === undefined)
        return new HtmlImportError({ reason: "Component source not found in this file" });

      const instanceLengthCtx: CssLengthContext = {
        fontSize: 16,
        rootFontSize: 16,
        lineHeight: 19.2,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      };

      const writtenAxis = (side: "width" | "height", baseSizing: Layer["widthSizing"]) => {
        const raw = inlineStyleValue(element, side);

        const minRaw = resolveCssPixels(
          side === "width" ? style.minWidth : style.minHeight,
          instanceLengthCtx,
        );

        const maxRaw = resolveCssPixels(
          side === "width" ? style.maxWidth : style.maxHeight,
          instanceLengthCtx,
        );

        const min = minRaw !== undefined && minRaw > 0 ? minRaw : undefined;
        const max = maxRaw !== undefined && maxRaw > 0 ? maxRaw : undefined;

        for (const [bound, value] of [
          ["min", min],
          ["max", max],
        ] as const) {
          const written = style.getPropertyValue(bound + "-" + side);
          // Without a limit in the main component these say what holds anyway.
          const idle = baseSizing?.[bound] == null && idleLimits[bound].has(written);

          if (written !== "" && value === undefined && !idle) unused.push(bound + "-" + side);
        }

        const nextMin = min ?? baseSizing?.min ?? null;
        const nextMax = max ?? baseSizing?.max ?? null;
        const validBounds = nextMin === null || nextMax === null || nextMin <= nextMax;

        const hasLimits = (min !== undefined || max !== undefined) && validBounds;

        if (!validBounds) {
          if (min !== undefined) unused.push("min-" + side);

          if (max !== undefined) unused.push("max-" + side);
        }

        const limits = hasLimits
          ? sizingLimits(baseSizing, {
              ...(min !== undefined && { min }),
              ...(max !== undefined && { max }),
            })
          : baseSizing;

        if (raw === "") {
          return instanceAxisOverride(undefined, hasLimits ? limits : undefined);
        }

        if (raw === "auto" || raw === "fit-content") {
          return instanceAxisOverride(undefined, instanceAxisSizing("hug", limits));
        }

        const pct = percentage(raw);

        if (pct !== undefined && parent !== undefined) {
          const outer = side === "width" ? parent.widthSizing : parent.heightSizing;

          if (pct === 100 && outer?.mode === "hug")
            return instanceAxisOverride(undefined, instanceAxisSizing("fill", limits));

          if (outer?.mode !== "hug")
            return instanceAxisOverride(undefined, relativeSizing(pct, limits));
        }

        const px = resolveCssPixels(raw, instanceLengthCtx);

        if (px !== undefined && px > 0) {
          const needsFixed = (limits?.mode ?? "fixed") !== "fixed" || hasLimits;

          return instanceAxisOverride(px, needsFixed ? fixedSizing(limits) : undefined);
        }

        unused.push(side);

        return instanceAxisOverride(undefined, hasLimits ? limits : undefined);
      };

      /** An own mode always comes with its length, as in {@link SlotOverrides}. */
      const instanceAxis = (side: "width" | "height", baseSizing: Layer["widthSizing"]) => {
        const written = writtenAxis(side, baseSizing);

        return written.px === undefined &&
          written.sizing !== undefined &&
          written.sizing.mode !== "relative"
          ? instanceAxisOverride(matchedFrame[side], written.sizing)
          : written;
      };

      const ownWidth = instanceAxis("width", matchedFrame.widthSizing);
      const ownHeight = instanceAxis("height", matchedFrame.heightSizing);

      if (unused.length > 0)
        notes.push(
          "Not applied to the instance of " +
            main.name +
            ": " +
            unused.join(", ") +
            ". Use pixels, a percentage or fit-content for its size, with a minimum below the maximum. An instance takes other styles from its main component.",
        );

      if (
        ownWidth.px !== undefined ||
        ownWidth.sizing !== undefined ||
        ownHeight.px !== undefined ||
        ownHeight.sizing !== undefined
      ) {
        slotOverrides.set(main.id, {
          ...slotOverrides.get(main.id),
          ...(ownWidth.px !== undefined && { width: ownWidth.px }),
          ...(ownWidth.sizing !== undefined && { widthSizing: ownWidth.sizing }),
          ...(ownHeight.px !== undefined && { height: ownHeight.px }),
          ...(ownHeight.sizing !== undefined && { heightSizing: ownHeight.sizing }),
        });
      }

      const copied = copyLayers(sourceLayers, fresh, (item) => ({
        parent: parent?.id ?? null,
        ...origin(style, center, parent, ownWidth.px ?? item.width, ownHeight.px ?? item.height),
        pins: positioned ? { horizontal: "start", vertical: "start" } : null,
      }));

      const copiedSlots = instanceContentSlots(copied.layers);

      const slotAssignments = new Map<
        LayerId,
        {
          readonly cleared: boolean;
          readonly nodes: readonly (HTMLElement | SVGSVGElement)[];
        }
      >();

      for (const spec of slotSpecs) {
        const lower = spec.name.toLowerCase();

        const targetSlot =
          copiedSlots.find((candidate) => candidate.contentSlot === spec.name) ??
          copiedSlots.find((candidate) => candidate.contentSlot?.toLowerCase() === lower);

        if (targetSlot === undefined)
          return new HtmlImportError({ reason: "Unknown component slot: " + spec.name });

        slotAssignments.set(targetSlot.id, { cleared: spec.cleared, nodes: spec.nodes });
      }

      const overridesRecord: Record<LayerId, SlotOverrides> = {};

      for (const [slot, entry] of slotOverrides) overridesRecord[slot] = entry;
      const hasOverrides = slotOverrides.size > 0;
      const skippedDescendants = new Set<LayerId>();

      for (const item of copied.layers) {
        if (item.parent !== null && skippedDescendants.has(item.parent)) {
          skippedDescendants.add(item.id);
          continue;
        }

        if (item.id === copied.roots[0]) {
          const rootOverride = slotOverrides.get(main.id);

          layers.push({
            ...item,
            name: labelName ?? main.name + " instance",
            hidden: hidden || rootOverride?.hidden === true || item.hidden,
            locked: locked || item.locked,
            ...(ownWidth.px !== undefined && { width: ownWidth.px }),
            ...(ownWidth.sizing !== undefined && { widthSizing: ownWidth.sizing }),
            ...(ownHeight.px !== undefined && { height: ownHeight.px }),
            ...(ownHeight.sizing !== undefined && { heightSizing: ownHeight.sizing }),
            ...(ownOpacity !== undefined && { opacity: ownOpacity }),
            ...(hasOverrides && { overrides: overridesRecord }),
          });
          continue;
        }

        const childOverride =
          item.sourceNodeId === undefined ? undefined : slotOverrides.get(item.sourceNodeId);

        const assignment = slotAssignments.get(item.id);

        let pushed: Layer =
          childOverride === undefined
            ? item
            : {
                ...item,
                ...(childOverride.text !== undefined && { text: childOverride.text }),
                ...(childOverride.hidden !== undefined && { hidden: childOverride.hidden }),
              };

        if (assignment !== undefined) {
          skippedDescendants.add(item.id);

          if (assignment.cleared) {
            pushed = { ...pushed, contentSlotCleared: true as const };
          } else if (pushed.contentSlotCleared !== undefined) {
            pushed = Struct.omit(pushed, ["contentSlotCleared"]);
          }
        }

        layers.push(pushed);

        if (assignment !== undefined && !assignment.cleared) {
          for (const childNode of assignment.nodes) {
            const problem = yield visit(childNode, pushed, inherited);

            if (problem !== undefined) return problem;
          }
        }
      }

      return undefined;
    }

    const overlay = element.lastElementChild;
    const explicitPlacement = overlay?.getAttribute("data-draftroom-border");

    const inferredOverlay =
      explicitPlacement === null &&
      overlay instanceof HTMLSpanElement &&
      !overlay.hasChildNodes() &&
      overlay.getAttribute("aria-hidden") === "true" &&
      overlay.style.position === "absolute" &&
      overlay.style.pointerEvents === "none";

    const placement =
      explicitPlacement ??
      (inferredOverlay
        ? element.style.borderColor === "transparent"
          ? "center"
          : "outside"
        : null);

    const edge =
      overlay instanceof HTMLSpanElement &&
      !overlay.hasChildNodes() &&
      (placement === "center" || placement === "outside")
        ? overlay
        : undefined;

    edge?.remove();
    const wrapper = element.firstElementChild;

    const content =
      edge &&
      wrapper instanceof HTMLDivElement &&
      (wrapper.hasAttribute("data-draftroom-contents") ||
        (wrapper.style.position === "relative" && wrapper.style.borderRadius !== "")) &&
      element.childNodes.length === 1
        ? wrapper
        : element;

    const layoutStyle = content.style;

    const automatic =
      gridDisplay(layoutStyle) ||
      layoutStyle.display === "flex" ||
      layoutStyle.display === "inline-flex";

    if (!automatic && arrangeDrawings(content, importedType(style, inherited).fontSize))
      skipped = true;
    const control = describeFormControl(element);
    const isControl = control !== undefined;
    const bare = prepared?.bare.has(element) === true;
    const isFieldset = tagName === "FIELDSET";
    const isDetails = tagName === "DETAILS";
    const isSummary = tagName === "SUMMARY";
    const isButton = tagName === "BUTTON";
    const isHr = tagName === "HR";
    const children = isControl ? [] : childrenOf(content);
    const img = element instanceof HTMLImageElement;

    if (style.fontWeight === "" && (tagName === "STRONG" || tagName === "B"))
      style.fontWeight = "bold";

    if (style.fontStyle === "" && (tagName === "EM" || tagName === "I")) style.fontStyle = "italic";
    applyUaInlineDefaults(element, code);
    const type = importedType(style, inherited);

    const current =
      type.paint.color.kind === "solid" ? type.paint.color : { color: type.fill, opacity: 0 };

    const shadows = importShadows(style, current);

    const lineHeightPx = lineHeightOf(type);

    const lengthCtx: CssLengthContext = {
      fontSize: type.fontSize,
      rootFontSize: 16,
      lineHeight: Number.isFinite(lineHeightPx) ? lineHeightPx : type.fontSize * 1.2,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };

    const inBlock = !code && (parent === undefined || blockParents.has(parent.id));

    const parentBoxForCalc =
      parent !== undefined
        ? parentContentBox(
            parent,
            !positioned && parent.layout !== undefined && parent.layout.direction !== "free",
          )
        : undefined;

    const rawWidthCss = inlineStyleValue(element, "width");
    const rawHeightCss = inlineStyleValue(element, "height");

    const widthVal =
      percentage(rawWidthCss) !== undefined
        ? undefined
        : resolveCssPixels(rawWidthCss || style.width, {
            ...lengthCtx,
            ...(parentBoxForCalc !== undefined && { percentBasis: parentBoxForCalc.width }),
          });

    const heightVal =
      percentage(rawHeightCss) !== undefined
        ? undefined
        : resolveCssPixels(rawHeightCss || style.height, {
            ...lengthCtx,
            ...(parentBoxForCalc !== undefined && { percentBasis: parentBoxForCalc.height }),
          });

    const width =
      (widthVal !== undefined && widthVal > 0 ? widthVal : undefined) ??
      givenSize(element, "width");

    const height =
      (heightVal !== undefined && heightVal > 0 ? heightVal : undefined) ??
      givenSize(element, "height");

    const imported = importBorder(edge?.style ?? style, current);

    const borderForBox: Layer["border"] =
      imported.border && edge && (placement === "center" || placement === "outside")
        ? { ...imported.border, placement }
        : imported.border;

    const padInsets = borderInsets(borderForBox);

    const gradientBox =
      width !== undefined && height !== undefined
        ? {
            width: Math.max(0, width - padInsets.left - padInsets.right),
            height: Math.max(0, height - padInsets.top - padInsets.bottom),
          }
        : undefined;

    const shader = importShaderPaint(element);

    const stack = importStack(element);

    const image =
      stack || shader
        ? undefined
        : (importImagePaint(element) ??
          importWrappedImage(style.backgroundImage, style.backgroundSize));

    const rawBgColor = inlineStyleValue(element, "background-color");
    const background = importColor(style.backgroundColor || rawBgColor);

    const solid =
      background?.opacity === 0 && colorSpaceOf(background.color) === "srgb"
        ? undefined
        : background?.color;

    const colorBelow =
      style.backgroundClip === "text" || solid === undefined || background === undefined
        ? undefined
        : { fill: solid, fillEnabled: true, fillOpacity: background.opacity };

    const cssBackgrounds =
      stack || image || shader || img
        ? undefined
        : importBackgrounds(
            {
              image: style.backgroundImage,
              blendMode: inlineStyleValue(element, "background-blend-mode"),
              size: style.backgroundSize,
              position: style.backgroundPosition,
              repeat: style.backgroundRepeat,
              clip: style.backgroundClip,
            },
            {
              overColor: colorBelow !== undefined,
              box: gradientBox,
              padded: hasPadding(style, lengthCtx),
              loadImage: (url) => {
                const resolved = images?.get(url);

                return resolved?.ok === true ? resolved.fill : undefined;
              },
              token: code ? (css) => extractColorTokenId(css, file) : undefined,
            },
          );

    const cssPaints = cssBackgrounds?.paints;

    const cssStack =
      cssBackgrounds === undefined ? undefined : stackPaints(cssBackgrounds, colorBelow, code);

    if (cssBackgrounds?.invalidBlend === true || cssBackgrounds?.skipped === true) skipped = true;

    const failedImage = cssBackgrounds?.failedImage;

    if (failedImage !== undefined) {
      const resolved = images?.get(failedImage);
      const kind: ImageFailureKind = resolved?.ok === false ? resolved.kind : "unreachable";
      failedImages.push({ name: labelName ?? imageUrlLabel(failedImage), kind });
    }

    const gradient =
      stack || image || shader || cssPaints !== undefined
        ? undefined
        : importGradient(style.backgroundImage, gradientBox);

    let imgFill: ImageFill | undefined;
    let imgFailed = false;
    let imgName: string | undefined;

    if (img) {
      const rawSrc = element.getAttribute("src") ?? "";
      const imgUrl = normalizeImageUrl(rawSrc);
      const alt = element.getAttribute("alt")?.trim();
      const resolved = imgUrl !== undefined ? images?.get(imgUrl) : undefined;
      imgName =
        labelName ??
        (alt !== undefined && alt !== "" ? alt : undefined) ??
        (imgUrl !== undefined ? imageUrlLabel(imgUrl) : undefined);

      if (resolved?.ok === true) {
        imgFill = { ...resolved.fill, fit: objectFitToImageFit(style.objectFit) };
      } else if (rawSrc.trim() !== "") {
        imgFailed = true;

        const kind: ImageFailureKind =
          resolved?.ok === false ? resolved.kind : imgUrl === undefined ? "invalid" : "unreachable";

        failedImages.push({ name: imgName ?? "Image", kind });
      }
    }

    let remoteBgFill: ImageFill | undefined;
    let bgFailed = failedImage !== undefined;

    const bgUrl =
      !img &&
      !stack &&
      !image &&
      !shader &&
      cssPaints === undefined &&
      failedImage === undefined &&
      gradient === undefined
        ? extractCssBackgroundUrl(style.backgroundImage)
        : undefined;

    if (bgUrl !== undefined) {
      const resolved = images?.get(bgUrl);

      if (resolved?.ok === true) {
        remoteBgFill = {
          ...resolved.fill,
          fit: cssBackgrounds?.imageFit ?? backgroundSizeToImageFit(style.backgroundSize),
        };
      } else {
        bgFailed = true;
        const kind: ImageFailureKind = resolved?.ok === false ? resolved.kind : "unreachable";
        failedImages.push({ name: labelName ?? imageUrlLabel(bgUrl), kind });
      }
    }

    const activeStack = stack ?? cssStack;

    const backgroundPaint =
      imgFill ?? activeStack?.fill ?? image?.fill ?? shader?.fill ?? remoteBgFill ?? gradient;

    const clippedPaint = backgroundPaint !== undefined && style.backgroundClip === "text";
    const rawTextColor = inlineStyleValue(element, "color");

    const bgTokenId = extractColorTokenId(rawBgColor, file);
    const textTokenId = extractColorTokenId(rawTextColor, file);

    const layerFilters = parseFilterCss(shadows.filter, "layer", { clamp: true });

    const backdropFilter =
      style.backdropFilter || inlineStyleValue(element, "-webkit-backdrop-filter");

    const backdropFilters = parseFilterCss(backdropFilter, "backdrop", { clamp: true });
    const blendMode = blendModes.find((mode) => mode === style.mixBlendMode);
    const empty = !isControl && !img && !isDetails && !isHr && children.length === 0;
    const placeholder = imgFailed || (bgFailed && empty);

    const isInlineBoxElement =
      !code && inline.has(tagName) && tagName !== "BR" && hasBoxLook(element, lengthCtx, current);

    const isPureInlineDisplay =
      isInlineBoxElement &&
      (style.display === "" || style.display.trim().toLowerCase() === "inline");

    const authoredBg =
      rawBgColor !== "" || style.backgroundColor !== "" || style.backgroundImage !== "";

    const authoredBorder =
      style.border !== "" ||
      style.borderWidth !== "" ||
      style.borderStyle !== "" ||
      style.borderTopStyle !== "" ||
      style.borderRightStyle !== "" ||
      style.borderBottomStyle !== "" ||
      style.borderLeftStyle !== "";

    const authoredRadius =
      style.borderRadius !== "" ||
      style.borderTopLeftRadius !== "" ||
      style.borderTopRightRadius !== "" ||
      style.borderBottomRightRadius !== "" ||
      style.borderBottomLeftRadius !== "";

    const defaultFieldsetBorder: Layer["border"] =
      isFieldset && !authoredBorder ? { width: 1, color: "#c0c0c0", style: "solid" } : undefined;

    const defaultHrFill = isHr && !authoredBg && !authoredBorder ? "#9ca3af" : undefined;

    const paint = clippedPaint
      ? solid
      : (backgroundPaint ?? solid ?? (placeholder ? placeholderFill : undefined) ?? defaultHrFill);

    const importedOutline = importOutline(style, current);
    const importedOther = importOtherStyles(style, element.getAttribute("style"), lengthCtx);

    const outline: Layer["border"] =
      borderForBox ?? (placeholder ? placeholderBorder : undefined) ?? defaultFieldsetBorder;

    const hint = element.getAttribute("data-draftroom-kind");

    // In copied code only a text layer names a font on the element that holds the text.
    const labelled = (hint === "Text" && tagName === "P") || (code && style.fontFamily !== "");

    const flatten =
      !isControl &&
      !img &&
      !isFieldset &&
      !isDetails &&
      !isSummary &&
      !isHr &&
      !automatic &&
      children.length > 0 &&
      children.every(
        (child) =>
          child instanceof HTMLElement &&
          inline.has(child.tagName) &&
          child.querySelector(referenceSelector) === null &&
          !child.hasAttribute("hidden") &&
          child.style.display !== "none" &&
          !child.hasAttribute("data-paper-locked") &&
          !child.hasAttribute("data-draftroom-locked") &&
          (labelled || !hasBoxLook(child, lengthCtx, current)),
      );

    const plain =
      flatten &&
      !isButton &&
      !isInlineBoxElement &&
      paint === undefined &&
      (outline === undefined || labelled) &&
      !hasPadding(style, lengthCtx);

    const rawContentSlot =
      options?.allowContentSlots === true
        ? element.getAttribute("data-content-slot")?.trim()
        : undefined;

    if (
      rawContentSlot !== undefined &&
      rawContentSlot !== "" &&
      !Schema.is(ContentSlotName)(rawContentSlot)
    )
      return new HtmlImportError({ reason: "Invalid content slot name: " + rawContentSlot });

    const declaredContentSlot =
      rawContentSlot !== undefined && rawContentSlot !== "" ? rawContentSlot : undefined;

    const kind =
      declaredContentSlot !== undefined
        ? "Frame"
        : isHr
          ? "Rectangle"
          : isControl || isFieldset || isDetails || isSummary || isButton || isInlineBoxElement
            ? "Frame"
            : img
              ? style.borderRadius === "50%"
                ? "Ellipse"
                : "Rectangle"
              : plain
                ? "Text"
                : empty && !automatic
                  ? emptyKind(element, hint, paint !== undefined, code)
                  : "Frame";

    const frame = kind === "Frame";
    let layout = layoutOf(content, children, code, lengthCtx);

    if (isFieldset && !automatic) {
      layout = {
        ...layout,
        gap: layout.gap === 0 && content.style.rowGap === "" ? 6 : layout.gap,
        ...(!hasPadding(style, lengthCtx) && {
          padding: 10,
          paddingSides: { right: 12, bottom: 12, left: 12 },
        }),
      };
    } else if (isDetails && !automatic) {
      layout = { ...layout, gap: layout.gap === 0 && options?.page !== true ? 4 : layout.gap };
    } else if (isSummary && !automatic) {
      layout = {
        direction: "row",
        align: "start",
        justify: "start",
        // The arrow of Chromium ends about half an em before the words.
        gap: Math.round(type.fontSize * 0.55),
        ...parsePaddingSides(style, lengthCtx),
      };
    } else if (isButton && !automatic && flatten) {
      layout = {
        direction: "row",
        align: "center",
        justify: textJustifyOf(type.typography.align),
        gap: 0,
        ...parsePaddingSides(style, lengthCtx),
      };
    } else if (isInlineBoxElement && !automatic && flatten) {
      layout = {
        direction: "row",
        align: height !== undefined && !isPureInlineDisplay ? "start" : "center",
        justify: textJustifyOf(type.typography.align),
        gap: 0,
        ...parsePaddingSides(style, lengthCtx),
      };
    }

    // A control has no text of its own, so only the browser knows how large it is.
    const controlSize = isControl
      ? (prepared?.sizes.get(element) ?? { width: 160, height: Math.ceil(type.fontSize * 1.5) })
      : undefined;

    const intrinsic =
      plain ||
      isSummary ||
      isDetails ||
      isInlineBoxElement ||
      (isButton && !empty) ||
      (frame && !empty && !isControl && layout.direction !== "free");

    // CSS ignores a percentage of a parent that fits its content. A frame that was there before gets
    // a size of its own instead.
    const percentOf = (side: "width" | "height") => {
      const outer = side === "width" ? parent?.widthSizing : parent?.heightSizing;
      const unsized = parent === undefined || (parent !== options?.parent && outer?.mode === "hug");

      return unsized ? undefined : percentage(inlineStyleValue(element, side));
    };

    const widthPct = percentOf("width");
    const heightPct = percentOf("height");

    const parentBox = parentBoxForCalc;

    const fallbackW =
      widthPct !== undefined && parentBox !== undefined
        ? Math.max(1, Math.round((widthPct / 100) * parentBox.width))
        : undefined;

    const fallbackH =
      heightPct !== undefined && parentBox !== undefined
        ? Math.max(1, Math.round((heightPct / 100) * parentBox.height))
        : undefined;

    // On `display: inline` (not `inline-block`), CSS ignores authored width and height.
    const givenW = isPureInlineDisplay ? undefined : (fallbackW ?? width);
    const givenH = isPureInlineDisplay ? undefined : (fallbackH ?? height);
    let w: number;
    let h: number;

    if (imgFill !== undefined) {
      const { width: imageW, height: imageH } = imgFill;

      const fitW =
        givenH === undefined ? imageW : Math.max(1, Math.round((givenH * imageW) / imageH));

      const fitH =
        givenW === undefined ? imageH : Math.max(1, Math.round((givenW * imageH) / imageW));

      w = givenW ?? fitW;
      h = givenH ?? fitH;
    } else if (isHr) {
      w = givenW ?? (parentBox !== undefined ? Math.max(1, parentBox.width) : 200);
      h = givenH ?? 1;
    } else if (controlSize !== undefined) {
      w = givenW ?? controlSize.width;
      h = givenH ?? controlSize.height;
    } else if (placeholder) {
      w = givenW ?? 160;
      h = givenH ?? 120;
    } else {
      // An empty box takes no room on a page, but a box alone would be gone.
      const usual =
        frame && empty && !code && paint === undefined && parent !== undefined ? 1 : 100;

      w = givenW ?? (plain ? 160 : usual);
      h = givenH ?? (plain ? Math.ceil(type.fontSize * 1.2) : usual);
    }

    const controlAppearance =
      control !== undefined
        ? appearanceOf(control, w, h, { align: type.typography.align, bare })
        : undefined;

    if (controlAppearance !== undefined)
      layout = hasPadding(style, lengthCtx)
        ? { ...controlAppearance.layout, ...parsePaddingSides(style, lengthCtx) }
        : controlAppearance.layout;

    // The canvas positions a free layer by its own coordinates. A layer in a flow cannot be moved.
    const parentInner =
      parent !== undefined && (parent.layout === undefined || positioned)
        ? parentContentBox(parent, false)
        : undefined;

    const free = parentInner !== undefined;
    const leftPct = free ? signedPercentage(inlineStyleValue(element, "left")) : undefined;
    const rightPct = free ? signedPercentage(inlineStyleValue(element, "right")) : undefined;
    const topPct = free ? signedPercentage(inlineStyleValue(element, "top")) : undefined;
    const bottomPct = free ? signedPercentage(inlineStyleValue(element, "bottom")) : undefined;

    const horizontalShares = percentShares(leftPct, rightPct, parentInner?.width);
    const verticalShares = percentShares(topPct, bottomPct, parentInner?.height);

    const aspectRatio = parseAspectRatioValue(importedOther.otherStyles?.["aspect-ratio"]);

    const sized = {
      parent: parent?.layout,
      intrinsic,
      inBlock,
      hasRatio: aspectRatio !== undefined,
      parentAlign,
      lengthCtx,
    };

    const widthResult = sizing(element, "width", { ...sized, percent: widthPct });
    const heightResult = sizing(element, "height", { ...sized, percent: heightPct });

    let widthSizing =
      horizontalShares === undefined ? widthResult.sizing : fixedSizing(widthResult.sizing);

    let heightSizing =
      verticalShares === undefined ? heightResult.sizing : fixedSizing(heightResult.sizing);

    if (isPureInlineDisplay) {
      if (widthSizing.mode !== "fill" && widthSizing.mode !== "relative")
        widthSizing = { ...widthSizing, mode: "hug" };

      if (heightSizing.mode !== "fill" && heightSizing.mode !== "relative")
        heightSizing = { ...heightSizing, mode: "hug" };
    }

    if (
      prepared?.fills.has(element) === true &&
      parent !== undefined &&
      givenW === undefined &&
      widthPct === undefined &&
      widthSizing.mode !== "relative"
    )
      widthSizing = { ...widthSizing, mode: "fill" };

    if (isHr && givenW === undefined && parent !== undefined && widthSizing.mode === "fixed") {
      widthSizing = { ...widthSizing, mode: "fill" };
    }

    if (controlSize !== undefined) {
      if (givenW === undefined && widthSizing.mode !== "fill" && widthSizing.mode !== "relative") {
        widthSizing = { ...widthSizing, mode: "fixed" };
      }

      if (
        givenH === undefined &&
        heightSizing.mode !== "fill" &&
        heightSizing.mode !== "relative"
      ) {
        heightSizing = { ...heightSizing, mode: "fixed" };
      } else if (
        givenH === undefined &&
        heightSizing.mode === "fill" &&
        heightSizing.min === null
      ) {
        heightSizing = { ...heightSizing, min: controlSize.height };
      }
    }

    if (aspectRatio !== undefined) {
      // A side that only flex sizing gives still starts from the ratio when the other side is set.
      const flexed = (main: "row" | "column", { mode }: Sizing, given: number | undefined) =>
        given === undefined &&
        parent?.layout?.direction === main &&
        mode !== "relative" &&
        importedOther.otherStyles?.["flex-basis"] !== undefined;

      const flexW = !widthResult.usedStandardFlexFill && flexed("row", widthSizing, givenW);
      const flexH = !heightResult.usedStandardFlexFill && flexed("column", heightSizing, givenH);

      const hasOwnW =
        !flexW &&
        (givenW !== undefined ||
          widthSizing.mode === "fill" ||
          widthSizing.mode === "relative" ||
          horizontalShares !== undefined);

      const hasOwnH =
        !flexH &&
        (givenH !== undefined ||
          heightSizing.mode === "fill" ||
          heightSizing.mode === "relative" ||
          verticalShares !== undefined);

      if ((hasOwnW || flexW) && !hasOwnH && !(flexH && !hasOwnW)) {
        heightSizing = { mode: "hug", min: heightSizing.min, max: heightSizing.max };
        h = Math.max(1, Math.round((w / aspectRatio) * 100) / 100);
      } else if ((hasOwnH || flexH) && !hasOwnW) {
        widthSizing = { mode: "hug", min: widthSizing.min, max: widthSizing.max };
        w = Math.max(1, Math.round(h * aspectRatio * 100) / 100);
      }
    }

    const scaleX =
      horizontalShares && parentInner
        ? stretchSpan(horizontalShares, parentInner.width, widthSizing)
        : undefined;

    const scaleY =
      verticalShares && parentInner
        ? stretchSpan(verticalShares, parentInner.height, heightSizing)
        : undefined;

    if (scaleX !== undefined) w = scaleX.length;

    if (scaleY !== undefined) h = scaleY.length;

    const { x: baseX, y: baseY } = origin(style, center, parent, w, h, lengthCtx);
    const x = scaleX?.origin ?? baseX;
    const y = scaleY?.origin ?? baseY;
    const combinedTransform = settleCssLengths(combinedTransformCss(element), lengthCtx);
    const splitTransform = splitTransformCss(combinedTransform);
    const parsedTransform = splitTransform?.orthogonal;
    const rawTranslate = inlineStyleValue(element, "translate");

    const invalidTranslate =
      rawTranslate !== "" &&
      rawTranslate.toLowerCase() !== "none" &&
      importedOther.otherStyles?.["translate"] === undefined;

    const shift =
      parsedTransform === undefined
        ? { x: 0, y: 0 }
        : transformOriginShift(style.transformOrigin, { width: w, height: h }, parsedTransform);

    if (
      shift === undefined ||
      invalidTranslate ||
      (!free && parent !== undefined && (shift.x !== 0 || shift.y !== 0))
    )
      skipped = true;

    let mergedOther: Record<string, string> | undefined =
      importedOther.otherStyles === undefined ? undefined : { ...importedOther.otherStyles };

    if (splitTransform?.translate !== undefined) {
      mergedOther = { ...mergedOther, transform: splitTransform.translate };
    }

    if (splitTransform?.before !== undefined) {
      const own = mergedOther?.["translate"] ?? "none";
      const translate = addTranslateCss(own, splitTransform.before);

      if (translate === undefined) skipped = true;
      else mergedOther = { ...mergedOther, translate };
    }

    if (parent?.layout?.direction === "grid" && !positioned && widthSizing.mode !== "fill") {
      const ownJustify = inlineStyleValue(element, "justify-self").trim().toLowerCase();
      const inheritedJustify = normalizeJustifyItems(parentAlign?.justifyItems ?? "");

      if (
        (ownJustify === "" || ownJustify === "auto") &&
        !isStretchAlign(inheritedJustify) &&
        validJustifySelfValues.has(inheritedJustify)
      ) {
        mergedOther = { ...mergedOther, "justify-self": inheritedJustify };
      }
    }

    if (mergedOther !== undefined) {
      if (
        widthResult.usedStandardFlexFill ||
        heightResult.usedStandardFlexFill ||
        (mergedOther["flex-grow"] === "0" &&
          mergedOther["flex-shrink"] === "0" &&
          mergedOther["flex-basis"] === "auto")
      ) {
        delete mergedOther["flex-grow"];
        delete mergedOther["flex-shrink"];
        delete mergedOther["flex-basis"];
      }

      if (widthResult.usedAlignSelfStretch || heightResult.usedAlignSelfStretch) {
        delete mergedOther["align-self"];
      }

      if (widthResult.usedJustifySelfStretch) {
        delete mergedOther["justify-self"];
      }

      if (inBlock) {
        const still = ["", "static", "initial"].includes(style.position);

        for (const name of flexItemStyles) delete mergedOther[name];

        if (still) delete mergedOther["z-index"];
      }

      // On `display: inline` (not `inline-block`), CSS ignores vertical margins.
      if (isPureInlineDisplay) {
        delete mergedOther["margin-top"];
        delete mergedOther["margin-bottom"];
        delete mergedOther["margin-block-start"];
        delete mergedOther["margin-block-end"];
      }

      // Default UA indentation on `<dd>` when unauthored.
      if (
        tagName === "DD" &&
        !code &&
        mergedOther["margin-left"] === undefined &&
        mergedOther["margin-inline-start"] === undefined
      ) {
        mergedOther["margin-left"] = "40px";
      }

      // Copied code holds back the `z-index` of children, which every layer on the canvas does.
      if (code && children.some((child) => child.style.zIndex !== ""))
        delete mergedOther["isolation"];

      if (Object.keys(mergedOther).length === 0) mergedOther = undefined;
    }

    if (
      tagName === "DD" &&
      !code &&
      mergedOther === undefined &&
      style.marginLeft === "" &&
      style.marginInlineStart === ""
    ) {
      mergedOther = { "margin-left": "40px" };
    }

    const rawOtherStyles =
      mergedOther !== undefined && Schema.is(OtherStyles)(mergedOther) ? mergedOther : undefined;

    const otherStyles = code
      ? withoutCanvasStyles(rawOtherStyles, {
          pinnedInFlow: positioned && axis(parent) !== undefined,
          fillX: widthSizing.mode === "fill",
          fillY: heightSizing.mode === "fill",
        })
      : rawOtherStyles;

    const base = newLayer(
      fresh(),
      kind,
      {
        x: x + (free ? (shift?.x ?? 0) : 0),
        y: y + (free ? (shift?.y ?? 0) : 0),
        width: w,
        height: h,
      },
      parent?.id ?? null,
    );

    const cornerStrings = [
      style.borderTopLeftRadius || "0",
      style.borderTopRightRadius || "0",
      style.borderBottomRightRadius || "0",
      style.borderBottomLeftRadius || "0",
    ];

    // A layer has round corners only, so a percentage counts for the shorter side.
    const shorter =
      width === undefined || height === undefined ? undefined : Math.min(width, height);

    const resolvedCorners = cornerStrings.map((raw) => {
      const share = percentage(raw);

      // From half of the side on, the whole end is round at any size.
      if (share !== undefined && (shorter !== undefined || share >= 50))
        return inPixels(shorter === undefined ? fullyRound : (shorter * Math.min(share, 50)) / 100);
      const size = resolveCssPixels(raw, lengthCtx);

      return size === undefined ? raw : inPixels(size);
    });

    const radius =
      kind === "Ellipse" && style.borderRadius === "50%"
        ? 0
        : (parseRadius(cornerStrings) ?? parseRadius(resolvedCorners));

    const supportedRadius =
      radius !== undefined &&
      (Predicate.isNumber(radius) || kind === "Frame" || kind === "Rectangle");

    const defaultRadius =
      !authoredRadius && controlAppearance?.radius !== undefined ? controlAppearance.radius : 0;

    const effectivePaint = paint ?? (!authoredBg ? controlAppearance?.fill : undefined);

    const effectiveOutline = outline ?? (!authoredBorder ? controlAppearance?.border : undefined);

    let common: Layer = {
      ...base,
      name: imgName ?? labelName ?? (img ? "Image" : base.name),
      hidden,
      locked,
      opacity: style.opacity !== "" ? Number(style.opacity) : 1,
      radius: supportedRadius && authoredRadius ? radius : defaultRadius,
      rotation: parsedTransform?.rotation ?? 0,
      widthSizing,
      heightSizing,
    };

    if (parsedTransform?.flipX === true) common = { ...common, flipX: true };

    if (parsedTransform?.flipY === true) common = { ...common, flipY: true };

    if (
      backgroundPaint === undefined &&
      background !== undefined &&
      solid !== undefined &&
      background.opacity < 1
    )
      common = { ...common, fillOpacity: background.opacity };

    if (parent?.layout?.direction === "grid") {
      const column = gridPlacement(style.gridColumnStart, style.gridColumnEnd);
      const row = gridPlacement(style.gridRowStart, style.gridRowEnd);

      if (!Schema.is(GridPlacement)(column) || !Schema.is(GridPlacement)(row)) skipped = true;
      else if (column !== "auto" || row !== "auto")
        common = { ...common, gridCell: { column, row } };
    }

    if (activeStack) common = { ...common, ...activeStack };

    if (image !== undefined) common = { ...common, fillOpacity: image.opacity };

    if (shader !== undefined) common = { ...common, fillOpacity: shader.opacity };

    const filters = [...(layerFilters?.filters ?? []), ...(backdropFilters?.filters ?? [])];

    if (filters.length > 0) common = { ...common, filters };

    if (blendMode !== undefined && blendMode !== "normal") common = { ...common, blendMode };

    common = { ...common, ...Struct.pick(shadows, ["shadows", "shadowType"]) };

    if (effectiveOutline !== undefined) common = { ...common, border: effectiveOutline };

    if (importedOutline.outline !== undefined)
      common = { ...common, outline: importedOutline.outline };

    if (otherStyles !== undefined) common = { ...common, otherStyles };

    if (importedOutline.skipped || importedOther.skipped) skipped = true;

    if (positioned || horizontalShares !== undefined || verticalShares !== undefined)
      common = { ...common, pins: sharedPins(horizontalShares, verticalShares) };

    // The first layer goes to the middle of the view, so nothing is left to shift it from.
    if (parent === undefined)
      common = {
        ...common,
        ...omitOtherStyles(common, placingProperties),
      };
    else if (free) {
      if (followsOwnSize(common) || (!hasStatedSize(parent) && followsParent(common, style)))
        unplaced.set(common.id, {
          layer: common,
          parent,
          corner: (box) => origin(style, center, box, w, h, lengthCtx),
        });
      common = placeFree(common, parent);
    }

    if (
      layerFilters === undefined ||
      layerFilters.unsupported ||
      backdropFilters === undefined ||
      backdropFilters.unsupported ||
      (blendMode === undefined && !["", "initial"].includes(style.mixBlendMode)) ||
      shadows.skipped ||
      !supportedRadius ||
      (backgroundPaint === undefined &&
        !bgFailed &&
        !["", "none", "initial"].includes(style.backgroundImage)) ||
      (backgroundPaint !== undefined &&
        !img &&
        remoteBgFill === undefined &&
        ((solid !== undefined && (cssStack === undefined || colorBelow === undefined)) ||
          clippedPaint !== plain)) ||
      imported.skipped ||
      hasInvalidPadding(style, lengthCtx) ||
      (combinedTransform !== "" && parsedTransform === undefined) ||
      style.flexWrap === "wrap-reverse" ||
      (gridDisplay(layoutStyle) &&
        (layout.direction !== "grid" ||
          (layoutStyle.gridTemplateAreas !== "" && layoutStyle.gridTemplateAreas !== "none") ||
          (!["", "normal"].includes(layoutStyle.rowGap) &&
            resolveCssPixels(layoutStyle.rowGap, lengthCtx) === undefined) ||
          (!["", "normal"].includes(layoutStyle.columnGap) &&
            resolveCssPixels(layoutStyle.columnGap, lengthCtx) === undefined)))
    )
      skipped = true;

    const declared = new Map([
      ...(content === element ? [] : declaredVariables(content)),
      ...declaredVariables(element),
    ]);

    const link = (layer: Layer) => linkVariables(layer, declared, file);
    const copy = flatten && children.length === 1 ? children[0]?.style : undefined;
    const textType = copy === undefined ? type : importedType(copy, type);

    if (plain) {
      const preserve =
        style.whiteSpace.startsWith("pre") ||
        copy?.whiteSpace.startsWith("pre") === true ||
        tagName === "PRE" ||
        // Text on one line only shows its spaces as one, and copied code still has all of them.
        (code && textType.typography.overflow === "ellipsis");

      const decoration = wrapper?.getAttribute("data-draftroom-decoration");

      const baseType = Schema.is(Typography.fields.decoration)(decoration)
        ? { ...textType, typography: { ...textType.typography, decoration } }
        : textType;

      // Files saved before 2026-12-27 wrote 1.25 and a marker. Paper writes the same CSS as Draftroom.
      const automaticLines =
        style.lineHeight === automaticLineHeightCss ||
        (element.dataset["draftroomLineHeight"] === "auto" && Number(style.lineHeight) === 1.25);

      const lineType = automaticLines
        ? { ...baseType, typography: { ...baseType.typography, lineHeight: "auto" } }
        : baseType;

      const rich = inlineText(element, preserve, baseType);

      const richType =
        rich.underline === undefined
          ? lineType
          : { ...lineType, typography: { ...lineType.typography, underline: rich.underline } };

      if (rich.skipped) skipped = true;

      const label = {
        ...common,
        ...textProperties(richType),
        ...importTextLayout(style, copy, code),
        ...rich.content,
        ...(textTokenId !== undefined && !clippedPaint && { fillToken: textTokenId }),
      };

      layers.push(
        link(
          clippedPaint
            ? {
                ...label,
                fill: backgroundPaint,
                fillEnabled: true,
                fillOpacity: activeStack?.fillOpacity ?? image?.opacity ?? shader?.opacity ?? 1,
              }
            : label,
        ),
      );

      return undefined;
    }

    if (!frame) {
      layers.push(
        link({
          ...common,
          fill: paint ?? base.fill,
          fillEnabled: paint !== undefined,
          ...(bgTokenId !== undefined && backgroundPaint === undefined && { fillToken: bgTokenId }),
        }),
      );

      return undefined;
    }

    const node = link({
      ...common,
      layout,
      fillEnabled: effectivePaint !== undefined,
      fill: effectivePaint ?? base.fill,
      ...(declaredContentSlot !== undefined && { contentSlot: declaredContentSlot }),
      ...(bgTokenId !== undefined && backgroundPaint === undefined && { fillToken: bgTokenId }),
      overflow:
        layoutStyle.overflow === "hidden" || layoutStyle.overflow === "clip"
          ? "hidden"
          : ["scroll", "auto"].includes(layoutStyle.overflow)
            ? "scroll"
            : layoutStyle.overflow === "visible"
              ? "visible"
              : (controlAppearance?.overflow ?? "visible"),
    });

    layers.push(node);

    if (control !== undefined) {
      layers.push(
        ...buildFormControlChildren(node, control, textProperties(textType), fresh, {
          hint: prepared?.hints.get(element),
          arrow: prepared?.arrows.has(element) === true,
          bare,
        }),
      );
    } else if (isDetails) {
      const isOpen = element.hasAttribute("open");
      const summaryIndex = children.findIndex((child) => child.tagName === "SUMMARY");
      const summaryEl = summaryIndex >= 0 ? children[summaryIndex] : undefined;

      const summaryNode =
        summaryEl ??
        (() => {
          const fallback = document.createElement("summary");
          fallback.textContent = "Details";

          return fallback;
        })();

      const summaryAt = layers.length;
      const summaryErr = yield visit(summaryNode, node, type);

      if (summaryErr !== undefined) return summaryErr;
      const summaryLayer = layers[summaryAt];

      if (summaryLayer !== undefined && summaryLayer.kind === "Frame") {
        const triangle = buildDetailsTriangle(summaryLayer.id, isOpen, type.fill, fresh);
        const line = lineHeightOf(importedType(summaryNode.style, type));
        const down = Math.round((line - triangle.height) / 2);

        // It stands on the first line, also where the words need more of them.
        layers.splice(summaryAt + 1, 0, {
          ...triangle,
          ...(summaryLayer.layout?.align === "start" &&
            down > 0 && { otherStyles: { "margin-top": String(down) + "px" } }),
        });
      }

      const bodyType: ImportedType = {
        ...type,
        typography: { ...type.typography, overflow: "visible", lines: 2 },
      };

      for (const [index, child] of children.entries()) {
        if (index === summaryIndex) continue;
        const at = layers.length;
        const error = yield visit(child, node, bodyType);

        if (error !== undefined) return error;
        const added = layers[at];

        if (!isOpen && added !== undefined && !added.hidden) {
          layers[at] = { ...added, hidden: true };
        }
      }
    } else if (isSummary) {
      const label = document.createElement("span");
      label.append(...element.childNodes);

      if (label.textContent.trim() !== "" || label.children.length > 0) {
        prepared?.fills.add(label);
        const error = yield visit(label, node, textType);

        if (error !== undefined) return error;
      }
    } else if (flatten) {
      const label = document.createElement("span");

      if (tagName === "PRE" || style.whiteSpace.startsWith("pre"))
        label.style.whiteSpace = style.whiteSpace || "pre";

      if (tagName === "A" && element.hasAttribute("href")) {
        const linkWrap = document.createElement("a");
        linkWrap.setAttribute("href", element.getAttribute("href") ?? "");

        if (style.textDecorationLine !== "")
          linkWrap.style.textDecorationLine = style.textDecorationLine;
        else if (style.textDecoration !== "") linkWrap.style.textDecoration = style.textDecoration;

        linkWrap.append(...element.childNodes);
        label.append(linkWrap);
      } else {
        label.append(...element.childNodes);
      }

      if (label.textContent !== "") return yield visit(label, node, textType);
    } else {
      // A frame's clipping does not truncate each descendant's text.
      const childType: ImportedType = {
        ...type,
        typography: { ...type.typography, overflow: "visible", lines: 2 },
      };

      const shrinkable = new Set<LayerId>();
      const blocks = new Set<LayerId>();
      stacks.set(node.id, shrinkable);

      if (!automatic && !code)
        blockParents.set(node.id, {
          contained: !inBlock || positioned || !["", "visible"].includes(layoutStyle.overflow),
          outgrown: prepared?.outgrown.has(element) === true,
          blocks,
        });

      const childAlignCtx: ParentAlignContext | undefined = automatic
        ? {
            alignItems: inlineStyleValue(content, "align-items") || (code ? "start" : ""),
            justifyItems: gridDisplay(layoutStyle)
              ? inlineStyleValue(content, "justify-items")
              : "",
          }
        : undefined;

      for (const child of children) {
        const at = layers.length;
        const error = yield visit(child, node, childType, childAlignCtx);

        if (error !== undefined) return error;
        const added = layers[at];

        if (isFieldset && child.tagName === "LEGEND" && added !== undefined) {
          const padTop = node.layout?.padding ?? 10;
          const legendFont = added.fontSize;
          const pullUp = -Math.round(padTop + Math.ceil(legendFont * 0.65));

          const legendBg =
            added.fillEnabled === true && Predicate.isString(added.fill)
              ? added.fill
              : node.fillEnabled === true && Predicate.isString(node.fill)
                ? node.fill
                : "#ffffff";

          const existingMarginTop = added.otherStyles?.["margin-top"];

          const nextOther = {
            ...added.otherStyles,
            ...(existingMarginTop === undefined && { "margin-top": String(pullUp) + "px" }),
          };

          const hasOther = Object.keys(nextOther).length > 0 && Schema.is(OtherStyles)(nextOther);

          if (added.kind === "Text") {
            // Wrap plain legend text in a tight opaque frame so it masks the fieldset border.
            const legendFrameId = fresh();

            const legendFrame: Layer = {
              ...newLayer(
                legendFrameId,
                "Frame",
                { x: 0, y: 0, width: added.width + 4, height: added.height },
                node.id,
              ),
              name: added.name === "Text" ? "Legend" : added.name,
              fill: legendBg,
              fillEnabled: true,
              layout: {
                direction: "row",
                align: "center",
                justify: "start",
                gap: 0,
                padding: 0,
                paddingSides: { right: 2, bottom: 0, left: 2 },
              },
              overflow: "visible",
              widthSizing: { mode: "hug", min: null, max: null },
              heightSizing: { mode: "hug", min: null, max: null },
              ...(hasOther && { otherStyles: nextOther }),
            };

            layers[at] = legendFrame;
            layers.splice(at + 1, 0, {
              ...Struct.omit(added, ["otherStyles"]),
              parent: legendFrameId,
              x: 0,
              y: 0,
            });
          } else {
            layers[at] = {
              ...added,
              fill: legendBg,
              fillEnabled: true,
              ...(hasOther && { otherStyles: nextOther }),
            };
          }

          continue;
        }

        if (added !== undefined && child.style.flexShrink !== "0") shrinkable.add(added.id);

        if (added !== undefined && isBlockLevel(child)) blocks.add(added.id);
      }
    }

    return undefined;
  }

  const error = runVisit(visit(root, options?.parent));

  if (error !== undefined) return error;

  const merged = mergeBlockMargins(layers, blockParents);

  return { layers: shrinkPercents(merged, stacks), skipped, failedImages, notes, unplaced };
}

const canvasStyles: ReadonlyMap<string, string> = new Map([
  ["-webkit-font-smoothing", "antialiased"],
  ["-moz-osx-font-smoothing", "grayscale"],
  ["word-break", "keep-all"],
  ["tab-size", "8"],
]);

/** Copied code repeats what the canvas does by itself, and line breaking has its own fields. */
function withoutCanvasStyles(
  styles: OtherStyles | undefined,
  context: {
    readonly pinnedInFlow: boolean;
    readonly fillX: boolean;
    readonly fillY: boolean;
  },
): OtherStyles | undefined {
  if (styles === undefined) return undefined;

  const isDefaultFlexNone =
    styles["flex-grow"] === "0" && styles["flex-shrink"] === "0" && styles["flex-basis"] === "auto";

  const isDefaultFlexShrinkOnly =
    styles["flex-shrink"] === "0" &&
    styles["flex-grow"] === undefined &&
    styles["flex-basis"] === undefined;

  const kept = Object.entries(styles).filter(([property, value]) => {
    if (canvasStyles.get(property) === value || property === "text-wrap") return false;

    if (
      isDefaultFlexNone &&
      (property === "flex-grow" || property === "flex-shrink" || property === "flex-basis")
    )
      return false;

    if (isDefaultFlexShrinkOnly && property === "flex-shrink") return false;

    if (context.pinnedInFlow && property === "z-index" && value === "1") return false;

    if (context.fillX && property === "min-width" && (value === "0" || value === "0px"))
      return false;

    if (context.fillY && property === "min-height" && (value === "0" || value === "0px"))
      return false;

    return true;
  });

  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

/** Whether the element around this text keeps its spaces. */
function isPreserved(text: Text): boolean {
  return text.data !== "" && text.parentElement?.style.whiteSpace.startsWith("pre") === true;
}

const placementStyles = new Set(["position", "left", "top", "right", "bottom", "width", "height"]);

/**
 * A drawing in copied code carries the placement and effects of its layer. Move those to a plain
 * box, so the importer reads them as it reads any other layer. The copy stays in the template's own
 * document. In the page's document, a pasted picture would load and its handlers would run.
 */
function splitDrawing(element: SVGSVGElement) {
  const drawing = element.ownerDocument.importNode(element, true);
  const box = document.createElement("div");
  box.setAttribute("data-draftroom-kind", "Rectangle");
  box.style.cssText = element.getAttribute("style") ?? "";

  for (const name of [
    "hidden",
    "data-paper-locked",
    "data-draftroom-locked",
    ignoredAttribute,
    variablesAttribute,
  ]) {
    const value = element.getAttribute(name);

    if (value !== null) box.setAttribute(name, value);
  }

  const drawn = drawing.style;

  for (const property of Array.from(drawn))
    if (!isDrawingStyle(property) || placementStyles.has(property)) drawn.removeProperty(property);

  for (const side of ["width", "height"] as const) {
    const size = pixels(box.style[side]);

    if (size !== undefined) drawing.setAttribute(side, String(size));
  }

  const panel = drawing.querySelector(":scope > foreignObject");
  const surface = panel?.firstElementChild;

  if (panel && surface instanceof HTMLElement) {
    for (const property of Array.from(surface.style))
      if (property.startsWith("background-"))
        box.style.setProperty(property, surface.style.getPropertyValue(property));
    panel.remove();
  }

  return { drawing, box };
}

/** Collapse a drawing of one path into a path layer that keeps the drawing as its box. */
function singlePath(imported: readonly [Layer, ...Layer[]]): Partial<Layer> | undefined {
  const [root, layer, ...rest] = imported;

  if (layer?.path === undefined || rest.length > 0 || layer.rotation !== 0) return undefined;
  const { x, y, path } = layer;

  const move = <Node extends Point>(node: Node) => ({ ...node, x: node.x + x, y: node.y + y });

  return {
    ...Struct.pick(layer, ["fill", "fillEnabled", "fillOpacity", "border", "name"]),
    kind: layer.kind,
    path: {
      ...path,
      width: root.width,
      height: root.height,
      nodes: path.nodes.map(move),
      ...(path.subpaths && {
        subpaths: path.subpaths.map((part) => Struct.assign(part, { nodes: part.nodes.map(move) })),
      }),
    },
  };
}

/**
 * Exported text keeps its line breaking on the inner span and its position on the paragraph. Copied
 * code usually has a single element for both.
 */
function importTextLayout(
  style: CSSStyleDeclaration,
  copy: CSSStyleDeclaration | undefined,
  code: boolean,
): TextLayout {
  const align = style.alignContent.replace(/^safe /, "");
  const lines = [...(copy === undefined ? [] : [copy]), ...(code ? [style] : [])];
  const wrap = lines.map((item) => item.textWrap).find((value) => value !== "");
  let layout: TextLayout = {};

  if (lines.some((item) => item.whiteSpace === "pre")) layout = { textWrap: "none" };
  else if (wrap === "pretty" || wrap === "balance") layout = { textWrap: wrap };

  if (lines.some((item) => item.wordBreak === "keep-all")) layout = { ...layout, keepWords: true };

  if (align === "center") return { ...layout, verticalAlign: "middle" };

  return align === "end" ? { ...layout, verticalAlign: "bottom" } : layout;
}

type InlineStyle = Omit<TextRun, "start" | "end">;

function inlineText(element: HTMLElement, preserve: boolean, base: ImportedType) {
  let raw = "";
  let skipped = false;
  const runs: TextRun[] = [];
  const underlines: TextUnderline[] = [];

  function append(value: string, style: InlineStyle) {
    let added = value;

    // Spaces that meet are drawn as one, and none are drawn beside a line break.
    if (!preserve) {
      if (/^$|[ \n]$/.test(raw)) added = added.replace(/^ +/, "");

      if (added.startsWith("\n")) raw = raw.replace(/ +$/, "");
    }

    const start = raw.length;
    raw += added;

    if (raw.length > start && Object.keys(style).length > 0)
      runs.push({ ...style, start, end: raw.length });
  }

  function walk(parent: HTMLElement, inherited: InlineStyle, type: ImportedType) {
    const { tagName, style } = parent;
    const nested = importedType(style, type);
    let range = inherited;

    if (tagName === "A") {
      const href = parent.getAttribute("href");

      if (Schema.is(SafeUrl)(href)) range = { ...range, href };
      else if (href !== null) skipped = true;
    }

    if (parent !== element) {
      const bold = parent.dataset.draftroomBold;

      if (
        bold === "true" ||
        bold === "false" ||
        style.fontWeight === "bold" ||
        (style.fontWeight === "" && (tagName === "B" || tagName === "STRONG"))
      ) {
        const { weight: _weight, ...rest } = range;
        range = { ...rest, bold: bold !== "false" };

        if (parent.hasAttribute("data-draftroom-explicit-weight") && style.fontWeight !== "")
          range = { ...range, weight: nested.typography.weight };
      } else if (style.fontWeight !== "") {
        const { bold: _bold, ...rest } = range;
        range = { ...rest, weight: nested.typography.weight };
      }

      if (style.fontStyle !== "") range = { ...range, italic: nested.typography.italic === true };
      else if (tagName === "EM" || tagName === "I") range = { ...range, italic: true };

      if (style.color !== "" && style.color !== "inherit") {
        const paint = importColor(style.color);

        if (paint) {
          const { colorOpacity: _colorOpacity, ...rest } = range;
          range = { ...rest, color: paint.color };

          if (paint.opacity < 1) range = { ...range, colorOpacity: paint.opacity };
        }
      }

      if (!parent.hasAttribute("data-draftroom-inherited-decoration")) {
        if (style.textDecorationLine !== "" || style.textDecoration !== "") {
          range = { ...range, decoration: nested.typography.decoration };

          if (nested.typography.decoration === "underline")
            underlines.push(nested.typography.underline ?? {});
        } else if (tagName === "U" || tagName === "INS")
          range = { ...range, decoration: "underline" };
        else if (tagName === "S" || tagName === "DEL")
          range = { ...range, decoration: "line-through" };
      }
    }

    if (tagName === "BR") append("\n", range);

    for (const child of parent.childNodes) {
      if (child instanceof Text)
        append(preserve ? child.data : child.data.replace(/[ \r\t\n]+/g, " "), range);
      else if (child instanceof HTMLElement && inline.has(child.tagName))
        walk(child, range, nested);
      else if (child instanceof Element) skipped = true;
    }
  }

  walk(element, {}, base);
  const cleanedRaw = raw === "\u200b" ? "" : raw.endsWith("\n\u200b") ? raw.slice(0, -1) : raw;
  const text = preserve ? cleanedRaw : cleanedRaw.trim();
  const offset = preserve ? 0 : cleanedRaw.length - cleanedRaw.trimStart().length;

  const kept = runs.flatMap((run) => {
    const end = Math.min(run.end, raw.length);

    return run.start < end ? [{ ...run, end }] : [];
  });

  const trimmed = sliceTextRuns(kept, offset, offset + text.length);

  // Every underlined part shows the details of its layer. Parts that differ have no such layer.
  const [underline, ...others] = underlines;

  const shared =
    underline !== undefined &&
    Object.keys(underline).length > 0 &&
    others.every((other) => Equal.equals(other, underline));

  return {
    content: trimmed.length > 0 ? { text, runs: trimmed } : { text },
    skipped,
    underline: shared ? underline : undefined,
  };
}

/** A free layer before its styles moved it, with the frame around it. */
type UnplacedLayer = {
  readonly layer: Layer;
  readonly parent: Layer;
  /** The `left` and `top` from CSS in a parent of this size. */
  readonly corner: (parent: Layer) => Point;
};

/** Whether a frame is as large as its layer says, so that a percentage of it is known. */
function hasStatedSize(layer: Layer): boolean {
  return (
    !hasSizingOtherStyle(layer) &&
    [layer.widthSizing, layer.heightSizing].every(
      (rule) =>
        rule === undefined || (rule.mode === "fixed" && rule.min == null && rule.max == null),
    )
  );
}

/** Whether a free layer sits at a percentage of its parent. */
function followsParent(layer: Layer, { left, top }: CSSStyleDeclaration): boolean {
  return (
    left.includes("%") ||
    top.includes("%") ||
    Object.entries(layer.otherStyles ?? {}).some(
      ([property, value]) => marginProperties.has(property) && value.includes("%"),
    )
  );
}

/** Whether a layer moves by a part of its own size, such as a popup in the middle of a page. */
function followsOwnSize(layer: Layer): boolean {
  const { translate = "", transform = "" } = layerItemStyles(layer);

  return translate.includes("%") || transform.includes("%");
}

/** Only a drawing knows the size of text or of a flexible frame, and so what a percentage of it is. */
const placeMeasured = Effect.fn("html.placeMeasured")(function* (
  layers: readonly Layer[],
  unplaced: ReadonlyMap<LayerId, UnplacedLayer>,
) {
  const [root, ...rest] = layers;

  if (root === undefined) return layers;

  const { scene } = yield* Effect.scoped(
    measureSheet({ version: 1, name: "", layers: [{ ...root, parent: null }, ...rest] }, undefined),
  );

  return layers.map((layer) => {
    const before = unplaced.get(layer.id);
    const shown = scene.byId.get(layer.id);

    if (before === undefined || shown === undefined) return layer;
    const { width, height } = scene.byId.get(before.parent.id) ?? before.parent;
    const parent = { ...before.parent, width, height };

    const placed = placeFree(
      {
        ...before.layer,
        ...before.corner(parent),
        width: shown.width,
        height: shown.height,
      },
      parent,
    );

    return { ...layer, ...Struct.pick(placed, ["x", "y", "width", "height", "pins"]) };
  });
});

export const importHtml = Effect.fn("html.import")(function* (
  source: string,
  center: Point,
  fresh: () => LayerId,
  file: DesignFile,
  options?: HtmlImportOptions,
) {
  if (!source.startsWith(codeMarker) && svgMarkup(source)) {
    const failedImages: readonly FailedImage[] = [];
    const notes: readonly string[] = [];
    const drawing = yield* Effect.result(importSvg(source, center, fresh));

    if (Result.isSuccess(drawing)) return { ...drawing.success, failedImages, notes };

    // The same drawing cut from a page may carry its size and position there.
    if (!/^[^>]*\sstyle=/.test(source.slice(source.search(/<svg/i))))
      return yield* new HtmlImportError({ reason: drawing.failure.reason });
  }

  const parsed = yield* Effect.try({
    try: () => parse(source, center, fresh, file, options),
    catch: () => new HtmlImportError({ reason: "Could not import HTML" }),
  });

  if (parsed instanceof HtmlImportError) return yield* parsed;
  const { skipped, failedImages, notes, unplaced } = parsed;
  // Texts are laid out next, and the browser cannot be stopped then.
  const problem = importProblem(parsed.layers);

  if (problem !== undefined) return yield* new HtmlImportError({ reason: problem });

  const layers =
    unplaced.size === 0 ? parsed.layers : yield* placeMeasured(parsed.layers, unplaced);

  if (!Arr.isReadonlyArrayNonEmpty(layers))
    return yield* new HtmlImportError({
      reason: svgMarkup(source)
        ? "Invalid or unsupported SVG. No layers changed."
        : "No supported HTML layers",
    });

  return { layers, skipped, failedImages, notes, root: layers[0].id };
});
