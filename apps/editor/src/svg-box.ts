import { Option, Predicate, Schema, Struct } from "effect";
import {
  dropShadows,
  flattenGradientStops,
  cropStops,
  isShaderFill,
  isSizedRadial,
  Layer,
  LayerId,
  newLayer,
  orderedFills,
  visibleOutline,
  visibleStroke,
  withoutColorLinks,
  type Fill,
} from "@draftroom/core";
import { borderInsets } from "./borders.ts";
import { gradientTrack } from "./gradient-motion.ts";
import { svgOutline } from "./svg-shape.ts";

/** Marks the element of a layer, so that Draftroom reads its own SVG back as the same layers. */
export const boxAttribute = "data-draftroom-box";

/** Marks the element around the children of a layer. */
export const contentsAttribute = "data-draftroom-contents";

/** Create an SVG element with its attributes. */
export function svgElement(tag: string, attributes: Record<string, string | number> = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);

  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));

  return node;
}

/** Put a paint, a clip or a filter among the definitions and return the value that refers to it. */
function svgReference(defs: Element, node: Element) {
  const id = "paint-" + String(defs.childElementCount + 1);
  node.setAttribute("id", id);
  defs.append(node);

  return "url(#" + id + ")";
}

/** What keeps a layer from being written with native SVG shapes, in words for the person. */
export type SvgObstacle = { readonly obstacle: string };

/** The SVG paint of a fill. */
export function svgPaint(defs: Element, layer: Layer, fill: Fill): string | SvgObstacle {
  if (Predicate.isString(fill)) return fill;

  if (isShaderFill(fill)) return { obstacle: "shader" };

  if (fill.kind === "image") return { obstacle: "picture fill" };

  if (fill.kind === "conic") return { obstacle: "conic gradient" };
  let gradient: Element;
  let stops = flattenGradientStops(fill.stops, fill.mix);
  // SVG has no stops past 100%, so a radial gradient that uses them gets a larger circle.
  const reach = fill.kind === "radial" ? Math.max(1, (stops.at(-1)?.position ?? 100) / 100) : 1;

  if (reach > 1) stops = stops.map((stop) => ({ ...stop, position: stop.position / reach }));

  if (fill.kind === "linear") {
    const { start, end } = gradientTrack(fill, layer.width, layer.height, 1);
    gradient = svgElement("linearGradient", { x1: start.x, y1: start.y, x2: end.x, y2: end.y });
  } else if (isSizedRadial(fill)) {
    const cx = (fill.x / 100) * layer.width;
    const cy = (fill.y / 100) * layer.height;
    const rx = (fill.radius.x / 100) * layer.width * reach;
    const ry = (fill.radius.y / 100) * layer.height * reach;

    gradient =
      rx <= 0 || ry <= 0
        ? svgElement("radialGradient", { cx, cy, r: 0 })
        : svgElement("radialGradient", {
            cx: 0,
            cy: 0,
            r: 1,
            gradientTransform: "matrix(" + [rx, 0, 0, ry, cx, cy].join(" ") + ")",
          });
  } else {
    const { start, end } = gradientTrack(fill, layer.width, layer.height, 1);

    const dx = Math.abs(end.x - start.x),
      dy = Math.abs(end.y - start.y);

    const radius = Math.hypot(dx, dy);
    const rx = (fill.contour === "ellipse" ? dx * Math.SQRT2 : radius) * reach;
    const ry = (fill.contour === "ellipse" ? dy * Math.SQRT2 : radius) * reach;

    gradient = svgElement("radialGradient", {
      cx: 0,
      cy: 0,
      r: 1,
      gradientTransform: "matrix(" + [rx, 0, 0, ry, start.x, start.y].join(" ") + ")",
    });
  }

  gradient.setAttribute("gradientUnits", "userSpaceOnUse");

  for (const stop of cropStops(stops))
    gradient.append(
      svgElement("stop", {
        offset: String(stop.position) + "%",
        "stop-color": stop.color,
        "stop-opacity": stop.opacity,
      }),
    );

  return svgReference(defs, gradient);
}

