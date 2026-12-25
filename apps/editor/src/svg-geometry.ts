import * as svg from "svg-pathdata";

import type { Point } from "@draftroom/core";
import type { Contour } from "./pen-motion.ts";

const primitives = svg.SVGShapes;

const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/** Only unitless user coordinates and CSS pixels have a fixed value in a detached drawing. */
export function svgLength(raw: string | null, fallback?: number) {
  if (raw === null) return fallback;
  const token = raw.trim().replace(/px$/i, "");

  return number.test(token) && Number.isFinite(Number(token)) ? Number(token) : undefined;
}

export function svgAlpha(value: string) {
  const percent = value.endsWith("%");
  const raw = percent ? value.slice(0, -1) : value;

  if (!number.test(raw) || !Number.isFinite(Number(raw))) return undefined;

  return Math.max(0, Math.min(1, Number(raw) / (percent ? 100 : 1)));
}

function numbers(value: string) {
  const tokens = value.trim().split(/\s*,\s*|\s+/);

  if (!tokens.every((token) => number.test(token) && Number.isFinite(Number(token))))
    return undefined;

  return tokens.map(Number);
}

function fraction(position: string | undefined) {
  if (position === "Min") return 0;

  return position === "Max" ? 1 : 0.5;
}

/** The viewBox maps the drawing into the root viewport before individual element transforms. */
export function svgViewport(root: Element) {
  const raw = root.getAttribute("viewBox");
  const box = raw === null ? undefined : numbers(raw);

  if (raw !== null && box?.length !== 4) return undefined;
  const [x = 0, y = 0, w = 300, h = 150] = box ?? [];

  if (w <= 0 || h <= 0) return undefined;

  const width = root.getAttribute("width"),
    height = root.getAttribute("height");

  const px = width === "100%" ? null : width,
    py = height === "100%" ? null : height;

  const givenW = svgLength(px, w),
    givenH = svgLength(py, h);

  if (givenW === undefined || givenH === undefined || givenW <= 0 || givenH <= 0) return undefined;
  const targetW = box && px === null ? (givenH * w) / h : givenW;
  const targetH = box && py === null ? (givenW * h) / w : givenH;

  let sx = box ? targetW / w : 1,
    sy = box ? targetH / h : 1;

  let left = 0,
    top = 0;

  const align = (root.getAttribute("preserveAspectRatio") ?? "xMidYMid meet").trim();

  if (box && align !== "none") {
    const match = /^x(Min|Mid|Max)Y(Min|Mid|Max)(?:\s+(meet|slice))?$/.exec(align);

    if (!match) return undefined;
    const scale = match[3] === "slice" ? Math.max(sx, sy) : Math.min(sx, sy);
    sx = scale;
    sy = scale;

    left = fraction(match[1]) * (targetW - w * scale);
    top = fraction(match[2]) * (targetH - h * scale);
  }

  return {
    width: targetW,
    height: targetH,
    matrix: new DOMMatrix().translate(left, top).scale(sx, sy).translate(-x, -y),
  };
}

function operation(name: string, args: readonly number[]) {
  const [a, b, c] = args;

  if (a === undefined) return undefined;
  const transform = new DOMMatrix();

  switch (name) {
    case "matrix":
      return args.length === 6 ? new DOMMatrix([...args]) : undefined;
    case "translate":
      return args.length <= 2 ? transform.translate(a, b ?? 0) : undefined;
    case "scale":
      return args.length <= 2 ? transform.scale(a, b ?? a) : undefined;
    case "rotate":
      if (args.length === 1) return transform.rotate(a);

      if (args.length === 3 && b !== undefined && c !== undefined)
        return transform.translate(b, c).rotate(a).translate(-b, -c);

      return undefined;
    case "skewX":
      return args.length === 1 ? transform.skewX(a) : undefined;
    case "skewY":
      return args.length === 1 ? transform.skewY(a) : undefined;
    default:
      return undefined;
  }
}

