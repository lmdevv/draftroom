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

/** Local SVG filter primitives that map directly to Draftroom drop shadows or Gaussian blur. */
export type ImportedSvgFilter =
  | { readonly kind: "drop"; readonly shadows: readonly Shadow[] }
  | { readonly kind: "blur"; readonly radius: number };

/** Recover drop shadow or Gaussian blur definitions from a local SVG `<filter>`. */
export function readFilter(owner: Element, ref: string): ImportedSvgFilter | undefined {
  const node = definition(owner, ref);

  if (node?.localName !== "filter" || node.childElementCount === 0) return undefined;
  const children = Array.from(node.children);

  if (children.every((child) => child.localName === "feDropShadow")) {
    const shadows: Shadow[] = [];

    for (const child of children) {
      const dx = svgLength(child.getAttribute("dx"), 0);
      const dy = svgLength(child.getAttribute("dy"), 0);
      const blur = svgLength(child.getAttribute("stdDeviation"), 0);
      const color = importColor(child.getAttribute("flood-color") ?? "black");
      const floodOpacity = svgAlpha(child.getAttribute("flood-opacity") ?? "1");

      if (
        dx === undefined ||
        dy === undefined ||
        blur === undefined ||
        blur < 0 ||
        color === undefined ||
        floodOpacity === undefined
      )
        return undefined;

      shadows.push({
        x: dx,
        y: dy,
        blur,
        spread: 0,
        inset: false,
        visible: true,
        color: color.color,
        opacity: color.opacity * floodOpacity,
      });
    }

    return shadows.length > 0 ? { kind: "drop", shadows } : undefined;
  }

  if (children.length === 1 && children[0]?.localName === "feGaussianBlur") {
    const radius = svgLength(children[0].getAttribute("stdDeviation"), 0);

    if (radius === undefined || radius < 0) return undefined;

    return { kind: "blur", radius };
  }

  return undefined;
}

function stopsOf(gradient: Element) {
  const stops: ColorStop[] = [];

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
