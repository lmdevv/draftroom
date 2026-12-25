import { Effect, Schema } from "effect";
import { newLayer, type Layer, type LayerId, type Point } from "@draftroom/core";
import { enclosingBox } from "./hierarchy.ts";
import { importColor } from "./import-paint.ts";
import { drawPath } from "./pen-motion.ts";
import { parseContours } from "./svg-contours.ts";
import {
  elementCommands,
  svgAlpha,
  svgLength,
  svgMatrix,
  svgViewport,
  transformContour,
} from "./svg-geometry.ts";

class SvgImportError extends Schema.TaggedError<
  SvgImportError,
  { readonly brand: unique symbol }
>()("SvgImportError", { reason: Schema.String }) {}

function invalid() {
  return new SvgImportError({ reason: "Invalid or unsupported SVG. No layers changed." });
}

/** Recognize clipboard SVG before the HTML fragment parser discards foreign elements. */
export function svgMarkup(source: string) {
  let markup = source.trimStart().replace(/^<\?xml\b[^>]*>\s*/i, "");

  while (markup.startsWith("<!--")) {
    const end = markup.indexOf("-->", 4);

    if (end < 0) return false;
    markup = markup.slice(end + 3).trimStart();
  }

  return /^<svg(?:\s|\/?>)/i.test(markup);
}

const defaults = {
  color: "black",
  fill: "black",
  stroke: "none",
  "fill-opacity": "1",
  "stroke-opacity": "1",
  "stroke-width": "1",
  "stroke-linecap": "butt",
  "stroke-linejoin": "miter",
  "fill-rule": "nonzero",
  visibility: "visible",
};

type Paint = typeof defaults;

type Context = { matrix: DOMMatrix; paint: Paint; opacity: number; hidden: boolean };

function context(element: Element, parent: Context) {
  const inline = document.createElement("span").style;
  inline.cssText = element.getAttribute("style") ?? "";

  for (const key of inline) {
    if (!Object.hasOwn(defaults, key) && key !== "opacity" && key !== "display") return undefined;
  }

  const property = (name: string) =>
    inline.getPropertyValue(name) || element.getAttribute(name)?.trim();

  const matrix = svgMatrix(parent.matrix, element.getAttribute("transform"));
  const opacity = svgAlpha(property("opacity") ?? "1");

  if (!matrix || opacity === undefined) return undefined;
  const paint = { ...parent.paint };

  for (const key in defaults) {
    const value = property(key);

    if (value !== undefined && value !== "inherit") Object.assign(paint, { [key]: value });
  }

  const hidden =
    property("display") === "none" ||
    paint.visibility === "hidden" ||
    paint.visibility === "collapse";

  return { matrix, paint, opacity, hidden };
}

function ink({ paint, matrix }: Context) {
  const resolve = (token: string) =>
    token === "none"
      ? null
      : importColor(token.toLowerCase() === "currentcolor" ? paint.color : token);

  const fill = resolve(paint.fill),
    stroke = resolve(paint.stroke);

  const fillAlpha = svgAlpha(paint["fill-opacity"]),
    strokeAlpha = svgAlpha(paint["stroke-opacity"]);

  const thickness = svgLength(paint["stroke-width"]);

  const lineCap = paint["stroke-linecap"],
    lineJoin = paint["stroke-linejoin"],
    fillRule = paint["fill-rule"];

  if (
    fill === undefined ||
    stroke === undefined ||
    fillAlpha === undefined ||
    strokeAlpha === undefined ||
    thickness === undefined ||
    thickness < 0 ||
    (lineCap !== "butt" && lineCap !== "square" && lineCap !== "round") ||
    (lineJoin !== "round" && lineJoin !== "bevel" && lineJoin !== "miter") ||
    (fillRule !== "nonzero" && fillRule !== "evenodd")
  )
    return undefined;
  const scale = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c));

  return {
    lineCap,
    lineJoin,
    fillRule,
    fill: fill?.color ?? "#000000",
    fillEnabled: fill !== null,
    fillOpacity: (fill?.opacity ?? 1) * fillAlpha,
    border: {
      color: stroke?.color ?? "#000000",
      enabled: stroke !== null,
      width: thickness * scale,
      opacity: (stroke?.opacity ?? 1) * strokeAlpha,
      placement: "center",
    },
  } as const;
}

type Branch = readonly [Layer, ...Layer[]];

function childrenOf(branches: readonly Branch[], origin: Point) {
  return branches.flatMap(([layer, ...children]) => [
    { ...layer, x: layer.x - origin.x, y: layer.y - origin.y },
    ...children,
  ]);
}

