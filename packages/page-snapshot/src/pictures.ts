import {
  isRasterDataUrl,
  maxWebSnapshotImageChars,
  maxWebSnapshotTotalImageChars,
  webSnapshotBackgroundUrl,
  type WebSnapshotImage,
  type WebSnapshotImageOmissionReason,
  type WebSnapshotOmission,
} from "@draftroom/core";
import { cleanCss, splitCssLayers } from "./clean-css.ts";
import { cleanSvg, type PageDrawing } from "./clean-svg.ts";
import { drawingTime } from "./drawing-work.ts";

type Size = { readonly width: number; readonly height: number };

/** Longest side of a copied picture in pixels. */
const longestSide = 1600;

/** Small pictures are mostly icons and drawings, which lossless PNG keeps sharp. */
const smallPicture = 65_536;

/**
 * Room that is left for pictures. A picture that is used twice counts twice, as it is saved twice.
 * A saved page has no limit, because its pictures never have to fit on the clipboard.
 */
export type PictureBudget = { readonly limited: boolean; chars: number };

export function spend(budget: PictureBudget, image: WebSnapshotImage): boolean {
  const { length } = image.src;

  if (!budget.limited) return true;

  if (length > maxWebSnapshotImageChars || budget.chars + length > maxWebSnapshotTotalImageChars)
    return false;
  budget.chars += length;

  return true;
}

function newCanvas({ width, height }: Size) {
  const canvas = Document.prototype.createElementNS.call(
    document,
    "http://www.w3.org/1999/xhtml",
    "canvas",
  );

  if (!(canvas instanceof HTMLCanvasElement)) return undefined;
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");

  return context === null ? undefined : { canvas, context };
}

function encode(canvas: HTMLCanvasElement): WebSnapshotImage | undefined {
  const { width, height } = canvas;
  const lossless = width * height <= smallPicture;
  let src = lossless ? canvas.toDataURL("image/png") : canvas.toDataURL("image/webp", 0.9);

  if (src.length > maxWebSnapshotImageChars) src = canvas.toDataURL("image/webp", 0.6);

  return src.length <= maxWebSnapshotImageChars && isRasterDataUrl(src)
    ? { src, width, height }
    : undefined;
}

type Drawn =
  | { readonly image: WebSnapshotImage }
  | { readonly reason: WebSnapshotImageOmissionReason };

/**
 * Copy the pixels that the browser already shows. The browser refuses to give out the pixels of a
 * picture from another site, and nothing is requested to get around that.
 *
 * @param shown - Size on the page, which limits how many pixels are worth keeping.
 */
export function copyPicture(source: HTMLImageElement, shown: Size, budget: PictureBudget): Drawn {
  const { naturalWidth, naturalHeight, complete } = source;
  const address = source.currentSrc;

  if (!complete || address === "") return { reason: "not-loaded" };

  // A drawing without a size of its own takes the size it has on the page.
  const natural =
    naturalWidth > 0 && naturalHeight > 0 ? { width: naturalWidth, height: naturalHeight } : shown;

  if (isRasterDataUrl(address)) {
    const image = {
      src: address,
      width: Math.max(1, Math.round(natural.width)),
      height: Math.max(1, Math.round(natural.height)),
    };

    if (!budget.limited || address.length < smallPicture * 4)
      return spend(budget, image) ? { image } : { reason: "too-large" };
  }

  const vector = /^data:image\/svg|\.svgz?(?:[?#]|$)/i.test(address);
  const most = Math.max(shown.width / natural.width, shown.height / natural.height) * 2;

  const scale = Math.min(
    vector ? Math.max(1, most) : Math.min(1, most),
    longestSide / Math.max(natural.width, natural.height),
  );

  const drawing = newCanvas({ width: natural.width * scale, height: natural.height * scale });

  if (drawing === undefined) return { reason: "not-loaded" };
  const { canvas, context } = drawing;

  try {
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
  } catch {
    // The address did not lead to a picture.
    return { reason: "not-loaded" };
  }

  try {
    const image = encode(canvas);

    return image !== undefined && spend(budget, image) ? { image } : { reason: "too-large" };
  } catch {
    return { reason: "cross-origin" };
  }
}

/** Load a picture that is already in memory as a data address. */
function loadPicture(src: string): Promise<HTMLImageElement | undefined> {
  return new Promise((resolve) => {
    const image = new Image();
    image.addEventListener("load", () => resolve(image), { once: true });
    image.addEventListener("error", () => resolve(undefined), { once: true });
    image.src = src;
  });
}

const svgAddress = (markup: string) =>
  "data:image/svg+xml;charset=utf-8," + encodeURIComponent(markup);

/** Time that is left to draw, in milliseconds. Drawings from anywhere share one. */
export type DrawingBudget = { milliseconds: number };

/** Longest time that the drawings of one page may take. */
export const usualDrawingTime = 1_500;

/** Whether a drawing fits in the time that is left. Its estimate is taken from the budget. */
function affords(markup: string, size: Size, budget: DrawingBudget): boolean {
  const parsed = new DOMParser().parseFromString(markup, "image/svg+xml");
  budget.milliseconds -= drawingTime(parsed, size);

  return budget.milliseconds > 0;
}

/** Draw a cleaned drawing at the given size. As a picture it can neither run nor load anything. */
export async function drawSvg(
  markup: string,
  size: Size,
  budget: DrawingBudget,
): Promise<WebSnapshotImage | undefined> {
  const scale = Math.min(2, longestSide / Math.max(size.width, size.height, 1));
  const pixels = { width: size.width * scale, height: size.height * scale };

  if (!affords(markup, pixels, budget)) return undefined;
  const image = await loadPicture(svgAddress(markup));
  const drawing = newCanvas(pixels);

  if (image === undefined || drawing === undefined) return undefined;
  const { canvas, context } = drawing;

  try {
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    return encode(canvas);
  } catch {
    return undefined;
  }
}

/** Draw characters of an icon font, which nobody else has under the same characters. */
export function drawGlyphs(
  text: string,
  options: Size & { readonly font: string; readonly color: string; readonly ascent: number },
): WebSnapshotImage | undefined {
  const drawing = newCanvas({ width: options.width * 3, height: options.height * 3 });

  if (drawing === undefined) return undefined;
  const { canvas, context } = drawing;
  context.scale(3, 3);
  context.font = options.font;
  context.fillStyle = options.color;
  context.fillText(text, 0, options.ascent);

  return encode(canvas);
}

function readAsDataUrl(blob: Blob): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader();

    reader.addEventListener("load", () => {
      const { result } = reader;
      resolve(result === null || result instanceof ArrayBuffer ? undefined : result);
    });

    reader.addEventListener("error", () => resolve(undefined));
    reader.readAsDataURL(blob);
  });
}

