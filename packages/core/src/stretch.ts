import { Struct } from "effect";
import type { Patch } from "./index.ts";
import type { Layer } from "./model.ts";

type Pins = NonNullable<Layer["pins"]>;

export type PinAxis = "horizontal" | "vertical";

export const pinAxes = ["horizontal", "vertical"] as const;

/** The fields that place a layer along one axis. */
export const axisFields = {
  horizontal: { origin: "x", length: "width", sizing: "widthSizing" },
  vertical: { origin: "y", length: "height", sizing: "heightSizing" },
} as const;

/** Percentages of the parent's inner size that a Stretch pin keeps free before and after a layer. */
export type StretchShares = { readonly start: number; readonly end: number };

type Span = { readonly origin: number; readonly length: number };

/** Fixed dimensions remain editable even when the resulting size is clamped. */
export function constrained(value: number, limits: Layer["widthSizing"]) {
  return Math.min(limits?.max ?? Infinity, Math.max(limits?.min ?? 1, value));
}

/** Round a coordinate or length to the nearest half pixel, matching CSS `round(X%, 0.5px)`. */
export function roundHalf(value: number): number {
  return Math.round(value * 2) / 2 + 0;
}

/** Text that loses part of a pixel can wrap onto another line, so its width rounds up. */
function roomFor(layer: Layer, axis: PinAxis): number {
  const { length, sizing } = axisFields[axis];

  return layer.kind === "Text" && layer[sizing]?.mode === "hug"
    ? Math.ceil(layer[length] * 2 - 0.01) / 2
    : layer[length];
}

/** The shares that draw a box in a parent with this inner size. */
export function scalePinInsets(
  origin: number,
  length: number,
  parentInner: number,
): StretchShares | undefined {
  if (parentInner <= 0) return undefined;

  return {
    start: (origin / parentInner) * 100,
    end: ((parentInner - origin - length) / parentInner) * 100,
  };
}

/** The saved shares. Files from before they were saved hold only the box they had in the parent. */
export function stretchShares(
  layer: Layer,
  axis: PinAxis,
  inner: number,
): StretchShares | undefined {
  const { origin, length } = axisFields[axis];
  const saved = layer.pins?.shares?.[axis];

  return saved ?? scalePinInsets(layer[origin], layer[length], inner);
}

/** The box that the shares draw. The canvas rounds the insets, and limits clamp only the length. */
export function stretchSpan(
  { start, end }: StretchShares,
  inner: number,
  sizing: Layer["widthSizing"],
): Span {
  const origin = roundHalf((start / 100) * inner);

  return { origin, length: constrained(inner - origin - roundHalf((end / 100) * inner), sizing) };
}

/** Pins that stretch along each axis with shares and hold the start of the other one. */
export function sharedPins(
  horizontal: StretchShares | undefined,
  vertical: StretchShares | undefined,
): Pins {
  const pins: Pins = {
    horizontal: horizontal === undefined ? "start" : "scale",
    vertical: vertical === undefined ? "start" : "scale",
  };

  return withShares(withShares(pins, "horizontal", horizontal), "vertical", vertical);
}

/** Pins with new shares on one axis, or without any when it has no Stretch pin. */
export function withShares(pins: Pins, axis: PinAxis, shares: StretchShares | undefined): Pins {
  if (shares !== undefined) return { ...pins, shares: { ...pins.shares, [axis]: shares } };

  if (pins.shares?.[axis] === undefined) return pins;
  const other = pins.shares[axis === "horizontal" ? "vertical" : "horizontal"];
  const rest = Struct.omit(pins, ["shares"]);

  return other === undefined ? rest : withShares(rest, otherAxis(axis), other);
}

function otherAxis(axis: PinAxis): PinAxis {
  return axis === "horizontal" ? "vertical" : "horizontal";
}

/** Save the shares together with the box they draw, which readers without a browser use. */
export function placeStretch(
  layer: Layer,
  axis: PinAxis,
  shares: StretchShares,
  inner: number,
): Layer {
  if (layer.pins == null) return layer;
  const { origin, length, sizing } = axisFields[axis];
  const pinned = { ...layer, pins: withShares(layer.pins, axis, shares) };

  if (inner <= 0) return pinned;
  const span = stretchSpan(shares, inner, layer[sizing]);

  return { ...pinned, [origin]: span.origin, [length]: span.length };
}

