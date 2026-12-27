import { Option, Predicate, Schema } from "effect";
import {
  ImageFill,
  imageStyle,
  type ColorTokenId,
  type FillPaint,
  type Layer,
} from "@draftroom/core";
import { importGradient } from "./import-gradient.ts";
import { importColor } from "./import-paint.ts";

type Box = { readonly width: number; readonly height: number };

type ImportedImage = { readonly fill: ImageFill; readonly opacity: number };

type ImportedFills = Pick<
  Layer,
  "fill" | "fillEnabled" | "fillOpacity" | "fillStack" | "fillToken"
> &
  FillPaint;

type FillHost = {
  readonly box: Box | undefined;
  readonly token: (css: string) => ColorTokenId | undefined;
  readonly image: (css: string) => ImageFill | undefined;
};

/** Split a CSS list at its top-level commas. Quotes and parentheses hold their own commas. */
export function splitCssList(value: string): readonly string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;

  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];

    if (char === "\\") index += 1;
    else if (quote !== undefined) {
      if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (char === "," && depth === 0) {
      parts.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }

  const last = value.slice(start).trim();

  return last === "" ? parts : [...parts, last];
}

function fitOf(size: string): ImageFill["fit"] {
  return size === "cover" || size === "contain" ? size : "fill";
}

const wrappedRaster =
  /^url\("data:image\/svg\+xml,(%3Csvg%20[^"]*?)(data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*)%22%2F%3E%3C%2Fsvg%3E"\)$/;

function wrapperNumber(markup: string, pattern: RegExp): number {
  return Number(pattern.exec(markup)?.[1]);
}

/** Pasted text can hold an escape that stands for no character. */
function decodeMarkup(encoded: string): string | undefined {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
}

/**
 * Read back the SVG that crops or fades an image fill. It counts only when the same fill writes the
 * same CSS again, so no other SVG passes.
 */
export function importWrappedImage(css: string, size: string): ImportedImage | undefined {
  const match = wrappedRaster.exec(css);
  const [, encoded, src] = match ?? [];

  if (encoded === undefined || src === undefined) return undefined;
  const markup = decodeMarkup(encoded);

  if (markup === undefined) return undefined;
  const image = markup.slice(markup.indexOf("<image "));
  const opacity = wrapperNumber(image, / opacity="([\d.e-]+)"/);

  const crop = {
    x: wrapperNumber(image, / x="([\d.e-]+)"/),
    y: wrapperNumber(image, / y="([\d.e-]+)"/),
    width: wrapperNumber(image, / width="([\d.e-]+)"/),
    height: wrapperNumber(image, / height="([\d.e-]+)"/),
  };

  const whole = crop.x === 0 && crop.y === 0 && crop.width === 1 && crop.height === 1;

  const decoded = Schema.decodeOption(ImageFill)({
    kind: "image",
    src,
    width: wrapperNumber(markup, / width="([\d.e-]+)"/),
    height: wrapperNumber(markup, / height="([\d.e-]+)"/),
    fit: fitOf(size),
    ...(!whole && { crop }),
  });

  if (Option.isNone(decoded) || !(opacity >= 0 && opacity <= 1)) return undefined;

  return imageStyle(decoded.value, opacity).backgroundImage === css
    ? { fill: decoded.value, opacity }
    : undefined;
}

/** Copied code paints a solid color between other fills as a gradient of one color. */
function flatColor(css: string) {
  const inner = /^linear-gradient\((.*)\)$/s.exec(css)?.[1];
  const [first, second, ...rest] = inner === undefined ? [] : splitCssList(inner);

  if (first === undefined || first !== second || rest.length > 0) return undefined;
  const paint = importColor(first);

  return paint === undefined ? undefined : { ...paint, css: first };
}

/**
 * Restore stacked fills from the background layers in copied code. The code does not say which fill
 * came first, so a color token or a solid color becomes the main one.
 */
export function importCodeFills(
  style: CSSStyleDeclaration,
  { box, token, image }: FillHost,
): ImportedFills | undefined {
  const layers = splitCssList(style.backgroundImage);

  if (layers.length < 2) return undefined;
  const sizes = splitCssList(style.backgroundSize);
  const rows: FillPaint[] = [];
  let primary: number | undefined;
  let fillToken: ColorTokenId | undefined;

  for (const [index, css] of layers.entries()) {
    const flat = flatColor(css);

    if (flat !== undefined) {
      const id = token(flat.css);

      if (primary === undefined || (id !== undefined && fillToken === undefined)) primary = index;
      fillToken ??= id;
      rows.push({ fill: flat.color, fillEnabled: true, fillOpacity: flat.opacity });
      continue;
    }

    const size = sizes[index % Math.max(1, sizes.length)] ?? "";
    const gradient = importGradient(css, box);
    const wrapped = gradient === undefined ? importWrappedImage(css, size) : undefined;
    const fill = gradient ?? wrapped?.fill ?? image(css);

    if (fill === undefined) return undefined;

    const sized =
      !Predicate.isString(fill) && fill.kind === "image" && wrapped === undefined
        ? { ...fill, fit: fitOf(size) }
        : fill;

    rows.push({ fill: sized, fillEnabled: true, fillOpacity: wrapped?.opacity ?? 1 });
  }

  const index = primary ?? 0;
  const main = rows[index];

  if (main === undefined) return undefined;

  return {
    ...main,
    fillStack: { above: rows.slice(0, index), below: rows.slice(index + 1) },
    ...(fillToken !== undefined && { fillToken }),
  };
}
