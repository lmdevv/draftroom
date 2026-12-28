import type { WebSnapshotOmission } from "@draftroom/core";
import { cleanSvg, svgNamespace, type PageDrawing } from "./clean-svg.ts";
import { attribute, boxOf, drawnChildren, isElement, isSvg, isText, localName } from "./dom.ts";

/** Properties of a shape that style sheets can set, with the values that need no words. */
const painted: readonly (readonly [string, string])[] = [
  ["fill", "rgb(0, 0, 0)"],
  ["fill-opacity", "1"],
  ["fill-rule", "nonzero"],
  ["stroke", "none"],
  ["stroke-width", "1px"],
  ["stroke-opacity", "1"],
  ["stroke-linecap", "butt"],
  ["stroke-linejoin", "miter"],
  ["stroke-miterlimit", "4"],
  ["stroke-dasharray", "none"],
  ["stroke-dashoffset", "0px"],
  ["opacity", "1"],
  ["clip-path", "none"],
  ["mask", "none"],
  ["filter", "none"],
];

const inherited = new Set([
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
]);

const textStyles = ["font-family", "font-size", "font-weight", "font-style", "text-anchor"];

/** Attributes that give a shape its form. Only these are copied as they are. */
const formAttributes = [
  "d",
  "points",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "dx",
  "dy",
  "width",
  "height",
];

/** Definitions keep their attributes, because nothing inherits into them from the drawing. */
const definitions = new Set([
  "linearGradient",
  "radialGradient",
  "clipPath",
  "mask",
  "pattern",
  "filter",
  "marker",
]);

const deepest = 32;

/** A drawing with more parts than this would not fit on the clipboard. */
const mostParts = 20_000;

type Context = {
  readonly win: Window;
  readonly output: XMLDocument;
  readonly defs: Element;
  readonly omissions: Set<WebSnapshotOmission>;
  readonly depth: number;
  /** Box of the drawing on the screen. Nobody sees a text outside of it. */
  readonly area: DOMRect;
  readonly count: { parts: number };
  /** Definitions with the ids that they have in the copy. */
  readonly copied: Map<Element, string>;
  /** Colors where the drawing is used. A shape from elsewhere takes them on instead of its own. */
  readonly used?: ReadonlyMap<string, string>;
};

/** Find a definition in the tree of the drawing. An id can hold any character. */
function findTarget(from: Element, reference: string): Element | undefined {
  if (!reference.startsWith("#") || reference.length < 2) return undefined;
  const selector = "#" + CSS.escape(reference.slice(1));
  const root = Node.prototype.getRootNode.call(from);

  const target =
    root instanceof ShadowRoot
      ? root.querySelector(selector)
      : Document.prototype.querySelector.call(from.ownerDocument, selector);

  return target !== null && isSvg(target) ? target : undefined;
}

function matrixOf(style: CSSStyleDeclaration): string | undefined {
  if (style.transform === "" || style.transform === "none") return undefined;
  const { a, b, c, d, e, f } = new DOMMatrix(style.transform);
  const [x = 0, y = 0] = style.transformOrigin.split(" ").map((part) => Number.parseFloat(part));

  const turned = new DOMMatrix([1, 0, 0, 1, x, y])
    .multiply(new DOMMatrix([a, b, c, d, e, f]))
    .multiply(new DOMMatrix([1, 0, 0, 1, -x, -y]));

  return (
    "matrix(" +
    [turned.a, turned.b, turned.c, turned.d, turned.e, turned.f]
      .map((value) => Number(value.toFixed(5)))
      .join(" ") +
    ")"
  );
}

/** Copy a gradient or a clip that a style refers to, once per drawing. */
function copyDefinition(from: Element, value: string, context: Context): string | undefined {
  const reference = /url\(["']?(?:[^"')]*)?(#[^"')]+)["']?\)/.exec(value)?.[1];

  if (reference === undefined) return undefined;
  const target = findTarget(from, reference);

  if (target === undefined || context.depth > deepest) return undefined;
  const known = context.copied.get(target);

  if (known !== undefined) return "url(#" + known + ")";
  const id = "part-" + String(context.copied.size + 1);
  context.copied.set(target, id);
  const copy = context.output.importNode(target, true);
  copy.setAttribute("id", id);
  context.defs.append(copy);

  // Colors of a gradient usually come from the style sheet as well.
  const sources = Array.from(target.querySelectorAll("stop"));

  for (const [index, stop] of Array.from(copy.querySelectorAll("stop")).entries()) {
    const source = sources[index];

    if (source === undefined) continue;
    const style = context.win.getComputedStyle(source);
    stop.removeAttribute("style");
    stop.setAttribute("stop-color", style.stopColor);
    stop.setAttribute("stop-opacity", style.stopOpacity);
  }

  const parent = attribute(target, "href") ?? attribute(target, "xlink:href");
  const linked = parent === undefined ? undefined : findTarget(target, parent);

  if (linked !== undefined) {
    const next = copyDefinition(target, "url(" + (parent ?? "") + ")", {
      ...context,
      depth: context.depth + 1,
    });

    copy.removeAttribute("xlink:href");

    if (next !== undefined) copy.setAttribute("href", next.slice(4, -1));
  }

  return "url(#" + id + ")";
}

