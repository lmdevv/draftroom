import { inline, cloneTag, isImportTag } from "./html-tags.ts";
import { importSvg, svgMarkup } from "./import-svg.ts";
import { importStack } from "./stack-style.ts";
import { importImagePaint } from "./image-fill.ts";
import { importShaderPaint } from "./shader-render.ts";
import { importBorder } from "./import-border.ts";
import { Array as Arr, Effect, Option, Predicate, Schema } from "effect";
import {
  sliceTextRuns,
  SafeUrl,
  Typography,
  type TextRun,
  GridDefinition,
  GridPlacement,
  blendModes,
  colorSpaceOf,
  copyLayers,
  indexBranches,
  newLayer,
  type DesignFile,
  type Layer,
  type LayerId,
  type Point,
} from "@draftroom/core";
import { importColor, importShadows } from "./import-paint.ts";
import { importGradient } from "./import-gradient.ts";
import { parseRadius } from "./corners.ts";
import { importedType, textProperties, type ImportedType } from "./import-type.ts";

class HtmlImportError extends Schema.TaggedError<
  HtmlImportError,
  { readonly brand: unique symbol }
>()("HtmlImportError", { reason: Schema.String }) {}

type Layout = NonNullable<Layer["layout"]>;

type Sizing = NonNullable<Layer["widthSizing"]>;

function pixels(value: string) {
  if (!/^-?(?:\d+\.?\d*|\.\d+)px$/.test(value)) return undefined;
  const n = Number.parseFloat(value);

  return Number.isFinite(n) ? n : undefined;
}

function blurRadius(value: string) {
  if (["", "none", "initial"].includes(value)) return 0;
  const length = /^blur\((.+)\)$/.exec(value)?.[1];

  return length === undefined ? undefined : pixels(length);
}

function inlineStyleValue(element: HTMLElement, property: string): string {
  const fromCssom = element.style.getPropertyValue(property).trim();

  if (fromCssom !== "") return fromCssom;
  const raw = element.getAttribute("style");

  if (raw === null) return "";

  for (const part of raw.split(";")) {
    const colon = part.indexOf(":");

    if (colon < 0) continue;

    if (part.slice(0, colon).trim().toLowerCase() === property) return part.slice(colon + 1).trim();
  }

  return "";
}

/** Only empty boxes are ambiguous. A shape hint must never discard children. */
function emptyKind(element: HTMLElement, hint: string | null, painted: boolean): Layer["kind"] {
  if (hint === "Rectangle" || hint === "Ellipse" || hint === "Frame") return hint;

  if (!painted) return "Frame";

  if (element.style.borderRadius === "50%") return "Ellipse";

  return element.tagName === "DIV" ? "Rectangle" : "Frame";
}

function alignment(value: string): Layout["align"] {
  if (value === "center") return "center";

  return value === "end" || value === "flex-end" ? "end" : "start";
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
      return alignment(value);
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

function layoutOf(style: CSSStyleDeclaration, children: readonly HTMLElement[]): Layout {
  const flex = style.display === "flex" || style.display === "inline-flex";

  const positioned =
    children.length > 0 && children.every((child) => child.style.position === "absolute");

  const column = flex ? style.flexDirection === "column" : !positioned;
  const rowGap = pixels(style.rowGap) ?? 0;
  const columnGap = pixels(style.columnGap) ?? 0;

  const layout: Layout = {
    direction: column ? "column" : flex ? "row" : "free",
    align: alignment(style.alignItems),
    justify:
      style.justifyContent === "space-between" ? "space-between" : alignment(style.justifyContent),
    gap: column ? rowGap : columnGap,
    padding: pixels(style.padding) ?? 0,
  };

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
      return { ...layout, direction: "grid", gap: columnGap, grid: grid.value };
  }

  if (!flex || style.flexWrap !== "wrap") return layout;

  return {
    ...layout,
    wrap: {
      enabled: true,
      gap: column ? columnGap : rowGap,
      align: lineAlignment(style.alignContent),
    },
  };
}

function sizing(
  style: CSSStyleDeclaration,
  axis: "width" | "height",
  parent: Layout | undefined,
  intrinsic: boolean,
): Sizing {
  const horizontal = axis === "width";
  const along = parent?.direction === (horizontal ? "row" : "column");

  const fill =
    parent !== undefined &&
    (style[axis] === "100%" ||
      (style.position !== "absolute" &&
        (parent.direction === "grid"
          ? style[axis] === "" || style[axis] === "auto"
          : along
            ? Number(style.flexGrow) > 0
            : style.alignSelf === "stretch")));

  const min = pixels(horizontal ? style.minWidth : style.minHeight);
  const max = pixels(horizontal ? style.maxWidth : style.maxHeight);

  return {
    mode: fill ? "fill" : intrinsic && pixels(style[axis]) === undefined ? "hug" : "fixed",
    min: min !== undefined && min > 0 ? min : null,
    max: max !== undefined && max > 0 ? max : null,
  };
}

