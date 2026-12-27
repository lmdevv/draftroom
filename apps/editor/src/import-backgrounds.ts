import {
  parseBackgroundBlendMode,
  solidFromGradient,
  splitTopLevel,
  type ColorTokenId,
  type FillPaint,
  type GradientBox,
  type ImageFill,
} from "@draftroom/core";
import { flatColor, importWrappedImage, splitCssList } from "./import-code-fills.ts";
import { importGradient } from "./import-gradient.ts";
import { extractCssBackgroundUrl } from "./import-remote-images.ts";

/** CSS background longhands. Each one is a list with an entry per background image. */
export type BackgroundCss = {
  readonly image: string;
  readonly blendMode: string;
  readonly size: string;
  readonly position: string;
  readonly repeat: string;
  readonly clip: string;
};

type LinkedPaint = { readonly index: number; readonly token: ColorTokenId };

/** Fills that one element can bring in. Every fill costs drawing time, and the rest lie behind. */
export const maxImportedFills = 64;

export type ImportedBackgrounds = {
  /** Front to back. Undefined leaves a single image without a color below it to the caller. */
  readonly paints: readonly FillPaint[] | undefined;
  /** The first of the paints that a color token drives. */
  readonly linked: LinkedPaint | undefined;
  /** Part of the background was left out or looks different. */
  readonly skipped: boolean;
  readonly invalidBlend: boolean;
  /** Address of an image that is not available. */
  readonly failedImage: string | undefined;
  /** How a picture without other paints fills its box, for the caller that reads it. */
  readonly imageFit?: ImageFill["fit"] | undefined;
};

type Axis = "x" | "y";

const axes = ["x", "y"] as const;

const noBackgrounds: ImportedBackgrounds = {
  paints: undefined,
  linked: undefined,
  skipped: false,
  invalidBlend: false,
  failedImage: undefined,
};

const entriesOf = (list: string): readonly string[] => splitTopLevel(list.trim(), ",") ?? [];

/** Shorter lists repeat, as in CSS. */
function entryAt(entries: readonly string[], index: number): string {
  return (entries[index % Math.max(1, entries.length)] ?? "").trim().toLowerCase();
}

function wordsOf(value: string): readonly string[] {
  return value === "initial" ? [] : value.split(/\s+/).filter((word) => word !== "");
}

function sizeOn(size: string, axis: Axis): string {
  const [width = "auto", height = "auto"] = wordsOf(size);

  return axis === "x" ? width : height;
}

/** Whether a paint is stretched to the box on this axis, by a percentage or by the same length. */
function stretches(size: string, axis: Axis, box: GradientBox | undefined): boolean {
  const value = sizeOn(size, axis);

  if (value === "100%") return true;
  const side = axis === "x" ? box?.width : box?.height;

  return (
    side !== undefined && value.endsWith("px") && Math.abs(Number.parseFloat(value) - side) < 0.5
  );
}

/** Whether a paint without its own size spans the box on this axis. */
function spans(size: string, axis: Axis, box: GradientBox | undefined): boolean {
  if (size === "cover" || size === "contain") return true;

  return sizeOn(size, axis) === "auto" || stretches(size, axis, box);
}

function repeatsOn(repeat: string, axis: Axis): boolean {
  if (repeat === "repeat-x" || repeat === "repeat-y") return repeat === "repeat-" + axis;
  const [first = "repeat", second = first] = wordsOf(repeat);
  const value = axis === "x" ? first : second;

  return value === "repeat" || value === "round";
}

/** A percentage or keyword does not move a paint that fills its box, but a length does. */
function hasOffset(position: string): boolean {
  return wordsOf(position).some(
    (word) => !/^(?:left|right|top|bottom|center|[+-]?[\d.]+%|[+-]?0(?:\.0+)?(?:px)?)$/.test(word),
  );
}

function isCentered(position: string, axis: Axis): boolean {
  const [first = "0%", second = "center"] = wordsOf(position);
  const swapped = first === "top" || first === "bottom" || second === "left" || second === "right";
  const value = (axis === "x") === swapped ? second : first;

  return value === "center" || value === "50%";
}

type Placement = {
  readonly size: string;
  readonly position: string;
  readonly repeat: string;
  /** The padding of the element shows no part of this entry. */
  readonly inset: boolean;
};

/** Whether a gradient, or one flat color, covers the whole box as a fill does. */
function coversBox(placed: Placement, flat: boolean, box: GradientBox | undefined): boolean {
  if (placed.inset) return false;

  return axes.every((axis) => {
    if (spans(placed.size, axis, box) && !hasOffset(placed.position)) return true;
    const value = sizeOn(placed.size, axis);

    // Tiles of one color join into a full layer of that color.
    return flat && repeatsOn(placed.repeat, axis) && (value === "auto" || /[1-9]/.test(value));
  });
}

type ImagePlacement = {
  readonly fit: ImageFill["fit"] | undefined;
  /** The fill shows the same pixels as the CSS. */
  readonly exact: boolean;
};

