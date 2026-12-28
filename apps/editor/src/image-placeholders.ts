import type { Box, Layer, PageId, Point } from "@draftroom/core";
import { nextArtboardX } from "./artboard.ts";
import { enclosingBox } from "./hierarchy.ts";
import type { Ratio } from "./openrouter-protocol.ts";

export type PlaceholderSize = {
  readonly width: number;
  readonly height: number;
};

export type CanvasPlaceholder = {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly source: "upload" | "artwork";
  readonly measured: boolean;
};

type ImagePlaceholderItem = {
  readonly id: string;
  readonly label: string;
  readonly size: PlaceholderSize | undefined;
  /** The file cannot be read. The next one takes its place, as the pictures do when they land. */
  readonly failed?: boolean;
};

export type ImagePlaceholderBatch = {
  readonly id: string;
  readonly file: symbol;
  readonly pageId: PageId;
  readonly at: Point;
  readonly gap: number;
  readonly align: "center" | "top-left";
  readonly source: "upload" | "artwork";
  readonly items: readonly ImagePlaceholderItem[];
};

export const defaultUploadPlaceholderSize: PlaceholderSize = {
  width: 240,
  height: 160,
};

const defaultArtworkPlaceholderSize: PlaceholderSize = {
  width: 320,
  height: 320,
};

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** Return a sensible placeholder box matching a generated artwork aspect ratio. */
export function artworkPlaceholderSize(ratio: Ratio | undefined): PlaceholderSize {
  switch (ratio) {
    case "3:2":
      return { width: 360, height: 240 };
    case "4:3":
      return { width: 320, height: 240 };
    case "16:9":
      return { width: 384, height: 216 };
    case "2:3":
      return { width: 240, height: 360 };
    case "3:4":
      return { width: 240, height: 320 };
    case "9:16":
      return { width: 216, height: 384 };
    case "1:1":
    case undefined:
      return defaultArtworkPlaceholderSize;
  }

  return ratio satisfies never;
}

/** Resolve active placeholders for the current file and page using final placement geometry. */
export function resolvePlaceholders(
  batches: readonly ImagePlaceholderBatch[],
  file: symbol,
  pageId: PageId,
): readonly CanvasPlaceholder[] {
  const result: CanvasPlaceholder[] = [];

  for (const batch of batches) {
    if (batch.file !== file || batch.pageId !== pageId || batch.items.length === 0) continue;

    const fallback =
      batch.source === "artwork" ? defaultArtworkPlaceholderSize : defaultUploadPlaceholderSize;

    const items = batch.items.filter((item) => item.failed !== true);
    const firstSize = items[0]?.size ?? fallback;
    let left = batch.align === "center" ? batch.at.x - firstSize.width / 2 : batch.at.x;

    for (const item of items) {
      const size = item.size ?? fallback;
      const y = batch.align === "center" ? batch.at.y - size.height / 2 : batch.at.y;

      result.push({
        id: item.id,
        x: left,
        y,
        width: size.width,
        height: size.height,
        label: item.label,
        source: batch.source,
        measured: item.size !== undefined,
      });

      left += size.width + batch.gap;
    }
  }

  return result;
}

/** Free space between new artwork and what is already on the page. */
const artworkGutter = 40;

function rowBox(at: Point, gap: number, sizes: readonly PlaceholderSize[]): Box {
  return {
    ...at,
    width: sizes.reduce((sum, size) => sum + size.width + gap, -gap),
    height: Math.max(0, ...sizes.map((size) => size.height)),
  };
}

const batchBox = (batch: ImagePlaceholderBatch) =>
  rowBox(
    batch.at,
    batch.gap,
    batch.items.map((item) => item.size ?? defaultArtworkPlaceholderSize),
  );

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const rootsOf = (layers: readonly Layer[]) => layers.filter((layer) => layer.parent === null);

/** The place at the end of the row, after every layer and every running request. */
export function nextArtworkSpot(
  layers: readonly Layer[],
  running: readonly ImagePlaceholderBatch[],
): Point {
  const ends = running.map(batchBox).map((box) => Math.ceil(box.x + box.width + artworkGutter));

  return { x: Math.max(nextArtboardX(layers), ...ends), y: 0 };
}

/**
 * Move the places of running requests out of the way of layers that came meanwhile. Each keeps
 * its place while that is free, so requests can finish in any order.
 */
