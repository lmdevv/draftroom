import { Struct } from "effect";
import { placementShift, placingProperties, straightTranslate } from "./css-translate.ts";
import { hasFlexItemSizing, layerItemStyles, omitOtherStyles } from "./item-styles.ts";
import { flowAxis } from "./layer-style.ts";
import type { Layer, LayerId } from "./model.ts";
import { fixedDimensions, type Shown } from "./resize.ts";

const sideNames = ["width", "height"] as const;

type Side = (typeof sideNames)[number];

/** The styles that a wrapper takes over from what it wraps, so that it stands in the same place. */
const wrapperProperties: ReadonlySet<string> = new Set([...placingProperties, "z-index"]);

const mainAxisProperties = ["flex-grow", "flex-shrink", "flex-basis"] as const;

const percentLimits = {
  width: ["min-width", "max-width"],
  height: ["min-height", "max-height"],
} as const satisfies Record<Side, readonly string[]>;

/** Where a layer was and where it goes. An undefined axis means a free place. */
type Move = {
  readonly from: "row" | "column" | undefined;
  readonly to: "row" | "column" | undefined;
  /** Grids ignore flex sizing. */
  readonly fromGrid?: boolean;
  readonly sameParent: boolean;
  /** Another layer takes over the place in the flow. */
  readonly replaced?: boolean;
};

const percentLimitsOf = (layer: Layer, side: Side) =>
  percentLimits[side].filter(
    (name) =>
      layer.otherStyles?.[name]?.includes("%") === true &&
      layer.otherStylesDisabled?.includes(name) !== true,
  );

/** The sides whose size on screen comes from the place of a layer, and not from the layer alone. */
export function sidesFromPlace(
  layer: Layer,
  { from, fromGrid = false }: Pick<Move, "from" | "fromGrid">,
): ReadonlySet<Side> {
  const sides = new Set(sideNames.filter((side) => percentLimitsOf(layer, side).length > 0));

  if (from !== undefined && !fromGrid && hasFlexItemSizing(layerItemStyles(layer)))
    sides.add(from === "row" ? "width" : "height");

  return sides;
}

/** Whether a layer stays where it was, in the flow of its parent or outside of it. */
const staysPut = ({ from, to, sameParent }: Pick<Move, "from" | "to" | "sameParent">) =>
  sameParent && (from === undefined) === (to === undefined);

/**
 * Take a layer out of its place and put it in another one. Margins and the like belong to a place
 * in a flow, so a layer that leaves the flow loses them. It is drawn at its `x` and `y` from then
 * on. A size that the old place gave it becomes its own.
 *
 * @param shown - The layer at its size on screen in the old place.
 */
export function movedLayer(layer: Layer, move: Move, shown: Pick<Layer, Side>): Layer {
  if (layer.otherStyles === undefined || staysPut(move)) return layer;
  const { from, to, replaced = false } = move;
  const drop = new Set<string>(sideNames.flatMap((side) => percentLimitsOf(layer, side)));

  if (from !== undefined && to !== undefined && !replaced)
    for (const name of ["order", ...mainAxisProperties]) drop.add(name);
  else if (from !== undefined || to !== undefined)
    for (const name of placingProperties) drop.add(name);

  const sides = sidesFromPlace(layer, move);

  return withoutEmptyStyles({
    ...layer,
    ...omitOtherStyles(layer, drop),
    ...fixedDimensions(
      layer,
      sides.has("width") ? shown.width : undefined,
      sides.has("height") ? shown.height : undefined,
    ),
  });
}

function withoutEmptyStyles(layer: Layer): Layer {
  const { otherStyles, otherStylesDisabled } = layer;

  if (otherStyles !== undefined && Object.keys(otherStyles).length === 0)
    return Struct.omit(layer, ["otherStyles", "otherStylesDisabled"]);

  return otherStylesDisabled?.length === 0 ? Struct.omit(layer, ["otherStylesDisabled"]) : layer;
}

function pickStyles(layer: Layer, names: ReadonlySet<string>): WrapperStyles {
  const others = Object.keys(layer.otherStyles ?? {}).filter((name) => !names.has(name));

  return omitOtherStyles(layer, new Set(others)) ?? layer;
}

const marginStarts = {
  row: ["margin-left", "margin-inline-start"],
  column: ["margin-top", "margin-block-start"],
} as const;

const marginEnds = {
  row: ["margin-right", "margin-inline-end"],
  column: ["margin-bottom", "margin-block-end"],
} as const;

type WrapperStyles = Pick<Layer, "otherStyles" | "otherStylesDisabled">;

