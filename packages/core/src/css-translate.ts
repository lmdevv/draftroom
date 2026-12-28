import { isCssMath } from "./css-math.ts";
import { isZeroCssLength, pixels, resolveCssPixels, tidyPixels } from "./css-length.ts";
import { layerItemStyles, marginProperties, omitOtherStyles } from "./item-styles.ts";
import type { Layer } from "./model.ts";
import {
  activeOtherStyles,
  isValidOtherStyle,
  isValidTranslationTransform,
  splitTopLevel,
  type OtherStyles,
} from "./other-styles.ts";
import { parentContentBox } from "./resize.ts";
import { axisFields, stretchShares, stretchSpan, withShares, type PinAxis } from "./stretch.ts";
import {
  applyMatrix,
  layerMatrix,
  parseLayerTransformCss,
  type Matrix2D,
  type ParsedLayerTransform,
} from "./transforms.ts";

type Point = Pick<Layer, "x" | "y">;

/** A translation in CSS lengths. A missing depth is zero. */
type Translation = { readonly x: string; readonly y: string; readonly z: string };

const noTranslation: Translation = { x: "0px", y: "0px", z: "0px" };

function pixelText(value: number): string {
  return String(tidyPixels(value)) + "px";
}

/** The sum of two CSS lengths, in pixels when both are. */
function addLengths(left: string, right: string): string {
  if (isZeroCssLength(left)) return right;

  if (isZeroCssLength(right)) return left;
  const a = pixels(left);
  const b = pixels(right);

  return a === undefined || b === undefined ? `calc(${left} + ${right})` : pixelText(a + b);
}

function negateLength(value: string): string {
  if (isZeroCssLength(value)) return value;

  if (isCssMath(value)) return `calc(-1 * ${value})`;

  return value.startsWith("-") ? value.slice(1) : "-" + value.replace(/^\+/, "");
}

function addTranslations(left: Translation, right: Translation): Translation {
  return {
    x: addLengths(left.x, right.x),
    y: addLengths(left.y, right.y),
    z: addLengths(left.z, right.z),
  };
}

function translationOf(token: string): Translation | undefined {
  if (!isValidTranslationTransform(token)) return undefined;
  const open = token.indexOf("(");
  const name = token.slice(0, open).toLowerCase();
  const args = splitTopLevel(token.slice(open + 1, -1), ",") ?? [];
  const [first = "0px", second = "0px", third = "0px"] = args;

  if (name === "translatey") return { ...noTranslation, y: first };

  if (name === "translatez") return { ...noTranslation, z: first };

  return { x: first, y: second, z: third };
}

function translationCss({ x, y, z }: Translation): string | undefined {
  if ([x, y, z].every(isZeroCssLength)) return undefined;

  return isZeroCssLength(z) ? x + " " + y : [x, y, z].join(" ");
}

function translatePropertyOf(value: string): Translation {
  const tokens = value.toLowerCase() === "none" ? [] : (splitTopLevel(value.trim(), " ") ?? []);
  const [x = "0px", y = "0px", z = "0px"] = tokens;

  return { x, y, z };
}

/** Add two values of the CSS `translate` property, or undefined when the sum is too complex. */
export function addTranslateCss(left: string, right: string): string | undefined {
  const sum = addTranslations(translatePropertyOf(left), translatePropertyOf(right));
  const css = translationCss(sum) ?? "none";

  return isValidOtherStyle("translate", css) ? css : undefined;
}

/** What a turned or mirrored box makes of a translation inside it, seen from its parent. */
function throughMatrix(matrix: Matrix2D, { x, y, z }: Translation): Translation | undefined {
  if (matrix.b === 0 && matrix.c === 0)
    return { x: matrix.a < 0 ? negateLength(x) : x, y: matrix.d < 0 ? negateLength(y) : y, z };
  const right = isZeroCssLength(x) ? 0 : pixels(x);
  const down = isZeroCssLength(y) ? 0 : pixels(y);

  // A percentage follows the width or the height, so it cannot change sides.
  if (right === undefined || down === undefined) return undefined;
  const moved = applyMatrix(matrix, { x: right, y: down });

  return { x: pixelText(moved.x), y: pixelText(moved.y), z };
}