/** Parse the complete SVG transform list. A malformed suffix invalidates the element. */
export function svgMatrix(parent: DOMMatrix, raw: string | null) {
  if (raw === null || raw.trim() === "none") return parent;
  const source = raw.trim();
  const pattern = /([a-zA-Z]+)\s*\(([^()]*)\)/y;
  let offset = 0;
  let matrix = parent;

  while (offset < source.length) {
    pattern.lastIndex = offset;
    const match = pattern.exec(source);

    if (match?.[1] === undefined || match[2] === undefined) return undefined;
    const args = numbers(match[2]);
    const next = args ? operation(match[1], args) : undefined;

    if (!next) return undefined;
    matrix = matrix.multiply(next);
    offset = pattern.lastIndex;
    const separator = /\s*,?\s*/y;
    separator.lastIndex = offset;
    separator.exec(source);
    offset = separator.lastIndex;
  }

  if (source.endsWith(",") || !Number.isFinite(matrix.a * matrix.d - matrix.b * matrix.c))
    return undefined;

  return matrix;
}

/** Translate anchors as points and handles as vectors. */
export function transformContour({ nodes, closed }: Contour, matrix: DOMMatrix): Contour {
  const project = (point: Point, translate: boolean) => ({
    x: matrix.a * point.x + matrix.c * point.y + (translate ? matrix.e : 0),
    y: matrix.b * point.x + matrix.d * point.y + (translate ? matrix.f : 0),
  });

  return {
    closed,
    nodes: nodes.map((node) => ({
      ...project(node, true),
      ...(node.incoming && { incoming: project(node.incoming, false) }),
      ...(node.outgoing && { outgoing: project(node.outgoing, false) }),
    })),
  };
}

/** Basic SVG shapes share path parsing, editing and export with authored pen paths. */
export function elementCommands(element: Element) {
  const length = (name: string, fallback = 0) => svgLength(element.getAttribute(name), fallback);
  const tag = element.localName;

  if (tag === "path") return element.getAttribute("d") ?? undefined;

  if (tag === "polyline" || tag === "polygon") {
    const points = numbers(element.getAttribute("points") ?? "");

    if (!points || points.length % 2 !== 0 || points.length < (tag === "polygon" ? 6 : 4))
      return undefined;

    return (
      tag === "polygon" ? primitives.createPolygon(points) : primitives.createPolyline(points)
    ).encode();
  }

  if (tag === "line") {
    const startX = length("x1"),
      startY = length("y1"),
      endX = length("x2"),
      endY = length("y2");

    if (startX === undefined || startY === undefined || endX === undefined || endY === undefined)
      return undefined;

    return primitives.createPolyline([startX, startY, endX, endY]).encode();
  }

  if (tag === "rect") {
    const x = length("x"),
      y = length("y"),
      width = length("width"),
      height = length("height");

    const rx = length("rx"),
      ry = length("ry");

    if (
      x === undefined ||
      y === undefined ||
      width === undefined ||
      height === undefined ||
      width <= 0 ||
      height <= 0 ||
      rx === undefined ||
      ry === undefined ||
      rx < 0 ||
      ry < 0
    )
      return undefined;

    return primitives
      .createRect(
        x,
        y,
        width,
        height,
        element.hasAttribute("rx") ? rx : ry,
        element.hasAttribute("ry") ? ry : rx,
      )
      .encode();
  }

  if (tag === "circle" || tag === "ellipse") {
    const x = length("cx"),
      y = length("cy");

    const rx = length(tag === "circle" ? "r" : "rx"),
      ry = length(tag === "circle" ? "r" : "ry");

    if (
      x === undefined ||
      y === undefined ||
      rx === undefined ||
      ry === undefined ||
      rx <= 0 ||
      ry <= 0
    )
      return undefined;

    return primitives.createEllipse(rx, ry, x, y).encode();
  }

  return undefined;
}
