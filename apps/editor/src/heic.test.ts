import createLibheif from "libheif-js/libheif-wasm/libheif-bundle.mjs";
import { Effect, Result } from "effect";
import { describe, expect, it } from "vitest";
import { readHeicFixture } from "./heic-fixture.ts";
import {
  decodeHeicBytes,
  detectHeicBrand,
  isHeicDataUrl,
  isHeicFile,
  isHeicFileName,
  isHeicMime,
  maxHeicBytes,
  parseHeicDataUrl,
} from "./heic.ts";

const loadFixture = readHeicFixture;

async function decodeWithLibheif(bytes: Uint8Array) {
  const libheif = createLibheif();
  const decoder = new libheif.HeifDecoder();
  const images = decoder.decode(bytes);
  expect(images.length).toBeGreaterThan(0);
  const primary = images[0];

  if (primary === undefined) throw new Error("Missing primary image");

  try {
    const width = primary.get_width();
    const height = primary.get_height();
    const rgba = new Uint8ClampedArray(width * height * 4);

    const ok = await new Promise<boolean>((done) => {
      primary.display({ data: rgba, width, height }, (out) => done(out !== null));
    });

    expect(ok).toBe(true);

    return { width, height, rgba };
  } finally {
    for (const entry of images) entry.free();
  }
}

function sampleRgb(
  image: { readonly width: number; readonly rgba: Uint8ClampedArray },
  x: number,
  y: number,
): readonly [number, number, number] {
  const idx = (y * image.width + x) * 4;

  return [image.rgba[idx] ?? 0, image.rgba[idx + 1] ?? 0, image.rgba[idx + 2] ?? 0];
}

describe("heic", () => {
  it("detects HEIC and HEIF containers, MIME types, filenames, and data URLs", async () => {
    const normal = await loadFixture("quad-normal.heic");
    const rotated = await loadFixture("quad-rot90-exif.heic");
    const mirrored = await loadFixture("quad-mirror.heif");

    expect(detectHeicBrand(normal)).toBe("image/heic");
    expect(detectHeicBrand(rotated)).toBe("image/heic");
    expect(detectHeicBrand(mirrored)).toBe("image/heic");

    expect(detectHeicBrand(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      undefined,
    );

    expect(isHeicMime("image/heic")).toBe(true);
    expect(isHeicMime("image/heif; charset=binary")).toBe(true);
    expect(isHeicMime("image/png")).toBe(false);

    expect(isHeicFileName("photo.HEIC")).toBe(true);
    expect(isHeicFileName("photo.heif")).toBe(true);
    expect(isHeicFileName("photo.jpg")).toBe(false);

    expect(isHeicFile({ name: "shot.heic", type: "" })).toBe(true);
    expect(isHeicFile({ name: "blob", type: "image/heif" })).toBe(true);
    expect(isHeicFile({ name: "shot.png", type: "image/png" })).toBe(false);

    const dataUrl = "data:image/heic;base64," + Buffer.from(normal).toString("base64");
    expect(isHeicDataUrl(dataUrl)).toBe(true);
    expect(parseHeicDataUrl(dataUrl)?.byteLength).toBe(normal.byteLength);
    expect(isHeicDataUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(false);
  });

  it("decodes real HEIC/HEIF fixtures with orientation applied once only", async () => {
    // Source 64x48: TL=Red, TR=Green, BL=Blue, BR=Yellow
    const normal = await decodeWithLibheif(await loadFixture("quad-normal.heic"));
    expect(normal.width).toBe(64);
    expect(normal.height).toBe(48);
    expect(sampleRgb(normal, 12, 12)[0]).toBeGreaterThan(170); // Red TL
    expect(sampleRgb(normal, 52, 12)[1]).toBeGreaterThan(150); // Green TR
    expect(sampleRgb(normal, 12, 36)[2]).toBeGreaterThan(170); // Blue BL
    expect(sampleRgb(normal, 52, 36)[0]).toBeGreaterThan(180); // Yellow BR

    // irot=1 (90 CCW) + duplicate EXIF Orientation=8 must rotate ONCE to 48x64:
    // TL=Green, TR=Yellow, BL=Red, BR=Blue
    const rotated = await decodeWithLibheif(await loadFixture("quad-rot90-exif.heic"));
    expect(rotated.width).toBe(48);
    expect(rotated.height).toBe(64);
    const tl = sampleRgb(rotated, 12, 12);
    const tr = sampleRgb(rotated, 36, 12);
    const bl = sampleRgb(rotated, 12, 52);
    const br = sampleRgb(rotated, 36, 52);

    expect(tl[1]).toBeGreaterThan(150);
    expect(tl[0]).toBeLessThan(80);
    expect(tr[0]).toBeGreaterThan(180);
    expect(tr[1]).toBeGreaterThan(160);
    expect(bl[0]).toBeGreaterThan(170);
    expect(bl[2]).toBeLessThan(80);
    expect(br[2]).toBeGreaterThan(170);
    expect(br[0]).toBeLessThan(80);

    // imir=1 horizontal mirror on 64x48: TL=Green, TR=Red, BL=Yellow, BR=Blue
    const mirrored = await decodeWithLibheif(await loadFixture("quad-mirror.heif"));
    expect(mirrored.width).toBe(64);
    expect(mirrored.height).toBe(48);
    expect(sampleRgb(mirrored, 12, 12)[1]).toBeGreaterThan(150); // Green TL
    expect(sampleRgb(mirrored, 52, 12)[0]).toBeGreaterThan(170); // Red TR
  });

  it("rejects empty, oversized, and damaged HEIC inputs cleanly", async () => {
    const empty = await Effect.runPromise(Effect.result(decodeHeicBytes(new Uint8Array(0))));
    expect(Result.isFailure(empty)).toBe(true);

    if (Result.isFailure(empty)) expect(empty.failure.code).toBe("DamagedFile");

    const damaged = await Effect.runPromise(
      Effect.result(decodeHeicBytes(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))),
    );

    expect(Result.isFailure(damaged)).toBe(true);

    if (Result.isFailure(damaged)) expect(damaged.failure.code).toBe("DamagedFile");

    const normal = await loadFixture("quad-normal.heic");

    const tooBig = await Effect.runPromise(
      Effect.result(decodeHeicBytes(normal, { maxBytes: 100 })),
    );

    expect(Result.isFailure(tooBig)).toBe(true);

    if (Result.isFailure(tooBig)) expect(tooBig.failure.code).toBe("FileTooLarge");

    expect(maxHeicBytes).toBe(25 * 1024 * 1024);
  });
});
