import type { Anchor, Box, Point, VectorPath } from "@draftroom/core";

const ZERO_EPSILON = 1e-12;

const BEND_EDGE_GUARD = 0.05;

// Sample the entire cubic so a loop can contribute several local minima.
const COARSE_SAMPLES = 64;

const GOLDEN_RATIO = (Math.sqrt(5) - 1) / 2;

// Shrink each two-sample interval below 1e-12 in parameter space.
const GOLDEN_STEPS = 50;

type Segment = {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly start: Anchor;
  readonly end: Anchor;
};

type Cubic = {
  readonly p0: Point;
  readonly p1: Point;
  readonly p2: Point;
  readonly p3: Point;
};

function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hasControl(handle: Point | undefined): handle is Point {
  return handle !== undefined && (handle.x !== 0 || handle.y !== 0);
}

function isStraight(start: Anchor, end: Anchor): boolean {
  return !hasControl(start.outgoing) && !hasControl(end.incoming);
}

function optionalHandle(offset: Point): Point | undefined {
  const x = cleanZero(offset.x);
  const y = cleanZero(offset.y);

  return x === 0 && y === 0 ? undefined : { x, y };
}

function makeAnchor(x: number, y: number, incoming?: Point, outgoing?: Point): Anchor {
  const cx = cleanZero(x);
  const cy = cleanZero(y);

  if (incoming !== undefined && outgoing !== undefined) return { x: cx, y: cy, incoming, outgoing };

  if (incoming !== undefined) return { x: cx, y: cy, incoming };

  if (outgoing !== undefined) return { x: cx, y: cy, outgoing };

  return { x: cx, y: cy };
}

function segmentAt(nodes: readonly Anchor[], index: number): Segment | undefined {
  if (nodes.length < 2 || !Number.isInteger(index) || index < 0 || index >= nodes.length) {
    return undefined;
  }

  const endIndex = (index + 1) % nodes.length;
  const start = nodes[index];
  const end = nodes[endIndex];

  if (start === undefined || end === undefined) return undefined;

  return { startIndex: index, endIndex, start, end };
}

function cubicControls(start: Anchor, end: Anchor): Cubic {
  return {
    p0: { x: start.x, y: start.y },
    p1:
      start.outgoing === undefined
        ? { x: start.x, y: start.y }
        : { x: start.x + start.outgoing.x, y: start.y + start.outgoing.y },
    p2:
      end.incoming === undefined
        ? { x: end.x, y: end.y }
        : { x: end.x + end.incoming.x, y: end.y + end.incoming.y },
    p3: { x: end.x, y: end.y },
  };
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function subPoint(a: Point, b: Point): Point {
  return { x: a.x - b.x, y: a.y - b.y };
}

function distanceSq(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;

  return dx * dx + dy * dy;
}

function cubicAt1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const inv = 1 - t;

  return inv * inv * inv * p0 + 3 * inv * inv * t * p1 + 3 * inv * t * t * p2 + t * t * t * p3;
}

function cubicPoint(curve: Cubic, t: number): Point {
  const inv = 1 - t;
  const w0 = inv * inv * inv;
  const w1 = 3 * inv * inv * t;
  const w2 = 3 * inv * t * t;
  const w3 = t * t * t;

  return {
    x: w0 * curve.p0.x + w1 * curve.p1.x + w2 * curve.p2.x + w3 * curve.p3.x,
    y: w0 * curve.p0.y + w1 * curve.p1.y + w2 * curve.p2.y + w3 * curve.p3.y,
  };
}

