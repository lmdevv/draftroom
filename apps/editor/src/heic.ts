import { Effect, Result, Schema } from "effect";
import { decode } from "effect/encoding/Base64";
import { ImageFill } from "@draftroom/core";
import {
  composeHeifTiles,
  maxHeicDimension,
  maxHeicPixels,
  parseHeifContainer,
  type HeifParseErrorCode,
  type HeifTile,
  type ParsedHeifImage,
  type RgbaImage,
} from "./heif-container.ts";
import { encodePngDataUrl } from "./shader-render.ts";

/** Maximum HEIC/HEIF file payload accepted for decoding (25 MiB). */
export const maxHeicBytes = 25 * 1024 * 1024;

/** Default maximum decode wall-clock budget for HEIC decoding. */
const defaultHeicTimeoutMs = 15_000;

const heicBrands = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
]);

const heifNativeBrands = new Set([...heicBrands, "avif", "avis"]);

const heicMimeTypes = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

/** Typed failure modes for HEIC and HEIF image decoding. */
export class HeicFailure extends Schema.TaggedError<
  HeicFailure,
  { readonly brand: unique symbol }
>()("HeicFailure", {
  code: Schema.Literals([
    "FileTooLarge",
    "ImageTooLarge",
    "Timeout",
    "DamagedFile",
    "UnsupportedBrowser",
  ]),
  reason: Schema.String,
}) {}

/** Decoded HEIC/HEIF RGBA pixel buffer with final post-transform dimensions. */
export type DecodedHeicRgba = RgbaImage;

/** Injectable tile decoder callback for testing composition and transforms without HEVC hardware. */
export type HeicTileDecoder = (tile: HeifTile, index: number) => Promise<RgbaImage>;

/** Injectable options for HEIC decoding limits and testing hooks. */
export type HeicDecodeOptions = {
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly decodeTile?: HeicTileDecoder;
};

function failure(code: HeicFailure["code"]): HeicFailure {
  switch (code) {
    case "FileTooLarge":
      return new HeicFailure({ code, reason: "HEIC image is too large (maximum 25 MB)." });
    case "ImageTooLarge":
      return new HeicFailure({
        code,
        reason: "HEIC image dimensions exceed the maximum supported size.",
      });
    case "Timeout":
      return new HeicFailure({ code, reason: "Timed out decoding HEIC image." });
    case "DamagedFile":
      return new HeicFailure({
        code,
        reason: "Could not decode HEIC image. The file appears damaged.",
      });
    case "UnsupportedBrowser":
      return new HeicFailure({
        code,
        reason:
          "This browser can't open HEIC photos. Try Chrome on a Mac, or convert the photo to JPEG first.",
      });
  }

  return code satisfies never;
}

function mapParseError(code: HeifParseErrorCode): HeicFailure {
  switch (code) {
    case "DamagedFile":
      return failure("DamagedFile");
    case "ImageTooLarge":
      return failure("ImageTooLarge");
    case "UnsupportedCodec":
      return failure("UnsupportedBrowser");
  }

  return code satisfies never;
}

function readFourCc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

/**
 * Inspect an ISO-BMFF `ftyp` box and return its recognized HEIC/HEIF brand when present.
 * Returns `"image/heif"` for `mif1`/`msf1`, `"image/heic"` for HEVC-branded still/sequence items, or undefined.
 */
export function detectHeicBrand(
  bytes: Uint8Array,
  allowAvif = false,
): "image/heic" | "image/heif" | undefined {
  if (bytes.byteLength < 12) return undefined;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rawSize = view.getUint32(0, false);

  if (readFourCc(bytes, 4) !== "ftyp") return undefined;

  let bodyStart = 8;
  let boxSize = rawSize;

  if (rawSize === 1) {
    if (bytes.byteLength < 20) return undefined;
    const hi = view.getUint32(8, false);
    const lo = view.getUint32(12, false);

    if (hi > 0x1f_ff_ff) return undefined;
    boxSize = hi * 0x1_00_00_00_00 + lo;
    bodyStart = 16;

    if (boxSize < 20) return undefined;
  } else if (rawSize === 0) {
    boxSize = bytes.byteLength;
  } else if (rawSize < 12) {
    return undefined;
  }

  if (boxSize > Math.min(bytes.byteLength, 512)) return undefined;

  const allowed = allowAvif ? heifNativeBrands : heicBrands;
  const brands: string[] = [readFourCc(bytes, bodyStart)];

  for (let offset = bodyStart + 8; offset + 4 <= boxSize; offset += 4) {
    brands.push(readFourCc(bytes, offset));
  }

  let hasMif = false;

  for (const brand of brands) {
    if (!allowed.has(brand)) continue;

    if (brand === "mif1" || brand === "msf1" || brand === "avif" || brand === "avis") {
      hasMif = true;
    } else {
      return "image/heic";
    }
  }

  return hasMif ? "image/heif" : undefined;
}

