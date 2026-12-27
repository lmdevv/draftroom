import { Option, Schema } from "effect";
import { ImageFill, imageStyle } from "@draftroom/core";
import { importColor } from "./import-paint.ts";

/** One color, and the CSS that names it. */
type FlatColor = { readonly color: string; readonly opacity: number; readonly css: string };

type ImportedImage = { readonly fill: ImageFill; readonly opacity: number };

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

/** A solid color between other fills, which CSS writes as a gradient of one color. */
export function flatColor(css: string): FlatColor | undefined {
  const inner = /^linear-gradient\((.*)\)$/s.exec(css)?.[1];
  const [first, second, ...rest] = inner === undefined ? [] : splitCssList(inner);

  if (first === undefined || first !== second || rest.length > 0) return undefined;
  const paint = importColor(first);

  return paint === undefined ? undefined : { ...paint, css: first };
}
