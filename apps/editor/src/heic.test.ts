import { Effect, Result } from "effect";
import { describe, expect, it } from "vitest";
import { readHeicFixture } from "./heic-fixture.ts";
import {
  decodeHeicBytes,
  decodeHeicRgba,
  decodeHeicToRgba,
  detectHeicBrand,
  isHeicDataUrl,
  isHeicFile,
  isHeicFileName,
  isHeicMime,
  maxHeicBytes,
  parseHeicDataUrl,
} from "./heic.ts";
import type { RgbaImage } from "./heif-container.ts";

function makeQuadRgba(width: number, height: number): RgbaImage {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const halfW = Math.floor(width / 2);
  const halfH = Math.floor(height / 2);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const right = x >= halfW;
      const bottom = y >= halfH;

      if (!right && !bottom) {
        rgba[idx] = 240;
        rgba[idx + 1] = 20;
        rgba[idx + 2] = 20;
      } else if (right && !bottom) {
        rgba[idx] = 20;
        rgba[idx + 1] = 220;
        rgba[idx + 2] = 20;
      } else if (!right && bottom) {
        rgba[idx] = 20;
        rgba[idx + 1] = 20;
        rgba[idx + 2] = 240;
      } else {
        rgba[idx] = 240;
        rgba[idx + 1] = 230;
        rgba[idx + 2] = 20;
      }

      rgba[idx + 3] = 255;
    }
  }

  return { width, height, rgba };
}

function sampleRgb(
  image: { readonly width: number; readonly rgba: Uint8ClampedArray },
  x: number,
  y: number,
): readonly [number, number, number] {
  const idx = (y * image.width + x) * 4;

  return [image.rgba[idx] ?? 0, image.rgba[idx + 1] ?? 0, image.rgba[idx + 2] ?? 0];
}