/** The sides with percentage limits that a frame around this layer alone takes over. */
function limitedSides(layer: Layer): readonly Side[] {
  const sizing = { width: layer.widthSizing, height: layer.heightSizing };

  // The box around a turned layer has other sides.
  if (layer.rotation !== 0) return [];

  return sideNames.filter(
    (side) =>
      percentLimitsOf(layer, side).length > 0 && (sizing[side]?.mode ?? "fixed") === "fixed",
  );
}

/**
 * The sides on which a frame around this layer alone needs its saved size and limits. A grid makes
 * its tracks from that size, and a stack divides its room from it, not from the size on screen.
 */
export function standInSides(layer: Layer, parent: Layer | undefined): readonly Side[] {
  const limited = limitedSides(layer);
  const direction = flowAxis(parent, layer);

  if (
    direction === undefined ||
    parent?.layout?.direction === "grid" ||
    layer.rotation !== 0 ||
    !hasFlexItemSizing(layerItemStyles(layer))
  )
    return limited;
  const main: Side = direction === "row" ? "width" : "height";
  const sizing = main === "width" ? layer.widthSizing : layer.heightSizing;

  return sizing?.mode === "fill" || sizing?.mode === "relative"
    ? limited
    : [...new Set([...limited, main])];
}

/** What stands in for a layer takes its place in the flow, and its percentage limits on `sides`. */
function standInStyles(layer: Layer, sides: readonly Side[]): WrapperStyles {
  const limits = sides.flatMap((side) => percentLimitsOf(layer, side));
  const picked = pickStyles(layer, new Set([...wrapperProperties, ...limits]));

  const { otherStyles = {}, otherStylesDisabled = [] } =
    layer.rotation === 0 && layer.flipX !== true && layer.flipY !== true
      ? picked
      : straightened(layer, picked);

  return Object.keys(otherStyles).length === 0
    ? {}
    : { otherStyles, ...(otherStylesDisabled.length > 0 && { otherStylesDisabled }) };
}

/** A turned or mirrored layer moves along its own axes, and what stands in for it is not turned. */
function straightened(layer: Layer, styles: WrapperStyles): WrapperStyles {
  const translate = straightTranslate(layer);
  const kept = omitOtherStyles(styles, new Set(["translate", "transform"])) ?? styles;

  return translate === undefined
    ? kept
    : { ...kept, otherStyles: { ...kept.otherStyles, translate } };
}

/**
 * The placement styles of a wrapper around these layers of one flow. One layer hands over all of
 * them. Several hand over the margins around them, their order and what they have in common.
 *
 * @param members - The layers in the order in which they are drawn, at their place on screen.
 */
export function wrapperStyles(
  members: readonly Layer[],
  direction: "row" | "column",
): WrapperStyles {
  const [first] = members;
  const last = members.at(-1);

  if (first === undefined || last === undefined) return {};

  if (first === last) return standInStyles(first, limitedSides(first));
  const cross = direction === "row" ? "column" : "row";
  const start = cross === "row" ? "x" : "y";
  const breadth = cross === "row" ? "width" : "height";
  const nearest = members.reduce((best, layer) => (layer[start] < best[start] ? layer : best));

  const farthest = members.reduce((best, layer) =>
    layer[start] + layer[breadth] > best[start] + best[breadth] ? layer : best,
  );

  const styles = new Map<string, string>();

  const take = (layer: Layer, names: readonly string[]) => {
    const off = layer.otherStylesDisabled ?? [];

    for (const name of names) {
      const value = layer.otherStyles?.[name];

      if (value !== undefined && !off.includes(name)) styles.set(name, value);
    }
  };

  take(first, [...marginStarts[direction], "order"]);
  take(last, marginEnds[direction]);
  take(nearest, marginStarts[cross]);
  take(farthest, marginEnds[cross]);

  const aligned = layerItemStyles(first).alignSelf;

  if (aligned !== undefined && members.every((each) => layerItemStyles(each).alignSelf === aligned))
    styles.set("align-self", aligned);

  const heights = members.flatMap((layer) => {
    const { zIndex } = layerItemStyles(layer);

    return zIndex === undefined || zIndex === "auto" ? [] : [zIndex];
  });

  if (heights.length > 0) styles.set("z-index", String(Math.max(...heights)));

  return styles.size === 0 ? {} : { otherStyles: Object.fromEntries(styles) };
}

type Settled = {
  readonly kind: "change" | "duplicate" | "reparent" | "stack" | "ungroup" | "wrap";
  /** What the command wrote to a layer that was there before, or to a copy. */
  readonly written: (layer: Layer) => Partial<Layer> | undefined;
  /** The original of a copy. */
  readonly source: (layer: Layer) => LayerId;
  readonly shown: Shown;
};