const moves = (token: string): boolean => /^translate(?:3d|x|y|z)?\(/i.test(token);

/** A CSS `transform` taken apart, in the order in which a browser applies the parts. */
type SplitTransform = {
  /** The translations before the last turn or flip, as a value of the `translate` property. */
  readonly before: string | undefined;
  readonly orthogonal: ParsedLayerTransform;
  /** The translations after it, which move along the turned axes. */
  readonly translate: string | undefined;
};

/**
 * Split a CSS `transform` into what a layer can hold. A translation in front of a turn moves the
 * layer in its parent, like the `translate` property. One behind it stays in `transform`. The
 * result is undefined for a function that a layer cannot hold, such as `skewX`, and for a
 * percentage between two turns, which has no exact equivalent.
 */
export function splitTransformCss(raw: string): SplitTransform | undefined {
  const text = raw.trim();
  const tokens = text.toLowerCase() === "none" ? [] : splitTopLevel(text, " ");

  if (tokens === undefined) return undefined;
  const last = tokens.findLastIndex((token) => !moves(token));
  const turns: string[] = [];
  let before = noTranslation;

  for (const token of tokens.slice(0, last + 1)) {
    if (!moves(token)) {
      turns.push(token);
      continue;
    }

    const sofar = parseLayerTransformCss(turns.join(" "));
    const step = translationOf(token);

    const moved =
      sofar === undefined || step === undefined
        ? undefined
        : throughMatrix(layerMatrix(sofar), step);

    if (moved === undefined) return undefined;
    before = addTranslations(before, moved);
  }

  const orthogonal = parseLayerTransformCss(turns.join(" "));
  const after = tokens.slice(last + 1);

  if (orthogonal === undefined || !after.every(isValidTranslationTransform)) return undefined;

  return {
    before: translationCss(before),
    orthogonal,
    translate: after.length > 0 ? after.join(" ") : undefined,
  };
}

/** The translation-only `transform` of a layer as one translation. */
function trailingTranslation(transform: string): Translation {
  return (splitTopLevel(transform.trim(), " ") ?? [])
    .map(translationOf)
    .reduce<Translation>(
      (sum, step) => (step === undefined ? sum : addTranslations(sum, step)),
      noTranslation,
    );
}

function inPixels({ x, y }: Translation, size?: Pick<Layer, "width" | "height">) {
  const right = resolveCssPixels(x, { percentBasis: size?.width });
  const down = resolveCssPixels(y, { percentBasis: size?.height });

  return right === undefined || down === undefined ? undefined : { x: right, y: down };
}

/**
 * How far `translate` and `transform` move a layer from the place that layout gives it. The
 * `transform` moves along the layer's own axes, so a turned layer goes another way.
 */
export function translateShift(layer: Layer): Point {
  const { translate, transform } = layerItemStyles(layer);

  if (translate === undefined && transform === undefined) return { x: 0, y: 0 };

  const before =
    translate === undefined ? undefined : inPixels(translatePropertyOf(translate), layer);

  const after =
    transform === undefined ? undefined : inPixels(trailingTranslation(transform), layer);

  const turned = after === undefined ? undefined : applyMatrix(layerMatrix(layer), after);

  return {
    x: tidyPixels((before?.x ?? 0) + (turned?.x ?? 0)),
    y: tidyPixels((before?.y ?? 0) + (turned?.y ?? 0)),
  };
}

type Margins = Record<"left" | "right" | "top" | "bottom", number>;

const marginSides: ReadonlyMap<string, keyof Margins> = new Map([
  ["margin-left", "left"],
  ["margin-inline-start", "left"],
  ["margin-right", "right"],
  ["margin-inline-end", "right"],
  ["margin-top", "top"],
  ["margin-block-start", "top"],
  ["margin-bottom", "bottom"],
  ["margin-block-end", "bottom"],
]);

/** The margins of a free layer in pixels. An automatic one is zero. */
function marginsOf(layer: Layer, parent: Layer | undefined): Margins {
  const margins = { left: 0, right: 0, top: 0, bottom: 0 };
  const active = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled) ?? {};

  // Percentages of a margin follow the width of the parent on both axes.
  const percentBasis = parent === undefined ? 0 : parentContentBox(parent, false).width;

  for (const [property, value] of Object.entries(active)) {
    const side = marginSides.get(property);

    if (side !== undefined) margins[side] = resolveCssPixels(value, { percentBasis }) ?? 0;
  }

  return margins;
}

