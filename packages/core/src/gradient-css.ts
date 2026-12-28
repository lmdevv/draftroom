import type { ParsedCssColor } from "./color-input.ts";
import {
  gradientReach,
  type ColorTokenId,
  type GradientMix,
  type GradientStop,
  type RadialRadius,
} from "./model.ts";
import { gradientMixOf } from "./gradient-sample.ts";
import { splitTopLevel } from "./other-styles.ts";
import type { Gradient } from "./paint-css.ts";

/** Dimensions of the box used to resolve `px` radial gradient radii and centers into percentages. */
export type GradientBox = {
  readonly width: number;
  readonly height: number;
};

type StopEntry = {
  readonly kind: "stop";
  readonly color: string;
  readonly colorToken?: ColorTokenId;
  readonly opacity: number;
  readonly position: number | undefined;
};

type HintEntry = {
  readonly kind: "hint";
  readonly position: number;
};

const HINT_EPSILON = 1e-6;

const linearDirections: ReadonlyMap<string, number> = new Map([
  ["to top", 0],
  ["to right", 90],
  ["to bottom", 180],
  ["to left", 270],
]);

const cssNumber = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;

function parseNumber(token: string): number | undefined {
  if (!cssNumber.test(token)) return undefined;
  const value = Number(token);

  return Number.isFinite(value) ? value : undefined;
}

function parseNonNegative(token: string): number | undefined {
  const value = parseNumber(token);

  return value !== undefined && value >= 0 ? value : undefined;
}

function parsePlace(token: string): number | undefined {
  const value = parseNumber(token);

  return value !== undefined && Math.abs(value) <= gradientReach ? value : undefined;
}

function parsePositionValue(token: string, conic: boolean): number | undefined {
  const lower = token.toLowerCase();

  if (lower.endsWith("%")) {
    return parsePlace(lower.slice(0, -1));
  }

  if (conic && lower.endsWith("deg")) {
    const deg = parsePlace(lower.slice(0, -3));

    return deg === undefined ? undefined : (deg / 360) * 100;
  }

  return undefined;
}

function parseHint(value: string, conic: boolean): HintEntry | undefined {
  const position = parsePositionValue(value.trim(), conic);

  return position === undefined ? undefined : { kind: "hint", position };
}

function parseStop(
  value: string,
  parseColor: (value: string) => ParsedCssColor | undefined,
  conic: boolean,
): StopEntry | undefined {
  const tokens = splitTopLevel(value.trim(), " ");

  if (tokens === undefined || tokens.length === 0 || tokens.length > 2) return undefined;
  const [colorPart, posToken] = tokens;

  if (colorPart === undefined) return undefined;
  const position = posToken === undefined ? undefined : parsePositionValue(posToken, conic);

  if (posToken !== undefined && position === undefined) return undefined;
  const paint = parseColor(colorPart);

  return paint === undefined ? undefined : { kind: "stop", ...paint, position };
}