export function arrangeArtwork(
  running: readonly ImagePlaceholderBatch[],
  layers: readonly Layer[],
): readonly ImagePlaceholderBatch[] {
  if (running.length === 0) return running;
  const taken = rootsOf(layers).map((layer) => enclosingBox([layer]));
  const arranged = [...running];

  for (const [index, batch] of running.entries()) {
    if (taken.some((box) => overlap(box, batchBox(batch))))
      arranged[index] = { ...batch, at: nextArtworkSpot(layers, arranged) };
  }

  return arranged;
}

/**
 * Where finished artwork goes: onto its placeholder, or to the end of the row when the pictures
 * came out larger and something else is there.
 */
export function landingSpot(
  id: string,
  sizes: readonly PlaceholderSize[],
  running: readonly ImagePlaceholderBatch[],
  layers: readonly Layer[],
): Point {
  const batch = arrangeArtwork(running, layers).find((item) => item.id === id);
  const others = running.filter((item) => item.id !== id);

  if (batch === undefined) return nextArtworkSpot(layers, others);
  const landing = rowBox(batch.at, batch.gap, sizes);

  return rootsOf(layers).some((layer) => overlap(enclosingBox([layer]), landing))
    ? nextArtworkSpot(layers, others)
    : batch.at;
}

/** Update the measured size of one item in an in-flight placeholder batch. */
export function updatePlaceholderSize(
  batches: readonly ImagePlaceholderBatch[],
  batchId: string,
  index: number,
  size: PlaceholderSize,
): readonly ImagePlaceholderBatch[] {
  if (!isPositiveFinite(size.width) || !isPositiveFinite(size.height)) return batches;
  const target = batches.find((batch) => batch.id === batchId);
  const existing = target?.items[index];

  if (
    existing === undefined ||
    (existing.size !== undefined &&
      existing.size.width === size.width &&
      existing.size.height === size.height)
  ) {
    return batches;
  }

  return batches.map((batch) =>
    batch.id !== batchId
      ? batch
      : {
          ...batch,
          items: batch.items.map((item, i) => (i === index ? { ...item, size } : item)),
        },
  );
}

/** Take the place of a file that cannot be read out of its row. */
export function failPlaceholder(
  batches: readonly ImagePlaceholderBatch[],
  batchId: string,
  index: number,
): readonly ImagePlaceholderBatch[] {
  return batches.map((batch) =>
    batch.id !== batchId
      ? batch
      : {
          ...batch,
          items: batch.items.map((item, i) => (i === index ? { ...item, failed: true } : item)),
        },
  );
}

/** Remove one completed or failed placeholder batch. */
export function removePlaceholderBatch(
  batches: readonly ImagePlaceholderBatch[],
  batchId: string,
): readonly ImagePlaceholderBatch[] {
  const next = batches.filter((batch) => batch.id !== batchId);

  return next.length === batches.length ? batches : next;
}