/** The painted parts of a box in SVG, from back to front around the layers inside it. */
type SvgBox = {
  /** A filter on the whole layer, for shadows that follow its shape. */
  readonly filter: string | undefined;
  readonly below: readonly Element[];
  readonly above: readonly Element[];
  /** Define the clip for layers inside, or give undefined when they may reach out of the box. */
  readonly clip: () => string | undefined;
};

/** The filter for the drop shadows of a layer. Its region is wide enough for everything that they paint. */
export function dropShadowFilter(defs: Element, layer: Layer): string | undefined {
  const drops = dropShadows(layer);

  if (drops.length === 0) return undefined;

  const reach =
    2 * Math.max(layer.width, layer.height) +
    drops.reduce(
      (sum, shadow) => sum + Math.abs(shadow.x) + Math.abs(shadow.y) + Math.ceil(shadow.blur * 3),
      0,
    );

  const filter = svgElement("filter", {
    filterUnits: "userSpaceOnUse",
    x: -reach,
    y: -reach,
    width: layer.width + reach * 2,
    height: layer.height + reach * 2,
    "color-interpolation-filters": "sRGB",
  });

  for (const shadow of drops)
    filter.append(
      svgElement("feDropShadow", {
        dx: shadow.x,
        dy: shadow.y,
        stdDeviation: shadow.blur,
        "flood-color": shadow.color,
        "flood-opacity": shadow.opacity,
      }),
    );

  return svgReference(defs, filter);
}

/** Whether nothing behind the box shows through its fills. */
function isOpaque(layer: Layer): boolean {
  return orderedFills(layer).some(
    (row) =>
      row.fillEnabled &&
      Predicate.isString(row.fill) &&
      row.fillOpacity >= 1 &&
      row.fill.length <= 7,
  );
}

/** Outer box shadows, painted behind the fill and cut out where the fill lets them through. */
function boxShadows(defs: Element, layer: Layer, outline: string): Element[] | undefined {
  const shadows = (layer.shadows ?? []).filter((shadow) => shadow.visible && !shadow.inset);

  if (layer.shadowType === "drop" || shadows.length === 0) return [];
  let cutout: string | undefined;

  if (!isOpaque(layer)) {
    const pad = Math.max(
      ...shadows.map(
        (shadow) =>
          Math.abs(shadow.x) +
          Math.abs(shadow.y) +
          Math.ceil(shadow.blur * 3) +
          Math.max(0, shadow.spread) +
          16,
      ),
    );

    const right = layer.width + pad;
    const outer = ["M", -pad, -pad, "H", right, "V", layer.height + pad, "H", -pad, "Z"].join(" ");
    const clip = svgElement("clipPath");
    clip.append(svgElement("path", { d: outer + " " + outline, "clip-rule": "evenodd" }));
    cutout = svgReference(defs, clip);
  }

  const painted: Element[] = [];

  for (const shadow of shadows.toReversed()) {
    const d = svgOutline(layer, -shadow.spread);

    if (d === undefined) return undefined;

    const path = svgElement("path", {
      d,
      fill: shadow.color,
      "fill-opacity": shadow.opacity,
      ...((shadow.x !== 0 || shadow.y !== 0) && {
        transform: "translate(" + String(shadow.x) + " " + String(shadow.y) + ")",
      }),
    });

    if (shadow.blur > 0) {
      const pad = Math.ceil(shadow.blur * 3) + Math.max(0, shadow.spread) + 4;

      const filter = svgElement("filter", {
        filterUnits: "userSpaceOnUse",
        x: -pad,
        y: -pad,
        width: layer.width + pad * 2,
        height: layer.height + pad * 2,
        "color-interpolation-filters": "sRGB",
      });

      filter.append(svgElement("feGaussianBlur", { stdDeviation: shadow.blur / 2 }));
      path.setAttribute("filter", svgReference(defs, filter));
    }

    if (cutout === undefined) painted.push(path);
    else {
      const masked = svgElement("g", { "clip-path": cutout });
      masked.append(path);
      painted.push(masked);
    }
  }

  return painted;
}