/**
 * How far the margins, `translate` and `transform` of a free layer draw it from the `left` and `top`
 * that CSS would give it. The `x` and `y` of the layer already include this.
 */
export function placementShift(layer: Layer, parent: Layer | undefined): Point {
  if (layer.otherStyles === undefined) return { x: 0, y: 0 };
  const moved = translateShift(layer);
  const margins = marginsOf(layer, parent);

  return { x: tidyPixels(margins.left + moved.x), y: tidyPixels(margins.top + moved.y) };
}

/** How far towards the viewer the translations bring a layer, which `perspective` makes visible. */
function depthOf(active: OtherStyles): string {
  return addLengths(
    translatePropertyOf(active["translate"] ?? "none").z,
    trailingTranslation(active["transform"] ?? "").z,
  );
}

/** Everything that `translate` and `transform` do, as a `translate` in pixels along the parent's axes. */
export function straightTranslate(layer: Layer): string | undefined {
  const { x, y } = translateShift(layer);
  const active = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled) ?? {};

  return translationCss({ x: pixelText(x), y: pixelText(y), z: depthOf(active) });
}

function transformText(translate: string): string {
  const parts = splitTopLevel(translate, " ") ?? [];

  return (parts.length === 3 ? "translate3d(" : "translate(") + parts.join(", ") + ")";
}

/** A translation of a layer in pixels, or undefined when it does not move the layer. */
function translationText(
  value: string | undefined,
  read: (value: string) => Translation,
  layer: Layer,
): string | undefined {
  const translation = value === undefined ? undefined : read(value);
  const moved = translation === undefined ? undefined : inPixels(translation, layer);

  return translation === undefined || moved === undefined
    ? undefined
    : translationCss({ x: pixelText(moved.x), y: pixelText(moved.y), z: translation.z });
}

/** Styles that say where a layer goes in the flow of its parent, or how far it is from there. */
export const placingProperties: ReadonlySet<string> = new Set([
  ...marginProperties,
  "translate",
  "transform",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "align-self",
  "justify-self",
  "order",
]);

const percentLimit = (property: string, value: string): boolean =>
  /^(?:min|max)-(?:width|height)$/.test(property) && value.includes("%");

/** What a free layer writes to CSS, so that a browser draws it at the layer's `x` and `y`. */
type FreePlacement = {
  /** The active extra styles, without those that would move the layer again. */
  readonly styles: OtherStyles | undefined;
  /** What to subtract from `x` and `y` for the `left` and `top` that go with these styles. */
  readonly shift: Point;
};

/**
 * The `x` and `y` of a free layer say where it is drawn. Its margins and translations are already
 * in them. The canvas leaves those styles out. Code keeps them in pixels, next to a `left` and `top`
 * without them, because a percentage could be of a size that the file does not know.
 */
