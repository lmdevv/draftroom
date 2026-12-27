import { gradientReach, isSizedRadial, type Point, type RadialRadius } from "@draftroom/core";
import { moveStopPosition, type Gradient } from "./gradients.ts";

/** Interactive handle on an on-canvas gradient track. */
export type GradientHandle =
  | { readonly kind: "angle" }
  | { readonly kind: "center" }
  | { readonly kind: "radius-x" }
  | { readonly kind: "radius-y" }
  | { readonly kind: "stop"; readonly index: number };

type GradientTrack = {
  start: Point;
  end: Point;
  center: Point;
  angle: Point | undefined;
  radiusX: Point | undefined;
  radiusY: Point | undefined;
  stops: readonly Point[];
  radius: number;
  rx: number;
  ry: number;
};

type GradientDrag = {
  fill: Gradient;
  snapped: boolean;
};

type DragOptions = {
  readonly shift: boolean;
  readonly free: boolean;
};

const SNAP_SCREEN_PX = 5;

const ANGLE_SNAP_DEGREES = 3;

const ANGLE_SHIFT_STEP = 15;

const ANGLE_MAGNET_STEP = 45;

const ANGLE_KNOB_OFFSET_PX = 28;

const RADIAL_STOP_OFFSET_PX = 16;

const CONIC_RADIUS_RATIO = 0.32;

const CONIC_SEAM_OFFSET_PX = 8;

const CONIC_SEAM_ZONE = 5;

const CONIC_OVERSHOOT_GUARD = 5;

const REST_EPSILON = 1e-9;

const SNAP_TARGETS = [0, 50, 100] as const;

function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}

