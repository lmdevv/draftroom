import { isCssMath } from "./css-math.ts";
import { isZeroCssLength, pixels, resolveCssPixels, tidyPixels } from "./css-length.ts";
import { layerItemStyles, omitOtherStyles } from "./item-styles.ts";
import type { Layer } from "./model.ts";
import {
  activeOtherStyles,
  isValidOtherStyle,
  isValidTranslationTransform,
  splitTopLevel,
} from "./other-styles.ts";
import { parentContentBox } from "./resize.ts";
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

const marginSides: ReadonlyMap<string, "x" | "y"> = new Map([
  ["margin-left", "x"],
  ["margin-inline-start", "x"],
  ["margin-top", "y"],
  ["margin-block-start", "y"],
]);

/**
 * How far a free layer is drawn from its saved place, because of its margins, `translate` and
 * `transform`. This is the only place that knows it, so the canvas, the pointer and every command
 * agree. A layer in a flow has no saved place.
 */
export function placementShift(layer: Layer, parent: Layer | undefined): Point {
  if (layer.otherStyles === undefined) return { x: 0, y: 0 };
  const active = activeOtherStyles(layer.otherStyles, layer.otherStylesDisabled) ?? {};
  const moved = translateShift(layer);
  const margin = { x: 0, y: 0 };

  // Percentages of a margin follow the width of the parent on both axes. The last side wins.
  const percentBasis = parent === undefined ? 0 : parentContentBox(parent, false).width;

  for (const [property, value] of Object.entries(active)) {
    const side = marginSides.get(property);

    if (side !== undefined) margin[side] = resolveCssPixels(value, { percentBasis }) ?? 0;
  }

  return { x: tidyPixels(margin.x + moved.x), y: tidyPixels(margin.y + moved.y) };
}

/** The place to save for a free layer that should be drawn at its `x` and `y`. */
export function savedPlace(layer: Layer, parent: Layer | undefined): Point {
  const shift = placementShift(layer, parent);

  return { x: layer.x - shift.x, y: layer.y - shift.y };
}

const foldable = (value: Translation): boolean =>
  isZeroCssLength(value.z) && inPixels(value) !== undefined;

/** A free layer with its translations in pixels made part of its place. */
export function foldTranslate(layer: Layer): Layer {
  const { translate, transform } = layerItemStyles(layer);

  const drop = new Set<string>();

  if (translate !== undefined && foldable(translatePropertyOf(translate))) drop.add("translate");

  if (transform !== undefined && foldable(trailingTranslation(transform))) drop.add("transform");
  const kept = omitOtherStyles(layer, drop);

  if (kept === undefined) return layer;
  const folded = { ...layer, ...kept };
  const before = translateShift(layer);
  const after = translateShift(folded);

  return { ...folded, x: layer.x + before.x - after.x, y: layer.y + before.y - after.y };
}
