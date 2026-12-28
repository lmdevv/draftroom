import { Effect, Schema } from "effect";
import { newLayer, type Layer, type LayerId, type Point } from "@draftroom/core";
import { clipBox, localPaint, readFilter, readGradient } from "./svg-definitions.ts";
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

/** Whether a CSS property paints a drawing. Any other one places the drawing on the page. */
export function isDrawingStyle(property: string): boolean {
  return Object.hasOwn(defaults, property) || property === "vector-effect";
}

type Paint = typeof defaults;

type VectorEffect = "none" | "non-scaling-stroke";

type Context = {
  matrix: DOMMatrix;
  paint: Paint;
  opacity: number;
  hidden: boolean;
  vectorEffect: VectorEffect;
};

function context(element: Element, parent: Context): Context | undefined {
  const inline = document.createElement("span").style;
  inline.cssText = element.getAttribute("style") ?? "";

  for (const key of inline) {
    if (
      !Object.hasOwn(defaults, key) &&
      key !== "opacity" &&
      key !== "display" &&
      key !== "vector-effect"
    )
      return undefined;
  }

  const property = (name: string) =>
    inline.getPropertyValue(name) || element.getAttribute(name)?.trim();

  const matrix = svgMatrix(parent.matrix, element.getAttribute("transform"));
  const opacity = svgAlpha(property("opacity") ?? "1");
  const rawVectorEffect = property("vector-effect") ?? "none";

  if (
    !matrix ||
    opacity === undefined ||
    (rawVectorEffect !== "none" && rawVectorEffect !== "non-scaling-stroke")
  )
    return undefined;
  const paint = { ...parent.paint };

  for (const key in defaults) {
    const value = property(key);

    if (value !== undefined && value !== "inherit") Object.assign(paint, { [key]: value });
  }

  const hidden =
    property("display") === "none" ||
    paint.visibility === "hidden" ||
    paint.visibility === "collapse";

  return { matrix, paint, opacity, hidden, vectorEffect: rawVectorEffect };
}

function ink({ paint, matrix, vectorEffect }: Context, element: Element, layer: Layer) {
  const resolve = (token: string) =>
    token === "none"
      ? null
      : importColor(token.toLowerCase() === "currentcolor" ? paint.color : token);

  const gradient = localPaint(paint.fill)
    ? readGradient(element, paint.fill, layer, matrix)
    : undefined;

  const fill = gradient ? { color: gradient, opacity: 1 } : resolve(paint.fill);
  const stroke = resolve(paint.stroke);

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

  const scale =
    vectorEffect === "non-scaling-stroke"
      ? 1
      : Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c));

  return {
    lineCap,
    lineJoin,
    fillRule,
    vectorEffect: vectorEffect === "non-scaling-stroke" ? vectorEffect : undefined,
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
  "defs",
  "clipPath",
  "filter",
  "feDropShadow",
  "feGaussianBlur",
  "linearGradient",
  "radialGradient",
  "stop",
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

  if (
    !["svg", "g", "defs", "clipPath", "filter", "linearGradient", "radialGradient"].includes(
      element.localName,
    )
  ) {
    for (const child of element.children) if (!metadata.has(child.localName)) return false;
  }

  for (const attr of element.attributes) {
    if (
      (attr.localName === "fill" ||
        (element.localName === "g" && attr.localName === "clip-path") ||
        ((element.localName === "g" || element.localName === "path") &&
          attr.localName === "filter")) &&
      localPaint(attr.value)
    )
      continue;

    if (attr.localName === "vector-effect") {
      const mode = attr.value.trim();

      if (mode !== "none" && mode !== "non-scaling-stroke") return false;
      continue;
    }

    if (
      /^on|^(?:href|clip-path|mask|filter|stroke-dasharray)$/i.test(attr.localName) ||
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
    vectorEffect: "none",
  });

  if (!initial) return undefined;

  function visit(element: Element, parent: LayerId, base: Context): Branch | undefined {
    const placement = context(element, base);

    if (!placement) return undefined;
    const id = fresh();
    const { opacity, hidden } = placement;

    if (element.localName === "g") {
      const { matrix: transform } = placement;

      const rigid =
        Math.abs(transform.a - transform.d) < 1e-9 &&
        Math.abs(transform.b + transform.c) < 1e-9 &&
        Math.abs(Math.hypot(transform.a, transform.b) - 1) < 1e-9;

      const ref = element.getAttribute("clip-path");
      const clip = ref === null ? undefined : clipBox(element, ref);

      if (ref !== null && (!clip || !rigid)) return undefined;

      // Keep rigid transforms on the group so child gradients and clipping stay in local coordinates.
      const branches = collect(
        element,
        id,
        rigid ? { ...placement, matrix: new DOMMatrix() } : placement,
      );

      if (!branches) return undefined;
      const box = clip ?? enclosingBox(branches.map(([layer]) => layer));
      const midpoint = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const projected = rigid ? transform.transformPoint(midpoint) : midpoint;

      const filterRef = element.getAttribute("filter");
      const effect = filterRef === null ? undefined : readFilter(element, filterRef);

      if (filterRef !== null && effect === undefined) return undefined;

      const group: Layer = {
        ...newLayer(id, "Frame", box, parent),
        x: projected.x - box.width / 2,
        y: projected.y - box.height / 2,
        rotation: rigid ? (Math.atan2(transform.b, transform.a) * 180) / Math.PI : 0,
        radius: clip?.radius ?? 0,
        group: true,
        overflow: clip ? "hidden" : "visible",
        opacity,
        hidden,
        name: label(element, "Group"),
        ...(effect?.kind === "drop" && {
          shadows: effect.shadows,
          shadowType: "drop" as const,
        }),
        ...(effect?.kind === "blur" &&
          effect.radius > 0 && {
            filters: [
              {
                kind: "blur" as const,
                target: "layer" as const,
                visible: true,
                value: effect.radius,
                unit: "px" as const,
              },
            ],
          }),
      };

      return [group, ...childrenOf(branches, box)];
    }

    const filterRef = element.getAttribute("filter");
    const effect = filterRef === null ? undefined : readFilter(element, filterRef);

    if (filterRef !== null && effect === undefined) return undefined;

    const commands = elementCommands(element);
    const parsed = commands === undefined ? undefined : parseContours(commands);

    if (!parsed) return undefined;
    const [first, ...rest] = parsed.map((contour) => transformContour(contour, placement.matrix));

    if (!first) return undefined;
    const layer = drawPath(id, parent, first, rest);

    const colors = ink(placement, element, layer);

    if (!layer.path || !colors) return undefined;
    const { lineCap, lineJoin, fillRule, vectorEffect, ...surface } = colors;

    const vectorPath =
      vectorEffect === undefined
        ? { ...layer.path, lineCap, lineJoin, fillRule }
        : { ...layer.path, lineCap, lineJoin, fillRule, vectorEffect };

    return [
      {
        ...layer,
        ...surface,
        path: vectorPath,
        name: label(element, "Path"),
        opacity,
        hidden,
        ...(effect?.kind === "drop" && {
          shadows: effect.shadows,
          shadowType: "drop" as const,
        }),
        ...(effect?.kind === "blur" &&
          effect.radius > 0 && {
            filters: [
              {
                kind: "blur" as const,
                target: "layer" as const,
                visible: true,
                value: effect.radius,
                unit: "px" as const,
              },
            ],
          }),
      },
    ];
  }

  function collect(element: Element, parent: LayerId, base: Context) {
    const branches: Branch[] = [];

    for (const child of element.children) {
      if (metadata.has(child.localName) || child.localName === "defs") continue;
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
      fillEnabled: false,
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
