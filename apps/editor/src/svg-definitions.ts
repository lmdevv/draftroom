import type { Box, Shadow } from "@draftroom/core";
import { gradientTrack } from "./gradient-motion.ts";
import type { ColorStop, Gradient } from "./gradients.ts";
import { importColor } from "./import-paint.ts";
import { svgAlpha, svgLength, svgMatrix } from "./svg-geometry.ts";

const local = /^url\(#([\w.-]+)\)$/;

export function localPaint(value: string) {
  return local.test(value);
}

function definition(owner: Element, value: string) {
  const id = local.exec(value)?.[1];

  if (id === undefined) return undefined;
  const node = owner.ownerDocument.getElementById(id);

  return node?.parentElement?.localName === "defs" ? node : undefined;
}

/** SVG clipping rectangles become groups with their own clipped viewport. */
export function clipBox(owner: Element, ref: string) {
  const clip = definition(owner, ref);
  const rect = clip?.firstElementChild;

  if (
    clip?.localName !== "clipPath" ||
    clip.childElementCount !== 1 ||
    rect?.localName !== "rect" ||
    clip.hasAttribute("transform") ||
    rect.hasAttribute("transform") ||
    (clip.getAttribute("clipPathUnits") ?? "userSpaceOnUse") !== "userSpaceOnUse"
  )
    return undefined;

  const x = svgLength(rect.getAttribute("x"), 0),
    y = svgLength(rect.getAttribute("y"), 0);

  const width = svgLength(rect.getAttribute("width")),
    height = svgLength(rect.getAttribute("height"));

  const radius = svgLength(rect.getAttribute("rx") ?? rect.getAttribute("ry"), 0);

  if (
    x === undefined ||
    y === undefined ||
    width === undefined ||
    height === undefined ||
    radius === undefined ||
    width <= 0 ||
    height <= 0 ||
    radius < 0 ||
    svgLength(rect.getAttribute("ry"), radius) !== radius
  )
    return undefined;

  return { x, y, width, height, radius };
}

/** A local SVG filter that drop shadows or one blur replace exactly. Lengths are in user units. */
export type ImportedSvgFilter = {
  readonly effect:
    | { readonly kind: "drop"; readonly shadows: readonly Shadow[] }
    | { readonly kind: "blur"; readonly radius: number };
  /** The filter mixes colors in linear light, as SVG does by default and CSS never does. */
  readonly linear: boolean;
  /** What the filter paints of an element whose shapes fill `box`. The rest is cut off. */
  readonly region: (box: Box) => Box;
};

const filterAttributes: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    filter: ["filterUnits", "primitiveUnits", "x", "y", "width", "height"],
    feDropShadow: ["dx", "dy", "stdDeviation", "flood-color", "flood-opacity"],
    feGaussianBlur: ["stdDeviation"],
  }).map(([tag, names]) => [
    tag,
    new Set([...names, "id", "in", "result", "color-interpolation-filters"]),
  ]),
);

/** Any other attribute, such as a style or a primitive's own region, can change the picture. */
function hasKnownAttributes(node: Element) {
  const known = filterAttributes.get(node.localName);

  return (
    known !== undefined &&
    Array.from(node.attributes).every(
      (attr) => attr.namespaceURI === "http://www.w3.org/2000/xmlns/" || known.has(attr.name),
    )
  );
}

function filterRegion(node: Element): ImportedSvgFilter["region"] | undefined {
  const raw = (name: string) => node.getAttribute(name)?.trim();
  const units = raw("filterUnits") ?? "objectBoundingBox";

  if (units === "userSpaceOnUse") {
    const x = svgLength(raw("x") ?? ""),
      y = svgLength(raw("y") ?? ""),
      width = svgLength(raw("width") ?? ""),
      height = svgLength(raw("height") ?? "");

    if (x === undefined || y === undefined || width === undefined || height === undefined)
      return undefined;

    return () => ({ x, y, width, height });
  }

  if (units !== "objectBoundingBox") return undefined;

  const share = (name: string, fallback: string) => {
    const value = raw(name) ?? fallback;
    const amount = svgLength(value.replace(/%$/, ""));

    return amount === undefined ? undefined : amount / (value.endsWith("%") ? 100 : 1);
  };

  const x = share("x", "-10%"),
    y = share("y", "-10%"),
    width = share("width", "120%"),
    height = share("height", "120%");

  if (x === undefined || y === undefined || width === undefined || height === undefined)
    return undefined;

  return (box) => ({
    x: box.x + x * box.width,
    y: box.y + y * box.height,
    width: width * box.width,
    height: height * box.height,
  });
}

