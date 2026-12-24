import { Effect, Schema } from "effect";
import { newLayer, type Layer, type LayerId, type Point } from "@draftroom/core";
import { cssColor, importedType, textProperties, type ImportedType } from "./import-type.ts";

class HtmlImportError extends Schema.TaggedError<
  HtmlImportError,
  { readonly brand: unique symbol }
>()("HtmlImportError", { reason: Schema.String }) {}

type Layout = NonNullable<Layer["layout"]>;

type Sizing = NonNullable<Layer["widthSizing"]>;

const inline = new Set([
  "A",
  "B",
  "BR",
  "CODE",
  "EM",
  "I",
  "LABEL",
  "MARK",
  "S",
  "SMALL",
  "SPAN",
  "STRONG",
  "SUB",
  "SUP",
  "U",
]);

const blocks = new Set([
  "ADDRESS",
  "ARTICLE",
  "ASIDE",
  "BLOCKQUOTE",
  "BUTTON",
  "DIV",
  "FIGCAPTION",
  "FIGURE",
  "FOOTER",
  "FORM",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "HEADER",
  "HR",
  "INPUT",
  "LI",
  "MAIN",
  "NAV",
  "OL",
  "P",
  "PRE",
  "SECTION",
  "UL",
]);

function pixels(value: string) {
  if (!/^-?(?:\d+\.?\d*|\.\d+)px$/.test(value)) return undefined;
  const n = Number.parseFloat(value);

  return Number.isFinite(n) ? n : undefined;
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

function layoutOf(style: CSSStyleDeclaration, children: readonly HTMLElement[]): Layout {
  const flex = style.display === "flex" || style.display === "inline-flex";

  const positioned =
    children.length > 0 && children.every((child) => child.style.position === "absolute");

  return {
    direction: flex
      ? style.flexDirection === "column"
        ? "column"
        : "row"
      : positioned
        ? "free"
        : "column",
    align: alignment(style.alignItems),
    justify:
      style.justifyContent === "space-between" ? "space-between" : alignment(style.justifyContent),
    gap: pixels(style.gap) ?? 0,
    padding: pixels(style.padding) ?? 0,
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
        (along ? Number(style.flexGrow) > 0 : style.alignSelf === "stretch")));

  const min = pixels(horizontal ? style.minWidth : style.minHeight);
  const max = pixels(horizontal ? style.maxWidth : style.maxHeight);

  return {
    mode: fill ? "fill" : intrinsic && pixels(style[axis]) === undefined ? "hug" : "fixed",
    min: min !== undefined && min > 0 ? min : null,
    max: max !== undefined && max > 0 ? max : null,
  };
}