function copyPaint(from: Element, to: Element, style: CSSStyleDeclaration, context: Context) {
  const parent = context.used === undefined ? null : from.parentElement;
  const outer = parent === null ? undefined : context.win.getComputedStyle(parent);
  const container = to.localName === "g" || to.localName === "svg";

  for (const [name, usual] of painted) {
    // Every shape names its own paint, so a group must not hand one down.
    if (container && inherited.has(name)) continue;
    let value = style.getPropertyValue(name);

    if (context.used !== undefined && inherited.has(name)) {
      const own = attribute(from, name);
      const color = context.used.get("color") ?? "rgb(0, 0, 0)";

      if (own?.toLowerCase() === "currentcolor") value = color;
      else if (own === undefined && value === outer?.getPropertyValue(name))
        value = context.used.get(name) ?? value;
      else if (own === undefined && value === style.color && value !== "rgb(0, 0, 0)")
        value = color;
    }

    if (value === "" || value === usual) continue;

    if (value.includes("url(")) {
      const copied = copyDefinition(from, value, context);

      if (copied === undefined) {
        if (name === "fill" || name === "stroke") to.setAttribute(name, "none");
        continue;
      }

      value = copied;
    }

    to.setAttribute(name, value.endsWith("px") ? value.slice(0, -2) : value);
  }

  const matrix = matrixOf(style);

  if (matrix !== undefined) to.setAttribute("transform", matrix);
}

function readNumbers(value: string | undefined): readonly number[] {
  return (value ?? "").split(/[\s,]+/).flatMap((part) => {
    const size = Number.parseFloat(part);

    return Number.isFinite(size) ? [size] : [];
  });
}

/** Transform that fits the drawing area of a symbol into the place where it is used. */
function fitSymbol(use: Element, target: Element, context: Context): string {
  const style = context.win.getComputedStyle(use);
  const x = readNumbers(style.getPropertyValue("x"))[0] ?? 0;
  const y = readNumbers(style.getPropertyValue("y"))[0] ?? 0;
  const [left, top, width, height] = readNumbers(attribute(target, "viewBox"));
  const move = "translate(" + String(x) + " " + String(y) + ")";

  if (left === undefined || top === undefined || width === undefined || height === undefined)
    return move;

  // Without a size of its own the symbol takes the whole drawing area.
  const area = readNumbers(attribute(use.closest("svg") ?? use, "viewBox"));
  const box = use.closest("svg")?.getBoundingClientRect();

  const sizeOf = (name: "width" | "height", whole: number | undefined) => {
    const value = attribute(use, name) ?? style.getPropertyValue(name);
    const size = Number.parseFloat(value);

    if (!Number.isFinite(size) || value.endsWith("%"))
      return ((Number.isFinite(size) ? size : 100) / 100) * (whole ?? width);

    return size;
  };

  const roomX = sizeOf("width", area[2] ?? box?.width);
  const roomY = sizeOf("height", area[3] ?? box?.height);
  const scale = Math.min(roomX / width, roomY / height);

  return (
    "translate(" +
    String(x + (roomX - width * scale) / 2) +
    " " +
    String(y + (roomY - height * scale) / 2) +
    ") scale(" +
    String(scale) +
    ") translate(" +
    String(-left) +
    " " +
    String(-top) +
    ")"
  );
}