/** Browsers report sizes in steps of 1/64 px. */
function near(a: number, b: number) {
  return Math.abs(a - b) < 0.02;
}

export type StretchEdit = {
  /** The layer before the command, or undefined for a new one. */
  readonly previous: Layer | undefined;
  /** What the command wrote, in the coordinates on screen. */
  readonly written: Patch | Partial<Layer> | undefined;
  /** The layer at its size on screen before the command. */
  readonly shown: () => Layer | undefined;
  /** Inner size of the parent before and after the command, along this axis. */
  readonly before: number;
  readonly after: number;
};

function sharesAfter(
  layer: Layer,
  axis: PinAxis,
  { previous, written, before, after }: StretchEdit,
  prior: StretchShares | undefined,
  from: Span,
): StretchShares | undefined {
  const { origin, length } = axisFields[axis];
  const at = written?.[origin];
  const size = written?.[length];
  const given = previous === undefined ? undefined : written?.pins?.shares?.[axis];

  if (after <= 0) return prior ?? layer.pins?.shares?.[axis];
  const share = (value: number) => (value / after) * 100;

  const sameParent = previous === undefined || previous.parent === layer.parent;
  const reset = given?.start !== prior?.start || given?.end !== prior?.end;

  // A start in pixels together with an end in percent, even with the end that it had already.
  if (given !== undefined && (reset || (sameParent && at !== undefined && size === undefined)))
    return { start: at === undefined ? given.start : share(at), end: given.end };

  const placed = at !== undefined || size !== undefined;

  if (prior !== undefined && sameParent && !placed) return prior;
  const start = at ?? from.origin;
  const end = after - start - (size ?? from.length);

  if (prior === undefined || !sameParent || before !== after)
    return { start: share(start), end: share(end) };

  const by = near(start, from.origin) ? 0 : share(start - from.origin);

  // A move keeps the share of the length, even while a limit hides it.
  if (size === undefined || near(size, from.length))
    return by === 0 ? prior : { start: prior.start + by, end: prior.end - by };

  return {
    start: by === 0 ? prior.start : share(start),
    end: near(end, after - from.origin - from.length) ? prior.end : share(end),
  };
}

/**
 * Settle one axis of a layer that a command wrote, placed or repinned.
 *
 * A Stretch pin owns its axis, so it makes the side Fixed, and a new sizing mode releases the pin.
 * Either way the layer stays where it was on screen.
 */
export function settleStretch(layer: Layer, axis: PinAxis, edit: StretchEdit): Layer {
  const { previous, written, shown, before, after } = edit;
  const { origin, length, sizing } = axisFields[axis];
  const was = previous?.pins?.[axis] === "scale";
  const now = layer.pins?.[axis] === "scale";

  if (!was && !now) return layer;

  const prior =
    previous === undefined
      ? layer.pins?.shares?.[axis]
      : was
        ? stretchShares(previous, axis, before)
        : undefined;

  const self = (previous === undefined ? undefined : shown()) ?? previous ?? layer;
  const inner = previous === undefined ? after : before;

  const from =
    prior === undefined || inner <= 0
      ? { origin: self[origin], length: now ? roomFor(self, axis) : self[length] }
      : stretchSpan(prior, inner, self[sizing]);

  const fixed = (layer[sizing]?.mode ?? "fixed") === "fixed";

  if (layer.pins == null || !now || (was && !fixed && written?.[sizing] !== undefined)) {
    const free = {
      ...layer,
      [origin]: written?.[origin] ?? from.origin,
      [length]: written?.[length] ?? from.length,
    };

    if (layer.pins == null) return free;
    const pins = withShares(layer.pins, axis, undefined);

    return { ...free, pins: now ? { ...pins, [axis]: "start" } : pins };
  }

  const { min = null, max = null } = layer[sizing] ?? {};
  const owned: Layer = fixed ? layer : { ...layer, [sizing]: { mode: "fixed", min, max } };
  const shares = sharesAfter(owned, axis, edit, prior, from);

  return shares === undefined ? owned : placeStretch(owned, axis, shares, after);
}