function contentsClip(defs: Element, layer: Layer): string | undefined {
  if (layer.overflow === "visible") return undefined;
  const inset = borderInsets(layer.border);
  const clip = svgElement("clipPath");

  if (Predicate.isNumber(layer.radius))
    clip.append(
      svgElement("rect", {
        x: inset.left,
        y: inset.top,
        width: Math.max(0, layer.width - inset.left - inset.right),
        height: Math.max(0, layer.height - inset.top - inset.bottom),
        rx: Math.max(0, layer.radius - inset.left),
      }),
    );
  else clip.append(svgElement("path", { d: svgOutline(layer, inset.left) ?? "" }));

  return svgReference(defs, clip);
}

/** Write the fills, border, outline, shadows and clip of a box with SVG shapes. */
export function svgBox(defs: Element, layer: Layer): SvgBox | SvgObstacle {
  if (layer.shadows?.some((shadow) => shadow.visible && shadow.inset) === true)
    return { obstacle: "inner shadow" };
  const outline = visibleOutline(layer.outline);

  if (outline?.style !== undefined && outline.style !== "solid")
    return { obstacle: outline.style + " outline" };
  const stroke = visibleStroke(layer.border);

  if (stroke?.sides) return { obstacle: "border with single sides" };

  if (stroke?.style && stroke.style !== "solid") return { obstacle: stroke.style + " border" };
  const fills: Element[] = [];
  const d = svgOutline(layer, 0);

  if (d === undefined) return { obstacle: "shape" };

  for (const row of orderedFills(layer).toReversed()) {
    if (!row.fillEnabled) continue;

    if (row.fillBlendMode !== undefined && row.fillBlendMode !== "normal")
      return { obstacle: "fill blend mode" };
    const fill = svgPaint(defs, layer, row.fill);

    if (!Predicate.isString(fill)) return fill;
    fills.push(svgElement("path", { d, fill, "fill-opacity": row.fillOpacity }));
  }

  const line = (width: number, color: string, opacity: number | undefined, inset: number) => {
    const edge = svgOutline(layer, inset);

    return edge === undefined
      ? undefined
      : svgElement("path", {
          d: edge,
          fill: "none",
          stroke: color,
          "stroke-opacity": opacity ?? 1,
          "stroke-width": width,
        });
  };

  const placement = stroke?.placement ?? "inside";
  const shift = { inside: 0.5, center: 0, outside: -0.5 }[placement];
  const none: readonly Element[] = [];

  const border =
    stroke === undefined
      ? none
      : line(stroke.width, stroke.color, stroke.opacity, shift * stroke.width);

  const ring =
    outline === undefined
      ? none
      : line(
          outline.width,
          outline.color,
          outline.opacity,
          -((outline.offset ?? 0) + outline.width / 2),
        );

  const shadows = boxShadows(defs, layer, d);

  if (border === undefined || ring === undefined || shadows === undefined)
    return { obstacle: "shape" };
  const edge = "localName" in border ? [border] : border;

  return {
    filter: dropShadowFilter(defs, layer),
    below: [...shadows, ...fills, ...(placement === "inside" ? edge : [])],
    above: [...(placement === "inside" ? [] : edge), ...("localName" in ring ? [ring] : ring)],
    clip: () => contentsClip(defs, layer),
  };
}

const side = Schema.Finite.check(Schema.isGreaterThan(0));

const boxStyles = [
  "fill",
  "fillEnabled",
  "fillOpacity",
  "fillStack",
  "border",
  "outline",
  "shadows",
  "shadowType",
  "radius",
  "overflow",
  "drawing",
] as const;

const savedBox = Schema.fromJsonString(
  Schema.Struct({
    width: side,
    height: side,
    flipX: Layer.fields.flipX,
    flipY: Layer.fields.flipY,
    ...Struct.map(Struct.pick(Layer.fields, boxStyles), Schema.optionalKey),
  }),
);

type SavedBox = typeof savedBox.Type;