/** Picture of the same site from the cache of the browser. This never reaches the network. */
async function cachedPicture(address: string): Promise<string | undefined> {
  if (!URL.canParse(address) || new URL(address).origin !== location.origin) return undefined;

  try {
    const response = await fetch(address, { cache: "only-if-cached", mode: "same-origin" });

    return response.ok ? await readAsDataUrl(await response.blob()) : undefined;
  } catch {
    return undefined;
  }
}

function decodeSvgAddress(address: string): string | undefined {
  const match = /^data:image\/svg\+xml([^,]*),/i.exec(address);

  if (match === null) return undefined;
  const payload = address.slice(match[0].length);

  try {
    return match[1]?.toLowerCase().includes(";base64") === true
      ? new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.codePointAt(0) ?? 0))
      : decodeURIComponent(payload);
  } catch {
    return undefined;
  }
}

/** Markup of a drawing inside a data address, cleaned. */
export function svgFromAddress(
  address: string,
  omissions: Set<WebSnapshotOmission>,
  page?: PageDrawing,
): string | undefined {
  const markup = decodeSvgAddress(address);

  return markup === undefined ? undefined : cleanSvg(markup, omissions, page);
}

/** The same drawing as a data address without anything that runs, loads or takes too long. */
export function cleanSvgAddress(
  address: string,
  omissions: Set<WebSnapshotOmission>,
): string | undefined {
  const markup = svgFromAddress(address, omissions);

  return markup === undefined ? undefined : svgAddress(markup);
}

/** Background list of an element, with the address of the one picture that it can keep. */
export type Background = {
  /** Background list that refers to the picture, without any other address. */
  readonly css: string;
  readonly address?: string;
};

const pictureLayer = /^url\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)]*)\s*\)$/i;