function cubicExtrema1D(p0: number, p1: number, p2: number, p3: number): readonly number[] {
  const d0 = p1 - p0;
  const d1 = p2 - p1;
  const d2 = p3 - p2;
  const a = d0 - 2 * d1 + d2;
  const bHalf = d1 - d0;
  const c = d0;
  const roots: number[] = [];

  if (Math.abs(a) < ZERO_EPSILON) {
    const b = 2 * bHalf;

    if (Math.abs(b) >= ZERO_EPSILON) {
      const t = -c / b;

      if (t > 0 && t < 1) roots.push(t);
    }

    return roots;
  }

  const discriminant = bHalf * bHalf - a * c;

  if (discriminant < 0) return roots;

  const root = Math.sqrt(discriminant);
  const q = -(bHalf + (bHalf >= 0 ? root : -root));

  if (q !== 0) {
    const t1 = q / a;
    const t2 = c / q;

    if (t1 > 0 && t1 < 1) roots.push(t1);

    if (t2 > 0 && t2 < 1) roots.push(t2);
  }

  return roots;
}

function formatCubicCommand(curve: Cubic): string {
  return `C ${String(curve.p1.x)} ${String(curve.p1.y)} ${String(curve.p2.x)} ${String(curve.p2.y)} ${String(curve.p3.x)} ${String(curve.p3.y)}`;
}

function refineCubicNearest(curve: Cubic, target: Point, low: number, high: number): number {
  let a = low;
  let b = high;
  let c = b - GOLDEN_RATIO * (b - a);
  let d = a + GOLDEN_RATIO * (b - a);
  let fc = distanceSq(cubicPoint(curve, c), target);
  let fd = distanceSq(cubicPoint(curve, d), target);

  for (let step = 0; step < GOLDEN_STEPS; step += 1) {
    if (fc <= fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - GOLDEN_RATIO * (b - a);
      fc = distanceSq(cubicPoint(curve, c), target);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + GOLDEN_RATIO * (b - a);
      fd = distanceSq(cubicPoint(curve, d), target);
    }
  }

  let t = (a + b) / 2;
  let bestDist = distanceSq(cubicPoint(curve, t), target);

  for (const endpoint of [low, high]) {
    const dist = distanceSq(cubicPoint(curve, endpoint), target);

    if (dist < bestDist) {
      bestDist = dist;
      t = endpoint;
    }
  }

  return t;
}

/**
 * Serialize anchors into absolute SVG path data (`M`, `L`, `C`, `Z`).
 * Segments without either control handle emit `L`, and a straight closing segment emits only `Z`.
 */
export function pathData(nodes: readonly Anchor[], closed: boolean): string {
  const first = nodes[0];

  if (first === undefined) return "";

  const commands: string[] = [`M ${String(first.x)} ${String(first.y)}`];

  for (let index = 0; index < nodes.length - 1; index += 1) {
    const start = nodes[index];
    const end = nodes[index + 1];

    if (start === undefined || end === undefined) continue;

    if (isStraight(start, end)) {
      commands.push(`L ${String(end.x)} ${String(end.y)}`);
    } else {
      commands.push(formatCubicCommand(cubicControls(start, end)));
    }
  }

  if (closed) {
    const last = nodes[nodes.length - 1];

    if (nodes.length >= 2 && last !== undefined && !isStraight(last, first)) {
      commands.push(formatCubicCommand(cubicControls(last, first)));
    }

    commands.push("Z");
  }

  return commands.join(" ");
}

/**
 * Compute the exact tight bounding box of a path from its anchors and cubic extrema.
 * Returns a 1x1 box at the origin when empty, and centers a minimum extent of 1 on any degenerate axis.
 */