const flips = ({ flipX, flipY }: Pick<Layer, "flipX" | "flipY">) => ({
  ...(flipX === true && { flipX }),
  ...(flipY === true && { flipY }),
});

/** The size, corners and styles that a group needs to come back exactly. */
export function boxMetadata(source: Layer): string {
  const layer = withoutColorLinks(source);
  const painted = layer.fillEnabled === true;

  return JSON.stringify({
    width: layer.width,
    height: layer.height,
    ...flips(layer),
    ...(layer.group === true &&
      Struct.pick(
        layer,
        boxStyles.filter((key) => painted || (key !== "fill" && key !== "fillOpacity")),
      )),
  } satisfies SavedBox);
}

function definitionIn(owner: ParentNode, value: string): Element | null {
  const id = /^url\(#([\w.-]+)\)$/.exec(value)?.[1];

  return id === undefined ? null : owner.querySelector("#" + CSS.escape(id));
}

/** The region of a filter only has to hold its picture, so it may differ. */
const regionAttributes: ReadonlySet<string> = new Set(["x", "y", "width", "height"]);

function sameDrawing(
  first: Element,
  firstDefs: ParentNode,
  second: Element,
  secondDefs: ParentNode,
): boolean {
  if (first.localName !== second.localName || first.childElementCount !== second.childElementCount)
    return false;

  const names = new Set([...first.getAttributeNames(), ...second.getAttributeNames()]);

  for (const name of names) {
    if (name === "id" || name === "xmlns") continue;

    if (first.localName === "filter" && regionAttributes.has(name)) continue;
    const left = first.getAttribute(name);
    const right = second.getAttribute(name);

    if (left?.startsWith("url(") === true && right?.startsWith("url(") === true) {
      const one = definitionIn(firstDefs, left);
      const other = definitionIn(secondDefs, right);

      if (one === null || other === null || !sameDrawing(one, firstDefs, other, secondDefs))
        return false;
    } else if (left !== right) return false;
  }

  return Array.from(first.children).every((child, index) => {
    const other = second.children[index];

    return other !== undefined && sameDrawing(child, firstDefs, other, secondDefs);
  });
}

/** A layer that Draftroom wrote: its size and styles, and the elements of the layers in it. */
export type OwnSvgLayer = {
  readonly saved: SavedBox;
  readonly contents: Element;
};

/**
 * Read the element of a layer from an SVG that Draftroom wrote.
 *
 * The saved styles count only while they draw what the element shows. An SVG that another app
 * changed is read from its shapes instead.
 */
export function readOwnLayer(element: Element): OwnSvgLayer | undefined {
  const saved = Option.getOrUndefined(
    Schema.decodeOption(savedBox)(element.getAttribute(boxAttribute) ?? ""),
  );

  if (saved === undefined) return undefined;
  const children = Array.from(element.children);
  const at = children.findIndex((child) => child.hasAttribute(contentsAttribute));
  const contents = children[at];

  if (contents === undefined)
    return children.length === 1 &&
      children[0]?.localName === "path" &&
      !element.hasAttribute("clip-path")
      ? { saved, contents: element }
      : undefined;

  const defs = svgElement("defs");
  const blank = newLayer(LayerId.make("box"), "Frame", { x: 0, y: 0, width: 1, height: 1 });
  const box = svgBox(defs, { ...blank, fillEnabled: false, ...saved, group: true });

  if ("obstacle" in box) return undefined;
  const expected = svgElement("g", { ...(box.filter !== undefined && { filter: box.filter }) });
  const clip = box.clip();
  const inner = svgElement("g", { ...(clip !== undefined && { "clip-path": clip }) });
  expected.append(...box.below, inner, ...box.above);
  const actual = svgElement("g");
  const filter = element.getAttribute("filter");

  if (filter !== null) actual.setAttribute("filter", filter);

  for (const child of children) {
    const copy = child.cloneNode(child !== contents);

    if (child === contents && copy instanceof Element) copy.removeAttribute(contentsAttribute);
    actual.append(copy);
  }

  return sameDrawing(expected, defs, actual, element.ownerDocument)
    ? { saved, contents }
    : undefined;
}