/** Check whether a MIME string identifies a HEIC or HEIF image. */
export function isHeicMime(mime: string): boolean {
  const normalized = mime.split(";")[0]?.trim().toLowerCase() ?? "";

  return heicMimeTypes.has(normalized);
}

/** Check whether a filename ends in `.heic` or `.heif`. */
export function isHeicFileName(name: string): boolean {
  return /\.hei[cf]$/i.test(name);
}

/** Check whether a File appears to be HEIC/HEIF by MIME type or filename extension. */
export function isHeicFile(file: Pick<File, "name" | "type">): boolean {
  return isHeicMime(file.type) || isHeicFileName(file.name);
}

const heicDataUrlPattern = /^data:image\/hei[cf](?:-sequence)?;base64,([A-Za-z0-9+/]+={0,2})$/i;

/** Check whether a string is a valid base64 `data:image/heic` or `data:image/heif` data URL. */
export function isHeicDataUrl(value: string): boolean {
  const match = heicDataUrlPattern.exec(value);

  return match?.[1] !== undefined && match[1].length % 4 === 0;
}

/** Decode a base64 `data:image/heic` or `data:image/heif` URL into raw bytes. */
export function parseHeicDataUrl(value: string): Uint8Array | undefined {
  const match = heicDataUrlPattern.exec(value);
  const payload = match?.[1];

  if (payload === undefined || payload.length % 4 !== 0) return undefined;
  const decoded = decode(payload);

  return Result.isSuccess(decoded) ? decoded.success : undefined;
}

function encodeCanvasPng(width: number, height: number, rgba: Uint8ClampedArray): string {
  if ("document" in globalThis) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    if (ctx !== null) {
      const imageData = ctx.createImageData(width, height);
      imageData.data.set(rgba);
      ctx.putImageData(imageData, 0, 0);
      const uri = canvas.toDataURL("image/png");

      if (uri.startsWith("data:image/png;base64,")) return uri;
    }
  }

  return encodePngDataUrl(rgba, width, height);
}

function create2dContext(
  width: number,
  height: number,
): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | undefined {
  if ("document" in globalThis) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    return canvas.getContext("2d") ?? undefined;
  }

  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);

    return canvas.getContext("2d") ?? undefined;
  }

  return undefined;
}

async function tryNativeHeicDecode(
  bytes: Uint8Array,
  mime: "image/heic" | "image/heif",
): Promise<DecodedHeicRgba | "too-large" | undefined> {
  if (typeof createImageBitmap === "undefined") return undefined;

  try {
    const copy = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(copy).set(bytes);
    const blob = new Blob([copy], { type: mime });
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });

    try {
      const { width, height } = bitmap;

      if (width < 1 || height < 1) return undefined;

      if (width > maxHeicDimension || height > maxHeicDimension || width * height > maxHeicPixels) {
        return "too-large";
      }

      const ctx = create2dContext(width, height);

      if (ctx === undefined) return undefined;

      ctx.drawImage(bitmap, 0, 0);
      const rgba = ctx.getImageData(0, 0, width, height).data;

      return { width, height, rgba };
    } finally {
      bitmap.close();
    }
  } catch {
    return undefined;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;

  if (a.byteLength !== b.byteLength) return false;

  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }

  return true;
}

function copyToStandaloneBytes(source: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(source.byteLength));
  copy.set(source);

  return copy;
}

