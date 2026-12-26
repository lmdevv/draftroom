import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { readHeicFixture, type heicFixtureNames } from "./heic-fixture.ts";
import {
  decodeHeicBytes,
  decodeHeicToRgba,
  isHeicDataUrl,
  isHeicFile,
  isHeicFileName,
  isHeicMime,
  maxHeicBytes,
  parseHeicDataUrl,
} from "./heic.ts";
import { detectHeicBrand } from "./heif-brand.ts";
import { quadrantColors, quadrantTileDecoder } from "./tile-decoder-fixture.ts";

/** Decode a real container with the substitute decoder and read the color of each quadrant. */
async function decodeQuadrants(name: (typeof heicFixtureNames)[number]) {
  const { width, height, rgba } = await Effect.runPromise(
    decodeHeicToRgba(await readHeicFixture(name), { decodeTiles: quadrantTileDecoder }),
  );

  const at = (x: number, y: number) => {
    const start = (y * width + x) * 4;

    return [...rgba.subarray(start, start + 4)];
  };

  return {
    width,
    height,
    corners: [at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)],
  };
}

async function failureCode(bytes: Uint8Array, maxBytes = maxHeicBytes) {
  const failure = await Effect.runPromise(Effect.flip(decodeHeicBytes(bytes, { maxBytes })));

  return failure.code;
}

describe("heic", () => {
  it("detects HEIC and HEIF containers, MIME types, filenames, and data URLs", async () => {
    const normal = await readHeicFixture("quad-normal.heic");
    const rotated = await readHeicFixture("quad-rot90-exif.heic");
    const mirrored = await readHeicFixture("quad-mirror.heif");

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

  it("places the fixtures upright, applying the container's transform once", async () => {
    const { red, green, blue, yellow } = quadrantColors;

    expect(await decodeQuadrants("quad-normal.heic")).toEqual({
      width: 64,
      height: 48,
      corners: [red, green, blue, yellow],
    });

    // The Exif orientation repeats the container's turn. Applying both would give 64 by 48.
    expect(await decodeQuadrants("quad-rot90-exif.heic")).toEqual({
      width: 48,
      height: 64,
      corners: [green, yellow, red, blue],
    });

    expect(await decodeQuadrants("quad-mirror.heif")).toEqual({
      width: 64,
      height: 48,
      corners: [green, red, yellow, blue],
    });
  });

  it("stores the decoded image as a PNG fill", async () => {
    const fill = await Effect.runPromise(
      decodeHeicBytes(await readHeicFixture("quad-rot90-exif.heic"), {
        decodeTiles: quadrantTileDecoder,
      }),
    );

    expect(fill).toMatchObject({ kind: "image", width: 48, height: 64, fit: "cover" });
    expect(fill.src).toMatch(/^data:image\/png;base64,/);
  });

  it("names the browser, not the file, when no system decoder exists", async () => {
    const failure = await Effect.runPromise(
      Effect.flip(decodeHeicBytes(await readHeicFixture("quad-normal.heic"))),
    );

    expect(failure.code).toBe("SystemDecoderMissing");
    expect(failure.reason).toContain("This browser can't open HEIC photos.");
  });

  it("stops a decoder that never answers", async () => {
    let stopped = false;

    const failure = await Effect.runPromise(
      Effect.flip(
        decodeHeicBytes(await readHeicFixture("quad-normal.heic"), {
          timeoutMs: 5,
          decodeTiles: () =>
            Effect.never.pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  stopped = true;
                }),
              ),
            ),
        }),
      ),
    );

    expect(failure.code).toBe("Timeout");
    expect(stopped).toBe(true);
  });

  it("rejects empty, oversized, and damaged HEIC inputs cleanly", async () => {
    expect(await failureCode(new Uint8Array(0))).toBe("DamagedFile");
    expect(await failureCode(Uint8Array.from({ length: 13 }, (_, index) => index))).toBe(
      "DamagedFile",
    );
    expect(await failureCode(await readHeicFixture("quad-normal.heic"), 100)).toBe("FileTooLarge");
    expect(maxHeicBytes).toBe(25 * 1024 * 1024);
  });
});