function dropShadow(node: Element): Shadow | undefined {
  const x = svgLength(node.getAttribute("dx"), 2);
  const y = svgLength(node.getAttribute("dy"), 2);
  const blur = svgLength(node.getAttribute("stdDeviation"), 2);
  const color = importColor(node.getAttribute("flood-color") ?? "black");
  const alpha = svgAlpha(node.getAttribute("flood-opacity") ?? "1");

  if (
    x === undefined ||
    y === undefined ||
    blur === undefined ||
    blur < 0 ||
    color === undefined ||
    alpha === undefined
  )
    return undefined;

  return {
    x,
    y,
    blur,
    spread: 0,
    inset: false,
    visible: true,
    color: color.color,
    opacity: color.opacity * alpha,
  };
}

/** Read a local SVG `<filter>`. One that a layer cannot show exactly gives `undefined`. */
export function readFilter(owner: Element, ref: string): ImportedSvgFilter | undefined {
  const node = definition(owner, ref);

  if (node?.localName !== "filter" || !hasKnownAttributes(node)) return undefined;

  if ((node.getAttribute("primitiveUnits") ?? "userSpaceOnUse") !== "userSpaceOnUse")
    return undefined;
  const region = filterRegion(node);
  const steps = Array.from(node.children);

  // Each step has to work on the picture that the step before it made.
  const chained = steps.every((step, index) => {
    const input = step.getAttribute("in");
    const before = steps[index - 1];

    return (
      hasKnownAttributes(step) &&
      (input === null ||
        (before === undefined
          ? input === "SourceGraphic"
          : input === before.getAttribute("result")))
    );
  });

  if (region === undefined || !chained) return undefined;

  const linear = steps.some(
    (step) =>
      step
        .closest("[color-interpolation-filters]")
        ?.getAttribute("color-interpolation-filters")
        ?.trim() !== "sRGB",
  );

  const [first] = steps;

  if (first?.localName === "feGaussianBlur" && steps.length === 1) {
    const radius = svgLength(first.getAttribute("stdDeviation"), 0);

    return radius === undefined || radius < 0
      ? undefined
      : { effect: { kind: "blur", radius }, linear, region };
  }

  const shadows: Shadow[] = [];

  for (const step of steps) {
    const shadow = step.localName === "feDropShadow" ? dropShadow(step) : undefined;

    if (shadow === undefined) return undefined;
    shadows.push(shadow);
  }

  return shadows.length === 0 ? undefined : { effect: { kind: "drop", shadows }, linear, region };
}

/** Every shape with a gradient gets a copy of its stops, so a long list is drawn as a picture. */
const mostStops = 256;

function stopsOf(gradient: Element) {
  const stops: ColorStop[] = [];

  if (gradient.childElementCount > mostStops) return undefined;

  for (const stop of gradient.children) {
    if (stop.localName !== "stop" || stop.hasAttribute("style")) return undefined;
    const color = importColor(stop.getAttribute("stop-color") ?? "black");
    const opacity = svgAlpha(stop.getAttribute("stop-opacity") ?? "1");
    const offset = svgAlpha(stop.getAttribute("offset") ?? "0");

    if (!color || opacity === undefined || offset === undefined) return undefined;
    const position = Math.max(stops.at(-1)?.position ?? 0, offset * 100);
    stops.push({ color: color.color, opacity: opacity * color.opacity, position });
  }

  return stops.length >= 2 ? stops : undefined;
}

const close = (x: number, y: number) => Math.abs(x - y) < 1e-6;

const percent = (value: number) => Math.max(0, Math.min(100, value));

