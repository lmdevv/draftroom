import { Effect, Predicate, Schema, Struct } from "effect";
import {
  newLayer,
  type Box,
  type Layer,
  type LayerId,
  type Point,
  type Shadow,
} from "@draftroom/core";
import { borderInsets } from "./borders.ts";
import { indexScene } from "./geometry.ts";
import { maxImportedLayers, readsSlowly, slowStyles, tooManyLayers } from "./import-limits.ts";
import { boxAttribute, readOwnLayer, type OwnSvgLayer } from "./svg-box.ts";
import {
  clipBox,
  localPaint,
  readFilter,
  readGradient,
  type ImportedSvgFilter,
} from "./svg-definitions.ts";
import { enclosingBox, relativePose } from "./hierarchy.ts";
import { branchBounds } from "./viewport.ts";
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

/** Whether a transform only moves and turns. */
const isRigid = (matrix: DOMMatrix) =>
  Math.abs(matrix.a - matrix.d) < 1e-9 &&
  Math.abs(matrix.b + matrix.c) < 1e-9 &&
  Math.abs(Math.hypot(matrix.a, matrix.b) - 1) < 1e-9;

const angleOf = (matrix: DOMMatrix) => (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI;

function grown(box: Box, x: number, y: number, reach: number): Box {
  const left = Math.min(0, x - reach),
    top = Math.min(0, y - reach);

  return {
    x: box.x + left,
    y: box.y + top,
    width: box.width + Math.max(0, x + reach) - left,
    height: box.height + Math.max(0, y + reach) - top,
  };
}

const holds = (outer: Box, inner: Box) =>
  inner.x >= outer.x - 0.01 &&
  inner.y >= outer.y - 0.01 &&
  inner.x + inner.width <= outer.x + outer.width + 0.01 &&
  inner.y + inner.height <= outer.y + outer.height + 0.01;

/** The box that a transform without a turn makes of another box. */
function through(transform: DOMMatrix, box: Box): Box {
  const from = transform.transformPoint({ x: box.x, y: box.y });
  const to = transform.transformPoint({ x: box.x + box.width, y: box.y + box.height });

  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  };
}

/** Whether mixing in linear light gives the same picture as mixing in sRGB. */
function mixesAlike(effect: ImportedSvgFilter["effect"], paths: readonly Layer[]) {
  const paints = paths.flatMap(({ fill, fillEnabled, fillOpacity, border, opacity }) => [
    ...(fillEnabled === false ? [] : [{ color: fill, opacity: opacity * (fillOpacity ?? 1) }]),
    ...(border?.enabled === true
      ? [{ color: border.color, opacity: opacity * (border.opacity ?? 1) }]
      : []),
  ]);

  const [first] = paints;

  return effect.kind === "blur"
    ? paints.every(({ color }) => Predicate.isString(color) && color === first?.color)
    : effect.shadows.length === 1 && paints.every((paint) => paint.opacity === 1);
}

/**
 * The styles that show the filter of an element exactly.
 *
 * @param branch - The layers of the element, drawn through `matrix`.
 * @returns Undefined for a filter that no layer style can show.
 */
function filterStyles(
  element: Element,
  [root, ...rest]: Branch,
  matrix: DOMMatrix,
): Pick<Layer, "shadows" | "shadowType" | "filters"> | undefined {
  const ref = element.getAttribute("filter");

  if (ref === null) return {};
  const filter = readFilter(element, ref);
  const scale = Math.abs(matrix.a);

  if (
    filter === undefined ||
    scale === 0 ||
    Math.abs(Math.abs(matrix.d) - scale) > 1e-9 ||
    Math.abs(matrix.b) > 1e-9 ||
    Math.abs(matrix.c) > 1e-9
  )
    return undefined;
  const { effect, linear, region } = filter;
  const upright: Layer = { ...root, rotation: 0, flipX: false, flipY: false };
  const scene = indexScene({ version: 1, name: "", layers: [upright, ...rest] });
  const paths = Array.from(scene.byId.values()).filter((layer) => layer.path !== undefined);

  if (linear && !mixesAlike(effect, paths)) return undefined;

  const drawing = enclosingBox(
    paths.map(({ id, parent, x, y, width, height, rotation }) =>
      Object.assign(
        relativePose(scene, { ...upright, id, parent, x, y, width, height, rotation }, null, {
          x: 0,
          y: 0,
        }),
        { width, height },
      ),
    ),
  );

  const visible = through(matrix, region(through(matrix.inverse(), drawing)));
  let painted = branchBounds(scene, upright);

  if (effect.kind === "blur") {
    const value = effect.radius * scale;

    if (!holds(visible, grown(painted, 0, 0, value * 3))) return undefined;

    return value === 0
      ? {}
      : { filters: [{ kind: "blur", target: "layer", visible: true, value, unit: "px" }] };
  }

  const shadows: Shadow[] = [];

  for (const shadow of effect.shadows) {
    const x = shadow.x * matrix.a;
    const y = shadow.y * matrix.d;
    const blur = shadow.blur * scale;
    shadows.push({ ...shadow, x, y, blur });
    painted = grown(painted, x, y, blur * 3);
  }

  return holds(visible, painted) ? { shadows, shadowType: "drop" } : undefined;
}

function childrenOf(branches: readonly Branch[], origin: Point) {
  return branches.flatMap(([layer, ...children]) => [
    { ...layer, x: layer.x - origin.x, y: layer.y - origin.y },
    ...children,
  ]);
}