async function videoFrameToRgba(
  frame: VideoFrame,
  expectedWidth: number,
  expectedHeight: number,
): Promise<RgbaImage | undefined> {
  if (frame.displayWidth < expectedWidth || frame.displayHeight < expectedHeight) {
    return undefined;
  }

  const ctx = create2dContext(expectedWidth, expectedHeight);

  if (ctx !== undefined) {
    ctx.drawImage(frame, 0, 0);
    const rgba = ctx.getImageData(0, 0, expectedWidth, expectedHeight).data;

    return { width: expectedWidth, height: expectedHeight, rgba };
  }

  if (frame.format === "RGBA" || frame.format === "RGBX") {
    const codedWidth = frame.codedWidth;
    const codedHeight = frame.codedHeight;

    if (codedWidth < expectedWidth || codedHeight < expectedHeight) return undefined;

    const raw = new Uint8ClampedArray(codedWidth * codedHeight * 4);
    await frame.copyTo(raw);

    if (codedWidth === expectedWidth && codedHeight === expectedHeight) {
      return { width: expectedWidth, height: expectedHeight, rgba: raw };
    }

    const cropped = new Uint8ClampedArray(expectedWidth * expectedHeight * 4);
    const rowBytes = expectedWidth * 4;

    for (let y = 0; y < expectedHeight; y += 1) {
      const srcStart = y * codedWidth * 4;
      cropped.set(raw.subarray(srcStart, srcStart + rowBytes), y * rowBytes);
    }

    return { width: expectedWidth, height: expectedHeight, rgba: cropped };
  }

  return undefined;
}

function closeDecoderQuietly(decoder: VideoDecoder | undefined): void {
  if (decoder === undefined) return;

  try {
    if (decoder.state !== "closed") decoder.close();
  } catch {
    // Ignore errors while tearing down an already-closed or errored decoder.
  }
}

function closeFrameQuietly(frame: VideoFrame | undefined): void {
  if (frame === undefined) return;

  try {
    frame.close();
  } catch {
    // Ignore double-close errors during cleanup.
  }
}

class WebCodecsDecodeSession {
  private settled = false;
  private activeDecoder: VideoDecoder | undefined;
  private currentConfigTile: HeifTile | undefined;
  private pendingFrame: VideoFrame | undefined;
  private decoderError: HeicFailure | undefined;

  isSettled(): boolean {
    return this.settled;
  }

  markSettled(): boolean {
    if (this.settled) return false;
    this.settled = true;

    return true;
  }

  currentError(): HeicFailure | undefined {
    return this.decoderError;
  }

  takeFrame(): VideoFrame | undefined {
    const frame = this.pendingFrame;
    this.pendingFrame = undefined;

    return frame;
  }

  resetTile(): void {
    this.decoderError = undefined;
    closeFrameQuietly(this.pendingFrame);
    this.pendingFrame = undefined;
  }

  ensureDecoder(tile: HeifTile): VideoDecoder {
    const needsReconfigure =
      this.activeDecoder === undefined ||
      this.currentConfigTile === undefined ||
      this.currentConfigTile.codec !== tile.codec ||
      this.currentConfigTile.width !== tile.width ||
      this.currentConfigTile.height !== tile.height ||
      !sameBytes(this.currentConfigTile.hvcC, tile.hvcC);

    if (!needsReconfigure && this.activeDecoder !== undefined) return this.activeDecoder;

    closeDecoderQuietly(this.activeDecoder);

    const decoder = new VideoDecoder({
      output: (frame) => {
        if (this.settled || this.pendingFrame !== undefined) {
          closeFrameQuietly(frame);

          return;
        }

        this.pendingFrame = frame;
      },
      error: () => {
        this.decoderError = failure("DamagedFile");
      },
    });

    decoder.configure({
      codec: tile.codec,
      description: copyToStandaloneBytes(tile.hvcC),
      codedWidth: tile.width,
      codedHeight: tile.height,
    });

    this.activeDecoder = decoder;
    this.currentConfigTile = tile;

    return decoder;
  }

  cleanup(): void {
    closeFrameQuietly(this.pendingFrame);
    this.pendingFrame = undefined;
    closeDecoderQuietly(this.activeDecoder);
    this.activeDecoder = undefined;
    this.currentConfigTile = undefined;
  }
}