export function pathBounds(nodes: readonly Anchor[], closed: boolean): Box {
  const first = nodes[0];

  if (first === undefined) return { x: 0, y: 0, width: 1, height: 1 };

  let minX = first.x;
  let maxX = first.x;
  let minY = first.y;
  let maxY = first.y;

  for (let index = 1; index < nodes.length; index += 1) {
    const node = nodes[index];

    if (node === undefined) continue;

    if (node.x < minX) minX = node.x;

    if (node.x > maxX) maxX = node.x;

    if (node.y < minY) minY = node.y;

    if (node.y > maxY) maxY = node.y;
  }

  const segmentCount = closed && nodes.length >= 2 ? nodes.length : Math.max(0, nodes.length - 1);

  for (let index = 0; index < segmentCount; index += 1) {
    const start = nodes[index];
    const end = nodes[(index + 1) % nodes.length];

    if (start === undefined || end === undefined || isStraight(start, end)) continue;

    const curve = cubicControls(start, end);

    for (const t of cubicExtrema1D(curve.p0.x, curve.p1.x, curve.p2.x, curve.p3.x)) {
      const x = cubicAt1D(curve.p0.x, curve.p1.x, curve.p2.x, curve.p3.x, t);

      if (x < minX) minX = x;

      if (x > maxX) maxX = x;
    }

    for (const t of cubicExtrema1D(curve.p0.y, curve.p1.y, curve.p2.y, curve.p3.y)) {
      const y = cubicAt1D(curve.p0.y, curve.p1.y, curve.p2.y, curve.p3.y, t);

      if (y < minY) minY = y;

      if (y > maxY) maxY = y;
    }
  }

  const rawWidth = maxX - minX;
  const rawHeight = maxY - minY;
  const width = rawWidth < 1 ? 1 : rawWidth;
  const height = rawHeight < 1 ? 1 : rawHeight;
  const x = rawWidth < 1 ? (minX + maxX) / 2 - 0.5 : minX;
  const y = rawHeight < 1 ? (minY + maxY) / 2 - 0.5 : minY;

  return { x: cleanZero(x), y: cleanZero(y), width, height };
}

/**
 * Split the segment starting at `index` at parameter `t`, inserting the new anchor after `index`.
 * Wraps the final anchor to the first when `index === nodes.length - 1` and preserves unrelated handles.
 */
export function splitSegment(
  nodes: readonly Anchor[],
  index: number,
  t: number,
): readonly Anchor[] {
  const segment = segmentAt(nodes, index);

  if (segment === undefined || !Number.isFinite(t)) return nodes;

  const u = clamp(t, 0, 1);
  const { startIndex, endIndex, start, end } = segment;

  if (isStraight(start, end)) {
    const point = lerpPoint(start, end, u);

    return nodes.toSpliced(index + 1, 0, point);
  }

  const curve = cubicControls(start, end);
  const p01 = lerpPoint(curve.p0, curve.p1, u);
  const p12 = lerpPoint(curve.p1, curve.p2, u);
  const p23 = lerpPoint(curve.p2, curve.p3, u);
  const p012 = lerpPoint(p01, p12, u);
  const p123 = lerpPoint(p12, p23, u);
  const mid = lerpPoint(p012, p123, u);

  const nextStart = makeAnchor(
    start.x,
    start.y,
    start.incoming,
    optionalHandle(subPoint(p01, curve.p0)),
  );

  const inserted = makeAnchor(
    mid.x,
    mid.y,
    optionalHandle(subPoint(p012, mid)),
    optionalHandle(subPoint(p123, mid)),
  );

  const nextEnd = makeAnchor(end.x, end.y, optionalHandle(subPoint(p23, curve.p3)), end.outgoing);

  const next = [...nodes];

  next[startIndex] = nextStart;
  next[endIndex] = nextEnd;
  next.splice(index + 1, 0, inserted);

  return next;
}

/**
 * Return the parameter `t` in `[0, 1]` of the point on the segment starting at `index` nearest to `point`.
 * Supports the closing segment when `index === nodes.length - 1`.
 */