function resolveStops(
  parts: readonly string[],
  parseColor: (value: string) => ParsedCssColor | undefined,
  conic: boolean,
): readonly GradientStop[] | undefined {
  const stops: StopEntry[] = [];
  const hints = new Map<number, number>();

  for (const part of parts) {
    const hint = parseHint(part, conic);

    if (hint !== undefined) {
      const gap = stops.length - 1;

      if (gap < 0 || hints.has(gap)) return undefined;
      hints.set(gap, hint.position);
      continue;
    }

    const stop = parseStop(part, parseColor, conic);

    if (stop === undefined) return undefined;
    stops.push(stop);
  }

  if (stops.length < 2 || hints.has(stops.length - 1)) return undefined;

  const resolved: {
    color: string;
    colorToken?: ColorTokenId;
    opacity: number;
    position: number;
    hint?: number;
  }[] = [];

  const pending: StopEntry[] = [];
  // The first stop may lie before 0%, and one without a position sits at 0%.
  let start = stops[0]?.position ?? 0;

  for (const [index, current] of stops.entries()) {
    pending.push(current);

    const end =
      current.position ??
      (index === 0 ? 0 : index === stops.length - 1 ? Math.max(100, start) : undefined);

    if (end === undefined) continue;

    if (end < start) return undefined;

    for (const [i, item] of pending.entries()) {
      resolved.push({
        color: item.color,
        ...(item.colorToken !== undefined && { colorToken: item.colorToken }),
        opacity: item.opacity,
        position:
          i + 1 === pending.length ? end : start + ((end - start) * (i + 1)) / pending.length,
      });
    }

    start = end;
    pending.length = 0;
  }

  for (const [gap, hint] of hints) {
    const left = resolved[gap];
    const right = resolved[gap + 1];

    if (left === undefined || right === undefined) return undefined;

    if (hint < left.position - HINT_EPSILON || hint > right.position + HINT_EPSILON)
      return undefined;
    const clamped = Math.max(left.position, Math.min(right.position, hint));
    const middle = (left.position + right.position) / 2;

    if (Math.abs(clamped - middle) > HINT_EPSILON) left.hint = clamped;
  }

  return resolved;
}

type MixExtraction = {
  /** The stated color space. sRGB is the default for legacy colors, but not for wide ones. */
  readonly mix: GradientMix | "srgb" | undefined;
  readonly rest: readonly string[];
};

const hueMethods = new Set(["shorter", "longer", "increasing", "decreasing", "hue"]);

const nonBreakBeforeIn = new Set(["to", "from", "at"]);

/** Extract at most one CSS Color 4 `in <space>` clause; reject unsupported color spaces or hue modes. */
function extractMix(tokens: readonly string[]): MixExtraction | undefined {
  let inIndex = -1;

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]?.toLowerCase() === "in") {
      if (inIndex >= 0) return undefined;
      inIndex = i;
    }
  }

  if (inIndex < 0) return { mix: undefined, rest: tokens };

  const prev = tokens[inIndex - 1]?.toLowerCase();

  if (prev !== undefined && nonBreakBeforeIn.has(prev)) return undefined;

  const space = tokens[inIndex + 1]?.toLowerCase();
  const next1 = tokens[inIndex + 2]?.toLowerCase();
  const next2 = tokens[inIndex + 3]?.toLowerCase();

  let mix: GradientMix | "srgb";
  let consumed = 2;

  if (space === "oklab") {
    if (next1 !== undefined && hueMethods.has(next1)) return undefined;
    mix = "oklab";
  } else if (space === "oklch") {
    if (next1 === "shorter" && next2 === "hue") {
      consumed = 4;
    } else if (next1 !== undefined && hueMethods.has(next1)) {
      return undefined;
    }

    mix = "oklch";
  } else if (space === "srgb") {
    if (next1 !== undefined && hueMethods.has(next1)) return undefined;
    mix = "srgb";
  } else {
    return undefined;
  }

  return {
    mix,
    rest: [...tokens.slice(0, inIndex), ...tokens.slice(inIndex + consumed)],
  };
}

function parseLengthOrPercent(
  token: string,
  axisSize: number | undefined,
  allowPercent: boolean,
  parse: (token: string) => number | undefined = parseNonNegative,
): number | undefined {
  const lower = token.toLowerCase();

  if (lower === "0") return 0;

  if (lower.endsWith("%")) {
    if (!allowPercent) return undefined;

    return parse(lower.slice(0, -1));
  }

  if (lower.endsWith("px")) {
    const px = parse(lower.slice(0, -2));

    if (px === undefined) return undefined;

    if (px === 0) return 0;

    if (axisSize === undefined || !Number.isFinite(axisSize) || axisSize <= 0) return undefined;

    return (px / axisSize) * 100;
  }

  return undefined;
}