function decodeTilesWithWebCodecs(
  tiles: readonly HeifTile[],
  timeoutMs: number,
): Effect.Effect<readonly RgbaImage[], HeicFailure> {
  return Effect.callback<readonly RgbaImage[], HeicFailure>((resume) => {
    if (typeof VideoDecoder === "undefined" || typeof EncodedVideoChunk === "undefined") {
      resume(Effect.fail(failure("UnsupportedBrowser")));

      return Effect.void;
    }

    const session = new WebCodecsDecodeSession();

    const finish = (outcome: Effect.Effect<readonly RgbaImage[], HeicFailure>) => {
      if (!session.markSettled()) return;
      clearTimeout(timer);
      session.cleanup();
      resume(outcome);
    };

    const timer = setTimeout(() => {
      finish(Effect.fail(failure("Timeout")));
    }, timeoutMs);

    const run = async () => {
      // Check support for every distinct HEVC decoder configuration before allocating a decoder.
      const uniqueConfigs: HeifTile[] = [];

      for (const tile of tiles) {
        const alreadyListed = uniqueConfigs.some(
          (entry) =>
            entry.codec === tile.codec &&
            entry.width === tile.width &&
            entry.height === tile.height &&
            sameBytes(entry.hvcC, tile.hvcC),
        );

        if (!alreadyListed) uniqueConfigs.push(tile);
      }

      let supports: readonly VideoDecoderSupport[];

      try {
        supports = await Promise.all(
          uniqueConfigs.map((tile) =>
            VideoDecoder.isConfigSupported({
              codec: tile.codec,
              description: copyToStandaloneBytes(tile.hvcC),
              codedWidth: tile.width,
              codedHeight: tile.height,
            }),
          ),
        );
      } catch {
        finish(Effect.fail(failure("UnsupportedBrowser")));

        return;
      }

      if (session.isSettled()) return;

      if (supports.some((entry) => entry.supported !== true)) {
        finish(Effect.fail(failure("UnsupportedBrowser")));

        return;
      }

      const decodedTiles: RgbaImage[] = [];

      const decodeSequentially = async (index: number): Promise<void> => {
        if (session.isSettled()) return;

        if (index >= tiles.length) {
          finish(Effect.succeed(decodedTiles));

          return;
        }

        const tile = tiles[index];

        if (tile === undefined) {
          finish(Effect.fail(failure("DamagedFile")));

          return;
        }

        session.resetTile();

        try {
          const decoder = session.ensureDecoder(tile);

          const chunk = new EncodedVideoChunk({
            type: "key",
            timestamp: index,
            data: copyToStandaloneBytes(tile.data),
          });

          decoder.decode(chunk);
          await decoder.flush();
        } catch {
          finish(Effect.fail(session.currentError() ?? failure("DamagedFile")));

          return;
        }

        if (session.isSettled()) return;

        const err = session.currentError();

        if (err !== undefined) {
          finish(Effect.fail(err));

          return;
        }

        const frame = session.takeFrame();

        if (frame === undefined) {
          finish(Effect.fail(failure("DamagedFile")));

          return;
        }

        let rgbaImage: RgbaImage | undefined;

        try {
          rgbaImage = await videoFrameToRgba(frame, tile.width, tile.height);
        } catch {
          finish(Effect.fail(failure("DamagedFile")));

          return;
        } finally {
          closeFrameQuietly(frame);
        }

        if (session.isSettled()) return;

        if (rgbaImage === undefined) {
          finish(Effect.fail(failure("DamagedFile")));

          return;
        }

        decodedTiles.push(rgbaImage);
        await decodeSequentially(index + 1);
      };

      await decodeSequentially(0);
    };

    void run();

    return Effect.sync(() => {
      session.markSettled();
      clearTimeout(timer);
      session.cleanup();
    });
  });
}

function tilesForParsedImage(parsed: ParsedHeifImage): readonly HeifTile[] {
  return parsed.kind === "single" ? [parsed.tile] : parsed.tiles;
}

const decodeTilesWithInjected = Effect.fn("heic.decodeTilesInjected")(function* (
  tiles: readonly HeifTile[],
  decodeTile: HeicTileDecoder,
): Effect.fn.Return<readonly RgbaImage[], HeicFailure> {
  const results: RgbaImage[] = [];

  for (let index = 0; index < tiles.length; index += 1) {
    const tile = tiles[index];

    if (tile === undefined) return yield* failure("DamagedFile");

    const decoded = yield* Effect.tryPromise({
      try: () => decodeTile(tile, index),
      catch: () => failure("DamagedFile"),
    });

    results.push(decoded);
  }

  return results;
});