/** Drop placeholders that belonged to a previous file or page. */
export function prunePlaceholderBatches(
  batches: readonly ImagePlaceholderBatch[],
  file: symbol,
  pageId: PageId,
): readonly ImagePlaceholderBatch[] {
  const next = batches.filter((batch) => batch.file === file && batch.pageId === pageId);

  return next.length === batches.length ? batches : next;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function asciiAt(bytes: Uint8Array, offset: number, expected: string): boolean {
  if (offset + expected.length > bytes.length) return false;

  for (let i = 0; i < expected.length; i += 1) {
    if (bytes[offset + i] !== expected.charCodeAt(i)) return false;
  }

  return true;
}

function validSize(width: number, height: number): PlaceholderSize | undefined {
  return isPositiveFinite(width) && isPositiveFinite(height) && width <= 65536 && height <= 65536
    ? { width, height }
    : undefined;
}

function measurePng(bytes: Uint8Array): PlaceholderSize | undefined {
  if (bytes.length < 24) return undefined;

  if (
    bytes[0] !== 0x89 ||
    !asciiAt(bytes, 1, "PNG") ||
    bytes[4] !== 0x0d ||
    bytes[5] !== 0x0a ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0x0a ||
    !asciiAt(bytes, 12, "IHDR")
  ) {
    return undefined;
  }

  return validSize(readUint32BE(bytes, 16), readUint32BE(bytes, 20));
}

function measureGif(bytes: Uint8Array): PlaceholderSize | undefined {
  if (bytes.length < 10) return undefined;

  if (!asciiAt(bytes, 0, "GIF87a") && !asciiAt(bytes, 0, "GIF89a")) return undefined;

  return validSize(readUint16LE(bytes, 6), readUint16LE(bytes, 8));
}

function measureWebp(bytes: Uint8Array): PlaceholderSize | undefined {
  if (bytes.length < 30 || !asciiAt(bytes, 0, "RIFF") || !asciiAt(bytes, 8, "WEBP")) {
    return undefined;
  }

  if (asciiAt(bytes, 12, "VP8X")) {
    const width = 1 + ((bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16));
    const height = 1 + ((bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16));

    return validSize(width, height);
  }

  if (asciiAt(bytes, 12, "VP8L")) {
    if (bytes[20] !== 0x2f || bytes.length < 25) return undefined;
    const bits = readUint32LE(bytes, 21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;

    return validSize(width, height);
  }

  if (asciiAt(bytes, 12, "VP8 ")) {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return undefined;
    }

    return validSize(readUint16LE(bytes, 26) & 0x3fff, readUint16LE(bytes, 28) & 0x3fff);
  }

  return undefined;
}

function isJpegSof(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

const orientationTag = 0x0112;

/** Read from the Exif data of a photo whether it is shown lying on its side. */
function isExifSideways(exif: Uint8Array): boolean {
  if (!asciiAt(exif, 0, "Exif\0\0")) return false;
  const tiff = exif.subarray(6);
  const little = asciiAt(tiff, 0, "II");
  const u16 = little ? readUint16LE : readUint16BE;
  const u32 = little ? readUint32LE : readUint32BE;
  const directory = u32(tiff, 4);

  if (directory + 2 > tiff.length) return false;
  const entries = Math.min(u16(tiff, directory), Math.floor((tiff.length - directory - 2) / 12));

  for (let index = 0; index < entries; index += 1) {
    const entry = directory + 2 + index * 12;

    // Orientations 5 to 8 turn the picture by a quarter.
    if (u16(tiff, entry) === orientationTag) return u16(tiff, entry + 8) >= 5;
  }

  return false;
}

function measureJpeg(bytes: Uint8Array): PlaceholderSize | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;
  let sideways = false;

  while (offset + 1 < bytes.length) {
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;

    if (offset >= bytes.length) return undefined;
    const marker = bytes[offset] ?? 0;
    offset += 1;

    if (marker === 0xd9 || marker === 0xda) return undefined;

    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;

    if (offset + 2 > bytes.length) return undefined;
    const length = readUint16BE(bytes, offset);

    if (length < 2 || offset + length > bytes.length) return undefined;

    if (isJpegSof(marker)) {
      if (length < 7) return undefined;

      const width = readUint16BE(bytes, offset + 5);
      const height = readUint16BE(bytes, offset + 3);

      return sideways ? validSize(height, width) : validSize(width, height);
    }

    if (marker === 0xe1 && !sideways)
      sideways = isExifSideways(bytes.subarray(offset + 2, offset + length));

    offset += length;
  }

  return undefined;
}

/** Read intrinsic pixel dimensions from common raster headers before full browser decode finishes. */
export function measureImageHeader(bytes: Uint8Array): PlaceholderSize | undefined {
  return measurePng(bytes) ?? measureGif(bytes) ?? measureWebp(bytes) ?? measureJpeg(bytes);
}

/** Color profiles, previews and edits of a photo can push its size far into a JPEG file. */
const headerSizes = [64 * 1024, 512 * 1024, 4 * 1024 * 1024];

/** Read the size a picture is shown at from the start of its file. */
export async function measureImageFile(file: Blob): Promise<PlaceholderSize | undefined> {
  const measure = async (step: number): Promise<PlaceholderSize | undefined> => {
    const limit = headerSizes[step];

    if (limit === undefined) return undefined;
    const bytes = new Uint8Array(await file.slice(0, limit).arrayBuffer());
    const size = measureImageHeader(bytes);
    const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;

    return size === undefined && jpeg && file.size > limit ? await measure(step + 1) : size;
  };

  return await measure(0);
}