function parentIn(layers: ReadonlyMap<LayerId, Layer>, layer: Layer): Layer | undefined {
  return layer.parent === null ? undefined : layers.get(layer.parent);
}

/**
 * How far a free layer moves when its margins and translations become those of `layer`. Its `x` and
 * `y` say where it is drawn, so they have to follow. Stretch pins and a flow keep their own place.
 *
 * @param parents - The frame around the layer, before and after the change.
 */
export function styleShift(
  previous: Layer,
  layer: Layer,
  parents: { readonly before: Layer | undefined; readonly after: Layer | undefined },
): Pick<Layer, "x" | "y"> {
  if (flowAxis(parents.after, layer) !== undefined) return { x: 0, y: 0 };
  const before = placementShift(previous, parents.before);
  const after = placementShift(layer, parents.after);

  return {
    x: layer.pins?.horizontal === "scale" ? 0 : after.x - before.x,
    y: layer.pins?.vertical === "scale" ? 0 : after.y - before.y,
  };
}

/**
 * Bring the placement styles of every layer in line with where a command put it. All commands pass
 * through here, so dragging, wrapping, ungrouping and changing the layout follow the same rules.
 */
export function settleFlowStyles(
  before: readonly Layer[],
  after: readonly Layer[],
  { kind, written, source, shown }: Settled,
): readonly Layer[] {
  if (!before.some((layer) => layer.otherStyles !== undefined)) {
    if (!after.some((layer) => layer.otherStyles !== undefined)) return after;
  }

  const old = new Map(before.map((layer) => [layer.id, layer]));
  const now = new Map(after.map((layer) => [layer.id, layer]));

  return after.map((layer) => {
    const previous = old.get(source(layer));

    if (previous === undefined) return layer;
    const container = parentIn(old, previous);
    const parent = parentIn(now, layer);

    if (previous === layer && container === parent) return layer;
    const from = flowAxis(container, previous);
    const to = flowAxis(parent, layer);
    const sameParent = previous.parent === layer.parent;
    const own = written(layer);
    const restyled = own?.otherStyles !== undefined || own?.otherStylesDisabled !== undefined;

    if (staysPut({ from, to, sameParent })) {
      if (from !== undefined || !restyled) return layer;
      const { x, y } = styleShift(previous, layer, { before: container, after: parent });

      // The same edit can give the layer a place.
      return {
        ...layer,
        x: own.x === undefined ? layer.x + x : layer.x,
        y: own.y === undefined ? layer.y + y : layer.y,
      };
    }

    // As in CSS, a parent that becomes a stack finds the margins that its children have.
    if (sameParent && kind === "change" && (from === undefined || restyled)) return layer;
    const sizes = shown();
    const onScreen = sizes.get(previous.id) ?? previous;

    const moved = movedLayer(
      layer,
      {
        from,
        to,
        fromGrid: container?.layout?.direction === "grid",
        sameParent,
        replaced: kind === "wrap" && from !== undefined,
      },
      onScreen,
    );

    if (kind !== "ungroup" || to === undefined || container === undefined) return moved;

    // The only child of a dissolved frame stands where the frame stood.
    const alone =
      !now.has(container.id) &&
      before.every((other) => other.parent !== container.id || other === previous);

    if (!alone || flowAxis(parent, container) === undefined) return moved;

    // The layer takes over a saved size only where it has one and is as large as the frame.
    const sides = standInSides(container, parent).filter(
      (side) =>
        (side === "width" ? moved.widthSizing : moved.heightSizing)?.mode !== "hug" &&
        sameSize(onScreen[side], (sizes.get(container.id) ?? container)[side]),
    );

    return replaceWrapper(moved, container, sides);
  });
}

const sameSize = (first: number, second: number) => Math.abs(first - second) < 0.5;

/** @param sides - Where the layer gets the saved size and the percentage limits of the wrapper. */
function replaceWrapper(layer: Layer, wrapper: Layer, sides: readonly Side[]): Layer {
  const { otherStyles, otherStylesDisabled = [] } = standInStyles(wrapper, sides);

  if (otherStyles === undefined) return layer;
  const kept = { ...layer, ...omitOtherStyles(layer, wrapperProperties) };
  const disabled = [...(kept.otherStylesDisabled ?? []), ...otherStylesDisabled];

  return {
    ...kept,
    ...fixedDimensions(
      layer,
      sides.includes("width") ? wrapper.width : undefined,
      sides.includes("height") ? wrapper.height : undefined,
    ),
    otherStyles: { ...kept.otherStyles, ...otherStyles },
    ...(disabled.length > 0 && { otherStylesDisabled: disabled }),
  };
}