export function nearestOnSegment(nodes: readonly Anchor[], index: number, point: Point): number {
  const segment = segmentAt(nodes, index);

  if (segment === undefined) return 0;

  const { start, end } = segment;

  if (isStraight(start, end)) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSq = dx * dx + dy * dy;

    if (lengthSq === 0) return 0;

    return clamp(((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq, 0, 1);
  }

  const curve = cubicControls(start, end);
  const samples: number[] = [];

  for (let step = 0; step <= COARSE_SAMPLES; step += 1) {
    const t = step / COARSE_SAMPLES;
    samples.push(distanceSq(cubicPoint(curve, t), point));
  }

  let bestT = 0;
  let bestDist = samples[0] ?? Infinity;

  for (let step = 0; step <= COARSE_SAMPLES; step += 1) {
    const current = samples[step];

    if (current === undefined) continue;

    const prev = step > 0 ? (samples[step - 1] ?? Infinity) : Infinity;
    const next = step < COARSE_SAMPLES ? (samples[step + 1] ?? Infinity) : Infinity;

    if (current > prev || current > next) continue;

    const low = Math.max(0, (step - 1) / COARSE_SAMPLES);
    const high = Math.min(1, (step + 1) / COARSE_SAMPLES);
    const candidate = refineCubicNearest(curve, point, low, high);
    const candidateDist = distanceSq(cubicPoint(curve, candidate), point);

    if (candidateDist < bestDist) {
      bestDist = candidateDist;
      bestT = candidate;
    }
  }

  return bestT;
}

/**
 * Bend the segment starting at `index` so the curve at parameter `t` shifts by `delta`.
 * Straight segments receive initial handles one third along the chord; extreme `t` values are clamped away from endpoints.
 */
export function bendSegment(
  nodes: readonly Anchor[],
  index: number,
  t: number,
  delta: Point,
): readonly Anchor[] {
  const segment = segmentAt(nodes, index);

  if (
    segment === undefined ||
    !Number.isFinite(t) ||
    !Number.isFinite(delta.x) ||
    !Number.isFinite(delta.y) ||
    (delta.x === 0 && delta.y === 0)
  ) {
    return nodes;
  }

  const { startIndex, endIndex, start, end } = segment;
  const u = clamp(t, BEND_EDGE_GUARD, 1 - BEND_EDGE_GUARD);
  const weight = 3 * u * (1 - u);
  const shiftX = delta.x / weight;
  const shiftY = delta.y / weight;
  const straight = isStraight(start, end);
  const baseOutX = straight ? (end.x - start.x) / 3 : (start.outgoing?.x ?? 0);
  const baseOutY = straight ? (end.y - start.y) / 3 : (start.outgoing?.y ?? 0);
  const baseInX = straight ? (start.x - end.x) / 3 : (end.incoming?.x ?? 0);
  const baseInY = straight ? (start.y - end.y) / 3 : (end.incoming?.y ?? 0);

  const nextStart = makeAnchor(start.x, start.y, start.incoming, {
    x: cleanZero(baseOutX + shiftX),
    y: cleanZero(baseOutY + shiftY),
  });

  const nextEnd = makeAnchor(
    end.x,
    end.y,
    { x: cleanZero(baseInX + shiftX), y: cleanZero(baseInY + shiftY) },
    end.outgoing,
  );

  const next = [...nodes];

  next[startIndex] = nextStart;
  next[endIndex] = nextEnd;

  return next;
}

/** Scale all contours together so holes keep their position when resized. */
export function sizedContours(path: VectorPath, layer: Pick<Box, "width" | "height">) {
  const sx = layer.width / path.width,
    sy = layer.height / path.height;

  const scale = (point: Point) => ({ x: point.x * sx, y: point.y * sy });

  function scaled({ nodes, closed }: Pick<VectorPath, "nodes" | "closed">) {
    if (sx === 1 && sy === 1) return { nodes, closed };

    return {
      closed,
      nodes: nodes.map((node) => ({
        ...scale(node),
        ...(node.incoming && { incoming: scale(node.incoming) }),
        ...(node.outgoing && { outgoing: scale(node.outgoing) }),
      })),
    };
  }

  return [scaled(path), ...(path.subpaths ?? []).map(scaled)] as const;
}