function origin(
  style: CSSStyleDeclaration,
  center: Point,
  parent: Layer | undefined,
  width: number,
  height: number,
) {
  return parent === undefined
    ? { x: Math.round(center.x - width / 2), y: Math.round(center.y - height / 2) }
    : { x: pixels(style.left) ?? 0, y: pixels(style.top) ?? 0 };
}

/** Keep HTML nodes inert. Clone references only resolve against the original file. */
function parse(source: string, center: Point, fresh: () => LayerId, file: DesignFile) {
  const template = document.createElement("template");
  template.innerHTML = source;
  let skipped = false;
  let branch: ReturnType<typeof indexBranches> | undefined;

  function childrenOf(group: HTMLElement | DocumentFragment) {
    const result: HTMLElement[] = [];

    for (const child of group.childNodes) {
      if (child instanceof Text && child.data.trim() !== "") {
        const label = document.createElement("span");
        label.textContent = child.data;
        result.push(label);
      } else if (child instanceof HTMLElement && isImportTag(child.tagName)) {
        if (
          child instanceof HTMLInputElement &&
          ["hidden", "password", "file"].includes(child.type)
        ) {
          skipped = true;
          continue;
        }

        result.push(child);
      } else if (child instanceof Element && !["STYLE", "TITLE", "META"].includes(child.tagName))
        skipped = true;
    }

    return result;
  }

  const roots = childrenOf(template.content);
  const layers: Layer[] = [];

  const first = roots[0];

  if (first === undefined) return { layers, skipped };
  const root = roots.length === 1 ? first : template.content.ownerDocument.createElement("div");

  if (root !== first) root.append(...roots);

  function visit(
    element: HTMLElement,
    parent?: Layer,
    inherited?: ImportedType,
  ): HtmlImportError | undefined {
    const { style, tagName } = element;
    const positioned = parent !== undefined && style.position === "absolute";

    const labelName = [
      element.getAttribute("layer-name"),
      element.getAttribute("aria-label"),
      element.id,
    ].find((candidate) => candidate !== null && candidate.trim() !== "");

    const hidden = element.hasAttribute("hidden") || style.display === "none";
    const locked = element.hasAttribute("data-paper-locked");

    if (tagName === cloneTag) {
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

    const overlay = element.lastElementChild;
    const placement = overlay?.getAttribute("data-draftroom-border");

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
      wrapper.hasAttribute("data-draftroom-contents") &&
      element.childNodes.length === 1
        ? wrapper
        : element;

    const layoutStyle = content.style;
    const children = childrenOf(content);
    const input = element instanceof HTMLInputElement;

    if (style.fontWeight === "" && (tagName === "STRONG" || tagName === "B"))
      style.fontWeight = "bold";

    if (style.fontStyle === "" && (tagName === "EM" || tagName === "I")) style.fontStyle = "italic";
    const type = importedType(style, inherited);

    const current =
      type.paint.color.kind === "solid" ? type.paint.color : { color: type.fill, opacity: 0 };

    const shadows = importShadows(style.boxShadow, current);
    const stack = importStack(element);
    const image = stack ? undefined : importImagePaint(element);
    const shader = stack || image ? undefined : importShaderPaint(element);

    const backgroundPaint =
      stack?.fill ?? image?.fill ?? shader?.fill ?? importGradient(style.backgroundImage);

    const clippedPaint = backgroundPaint !== undefined && style.backgroundClip === "text";
    const background = importColor(style.backgroundColor);

    const solid =
      background?.opacity === 0 && colorSpaceOf(background.color) === "srgb"
        ? undefined
        : background?.color;

    const blur = blurRadius(style.filter);

    const backdropFilter =
      style.backdropFilter || inlineStyleValue(element, "-webkit-backdrop-filter");

    const backdropBlur = blurRadius(backdropFilter);
    const blendMode = blendModes.find((mode) => mode === style.mixBlendMode);
    const paint = clippedPaint ? solid : (backgroundPaint ?? solid);
    const width = pixels(style.width);
    const height = pixels(style.height);
    const imported = importBorder(edge?.style ?? style, current);

    const outline: Layer["border"] =
      imported.border && edge && (placement === "center" || placement === "outside")
        ? { ...imported.border, placement }
        : imported.border;

    const automatic =
      gridDisplay(layoutStyle) ||
      layoutStyle.display === "flex" ||
      layoutStyle.display === "inline-flex";

    const flatten =
      !input &&
      !automatic &&
      children.length > 0 &&
      children.every(
        (child) =>
          inline.has(child.tagName) &&
          child.querySelector("x-paper-clone") === null &&
          !child.hasAttribute("hidden") &&
          child.style.display !== "none" &&
          !child.hasAttribute("data-paper-locked"),
      );

    const hint = element.getAttribute("data-draftroom-kind");

    const plain =
      flatten &&
      paint === undefined &&
      (outline === undefined || (hint === "Text" && tagName === "P")) &&
      (pixels(style.padding) ?? 0) === 0;

    const empty = !input && children.length === 0;

    const kind = plain
      ? "Text"
      : empty && !automatic
        ? emptyKind(element, hint, paint !== undefined)
        : "Frame";

    const frame = kind === "Frame";
    const layout = layoutOf(layoutStyle, children);
    const intrinsic = plain || (frame && !empty && layout.direction !== "free");
    const w = width ?? (plain ? 160 : 100);
    const h = height ?? (plain ? Math.ceil(type.fontSize * 1.2) : 100);
    const { x, y } = origin(style, center, parent, w, h);
    const base = newLayer(fresh(), kind, { x, y, width: w, height: h }, parent?.id ?? null);
    const rotation = style.transform.match(/^rotate\((-?[\d.]+)deg\)$/)?.[1];

    const radius =
      kind === "Ellipse" && style.borderRadius === "50%"
        ? 0
        : parseRadius([
            style.borderTopLeftRadius || "0",
            style.borderTopRightRadius || "0",
            style.borderBottomRightRadius || "0",
            style.borderBottomLeftRadius || "0",
          ]);

    const supportedRadius =
      radius !== undefined &&
      (Predicate.isNumber(radius) || kind === "Frame" || kind === "Rectangle");

    let common: Layer = {
      ...base,
      name: labelName ?? base.name,
      hidden,
      locked,
      opacity: style.opacity === "" ? 1 : Number(style.opacity),
      radius: supportedRadius ? radius : 0,
      rotation: rotation === undefined ? 0 : Number(rotation),
      widthSizing: sizing(style, "width", parent?.layout, intrinsic),
      heightSizing: sizing(style, "height", parent?.layout, intrinsic),
    };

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

    if (stack) common = { ...common, ...stack };

    if (image !== undefined) common = { ...common, fillOpacity: image.opacity };

    if (shader !== undefined) common = { ...common, fillOpacity: shader.opacity };

    if (blur !== undefined && blur > 0) common = { ...common, blur };

    if (backdropBlur !== undefined && backdropBlur > 0) common = { ...common, backdropBlur };

    if (blendMode !== undefined && blendMode !== "normal") common = { ...common, blendMode };

    if (shadows !== undefined && shadows.length > 0) common = { ...common, shadows };

    if (outline !== undefined) common = { ...common, border: outline };

    if (positioned) common = { ...common, pins: { horizontal: "start", vertical: "start" } };

    if (
      blur === undefined ||
      backdropBlur === undefined ||
      (blendMode === undefined && !["", "initial"].includes(style.mixBlendMode)) ||
      shadows === undefined ||
      !supportedRadius ||
      (backgroundPaint === undefined && !["", "none", "initial"].includes(style.backgroundImage)) ||
      (backgroundPaint !== undefined && (solid !== undefined || clippedPaint !== plain)) ||
      imported.skipped ||
      (style.padding !== "" && pixels(style.padding) === undefined) ||
      (style.transform !== "" && style.transform !== "none" && rotation === undefined) ||
      style.flexWrap === "wrap-reverse" ||
      (gridDisplay(layoutStyle) &&
        (layout.direction !== "grid" ||
          (layoutStyle.gridTemplateAreas !== "" && layoutStyle.gridTemplateAreas !== "none") ||
          (!["", "normal"].includes(layoutStyle.rowGap) &&
            pixels(layoutStyle.rowGap) === undefined) ||
          (!["", "normal"].includes(layoutStyle.columnGap) &&
            pixels(layoutStyle.columnGap) === undefined)))
    )
      skipped = true;

    const copy = flatten && children.length === 1 ? children[0]?.style : undefined;
    const textType = copy === undefined ? type : importedType(copy, type);

    if (plain) {
      const preserve =
        style.whiteSpace.startsWith("pre") ||
        copy?.whiteSpace.startsWith("pre") === true ||
        tagName === "PRE";

      const decoration = wrapper?.getAttribute("data-draftroom-decoration");

      const baseType = Schema.is(Typography.fields.decoration)(decoration)
        ? { ...textType, typography: { ...textType.typography, decoration } }
        : textType;

      const rich = inlineText(element, preserve, baseType);

      if (rich.skipped) skipped = true;
      const label = { ...common, ...textProperties(baseType), ...rich.content };
      layers.push(
        clippedPaint
          ? {
              ...label,
              fill: backgroundPaint,
              fillEnabled: true,
              fillOpacity: stack?.fillOpacity ?? image?.opacity ?? shader?.opacity ?? 1,
            }
          : label,
      );

      return undefined;
    }

    if (!frame) {
      layers.push({ ...common, fill: paint ?? base.fill, fillEnabled: paint !== undefined });

      return undefined;
    }

    const node: Layer = {
      ...common,
      layout,
      fillEnabled: paint !== undefined,
      fill: paint ?? base.fill,
      overflow:
        layoutStyle.overflow === "hidden"
          ? "hidden"
          : ["scroll", "auto"].includes(layoutStyle.overflow)
            ? "scroll"
            : "visible",
    };

    layers.push(node);

    if (input || flatten) {
      const label = document.createElement("span");

      if (input) label.textContent = element.value || element.placeholder;
      else label.append(...element.childNodes);

      if (label.textContent !== "") return visit(label, node, textType);
    } else {
      // A frame's clipping does not truncate each descendant's text.
      const childType: ImportedType = {
        ...type,
        typography: { ...type.typography, overflow: "visible", lines: 2 },
      };

      for (const child of children) {
        const error = visit(child, node, childType);

        if (error !== undefined) return error;
      }
    }

    return undefined;
  }

  const error = visit(root);

  if (error !== undefined) return error;

  return { layers, skipped };
}

type InlineStyle = Omit<TextRun, "start" | "end">;

function inlineText(element: HTMLElement, preserve: boolean, base: ImportedType) {
  let raw = "";
  let skipped = false;
  const runs: TextRun[] = [];

  function append(value: string, style: InlineStyle) {
    const start = raw.length;
    raw += value;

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
      } else if (style.fontWeight !== "") {
        const { bold: _bold, ...rest } = range;
        range = { ...rest, weight: nested.typography.weight };
      }

      if (style.fontStyle !== "") range = { ...range, italic: nested.typography.italic === true };
      else if (tagName === "EM" || tagName === "I") range = { ...range, italic: true };

      if (style.color !== "" && style.color !== "inherit") {
        const paint = importColor(style.color);

        if (paint) range = { ...range, color: paint.color };
      }

      if (!parent.hasAttribute("data-draftroom-inherited-decoration")) {
        if (style.textDecorationLine !== "" || style.textDecoration !== "")
          range = { ...range, decoration: nested.typography.decoration };
        else if (tagName === "U") range = { ...range, decoration: "underline" };
        else if (tagName === "S") range = { ...range, decoration: "line-through" };
      }
    }

    if (tagName === "BR") append("\n", range);

    for (const child of parent.childNodes) {
      if (child instanceof Text)
        append(preserve ? child.data : child.data.replace(/[ \r\t\n]+/g, " "), range);
      else if (child instanceof HTMLElement && inline.has(child.tagName))
        walk(child, range, nested);
    }
  }

  walk(element, {}, base);
  const text = preserve ? raw : raw.trim();
  const offset = preserve ? 0 : raw.length - raw.trimStart().length;
  const trimmed = sliceTextRuns(runs, offset, offset + text.length);

  return { content: trimmed.length > 0 ? { text, runs: trimmed } : { text }, skipped };
}

export const importHtml = Effect.fn("html.import")(function* (
  source: string,
  center: Point,
  fresh: () => LayerId,
  file: DesignFile,
) {
  if (svgMarkup(source))
    return yield* importSvg(source, center, fresh).pipe(
      Effect.mapError((error) => new HtmlImportError({ reason: error.reason })),
    );

  const parsed = yield* Effect.try({
    try: () => parse(source, center, fresh, file),
    catch: () => new HtmlImportError({ reason: "Could not import HTML" }),
  });

  if (parsed instanceof HtmlImportError) return yield* parsed;
  const { layers, skipped } = parsed;

  if (!Arr.isArrayNonEmpty(layers))
    return yield* new HtmlImportError({ reason: "No supported HTML layers" });

  return { layers, skipped, root: layers[0].id };
});
