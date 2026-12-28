import { describe, expect, test } from "vitest";
import { PageId } from "@draftroom/core";
import {
  artworkPlaceholderSize,
  defaultUploadPlaceholderSize,
  measureImageHeader,
  prunePlaceholderBatches,
  removePlaceholderBatch,
  resolvePlaceholders,
  updatePlaceholderSize,
  type ImagePlaceholderBatch,
} from "./image-placeholders.ts";

const fileA = Symbol("file-a");

const fileB = Symbol("file-b");

const pageA = PageId.make("page-a");

const pageB = PageId.make("page-b");

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);

  return bytes;
}

function gifHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(10);
  bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);

  return bytes;
}

function jpegHeader(width: number, height: number): Uint8Array {
  // SOI, APP0 (length 4), SOF0 (length 11), EOI
  return Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00,
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01,
    0x01,
    0x11,
    0x00,
    0xff,
    0xd9,
  ]);
}

function webpVp8xHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58], 8);
  const w = width - 1;
  const h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;

  return bytes;
}

function webpVp8lHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c], 8);
  bytes[20] = 0x2f;
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  new DataView(bytes.buffer).setUint32(21, packed, true);

  return bytes;
}

describe("image placeholders", () => {
  test("parses PNG, GIF, JPEG and WebP headers and ignores corrupt bytes", () => {
    expect(measureImageHeader(pngHeader(320, 180))).toEqual({ width: 320, height: 180 });
    expect(measureImageHeader(gifHeader(64, 48))).toEqual({ width: 64, height: 48 });
    expect(measureImageHeader(jpegHeader(400, 250))).toEqual({ width: 400, height: 250 });
    expect(measureImageHeader(webpVp8xHeader(512, 256))).toEqual({ width: 512, height: 256 });
    expect(measureImageHeader(webpVp8lHeader(240, 144))).toEqual({ width: 240, height: 144 });
    expect(measureImageHeader(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeUndefined();
    expect(measureImageHeader(pngHeader(0, 100))).toBeUndefined();
    expect(measureImageHeader(new Uint8Array([0, 1, 2, 3, 4, 5]))).toBeUndefined();
  });

  test("centers dropped uploads, updates sizes as measured, and filters by file and page", () => {
    const batch: ImagePlaceholderBatch = {
      id: "batch-1",
      file: fileA,
      pageId: pageA,
      at: { x: 300, y: 200 },
      gap: 24,
      align: "center",
      source: "upload",
      items: [
        { id: "batch-1:0", label: "Kite", size: undefined },
        { id: "batch-1:1", label: "Wind", size: undefined },
      ],
    };

    const initial = resolvePlaceholders([batch], fileA, pageA);
    expect(initial).toHaveLength(2);
    expect(initial[0]).toMatchObject({
      x: 300 - defaultUploadPlaceholderSize.width / 2,
      y: 200 - defaultUploadPlaceholderSize.height / 2,
      width: defaultUploadPlaceholderSize.width,
      height: defaultUploadPlaceholderSize.height,
      measured: false,
    });
    expect(initial[1]?.x).toBe(
      300 - defaultUploadPlaceholderSize.width / 2 + defaultUploadPlaceholderSize.width + 24,
    );

    const updated = updatePlaceholderSize([batch], "batch-1", 0, { width: 120, height: 80 });
    const afterMeasure = resolvePlaceholders(updated, fileA, pageA);
    expect(afterMeasure[0]).toMatchObject({
      x: 240,
      y: 160,
      width: 120,
      height: 80,
      measured: true,
    });
    expect(afterMeasure[1]?.x).toBe(240 + 120 + 24);

    expect(resolvePlaceholders(updated, fileB, pageA)).toEqual([]);
    expect(resolvePlaceholders(updated, fileA, pageB)).toEqual([]);
    expect(prunePlaceholderBatches(updated, fileA, pageB)).toEqual([]);
    expect(removePlaceholderBatch(updated, "batch-1")).toEqual([]);
  });

  test("maps artwork ratios and top-left alignment", () => {
    expect(artworkPlaceholderSize("16:9")).toEqual({ width: 384, height: 216 });
    expect(artworkPlaceholderSize(undefined)).toEqual({ width: 320, height: 320 });

    const batch: ImagePlaceholderBatch = {
      id: "art-1",
      file: fileA,
      pageId: pageA,
      at: { x: 400, y: 0 },
      gap: 32,
      align: "top-left",
      source: "artwork",
      items: [
        { id: "art-1:0", label: "Sunset", size: artworkPlaceholderSize("3:2") },
        { id: "art-1:1", label: "Sunset", size: artworkPlaceholderSize("3:2") },
      ],
    };

    const resolved = resolvePlaceholders([batch], fileA, pageA);
    expect(resolved[0]).toMatchObject({ x: 400, y: 0, width: 360, height: 240, source: "artwork" });
    expect(resolved[1]).toMatchObject({ x: 792, y: 0, width: 360, height: 240, source: "artwork" });
  });
});