function label(element: Element, fallback: string) {
  for (const key of ["layer-name", "aria-label", "id"]) {
    const name = element.getAttribute(key)?.trim();

    if (name !== undefined && name !== "") return name;
  }

  const title = element.querySelector(":scope > title");

  return title === null ? fallback : title.textContent.trim() || fallback;
}

const metadata = new Set(["title", "desc", "metadata"]);

const tags = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "ellipse",
  "circle",
  "line",
  "polygon",
  "polyline",
  ...metadata,
]);

// Imported nodes never enter the live DOM. Only numbers and parsed paint values reach the renderer.
function supported(element: Element) {
  if (!tags.has(element.localName)) return false;

  if (element.namespaceURI !== null && element.namespaceURI !== "http://www.w3.org/2000/svg")
    return false;

  if (element.localName !== "svg" && element.localName !== "g") {
    for (const child of element.children) if (!metadata.has(child.localName)) return false;
  }

  for (const attr of element.attributes) {
    if (
      /^on|^(?:href|clip-path|mask|filter|stroke-dasharray|vector-effect)$/i.test(attr.localName) ||
      /url\s*\(/i.test(attr.value)
    )
      return false;
  }

  return true;
}

function parse(
  source: string,
  center: Point,
  fresh: () => LayerId,
  name: string,
): Branch | undefined {
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source)) return undefined;
  const doc = new DOMParser().parseFromString(source.trim(), "image/svg+xml");
  const root = doc.documentElement;

  if (
    root.localName !== "svg" ||
    doc.querySelector("parsererror") ||
    !Array.from(doc.querySelectorAll("*")).every(supported)
  )
    return undefined;
  const viewport = svgViewport(root);

  if (!viewport) return undefined;
  const { width, height, matrix } = viewport;

  const initial = context(root, {
    matrix: new DOMMatrix(),
    opacity: 1,
    hidden: false,
    paint: defaults,
  });

  if (!initial) return undefined;

  function visit(element: Element, parent: LayerId, base: Context): Branch | undefined {
    const placement = context(element, base);

    if (!placement) return undefined;
    const id = fresh();
    const { opacity, hidden } = placement;

    if (element.localName === "g") {
      const branches = collect(element, id, placement);

      if (!branches) return undefined;
      const box = enclosingBox(branches.map(([layer]) => layer));

      const group = {
        ...newLayer(id, "Frame", box, parent),
        group: true,
        overflow: "visible",
        opacity,
        hidden,
        name: label(element, "Group"),
      } as const;

      return [group, ...childrenOf(branches, box)];
    }

    const commands = elementCommands(element);
    const parsed = commands === undefined ? undefined : parseContours(commands);
    const colors = ink(placement);

    if (!parsed || !colors) return undefined;
    const [first, ...rest] = parsed.map((contour) => transformContour(contour, placement.matrix));

    if (!first) return undefined;
    const layer = drawPath(id, parent, first, rest);

    if (!layer.path) return undefined;
    const { lineCap, lineJoin, fillRule, ...surface } = colors;

    return [
      {
        ...layer,
        ...surface,
        path: { ...layer.path, lineCap, lineJoin, fillRule },
        name: label(element, "Path"),
        opacity,
        hidden,
      },
    ];
  }

  function collect(element: Element, parent: LayerId, base: Context) {
    const branches: Branch[] = [];

    for (const child of element.children) {
      if (metadata.has(child.localName)) continue;
      const branch = visit(child, parent, base);

      if (!branch) return undefined;
      branches.push(branch);
    }

    return branches.length ? branches : undefined;
  }

  const id = fresh();
  // An outer SVG transform applies to the viewport itself.
  const branches = collect(root, id, { ...initial, matrix: initial.matrix.multiply(matrix) });

  if (!branches) return undefined;

  const frame = newLayer(id, "Frame", {
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height,
  });

  return [
    {
      ...frame,
      group: true,
      overflow: "hidden",
      name: label(root, name),
      opacity: initial.opacity,
      hidden: initial.hidden,
    },
    ...branches.flat(),
  ];
}

/** Atomic, editable SVG import. An unsupported descendant rejects the complete branch. */
export const importSvg = Effect.fn("svg.import")(function* (
  source: string,
  center: Point,
  fresh: () => LayerId,
  name: string = "SVG",
) {
  const layers = yield* Effect.try({
    try: () => parse(source, center, fresh, name),
    catch: invalid,
  });

  if (!layers) return yield* invalid();

  return { layers, root: layers[0].id, skipped: false };
});