/** Recover CSS gradient geometry from a local SVG paint server without loading any resources. */
export function readGradient(
  owner: Element,
  ref: string,
  box: Box,
  matrix: DOMMatrix,
): Gradient | undefined {
  const node = definition(owner, ref);

  if (!node || (node.getAttribute("spreadMethod") ?? "pad") !== "pad") return undefined;
  const stops = stopsOf(node);

  if (!stops) return undefined;
  const units = node.getAttribute("gradientUnits") ?? "objectBoundingBox";
  const relative = units === "objectBoundingBox";

  if (!relative && units !== "userSpaceOnUse") return undefined;

  const basis = relative
    ? new DOMMatrix().scale(box.width, box.height)
    : new DOMMatrix().translate(-box.x, -box.y).multiply(matrix);

  const transform = svgMatrix(basis, node.getAttribute("gradientTransform"));

  if (!transform || !transform.is2D) return undefined;

  const coord = (name: string, fallback: number) => {
    const raw = node.getAttribute(name);

    return relative && raw !== null && raw.endsWith("%") ? svgAlpha(raw) : svgLength(raw, fallback);
  };

  if (node.localName === "linearGradient") {
    const x1 = coord("x1", 0),
      y1 = coord("y1", 0),
      x2 = coord("x2", relative ? 1 : box.width),
      y2 = coord("y2", 0);

    if (x1 === undefined || x2 === undefined || y1 === undefined || y2 === undefined)
      return undefined;
    // A gradient's rate of change transforms by the inverse transpose.
    const inverse = transform.inverse();

    const dx = x2 - x1,
      dy = y2 - y1;

    const u = inverse.a * dx + inverse.b * dy,
      v = inverse.c * dx + inverse.d * dy;

    const angle = ((Math.atan2(u, -v) * 180) / Math.PI + 360) % 360;

    if (!Number.isFinite(angle) || (u === 0 && v === 0)) return undefined;
    const fill = { kind: "linear", angle, stops } as const;
    const { start, end } = gradientTrack(fill, box.width, box.height, 1);
    const from = transform.transformPoint({ x: x1, y: y1 });
    const extent = (end.x - start.x) * u + (end.y - start.y) * v;
    const bias = (from.x - start.x) * u + (from.y - start.y) * v;

    if (!(extent > 0)) return undefined;

    const mapped = stops.map((stop) => ({
      color: stop.color,
      opacity: stop.opacity,
      position: (bias * 100 + stop.position * (dx * dx + dy * dy)) / extent,
    }));

    if (
      mapped.some(
        (stop) =>
          !Number.isFinite(stop.position) || stop.position < -1e-6 || stop.position > 100.000001,
      )
    )
      return undefined;

    return {
      ...fill,
      stops: mapped.map((stop) => ({
        color: stop.color,
        opacity: stop.opacity,
        position: percent(stop.position),
      })),
    };
  }

  if (
    node.localName !== "radialGradient" ||
    node.hasAttribute("fx") ||
    node.hasAttribute("fy") ||
    node.hasAttribute("fr") ||
    !close(transform.b, 0) ||
    !close(transform.c, 0)
  )
    return undefined;

  const cx = coord("cx", 0.5),
    cy = coord("cy", 0.5),
    r = coord("r", 0.5);

  if (cx === undefined || cy === undefined || r === undefined || r < 0) return undefined;
  const center = transform.transformPoint({ x: cx, y: cy });

  const x = (center.x / box.width) * 100,
    y = (center.y / box.height) * 100;

  if (x < -1e-6 || x > 100.000001 || y < -1e-6 || y > 100.000001) return undefined;

  const dx = Math.max(center.x, box.width - center.x),
    dy = Math.max(center.y, box.height - center.y);

  const rx = Math.abs(transform.a * r),
    ry = Math.abs(transform.d * r);

  if (rx > 0 && ry > 0 && close(rx, ry) && close(rx, Math.hypot(dx, dy))) {
    return {
      kind: "radial",
      contour: "circle",
      x: percent(x),
      y: percent(y),
      stops,
    };
  }

  if (rx > 0 && ry > 0 && close(rx, dx * Math.SQRT2) && close(ry, dy * Math.SQRT2)) {
    return {
      kind: "radial",
      contour: "ellipse",
      x: percent(x),
      y: percent(y),
      stops,
    };
  }

  if (box.width <= 0 || box.height <= 0 || !Number.isFinite(rx) || !Number.isFinite(ry))
    return undefined;

  return {
    kind: "radial",
    radius: { x: (rx / box.width) * 100, y: (ry / box.height) * 100 },
    x: percent(x),
    y: percent(y),
    stops,
  };
}