export function freePlacement(
  layer: Layer,
  parent: Layer | undefined,
  target: "canvas" | "code",
): FreePlacement {
  const still = { x: 0, y: 0 };
  const active = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled);

  if (active === undefined) return { styles: undefined, shift: still };

  const kept = Object.entries(active).filter(
    ([property, value]) =>
      !placingProperties.has(property) &&
      // Nothing around a top-level layer has a size for a percentage.
      !(parent === undefined && percentLimit(property, value)),
  );

  const stretched = layer.pins?.horizontal === "scale" || layer.pins?.vertical === "scale";

  // Nothing moves a top-level layer in code, which starts at the corner of the page.
  if (target === "canvas" || stretched || parent === undefined) {
    const depth = parent === undefined ? "0px" : depthOf(active);

    if (!isZeroCssLength(depth)) kept.push(["translate", "0px 0px " + depth]);

    return { styles: Object.fromEntries(kept), shift: still };
  }

  const percentBasis = parentContentBox(parent, false).width;

  const margins = Object.entries(active).flatMap(([property, value]) => {
    if (!marginProperties.has(property)) return [];
    const size = resolveCssPixels(value, { percentBasis });

    return size === undefined || size === 0 ? [] : [[property, pixelText(size)] as const];
  });

  const translate = translationText(active["translate"], translatePropertyOf, layer);
  const transform = translationText(active["transform"], trailingTranslation, layer);

  return {
    styles: Object.fromEntries([
      ...kept,
      ...margins,
      ...(translate === undefined ? [] : [["translate", translate] as const]),
      ...(transform === undefined ? [] : [["transform", transformText(transform)] as const]),
    ]),
    shift: placementShift(layer, parent),
  };
}

const foldable = (value: Translation): boolean =>
  isZeroCssLength(value.z) && inPixels(value) !== undefined;

/** The Stretch pins of a layer with its margins and translations made part of their shares. */
function placeStretched(layer: Layer, parent: Layer): Layer {
  const margins = marginsOf(layer, parent);
  const inner = parentContentBox(parent, false);
  let next = layer;

  // A margin takes room from the box, and a translation moves the box that is left.
  const place = (axis: PinAxis, start: number, end: number) => {
    const { origin, length, sizing } = axisFields[axis];
    const room = inner[length];

    if (next.pins?.[axis] !== "scale") {
      next = { ...next, [origin]: next[origin] + start };

      return;
    }

    const shares = stretchShares(next, axis, room);

    if (shares === undefined || room <= 0) return;

    const moved = {
      start: shares.start + (start / room) * 100,
      end: shares.end + (end / room) * 100,
    };

    const span = stretchSpan(moved, room, next[sizing]);
    next = {
      ...next,
      pins: withShares(next.pins, axis, moved),
      [origin]: span.origin,
      [length]: span.length,
    };
  };

  place("horizontal", margins.left, margins.right);
  place("vertical", margins.top, margins.bottom);
  const shift = translateShift(next);
  place("horizontal", shift.x, -shift.x);
  place("vertical", shift.y, -shift.y);

  return {
    ...next,
    ...omitOtherStyles(next, new Set([...marginProperties, "translate", "transform"])),
  };
}

/**
 * Give a free layer from CSS the place where a browser draws it. Translations in pixels become a
 * part of that place. A margin or a percentage stays on the layer, where the panel lists it.
 */
export function placeFree(layer: Layer, parent: Layer | undefined): Layer {
  if (
    parent !== undefined &&
    (layer.pins?.horizontal === "scale" || layer.pins?.vertical === "scale")
  )
    return placeStretched(layer, parent);

  const { translate, transform } = layerItemStyles(layer);
  const shift = placementShift(layer, parent);
  const drop = new Set<string>();

  if (translate !== undefined && foldable(translatePropertyOf(translate))) drop.add("translate");

  if (transform !== undefined && foldable(trailingTranslation(transform))) drop.add("transform");

  return {
    ...layer,
    ...omitOtherStyles(layer, drop),
    x: layer.x + shift.x,
    y: layer.y + shift.y,
  };
}