function decodeQuadTile(tile: {
  readonly width: number;
  readonly height: number;
}): Promise<RgbaImage> {
  return Promise.resolve(makeQuadRgba(tile.width, tile.height));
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

  it("decodes the three fixtures through the injected tile decoder seam with orientation applied once", async () => {
    // 1. quad-normal.heic -> 64x48: TL=Red, TR=Green, BL=Blue, BR=Yellow
    const normal = await decodeHeicToRgba(await readHeicFixture("quad-normal.heic"), {
      decodeTile: decodeQuadTile,
    });

    expect(normal.width).toBe(64);
    expect(normal.height).toBe(48);
    expect(sampleRgb(normal, 12, 12)[0]).toBeGreaterThan(170);
    expect(sampleRgb(normal, 52, 12)[1]).toBeGreaterThan(150);
    expect(sampleRgb(normal, 12, 36)[2]).toBeGreaterThan(170);
    expect(sampleRgb(normal, 52, 36)[0]).toBeGreaterThan(180);

    // 2. quad-rot90-exif.heic: irot=1 (90 CCW) + Exif=8 -> rotated ONCE to 48x64:
    // TL=Green, TR=Yellow, BL=Red, BR=Blue
    const rotated = await decodeHeicToRgba(await readHeicFixture("quad-rot90-exif.heic"), {
      decodeTile: decodeQuadTile,
    });

    expect(rotated.width).toBe(48);
    expect(rotated.height).toBe(64);
    expect(sampleRgb(rotated, 12, 12)[1]).toBeGreaterThan(150);
    expect(sampleRgb(rotated, 36, 12)[0]).toBeGreaterThan(180);
    expect(sampleRgb(rotated, 36, 12)[1]).toBeGreaterThan(160);
    expect(sampleRgb(rotated, 12, 52)[0]).toBeGreaterThan(170);
    expect(sampleRgb(rotated, 36, 52)[2]).toBeGreaterThan(170);

    // 3. quad-mirror.heif: imir=1 horizontal mirror -> 64x48: TL=Green, TR=Red, BL=Yellow, BR=Blue
    const mirrored = await decodeHeicToRgba(await readHeicFixture("quad-mirror.heif"), {
      decodeTile: decodeQuadTile,
    });

    expect(mirrored.width).toBe(64);
    expect(mirrored.height).toBe(48);
    expect(sampleRgb(mirrored, 12, 12)[1]).toBeGreaterThan(150);
    expect(sampleRgb(mirrored, 52, 12)[0]).toBeGreaterThan(170);

    // Also verifies PNG ImageFill encoding through decodeHeicBytes.
    const fill = await Effect.runPromise(
      decodeHeicBytes(await readHeicFixture("quad-rot90-exif.heic"), {
        decodeTile: decodeQuadTile,
      }),
    );

    expect(fill.width).toBe(48);
    expect(fill.height).toBe(64);
    expect(fill.src.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("separates UnsupportedBrowser from DamagedFile and enforces size limits", async () => {
    const empty = await Effect.runPromise(Effect.result(decodeHeicBytes(new Uint8Array(0))));
    expect(Result.isFailure(empty)).toBe(true);

    if (Result.isFailure(empty)) expect(empty.failure.code).toBe("DamagedFile");

    const damaged = await Effect.runPromise(
      Effect.result(decodeHeicBytes(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))),
    );

    expect(Result.isFailure(damaged)).toBe(true);

    if (Result.isFailure(damaged)) expect(damaged.failure.code).toBe("DamagedFile");

    const normal = await readHeicFixture("quad-normal.heic");

    const tooBig = await Effect.runPromise(
      Effect.result(decodeHeicBytes(normal, { maxBytes: 100 })),
    );

    expect(Result.isFailure(tooBig)).toBe(true);

    if (Result.isFailure(tooBig)) expect(tooBig.failure.code).toBe("FileTooLarge");

    // In Node (no createImageBitmap, no VideoDecoder), a valid HEIC reports UnsupportedBrowser
    // with a plain-English message distinct from DamagedFile.
    const unsupported = await Effect.runPromise(Effect.result(decodeHeicRgba(normal)));
    expect(Result.isFailure(unsupported)).toBe(true);

    if (Result.isFailure(unsupported)) {
      expect(unsupported.failure.code).toBe("UnsupportedBrowser");
      expect(unsupported.failure.reason).toContain("This browser can't open HEIC photos");
    }

    expect(maxHeicBytes).toBe(25 * 1024 * 1024);
  });

  it("closes every VideoFrame and VideoDecoder on success, failure, and timeout", async () => {
    const fixture = await readHeicFixture("quad-rot90-exif.heic");

    type Mode = "ok" | "error" | "hang";

    let mode: Mode = "ok";
    let framesCreated = 0;
    let framesClosed = 0;
    let decodersCreated = 0;
    let decodersClosed = 0;
    const seenConfigs: VideoDecoderConfig[] = [];
    const seenChunkTypes: string[] = [];

    class FakeChunk {
      readonly type: EncodedVideoChunkType;
      readonly timestamp: number;
      readonly byteLength: number;

      constructor(init: EncodedVideoChunkInit) {
        this.type = init.type;
        this.timestamp = init.timestamp;
        this.byteLength = ArrayBuffer.isView(init.data)
          ? init.data.byteLength
          : init.data.byteLength;
      }
    }

    class FakeDecoder {
      state: CodecState = "unconfigured";
      private readonly onOutput: VideoFrameOutputCallback;
      private readonly onError: WebCodecsErrorCallback;
      private configuredWidth = 64;
      private configuredHeight = 48;

      static isConfigSupported(config: VideoDecoderConfig): Promise<VideoDecoderSupport> {
        seenConfigs.push(config);

        return Promise.resolve({
          supported: config.codec.startsWith("hvc1.") && config.description !== undefined,
          config,
        });
      }

      constructor(init: VideoDecoderInit) {
        this.onOutput = init.output;
        this.onError = init.error;
        decodersCreated += 1;
      }

      configure(config: VideoDecoderConfig): void {
        this.state = "configured";
        this.configuredWidth = config.codedWidth ?? 64;
        this.configuredHeight = config.codedHeight ?? 48;
      }

      decode(chunk: FakeChunk): void {
        seenChunkTypes.push(chunk.type);

        if (mode === "error") {
          this.onError(new DOMException("corrupt bitstream", "EncodingError"));

          return;
        }

        if (mode === "hang") return;

        framesCreated += 1;
        const quad = makeQuadRgba(this.configuredWidth, this.configuredHeight);

        const fakeFrame: VideoFrame = {
          codedHeight: quad.height,
          codedRect: null,
          codedWidth: quad.width,
          colorSpace: {
            fullRange: true,
            matrix: null,
            primaries: null,
            transfer: null,
            toJSON: () => ({}),
          },
          displayHeight: quad.height,
          displayWidth: quad.width,
          duration: null,
          format: "RGBA",
          timestamp: chunk.timestamp,
          visibleRect: null,
          allocationSize: () => quad.rgba.byteLength,
          clone: () => fakeFrame,
          copyTo: (dest) => {
            if (ArrayBuffer.isView(dest)) {
              new Uint8Array(dest.buffer, dest.byteOffset, dest.byteLength).set(quad.rgba);
            } else {
              new Uint8Array(dest).set(quad.rgba);
            }

            return Promise.resolve([]);
          },
          close: () => {
            framesClosed += 1;
          },
        };

        this.onOutput(fakeFrame);
      }

      flush(): Promise<void> {
        if (mode === "hang") return new Promise<void>(() => {});

        return Promise.resolve();
      }

      close(): void {
        if (this.state !== "closed") {
          this.state = "closed";
          decodersClosed += 1;
        }
      }
    }

    const prevDecoder = Object.getOwnPropertyDescriptor(globalThis, "VideoDecoder");
    const prevChunk = Object.getOwnPropertyDescriptor(globalThis, "EncodedVideoChunk");

    Object.defineProperty(globalThis, "VideoDecoder", {
      value: FakeDecoder,
      configurable: true,
      writable: true,
    });

    Object.defineProperty(globalThis, "EncodedVideoChunk", {
      value: FakeChunk,
      configurable: true,
      writable: true,
    });

    try {
      // 1. Success path: passes ISO 14496-15 codec + hvcC description, key chunk, applies irot=1, closes frame & decoder.
      mode = "ok";
      const ok = await decodeHeicToRgba(fixture);
      expect(ok.width).toBe(48);
      expect(ok.height).toBe(64);
      expect(sampleRgb(ok, 12, 12)[1]).toBeGreaterThan(150);
      expect(seenConfigs[0]?.codec).toBe("hvc1.1.6.L30.90");
      expect(seenConfigs[0]?.description).toBeDefined();
      expect(seenChunkTypes).toEqual(["key"]);
      expect(framesClosed).toBe(framesCreated);
      expect(decodersClosed).toBe(decodersCreated);

      // 2. Decoder error path: returns DamagedFile and closes decoder.
      mode = "error";
      const errored = await Effect.runPromise(Effect.result(decodeHeicRgba(fixture)));
      expect(Result.isFailure(errored)).toBe(true);

      if (Result.isFailure(errored)) expect(errored.failure.code).toBe("DamagedFile");
      expect(framesClosed).toBe(framesCreated);
      expect(decodersClosed).toBe(decodersCreated);

      // 3. Timeout path: returns Timeout and closes decoder immediately.
      mode = "hang";

      const timedOut = await Effect.runPromise(
        Effect.result(decodeHeicRgba(fixture, { timeoutMs: 30 })),
      );

      expect(Result.isFailure(timedOut)).toBe(true);

      if (Result.isFailure(timedOut)) expect(timedOut.failure.code).toBe("Timeout");
      expect(framesClosed).toBe(framesCreated);
      expect(decodersClosed).toBe(decodersCreated);
    } finally {
      if (prevDecoder !== undefined) {
        Object.defineProperty(globalThis, "VideoDecoder", prevDecoder);
      } else {
        Reflect.deleteProperty(globalThis, "VideoDecoder");
      }

      if (prevChunk !== undefined) {
        Object.defineProperty(globalThis, "EncodedVideoChunk", prevChunk);
      } else {
        Reflect.deleteProperty(globalThis, "EncodedVideoChunk");
      }
    }
  });
});
