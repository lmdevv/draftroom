import type { PageId, Point } from "@draftroom/core";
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

    const firstSize = batch.items[0]?.size ?? fallback;
    let left = batch.align === "center" ? batch.at.x - firstSize.width / 2 : batch.at.x;

    for (const item of batch.items) {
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

function measureJpeg(bytes: Uint8Array): PlaceholderSize | undefined {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;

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

      return validSize(readUint16BE(bytes, offset + 5), readUint16BE(bytes, offset + 3));
    }

    offset += length;
  }

  return undefined;
}

/** Read intrinsic pixel dimensions from common raster headers before full browser decode finishes. */
export function measureImageHeader(bytes: Uint8Array): PlaceholderSize | undefined {
  return measurePng(bytes) ?? measureGif(bytes) ?? measureWebp(bytes) ?? measureJpeg(bytes);
}