function parseCenterCoord(
  token: string,
  axis: "x" | "y",
  axisSize: number | undefined,
): number | undefined {
  const lower = token.toLowerCase();

  if (lower === "center") return 50;

  if (axis === "x") {
    if (lower === "left") return 0;

    if (lower === "right") return 100;
  } else {
    if (lower === "top") return 0;

    if (lower === "bottom") return 100;
  }

  return parseLengthOrPercent(lower, axisSize, true, parsePlace);
}

function parsePosition(
  tokens: readonly string[],
  box: GradientBox | undefined,
): { readonly x: number; readonly y: number } | undefined {
  if (tokens.length === 0) return undefined;

  if (tokens.length === 1) {
    const first = tokens[0];

    if (first === undefined) return undefined;
    const lower = first.toLowerCase();

    if (lower === "top") return { x: 50, y: 0 };

    if (lower === "bottom") return { x: 50, y: 100 };
    const x = parseCenterCoord(lower, "x", box?.width);

    return x === undefined ? undefined : { x, y: 50 };
  }

  if (tokens.length === 2) {
    const first = tokens[0]?.toLowerCase();
    const second = tokens[1]?.toLowerCase();

    if (first === undefined || second === undefined) return undefined;

    if (
      (first === "top" || first === "bottom") &&
      (second === "left" || second === "right" || second === "center")
    ) {
      const x = parseCenterCoord(second, "x", box?.width);
      const y = parseCenterCoord(first, "y", box?.height);

      return x !== undefined && y !== undefined ? { x, y } : undefined;
    }

    const x = parseCenterCoord(first, "x", box?.width);
    const y = parseCenterCoord(second, "y", box?.height);

    return x !== undefined && y !== undefined ? { x, y } : undefined;
  }

  return undefined;
}

type RadialSpec =
  | { readonly kind: "contour"; readonly contour: "circle" | "ellipse" }
  | { readonly kind: "radius"; readonly radius: RadialRadius };

function parseRadialSize(
  tokens: readonly string[],
  box: GradientBox | undefined,
): RadialSpec | undefined {
  let contour: "circle" | "ellipse" | undefined;
  let farthestCorner = false;
  const lengths: string[] = [];

  for (const raw of tokens) {
    const token = raw.toLowerCase();

    if (token === "circle" || token === "ellipse") {
      if (contour !== undefined) return undefined;
      contour = token;
    } else if (token === "farthest-corner") {
      if (farthestCorner) return undefined;
      farthestCorner = true;
    } else if (
      token === "closest-side" ||
      token === "farthest-side" ||
      token === "closest-corner"
    ) {
      return undefined;
    } else {
      lengths.push(token);
    }
  }

  if (lengths.length === 0) return { kind: "contour", contour: contour ?? "ellipse" };

  if (farthestCorner) return undefined;

  if (lengths.length === 1) {
    if (contour === "ellipse") return undefined;
    const only = lengths[0];

    if (only === undefined) return undefined;

    if (only === "0") return { kind: "radius", radius: { x: 0, y: 0 } };
    const rx = parseLengthOrPercent(only, box?.width, false);
    const ry = parseLengthOrPercent(only, box?.height, false);

    return rx !== undefined && ry !== undefined
      ? { kind: "radius", radius: { x: rx, y: ry } }
      : undefined;
  }

  if (lengths.length === 2) {
    if (contour === "circle") return undefined;
    const first = lengths[0];
    const second = lengths[1];

    if (first === undefined || second === undefined) return undefined;
    const rx = parseLengthOrPercent(first, box?.width, true);
    const ry = parseLengthOrPercent(second, box?.height, true);

    return rx !== undefined && ry !== undefined
      ? { kind: "radius", radius: { x: rx, y: ry } }
      : undefined;
  }

  return undefined;
}