function pointAt(x: number, y: number): Point {
  return { x: cleanZero(x), y: cleanZero(y) };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function positiveSize(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function safeZoom(zoom: number): number {
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}

function normalizeAngle(degrees: number): number {
  const normalized = ((degrees % 360) + 360) % 360;

  return normalized >= 360 || normalized === 0 ? 0 : normalized;
}

/** Unit direction for a CSS angle where 0° points up and 90° points right. */
function unitVector(angle: number): Point {
  const normalized = normalizeAngle(angle);

  if (normalized === 0) return { x: 0, y: -1 };

  if (normalized === 90) return { x: 1, y: 0 };

  if (normalized === 180) return { x: 0, y: 1 };

  if (normalized === 270) return { x: -1, y: 0 };
  const radians = (normalized * Math.PI) / 180;

  return pointAt(Math.sin(radians), -Math.cos(radians));
}

/** CSS bearing in `[0, 360)` for a local vector where +x is right and +y is down. */
function cssAngle(dx: number, dy: number): number {
  return normalizeAngle((Math.atan2(dx, -dy) * 180) / Math.PI);
}

function isAtRest(point: Point, origin: Point): boolean {
  return Math.hypot(point.x - origin.x, point.y - origin.y) <= REST_EPSILON;
}

function snapPercent(
  rawPercent: number,
  min: number,
  max: number,
  distanceToTarget: (target: number) => number,
  snapLocal: number,
  free: boolean,
) {
  if (!free) {
    let bestTarget: number | undefined;
    let bestDistance = Infinity;

    for (const target of SNAP_TARGETS) {
      if (target < min || target > max) continue;
      const distance = distanceToTarget(target);

      if (distance <= snapLocal && distance < bestDistance) {
        bestDistance = distance;
        bestTarget = target;
      }
    }

    if (bestTarget !== undefined) return { position: bestTarget, snapped: true };
  }

  return { position: cleanZero(clamp(rawPercent, min, max)), snapped: false };
}

function snapAxis(
  valuePx: number,
  originPx: number,
  size: number,
  originalPercent: number,
  snapLocal: number,
  free: boolean,
) {
  if (size <= 0 || Math.abs(valuePx - originPx) <= REST_EPSILON)
    return { percent: originalPercent, snapped: false };
  const rawPercent = (valuePx / size) * 100;

  const result = snapPercent(
    rawPercent,
    -gradientReach,
    gradientReach,
    (target) => Math.abs(valuePx - (target / 100) * size),
    snapLocal,
    free,
  );

  return { percent: result.position, snapped: result.snapped };
}

function snapAngle(rawAngle: number, options: DragOptions) {
  const normalized = normalizeAngle(rawAngle);

  if (options.free) return { angle: normalized, snapped: false };

  if (options.shift) {
    return {
      angle: normalizeAngle(Math.round(normalized / ANGLE_SHIFT_STEP) * ANGLE_SHIFT_STEP),
      snapped: true,
    };
  }

  const nearest = Math.round(normalized / ANGLE_MAGNET_STEP) * ANGLE_MAGNET_STEP;

  if (Math.abs(normalized - nearest) <= ANGLE_SNAP_DEGREES)
    return { angle: normalizeAngle(nearest), snapped: true };

  return { angle: normalized, snapped: false };
}

function intervalDistance(value: number, min: number, max: number): number {
  if (value < min) return min - value;

  if (value > max) return value - max;

  return 0;
}

/**
 * Unwrap a modular `[0, 100)` conic stop angle onto the branch closest to its allowed
 * `[min, max]` interval so dragging slightly across the 0%/100% seam clamps instead of wrapping.
 */
function unwrapConicPosition(modPos: number, min: number, max: number, initial: number): number {
  if (modPos < min || modPos > max) {
    const candidates = [modPos - 100, modPos, modPos + 100];
    let best = modPos;
    let bestInterval = Infinity;
    let bestInitial = Infinity;

    for (const candidate of candidates) {
      const toInterval = intervalDistance(candidate, min, max);
      const toInitial = Math.abs(candidate - initial);

      if (
        toInterval < bestInterval - REST_EPSILON ||
        (Math.abs(toInterval - bestInterval) <= REST_EPSILON && toInitial < bestInitial)
      ) {
        best = candidate;
        bestInterval = toInterval;
        bestInitial = toInitial;
      }
    }

    return best;
  }

  // When both 0% and 100% are reachable, guard small backward overshoots across the shared seam.
  if (min === 0 && max === 100) {
    if (modPos === 0 && initial > 50) return 100;

    if (initial <= CONIC_OVERSHOOT_GUARD && modPos > 100 - CONIC_OVERSHOOT_GUARD)
      return modPos - 100;

    if (initial >= 100 - CONIC_OVERSHOOT_GUARD && modPos < CONIC_OVERSHOOT_GUARD)
      return modPos + 100;
  }

  return modPos;
}

/** Scale both radii to a new height. A gradient without any size grows as a circle. */
function scaleRadius(radius: RadialRadius, nextRyPx: number, w: number, h: number): RadialRadius {
  const y = cleanZero((nextRyPx / h) * 100);

  if (radius.y > 0) return { x: cleanZero(radius.x * (y / radius.y)), y };

  return radius.x > 0 || w <= 0 ? { x: radius.x, y } : { x: (nextRyPx / w) * 100, y };
}

/**
 * Project a gradient's on-canvas track geometry into local padding-box pixels.
 *
 * Linear tracks follow the CSS gradient line through box center with a perpendicular direction knob.
 * Radial tracks run from center to farthest corner with a perpendicular clearance offset near 0%.
 * Conic tracks use a circle around center with separated 0%/100% stops and an outer angle knob.
 */
export function gradientTrack(
  fill: Gradient,
  width: number,
  height: number,
  zoom: number,
): GradientTrack {
  const w = positiveSize(width);
  const h = positiveSize(height);
  const scale = safeZoom(zoom);

  if (fill.kind === "linear") {
    const center = pointAt(w / 2, h / 2);
    const dir = unitVector(fill.angle);
    const length = Math.abs(w * dir.x) + Math.abs(h * dir.y);
    const half = length / 2;
    const start = pointAt(center.x - dir.x * half, center.y - dir.y * half);
    const end = pointAt(center.x + dir.x * half, center.y + dir.y * half);
    // 90° counter-clockwise from dir puts the knob above center when angle = 90°.
    const normal = pointAt(dir.y, -dir.x);
    const knobOffset = ANGLE_KNOB_OFFSET_PX / scale;
    const angle = pointAt(center.x + normal.x * knobOffset, center.y + normal.y * knobOffset);
    const dx = end.x - start.x;
    const dy = end.y - start.y;

    const stops = fill.stops.map((stop) => {
      const t = stop.position / 100;

      return pointAt(start.x + dx * t, start.y + dy * t);
    });

    return {
      start,
      end,
      center,
      angle,
      radiusX: undefined,
      radiusY: undefined,
      stops,
      radius: 0,
      rx: 0,
      ry: 0,
    };
  }

  if (fill.kind === "radial") {
    const center = pointAt((fill.x / 100) * w, (fill.y / 100) * h);

    if (isSizedRadial(fill)) {
      const rx = cleanZero((fill.radius.x / 100) * w);
      const ry = cleanZero((fill.radius.y / 100) * h);
      const radiusX = pointAt(center.x - rx, center.y);
      const radiusY = pointAt(center.x, center.y + ry);
      const start = center;
      const end = ry > 0 ? radiusY : rx > 0 ? radiusX : center;
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const length = Math.hypot(dx, dy);

      if (length <= 0) {
        return {
          start,
          end,
          center,
          angle: undefined,
          radiusX,
          radiusY,
          // Keep the stops beside the center, so the radius can be dragged out again.
          stops: fill.stops.map((_, index) =>
            pointAt(center.x + ((index + 1) * RADIAL_STOP_OFFSET_PX) / scale, center.y),
          ),
          radius: 0,
          rx,
          ry,
        };
      }

      const normal = pointAt(dy / length, -dx / length);
      const offsetPx = RADIAL_STOP_OFFSET_PX / scale;
      const nearLimit = Math.min(offsetPx, length * 0.25);

      const stops = fill.stops.map((stop) => {
        const t = stop.position / 100;
        const along = t * length;
        const distFromEnd = Math.min(along, length - along);

        const offset =
          nearLimit > 0 && distFromEnd < nearLimit ? offsetPx * (1 - distFromEnd / nearLimit) : 0;

        return pointAt(start.x + dx * t + normal.x * offset, start.y + dy * t + normal.y * offset);
      });

      return { start, end, center, angle: undefined, radiusX, radiusY, stops, radius: 0, rx, ry };
    }

    const start = center;
    const end = pointAt(center.x <= w / 2 ? w : 0, center.y <= h / 2 ? h : 0);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);

    if (length <= 0) {
      return {
        start,
        end,
        center,
        angle: undefined,
        radiusX: undefined,
        radiusY: undefined,
        stops: fill.stops.map(() => center),
        radius: 0,
        rx: 0,
        ry: 0,
      };
    }

    const normal = pointAt(dy / length, -dx / length);
    const offsetPx = RADIAL_STOP_OFFSET_PX / scale;
    const nearLimit = Math.min(offsetPx, length * 0.25);

    const stops = fill.stops.map((stop) => {
      const t = stop.position / 100;
      const along = t * length;

      const offset = nearLimit > 0 && along < nearLimit ? offsetPx * (1 - along / nearLimit) : 0;

      return pointAt(start.x + dx * t + normal.x * offset, start.y + dy * t + normal.y * offset);
    });

    return {
      start,
      end,
      center,
      angle: undefined,
      radiusX: undefined,
      radiusY: undefined,
      stops,
      radius: 0,
      rx: 0,
      ry: 0,
    };
  }

  const center = pointAt((fill.x / 100) * w, (fill.y / 100) * h);
  const radius = cleanZero(Math.min(w, h) * CONIC_RADIUS_RATIO);
  const baseDir = unitVector(fill.angle);
  const start = center;
  const end = pointAt(center.x + baseDir.x * radius, center.y + baseDir.y * radius);
  const angleRadius = radius + ANGLE_KNOB_OFFSET_PX / scale;
  const angle = pointAt(center.x + baseDir.x * angleRadius, center.y + baseDir.y * angleRadius);

  if (radius <= 0) {
    return {
      start,
      end,
      center,
      angle,
      radiusX: undefined,
      radiusY: undefined,
      stops: fill.stops.map(() => center),
      radius: 0,
      rx: 0,
      ry: 0,
    };
  }

  const innerShift = Math.min(CONIC_SEAM_OFFSET_PX / scale, radius * 0.35);
  const outerShift = CONIC_SEAM_OFFSET_PX / scale;

  const stops = fill.stops.map((stop) => {
    const dir = unitVector(fill.angle + (stop.position / 100) * 360);

    const stopRadius =
      stop.position < CONIC_SEAM_ZONE
        ? radius - innerShift * (1 - stop.position / CONIC_SEAM_ZONE)
        : stop.position > 100 - CONIC_SEAM_ZONE
          ? radius + outerShift * ((stop.position - (100 - CONIC_SEAM_ZONE)) / CONIC_SEAM_ZONE)
          : radius;

    return pointAt(center.x + dir.x * stopRadius, center.y + dir.y * stopRadius);
  });

  return {
    start,
    end,
    center,
    angle,
    radiusX: undefined,
    radiusY: undefined,
    stops,
    radius,
    rx: 0,
    ry: 0,
  };
}

/**
 * Apply a single stateless pointer drag to a gradient handle in local padding-box coordinates.
 *
 * `point` is the original handle position plus pointer delta. Preserves the original `fill`
 * unchanged at rest or on inapplicable/degenerate inputs, keeps stops between their neighbors,
 * snaps centers and stops within 5 screen pixels to `0/50/100` unless `free`,
 * and normalizes edited angles with 45° magnetic snapping (or 15° steps with `shift`).
 */
export function dragGradient(
  fill: Gradient,
  width: number,
  height: number,
  zoom: number,
  handle: GradientHandle,
  point: Point,
  options: DragOptions,
): GradientDrag {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return { fill, snapped: false };
  const w = positiveSize(width);
  const h = positiveSize(height);
  const scale = safeZoom(zoom);
  const snapLocal = SNAP_SCREEN_PX / scale;
  const track = gradientTrack(fill, w, h, scale);

  if (handle.kind === "center") {
    if (fill.kind === "linear") return { fill, snapped: false };

    if ((w <= 0 && h <= 0) || isAtRest(point, track.center)) return { fill, snapped: false };
    const nextX = snapAxis(point.x, track.center.x, w, fill.x, snapLocal, options.free);
    const bottomY = track.center.y + track.ry;
    const pulled = snapAxis(point.y, track.center.y, h, fill.y, snapLocal, options.free);

    // A magnet on the anchored end would shrink the gradient to nothing.
    const nextY =
      isSizedRadial(fill) && pulled.snapped && (pulled.percent / 100) * h === bottomY
        ? snapAxis(point.y, track.center.y, h, fill.y, snapLocal, true)
        : pulled;

    const snapped = nextX.snapped || nextY.snapped;

    if (nextX.percent === fill.x && nextY.percent === fill.y) return { fill, snapped };

    if (isSizedRadial(fill) && nextY.percent !== fill.y && h > 0) {
      // The bottom end stays put. Past it, the gradient grows again from the other side.
      const nextRyPx = Math.abs(bottomY - (nextY.percent / 100) * h);

      return {
        fill: {
          ...fill,
          x: nextX.percent,
          y: nextY.percent,
          radius: scaleRadius(fill.radius, nextRyPx, w, h),
        },
        snapped,
      };
    }

    return { fill: { ...fill, x: nextX.percent, y: nextY.percent }, snapped };
  }

  if (handle.kind === "radius-x") {
    if (!isSizedRadial(fill) || w <= 0) return { fill, snapped: false };
    const origin = track.radiusX;

    if (origin === undefined || Math.abs(point.x - origin.x) <= REST_EPSILON)
      return { fill, snapped: false };
    const nextRxPx = Math.abs(track.center.x - point.x);
    const nextRx = cleanZero((nextRxPx / w) * 100);

    if (nextRx === fill.radius.x) return { fill, snapped: false };

    return { fill: { ...fill, radius: { x: nextRx, y: fill.radius.y } }, snapped: false };
  }

  if (handle.kind === "radius-y") {
    if (!isSizedRadial(fill) || h <= 0) return { fill, snapped: false };
    const origin = track.radiusY;

    if (origin === undefined || Math.abs(point.y - origin.y) <= REST_EPSILON)
      return { fill, snapped: false };
    const radius = scaleRadius(fill.radius, Math.abs(point.y - track.center.y), w, h);

    if (radius.x === fill.radius.x && radius.y === fill.radius.y) return { fill, snapped: false };

    return { fill: { ...fill, radius }, snapped: false };
  }

  if (handle.kind === "angle") {
    if (fill.kind === "radial") return { fill, snapped: false };
    const origin = track.angle;

    if (origin === undefined || isAtRest(point, origin)) return { fill, snapped: false };
    const dx = point.x - track.center.x;
    const dy = point.y - track.center.y;

    if (Math.hypot(dx, dy) <= REST_EPSILON) return { fill, snapped: false };
    const bearing = cssAngle(dx, dy);
    const rawAngle = fill.kind === "linear" ? bearing + 90 : bearing;
    const next = snapAngle(rawAngle, options);

    if (next.angle === fill.angle) return { fill, snapped: next.snapped };

    return { fill: { ...fill, angle: next.angle }, snapped: next.snapped };
  }

  const stop = fill.stops[handle.index];
  const origin = track.stops[handle.index];

  if (stop === undefined || origin === undefined || isAtRest(point, origin))
    return { fill, snapped: false };

  // The ends of a linear gradient can leave the box. A ring or a radius has fixed ends.
  const linear = fill.kind === "linear";

  const min =
    fill.stops[handle.index - 1]?.position ??
    (linear ? -gradientReach : Math.min(0, stop.position));

  const max =
    fill.stops[handle.index + 1]?.position ??
    (linear ? gradientReach : Math.max(100, stop.position));

  let next: ReturnType<typeof snapPercent>;

  if (fill.kind === "conic") {
    if (track.radius <= 0) return { fill, snapped: false };
    const dx = point.x - track.center.x;
    const dy = point.y - track.center.y;

    if (Math.hypot(dx, dy) <= REST_EPSILON) return { fill, snapped: false };
    const relDeg = normalizeAngle(cssAngle(dx, dy) - fill.angle);
    const rawPos = unwrapConicPosition((relDeg / 360) * 100, min, max, stop.position);

    next = snapPercent(
      rawPos,
      min,
      max,
      (target) => track.radius * ((Math.abs(rawPos - target) / 100) * 2 * Math.PI),
      snapLocal,
      options.free,
    );
  } else {
    const dx = track.end.x - track.start.x;
    const dy = track.end.y - track.start.y;
    const length = Math.hypot(dx, dy);

    if (length <= 0) return { fill, snapped: false };
    const along = ((point.x - track.start.x) * dx + (point.y - track.start.y) * dy) / length;
    const rawPos = (along / length) * 100;

    next = snapPercent(
      rawPos,
      min,
      max,
      (target) => Math.abs(along - (target / 100) * length),
      snapLocal,
      options.free,
    );
  }

  if (next.position === stop.position) return { fill, snapped: next.snapped };

  const stops = moveStopPosition(fill.stops, handle.index, next.position);

  return { fill: { ...fill, stops }, snapped: next.snapped };
}