/** Image fills are centered, never repeat, and know three sizes. */
function placeImage(
  { size, position, repeat, inset }: Placement,
  image: ImageFill,
  box: GradientBox | undefined,
): ImagePlacement {
  if (axes.every((axis) => stretches(size, axis, box)))
    return { fit: "fill", exact: !inset && !hasOffset(position) };

  if (axes.every((axis) => sizeOn(size, axis) === "auto") && size !== "cover")
    return { fit: "cover", exact: false };

  if (size !== "cover" && size !== "contain") return { fit: undefined, exact: false };
  const ratio = box === undefined ? 1 : box.width / image.width / (box.height / image.height);

  // The picture meets the box edges on one axis. Position and repeat show on the other one.
  const placed = axes.every((axis) => {
    const flush =
      box !== undefined &&
      (Math.abs(ratio - 1) < 0.005 ||
        (axis === "x") === (size === "cover" ? ratio > 1 : ratio < 1));

    return (
      (flush && !hasOffset(position)) ||
      (isCentered(position, axis) && (size === "cover" || !repeatsOn(repeat, axis)))
    );
  });

  return { fit: size, exact: placed && !inset };
}

/**
 * Read CSS backgrounds as fills. A fill always covers its layer, so an entry that covers less is
 * left out rather than hiding what lies behind it.
 */
export function importBackgrounds(
  css: BackgroundCss,
  options: {
    /** A color lies behind the images. */
    readonly overColor: boolean;
    readonly box: GradientBox | undefined;
    /** The element has padding, which a background clipped to the content leaves empty. */
    readonly padded: boolean;
    readonly loadImage: (url: string) => ImageFill | undefined;
    /** Copied code writes a single solid fill as an image too, and names its color token. */
    readonly token?: ((color: string) => ColorTokenId | undefined) | undefined;
  },
): ImportedBackgrounds {
  const blend = css.blendMode.trim().toLowerCase();
  const plainBlend = blend === "" || blend === "initial" || blend === "normal";
  const modes = plainBlend ? undefined : parseBackgroundBlendMode(blend);
  const invalidBlend = !plainBlend && modes === undefined;
  const image = css.image.trim();
  // A picture address in quotes may hold a lone parenthesis.
  const parts = splitCssList(image);
  const clips = entriesOf(css.clip);
  const insetAt = (index: number) => options.padded && entryAt(clips, index) === "content-box";

  if (image === "" || image === "none" || image === "initial")
    return { ...noBackgrounds, skipped: options.overColor && insetAt(0), invalidBlend };

  const sizes = entriesOf(css.size);
  const positions = entriesOf(css.position);
  const repeats = entriesOf(css.repeat);

  const solid = options.token !== undefined && flatColor(image) !== undefined;
  const alone = parts.length === 1 && !options.overColor && modes === undefined && !solid;
  const paints: FillPaint[] = [];
  let imageFit: ImageFill["fit"] | undefined;
  let linked: LinkedPaint | undefined;

  // CSS clips the color like the last image.
  let skipped = options.overColor && insetAt(parts.length - 1);

  for (const [index, part] of parts.entries()) {
    if (part.trim().toLowerCase() === "none") continue;

    if (paints.length === maxImportedFills) {
      skipped = true;
      break;
    }

    const placed = {
      size: entryAt(sizes, index),
      position: entryAt(positions, index),
      repeat: entryAt(repeats, index),
      inset: insetAt(index),
    };

    const mode = modes?.[index % modes.length] ?? "normal";
    const blended = mode === "normal" ? undefined : { fillBlendMode: mode };
    const color = flatColor(part);

    if (color !== undefined) {
      if (!coversBox(placed, true, options.box)) {
        skipped = true;
        continue;
      }

      const token = options.token?.(color.css);

      if (token !== undefined) linked ??= { index: paints.length, token };
      paints.push({ fill: color.color, fillEnabled: true, fillOpacity: color.opacity, ...blended });
      continue;
    }

    const gradient = importGradient(part, options.box);

    if (gradient !== undefined) {
      const flat = solidFromGradient(gradient);

      if (coversBox(placed, flat !== undefined, options.box))
        paints.push({
          fill: flat?.color ?? gradient,
          fillEnabled: true,
          fillOpacity: flat?.opacity ?? 1,
          ...blended,
        });
      else skipped = true;
      continue;
    }

    const wrapped = importWrappedImage(part, placed.size);

    if (wrapped !== undefined) {
      if (!placeImage(placed, wrapped.fill, options.box).exact) skipped = true;
      paints.push({
        fill: wrapped.fill,
        fillEnabled: true,
        fillOpacity: wrapped.opacity,
        ...blended,
      });
      continue;
    }

    const url = extractCssBackgroundUrl(part);

    if (url === undefined) {
      skipped = true;
      continue;
    }

    const loaded = options.loadImage(url);

    if (loaded === undefined) {
      if (alone) break;

      return { ...noBackgrounds, skipped, invalidBlend, failedImage: url };
    }

    const { fit, exact } = placeImage(placed, loaded, options.box);
    imageFit = fit;

    // One picture without any size or position keeps filling its layer, as it always did.
    if (!exact && (parts.length > 1 || fit === undefined || placed.inset)) skipped = true;

    if (fit !== undefined)
      paints.push({ fill: { ...loaded, fit }, fillEnabled: true, fillOpacity: 1, ...blended });
  }

  return {
    ...noBackgrounds,
    paints: alone ? undefined : paints,
    linked,
    imageFit: alone ? imageFit : undefined,
    skipped,
    invalidBlend,
  };
}