function drawUse(use: Element, to: Element, context: Context): void {
  const reference = attribute(use, "href") ?? attribute(use, "xlink:href") ?? "";
  const target = findTarget(use, reference);

  if (target === undefined || context.depth > deepest) {
    context.omissions.add("icons from another file");

    return;
  }

  const style = context.win.getComputedStyle(use);
  const group = context.output.createElementNS(svgNamespace, "g");
  copyPaint(use, group, style, context);
  const inner = context.output.createElementNS(svgNamespace, "g");
  inner.setAttribute("transform", fitSymbol(use, target, context));
  const used = new Map(context.used);

  for (const name of [...inherited, "color"]) {
    const value = style.getPropertyValue(name);
    const taken = context.used?.get(name);
    const own = attribute(use, name);

    used.set(name, own === undefined && taken !== undefined ? taken : value);
  }

  const next = { ...context, used, depth: context.depth + 1 };

  if (["symbol", "svg"].includes(localName(target)))
    for (const child of drawnChildren(target)) drawChild(child, inner, next);
  else drawChild(target, inner, next);
  group.append(inner);
  to.append(group);
}

const meets = (box: DOMRect, area: DOMRect) =>
  box.right > area.left && box.left < area.right && box.bottom > area.top && box.top < area.bottom;

function drawChild(node: Node, to: Element, context: Context): void {
  if (isText(node)) {
    if (["text", "tspan"].includes(to.localName))
      to.append(context.output.createTextNode(node.data));

    return;
  }

  if (!isElement(node) || !isSvg(node)) return;
  const name = localName(node);
  context.count.parts += 1;

  if (context.count.parts > mostParts) return;

  if (definitions.has(name) || name === "defs" || name === "symbol" || name === "style") return;
  const style = context.win.getComputedStyle(node);

  if (style.display === "none") return;

  if (name === "use") {
    drawUse(node, to, context);

    return;
  }

  // The cleaner decides which elements may stay. A link only groups its shapes.
  const copy = context.output.createElementNS(svgNamespace, name === "a" ? "g" : name);
  const draws = name !== "g" && name !== "a" && name !== "svg";

  if (draws && style.visibility !== "visible") return;

  if (name === "text" && context.used === undefined && !meets(boxOf(node), context.area)) return;

  for (const attributeName of formAttributes) {
    const written = attribute(node, attributeName);
    const value = written ?? (draws ? style.getPropertyValue(attributeName) : "");

    if (value === "" || value === "auto" || value === "none" || value === "0px") continue;
    const path = /^path\("(.*)"\)$/s.exec(value)?.[1];
    copy.setAttribute(attributeName, path ?? value.replace(/^(-?[\d.]+)px$/, "$1"));
  }

  const href = attribute(node, "href") ?? attribute(node, "xlink:href");

  if (name === "image" && href !== undefined) copy.setAttribute("href", href);

  if (name === "svg") {
    const viewBox = attribute(node, "viewBox");

    if (viewBox !== undefined) copy.setAttribute("viewBox", viewBox);
  }

  if (name === "text" || name === "tspan")
    for (const property of textStyles)
      copy.setAttribute(property, style.getPropertyValue(property));
  copyPaint(node, copy, style, context);
  to.append(copy);

  if (context.depth > deepest) return;

  for (const child of drawnChildren(node))
    drawChild(child, copy, { ...context, depth: context.depth + 1 });
}

/**
 * Write a drawing of the page as markup of its own. Style sheets, inherited colors and symbols from
 * other places of the page are resolved, so the markup looks the same without the page.
 */
export function drawPageSvg(
  svg: Element,
  size: { readonly width: number; readonly height: number },
  win: Window,
  omissions: Set<WebSnapshotOmission>,
  page: PageDrawing | undefined,
): string | undefined {
  const output = document.implementation.createDocument(svgNamespace, "svg", null);
  const root = output.documentElement;
  const defs = output.createElementNS(svgNamespace, "defs");
  root.setAttribute("width", String(size.width));
  root.setAttribute("height", String(size.height));

  for (const name of ["viewBox", "preserveAspectRatio"]) {
    const value = attribute(svg, name);

    if (value !== undefined) root.setAttribute(name, value);
  }

  const { overflow } = win.getComputedStyle(svg);

  const area =
    page === undefined || overflow === "visible" ? new DOMRect(-1e9, -1e9, 2e9, 2e9) : boxOf(svg);

  const count = { parts: 0 };
  const context = { win, output, defs, omissions, depth: 0, area, count, copied: new Map() };
  const group = output.createElementNS(svgNamespace, "g");

  for (const child of drawnChildren(svg)) drawChild(child, group, context);

  if (group.childNodes.length === 0) return undefined;

  if (count.parts > mostParts) {
    omissions.add("oversized SVG elements");

    return undefined;
  }

  if (defs.childNodes.length > 0) root.append(defs);
  root.append(...group.childNodes);

  return cleanSvg(new XMLSerializer().serializeToString(output), omissions, page);
}