/**
 * Decode raw HEIC/HEIF bytes into RGBA pixels with grid composition and orientation applied once.
 * Tries `createImageBitmap` first (Safari, AVIF-in-HEIF), then WebCodecs `VideoDecoder` (HEVC),
 * and otherwise fails with `HeicFailure("UnsupportedBrowser")`.
 */
export const decodeHeicRgba = Effect.fn("heic.decodeRgba")(function* (
  bytes: Uint8Array,
  options: HeicDecodeOptions = {},
): Effect.fn.Return<DecodedHeicRgba, HeicFailure> {
  const maxBytes = options.maxBytes ?? maxHeicBytes;
  const timeoutMs = options.timeoutMs ?? defaultHeicTimeoutMs;

  if (bytes.byteLength === 0) return yield* failure("DamagedFile");

  if (bytes.byteLength > maxBytes) return yield* failure("FileTooLarge");

  const mime = detectHeicBrand(bytes, true);

  if (mime === undefined) return yield* failure("DamagedFile");

  // 1. Prefer the browser / OS still-image decoder when available (Safari, AVIF-in-HEIF).
  if (options.decodeTile === undefined) {
    const native = yield* Effect.promise(() => tryNativeHeicDecode(bytes, mime));

    if (native === "too-large") return yield* failure("ImageTooLarge");

    if (native !== undefined) return native;
  }

  // 2. Parse the ISO-BMFF container and decode HEVC still / grid tiles via WebCodecs VideoDecoder.
  const parsed = parseHeifContainer(bytes);

  if (Result.isFailure(parsed)) return yield* mapParseError(parsed.failure);

  const tiles = tilesForParsedImage(parsed.success);

  const decodedTiles =
    options.decodeTile !== undefined
      ? yield* decodeTilesWithInjected(tiles, options.decodeTile)
      : yield* decodeTilesWithWebCodecs(tiles, timeoutMs);

  const composed = composeHeifTiles(parsed.success, decodedTiles);

  if (Result.isFailure(composed)) return yield* mapParseError(composed.failure);

  const result = composed.success;

  if (
    result.width > maxHeicDimension ||
    result.height > maxHeicDimension ||
    result.width * result.height > maxHeicPixels
  ) {
    return yield* failure("ImageTooLarge");
  }

  return result;
});

/**
 * Standalone entry point that decodes HEIC/HEIF bytes to `{ width, height, rgba }`.
 * Suitable for bundling directly into a browser verification harness.
 */
export function decodeHeicToRgba(
  bytes: Uint8Array,
  options: HeicDecodeOptions = {},
): Promise<DecodedHeicRgba> {
  return Effect.runPromise(decodeHeicRgba(bytes, options));
}

/**
 * Decode raw HEIC/HEIF bytes into a portable PNG `ImageFill` with orientation applied once.
 * Uses only browser/OS-provided decoders (`createImageBitmap`, then WebCodecs `VideoDecoder`).
 */
export const decodeHeicBytes = Effect.fn("heic.decodeBytes")(function* (
  bytes: Uint8Array,
  options: HeicDecodeOptions = {},
): Effect.fn.Return<ImageFill, HeicFailure> {
  const decoded = yield* decodeHeicRgba(bytes, options);
  const src = encodeCanvasPng(decoded.width, decoded.height, decoded.rgba);

  return yield* Schema.decodeEffect(ImageFill)({
    kind: "image",
    src,
    width: decoded.width,
    height: decoded.height,
    fit: "cover",
  }).pipe(Effect.mapError(() => failure("DamagedFile")));
});

/** Decode a HEIC/HEIF `File` with size limits before reading all bytes into memory. */
export const decodeHeicFile = Effect.fn("heic.decodeFile")(function* (
  file: File,
  options: HeicDecodeOptions = {},
): Effect.fn.Return<ImageFill, HeicFailure> {
  const maxBytes = options.maxBytes ?? maxHeicBytes;

  if (file.size === 0) return yield* failure("DamagedFile");

  if (file.size > maxBytes) return yield* failure("FileTooLarge");

  const buffer = yield* Effect.tryPromise({
    try: () => file.arrayBuffer(),
    catch: () => failure("DamagedFile"),
  });

  return yield* decodeHeicBytes(new Uint8Array(buffer), options);
});