/** Take the first picture out of a background list. A layer can hold one picture of its own. */
export function readBackground(css: string, omissions: Set<WebSnapshotOmission>): Background {
  if (!/url\(|image-set\(/i.test(css)) return { css };
  let address: string | undefined;

  const layers = splitCssLayers(css).map((layer) => {
    const nested = /^(?:-webkit-)?image-set\(\s*(url\("[^"]*"\))/i.exec(layer)?.[1] ?? layer;
    const raw = pictureLayer.exec(nested)?.[1];

    if (raw === undefined) return layer;

    if (address !== undefined) {
      omissions.add("further background pictures");

      return "none";
    }

    address = raw.replace(/^["']|["']$/g, "").replace(/\\(.)/g, "$1");

    return 'url("' + webSnapshotBackgroundUrl + '")';
  });

  const cleaned = cleanCss(layers.join(", "));

  for (const label of cleaned.omissions) omissions.add(label);

  return { css: cleaned.css, ...(address !== undefined && { address }) };
}

/** Load the picture of a background without the network. */
export async function loadBackground(
  address: string,
  shown: Size,
  omissions: Set<WebSnapshotOmission>,
  budget: DrawingBudget,
  page?: PageDrawing,
): Promise<HTMLImageElement | undefined> {
  const source = address.startsWith("data:") ? address : await cachedPicture(address);

  if (source === undefined) return undefined;

  if (isRasterDataUrl(source)) return loadPicture(source);
  const markup = svgFromAddress(source, omissions, page);

  if (markup === undefined || !affords(markup, shown, budget)) return undefined;
  const image = await loadPicture(svgAddress(markup));

  if (image !== undefined && image.naturalWidth === 0) {
    image.width = shown.width;
    image.height = shown.height;
  }

  return image;
}

const lengthOf = (value: string, whole: number): number | undefined => {
  const size = Number.parseFloat(value);

  if (!Number.isFinite(size)) return undefined;

  return value.endsWith("%") ? (size / 100) * whole : size;
};

/** The place of a background on one axis. A percentage counts from the room that is left over. */
function offsetOf(value: string | undefined, whole: number, tile: number): number {
  if (value === undefined) return 0;
  const calc = /^calc\(([\d.]+)% ([+-]) ([\d.]+)px\)$/.exec(value);

  if (calc !== null)
    return (Number(calc[1]) / 100) * (whole - tile) + (calc[2] === "-" ? -1 : 1) * Number(calc[3]);

  return lengthOf(value, value.endsWith("%") ? whole - tile : whole) ?? 0;
}

/** Tiles of a repeated background that are drawn one by one. */
const mostTiles = 2_000;

type Placement = { readonly size: string; readonly position: string; readonly repeat: string };

/** Pixels of a small tile. A drawing that repeats would be drawn again for every place. */
function tileOf(image: HTMLImageElement, tile: Size, scale: number): CanvasImageSource {
  const drawing =
    tile.width * scale > longestSide || tile.height * scale > longestSide
      ? undefined
      : newCanvas({ width: Math.ceil(tile.width * scale), height: Math.ceil(tile.height * scale) });

  if (drawing === undefined) return image;
  const { canvas, context } = drawing;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  return canvas;
}

/**
 * Draw a sprite, a pattern or a small background as one picture of the whole box, because the
 * picture of a layer always covers its layer.
 */
export function drawBackground(
  image: HTMLImageElement,
  { size, position, repeat }: Placement,
  box: Size,
): WebSnapshotImage | undefined {
  const natural = {
    width: image.naturalWidth || image.width,
    height: image.naturalHeight || image.height,
  };

  const scale = Math.min(2, longestSide / Math.max(box.width, box.height, 1));
  const drawing = newCanvas({ width: box.width * scale, height: box.height * scale });

  if (drawing === undefined || natural.width <= 0 || natural.height <= 0) return undefined;
  const { canvas, context } = drawing;
  const ratio = natural.width / natural.height;
  let tile = natural;

  if (size === "cover" || size === "contain") {
    const wide = box.width / box.height > ratio === (size === "cover");

    tile = wide
      ? { width: box.width, height: box.width / ratio }
      : { width: box.height * ratio, height: box.height };
  } else {
    const [first = "auto", second = "auto"] = size.split(" ");
    const width = lengthOf(first, box.width);
    const height = lengthOf(second, box.height);

    tile = {
      width: width ?? (height === undefined ? natural.width : height * ratio),
      height: height ?? (width === undefined ? natural.height : width / ratio),
    };
  }

  const [x, y] = position.split(/ (?![^(]*\))/);
  const left = offsetOf(x, box.width, tile.width);
  const top = offsetOf(y, box.height, tile.height);
  const [across = "repeat", down = across] = repeat.split(" ");
  const repeatsX = across === "repeat" || across === "repeat-x" || across === "round";
  const repeatsY = across === "repeat-y" || (across !== "repeat-x" && down === "repeat");

  if (tile.width < 1 || tile.height < 1) return undefined;
  const source = repeatsX || repeatsY ? tileOf(image, tile, scale) : image;
  const startX = repeatsX ? (left % tile.width) - tile.width : left;
  const startY = repeatsY ? (top % tile.height) - tile.height : top;
  context.scale(canvas.width / box.width, canvas.height / box.height);
  const columns = repeatsX ? (box.width - startX) / tile.width : 1;
  const rows = repeatsY ? (box.height - startY) / tile.height : 1;

  if (columns * rows > mostTiles) {
    // Drawing each of so many tiny tiles takes long, and a pattern looks the same.
    const pattern = source === image ? null : context.createPattern(source, "repeat");

    if (pattern === null) return undefined;

    pattern.setTransform(
      new DOMMatrix()
        .translate(left, top)
        .scale(
          tile.width / Math.ceil(tile.width * scale),
          tile.height / Math.ceil(tile.height * scale),
        ),
    );
    context.fillStyle = pattern;

    context.fillRect(
      repeatsX ? 0 : left,
      repeatsY ? 0 : top,
      repeatsX ? box.width : tile.width,
      repeatsY ? box.height : tile.height,
    );

    return encode(canvas);
  }

  for (let row = startY; row < box.height; row += tile.height) {
    for (let column = startX; column < box.width; column += tile.width) {
      context.drawImage(source, column, row, tile.width, tile.height);

      if (!repeatsX) break;
    }

    if (!repeatsY) break;
  }

  return encode(canvas);
}