function splitAtPosition(
  tokens: readonly string[],
):
  | { readonly before: readonly string[]; readonly after: readonly string[] | undefined }
  | undefined {
  let atIndex = -1;

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]?.toLowerCase() === "at") {
      if (atIndex >= 0) return undefined;
      atIndex = i;
    }
  }

  if (atIndex < 0) return { before: tokens, after: undefined };

  return { before: tokens.slice(0, atIndex), after: tokens.slice(atIndex + 1) };
}

function parseDegreeToken(token: string): number | undefined {
  const lower = token.toLowerCase();

  if (!lower.endsWith("deg")) return undefined;

  return parseNumber(lower.slice(0, -3));
}

/**
 * Parse a CSS `linear-gradient()`, `radial-gradient()`, or `conic-gradient()` value.
 *
 * Supports `in oklab`, `in oklch` (including default `shorter hue`), color hints, and explicit
 * radial radii in `%` or `px` (resolved against `box`). Rejects unsupported color spaces,
 * sRGB mixing of wide colors, unsupported extent keywords, and malformed stop/hint syntax.
 */
export function parseGradientCss(
  image: string,
  parseColor: (value: string) => ParsedCssColor | undefined,
  box?: GradientBox,
): Gradient | undefined {
  const match = /^(linear|radial|conic)-gradient\((.*)\)$/i.exec(image.trim());

  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  const kind = match[1].toLowerCase();
  const body = match[2].trim();

  if (body === "") return undefined;
  const parts = splitTopLevel(body, ",");

  if (parts === undefined || parts.length < 2) return undefined;
  const first = parts[0];

  if (first === undefined) return undefined;
  const conic = kind === "conic";
  const hasHead = parseStop(first, parseColor, conic) === undefined;
  const head = hasHead ? first : "";
  const stops = resolveStops(hasHead ? parts.slice(1) : parts, parseColor, conic);

  if (stops === undefined) return undefined;
  const tokens = head === "" ? [] : head.trim().split(/\s+/).filter(Boolean);
  const extracted = extractMix(tokens);

  if (extracted === undefined) return undefined;
  const { mix: stated, rest } = extracted;

  // Browsers leave out the space when it is the default, so read it back from the colors.
  const mix = gradientMixOf(stops, stated === "srgb" ? undefined : stated);

  // Draftroom has no way to keep wide colors mixed in sRGB. Report it instead of changing it.
  if (stated === "srgb" && mix !== undefined) return undefined;
  const mixField = mix === undefined ? {} : { mix };

  if (kind === "linear") {
    let angle: number | undefined;

    if (rest.length === 0) {
      angle = 180;
    } else if (rest.length === 1) {
      angle = rest[0] === undefined ? undefined : parseDegreeToken(rest[0]);
    } else {
      angle = linearDirections.get(rest.join(" ").toLowerCase());
    }

    return angle !== undefined && Number.isFinite(angle)
      ? { kind: "linear", angle, ...mixField, stops }
      : undefined;
  }

  const split = splitAtPosition(rest);

  if (split === undefined) return undefined;

  const center = split.after === undefined ? { x: 50, y: 50 } : parsePosition(split.after, box);

  if (center === undefined) return undefined;

  if (kind === "radial") {
    const spec = parseRadialSize(split.before, box);

    if (spec === undefined) return undefined;

    return spec.kind === "radius"
      ? { kind: "radial", radius: spec.radius, x: center.x, y: center.y, ...mixField, stops }
      : { kind: "radial", contour: spec.contour, x: center.x, y: center.y, ...mixField, stops };
  }

  if (kind === "conic") {
    let angle = 0;

    if (split.before.length === 2 && split.before[0]?.toLowerCase() === "from") {
      const parsed = split.before[1] === undefined ? undefined : parseDegreeToken(split.before[1]);

      if (parsed === undefined) return undefined;
      angle = parsed;
    } else if (split.before.length > 0) {
      return undefined;
    }

    return { kind: "conic", angle, x: center.x, y: center.y, ...mixField, stops };
  }

  return undefined;
}