/** Keep HTML nodes inert. Only plain text and individually decoded style values leave the template. */
function parse(source: string, center: Point, fresh: () => LayerId) {
  const template = document.createElement("template");
  template.innerHTML = source;
  let skipped = false;

  function childrenOf(group: HTMLElement | DocumentFragment) {
    const result: HTMLElement[] = [];

    for (const child of group.childNodes) {
      if (child instanceof Text && child.data.trim() !== "") {
        const label = document.createElement("span");
        label.textContent = child.data;
        result.push(label);
      } else if (
        child instanceof HTMLElement &&
        (inline.has(child.tagName) || blocks.has(child.tagName))
      ) {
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

  function visit(element: HTMLElement, parent?: Layer, inherited?: ImportedType) {
    const { style, tagName } = element;
    const children = childrenOf(element);
    const input = element instanceof HTMLInputElement;

    if (style.fontWeight === "" && (tagName === "STRONG" || tagName === "B"))
      style.fontWeight = "bold";

    if (style.fontStyle === "" && (tagName === "EM" || tagName === "I")) style.fontStyle = "italic";
    const type = importedType(style, inherited);
    const paint = cssColor(style.backgroundColor);
    const width = pixels(style.width);
    const height = pixels(style.height);
    const borderWidth = style.borderStyle === "solid" ? pixels(style.borderWidth) : undefined;

    const outline =
      borderWidth === undefined
        ? undefined
        : { width: borderWidth, color: cssColor(style.borderColor) ?? type.fill };

    const flex = style.display === "flex" || style.display === "inline-flex";

    const flatten =
      !input &&
      !flex &&
      children.length > 0 &&
      children.every(
        (child) =>
          inline.has(child.tagName) &&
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
      : empty && !flex
        ? emptyKind(element, hint, paint !== undefined)
        : "Frame";

    const frame = kind === "Frame";
    const layout = layoutOf(style, children);
    const intrinsic = plain || (frame && !empty && layout.direction !== "free");
    const w = width ?? (plain ? 160 : 100);
    const h = height ?? (plain ? Math.ceil(type.fontSize * 1.2) : 100);
    const x = parent === undefined ? Math.round(center.x - w / 2) : (pixels(style.left) ?? 0);
    const y = parent === undefined ? Math.round(center.y - h / 2) : (pixels(style.top) ?? 0);
    const base = newLayer(fresh(), kind, { x, y, width: w, height: h }, parent?.id ?? null);
    const rotation = style.transform.match(/^rotate\((-?[\d.]+)deg\)$/)?.[1];

    const name =
      [element.getAttribute("layer-name"), element.getAttribute("aria-label"), element.id].find(
        (candidate) => candidate !== null && candidate.trim() !== "",
      ) ?? base.name;

    const positioned = parent !== undefined && style.position === "absolute";

    let common: Layer = {
      ...base,
      name,
      hidden: element.hasAttribute("hidden") || style.display === "none",
      locked: element.hasAttribute("data-paper-locked"),
      opacity: style.opacity === "" ? 1 : Number(style.opacity),
      radius: pixels(style.borderRadius) ?? 0,
      rotation: rotation === undefined ? 0 : Number(rotation),
      widthSizing: sizing(style, "width", parent?.layout, intrinsic),
      heightSizing: sizing(style, "height", parent?.layout, intrinsic),
    };

    if (outline !== undefined) common = { ...common, border: outline };

    if (positioned) common = { ...common, pins: { horizontal: "start", vertical: "start" } };

    if (
      !["", "none", "initial"].includes(style.backgroundImage) ||
      (style.borderStyle !== "" && style.borderStyle !== "none" && outline === undefined) ||
      (style.padding !== "" && pixels(style.padding) === undefined) ||
      (style.transform !== "" && style.transform !== "none" && rotation === undefined) ||
      style.display === "grid" ||
      style.display === "inline-grid"
    )
      skipped = true;

    const copy = flatten && children.length === 1 ? children[0]?.style : undefined;
    const textType = copy === undefined ? type : importedType(copy, type);

    if (plain) {
      const preserve =
        style.whiteSpace.startsWith("pre") ||
        copy?.whiteSpace.startsWith("pre") === true ||
        tagName === "PRE";

      const raw = inlineText(element, preserve);
      layers.push({ ...common, ...textProperties(textType), text: preserve ? raw : raw.trim() });

      return;
    }

    if (!frame) {
      layers.push({ ...common, fill: paint ?? base.fill, fillEnabled: paint !== undefined });

      return;
    }

    const node: Layer = {
      ...common,
      layout,
      fillEnabled: paint !== undefined,
      fill: paint ?? base.fill,
      overflow:
        style.overflow === "hidden"
          ? "hidden"
          : ["scroll", "auto"].includes(style.overflow)
            ? "scroll"
            : "visible",
    };

    layers.push(node);

    if (input || flatten) {
      const label = document.createElement("span");
      label.textContent = input
        ? element.value || element.placeholder
        : inlineText(element, false).trim();

      if (label.textContent !== "") visit(label, node, textType);
    } else {
      // A frame's clipping does not truncate each descendant's text.
      const childType: ImportedType = {
        ...type,
        typography: { ...type.typography, overflow: "visible", lines: 2 },
      };

      for (const child of children) visit(child, node, childType);
    }
  }

  visit(root);

  return { layers, skipped };
}

function inlineText(element: HTMLElement, preserve: boolean): string {
  if (element.tagName === "BR") return "\n";
  let result = "";

  for (const node of element.childNodes) {
    if (node instanceof Text)
      result += preserve ? node.data : node.data.replace(/[ \r\t\n]+/g, " ");
    else if (node instanceof HTMLElement && inline.has(node.tagName))
      result += inlineText(node, preserve);
  }

  return result;
}

export const importHtml = Effect.fn("html.import")(function* (
  source: string,
  center: Point,
  fresh: () => LayerId,
) {
  const parsed = yield* Effect.try({
    try: () => parse(source, center, fresh),
    catch: () => new HtmlImportError({ reason: "Could not import HTML" }),
  });

  const root = parsed.layers[0];

  if (root === undefined) return yield* new HtmlImportError({ reason: "No supported HTML layers" });

  return { ...parsed, root: root.id };
});