/** Put a layer that Draftroom wrote back in its place. Mirroring is a style of its own there. */
function placed(
  [layer, ...rest]: Branch,
  { width, height, flipX, flipY }: OwnSvgLayer["saved"],
  matrix: DOMMatrix,
): Branch | undefined {
  const upright = matrix
    .translate(width / 2, height / 2)
    .scale(flipX === true ? -1 : 1, flipY === true ? -1 : 1)
    .translate(-width / 2, -height / 2);

  if (!isRigid(upright)) return undefined;

  const middle = matrix.transformPoint({
    x: layer.x + layer.width / 2,
    y: layer.y + layer.height / 2,
  });

  return [
    {
      ...layer,
      x: middle.x - layer.width / 2,
      y: middle.y - layer.height / 2,
      rotation: angleOf(upright),
      ...(flipX === true && { flipX }),
      ...(flipY === true && { flipY }),
    },
    ...rest,
  ];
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

const layerTags = "svg, g, path, rect, ellipse, circle, line, polygon, polyline";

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
  mostLayers: number,
): Branch | SvgImportError | undefined {
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source)) return undefined;

  if (readsSlowly(source)) return new SvgImportError({ reason: slowStyles });
  const doc = new DOMParser().parseFromString(source.trim(), "image/svg+xml");
  const root = doc.documentElement;

  if (
    root.localName !== "svg" ||
    doc.querySelector("parsererror") ||
    !Array.from(doc.querySelectorAll("*")).every(supported)
  )
    return undefined;

  // Every shape and every group becomes one layer.
  if (doc.querySelectorAll(layerTags).length > mostLayers)
    return new SvgImportError({ reason: tooManyLayers });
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
      const local = { ...placement, matrix: new DOMMatrix() };
      const own = readOwnLayer(element);

      if (own !== undefined) {
        const inner = visitOwn(element, own, id, parent, local);
        const branch = inner && placed(inner, own.saved, transform);

        if (branch !== undefined) {
          const [layer, ...rest] = branch;
          const named = label(element, layer.name);

          return [{ ...layer, opacity: layer.opacity * opacity, hidden, name: named }, ...rest];
        }
      }

      const rigid = isRigid(transform);
      const ref = element.getAttribute("clip-path");
      const clip = ref === null ? undefined : clipBox(element, ref);

      // SVG cuts off a filter at the clip, and a clipped group would paint it outside.
      if (ref !== null && (!clip || !rigid || element.hasAttribute("filter"))) return undefined;

      // Keep rigid transforms on the group so child gradients and clipping stay in local coordinates.
      const branches = collect(element, id, rigid ? local : placement);

      if (!branches) return undefined;
      const box = clip ?? enclosingBox(branches.map(([layer]) => layer));
      const midpoint = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const projected = rigid ? transform.transformPoint(midpoint) : midpoint;

      const group: Layer = {
        ...newLayer(id, "Frame", box, parent),
        radius: clip?.radius ?? 0,
        group: true,
        overflow: clip ? "hidden" : "visible",
        opacity,
        hidden,
        name: label(element, "Group"),
      };

      const children = childrenOf(branches, box);

      const styles = filterStyles(
        element,
        [group, ...children],
        rigid ? new DOMMatrix() : transform,
      );

      if (styles === undefined) return undefined;

      return [
        {
          ...group,
          x: projected.x - box.width / 2,
          y: projected.y - box.height / 2,
          rotation: rigid ? angleOf(transform) : 0,
          ...styles,
        },
        ...children,
      ];
    }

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

    const drawn: Layer = {
      ...layer,
      ...surface,
      path: vectorPath,
      name: label(element, "Path"),
      opacity,
      hidden,
    };

    const styles = filterStyles(element, [drawn], placement.matrix);

    return styles === undefined ? undefined : [{ ...drawn, ...styles }];
  }

  /** A layer from an SVG that Draftroom wrote, in the coordinates of its own element. */
  function visitOwn(
    element: Element,
    { saved, contents }: OwnSvgLayer,
    id: LayerId,
    parent: LayerId,
    local: Context,
  ): Branch | undefined {
    if (contents === element) {
      const path = collect(element, parent, local)?.[0];
      const styles = path && filterStyles(element, path, local.matrix);

      return styles && [{ ...path[0], ...styles }];
    }

    const branches = collect(contents, id, local);

    if (branches === undefined) return undefined;
    const styles = Struct.omit(saved, ["flipX", "flipY"]);
    const inset = borderInsets(styles.border);

    const group: Layer = {
      ...newLayer(id, "Frame", { x: 0, y: 0, width: saved.width, height: saved.height }, parent),
      ...styles,
      group: true,
    };

    return [group, ...childrenOf(branches, { x: inset.left, y: inset.top })];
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
  const corner = { x: center.x - width / 2, y: center.y - height / 2 };
  const [only] = branches;

  // An SVG that Draftroom wrote is already the layer around everything.
  if (
    branches.length === 1 &&
    only?.[0].group === true &&
    initial.opacity === 1 &&
    !initial.hidden &&
    root.querySelector(":scope > [" + boxAttribute + "]") !== null
  ) {
    const [layer, ...children] = only;

    return [{ ...layer, x: layer.x + corner.x, y: layer.y + corner.y, parent: null }, ...children];
  }

  const frame = newLayer(id, "Frame", {
    ...corner,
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

/**
 * Atomic, editable SVG import. An unsupported descendant rejects the complete branch.
 *
 * @param mostLayers - Most layers that the drawing may become.
 */
export const importSvg = Effect.fn("svg.import")(function* (
  source: string,
  center: Point,
  fresh: () => LayerId,
  name: string = "SVG",
  mostLayers: number = maxImportedLayers,
) {
  const layers = yield* Effect.try({
    try: () => parse(source, center, fresh, name, mostLayers),
    catch: invalid,
  });

  if (layers === undefined) return yield* invalid();

  if (layers instanceof SvgImportError) return yield* layers;

  return { layers, root: layers[0].id, skipped: false };
});
