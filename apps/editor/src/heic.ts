import { Effect, Result, Schema } from "effect";
import { decode } from "effect/encoding/Base64";
import { ImageFill } from "@draftroom/core";
import { heicFailure, type HeicFailure } from "./heic-failure.ts";
import { detectHeicBrand } from "./heif-brand.ts";
import { maxHeicDimension, maxHeicPixels, readHeifImage } from "./heif-container.ts";
import { decodeHevcImage, type RgbaImage, type TileDecoder } from "./hevc-image.ts";
import { encodePngDataUrl } from "./shader-render.ts";
import { decodeTilesWithSystem } from "./system-tile-decoder.ts";

/** Maximum HEIC/HEIF file payload accepted for decoding (25 MiB). */
export const maxHeicBytes = 25 * 1024 * 1024;

/** Default maximum decode wall-clock budget for the system HEVC decoder. */
const defaultHeicTimeoutMs = 15_000;

const heicMimeTypes = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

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

function isOpaque(rgba: Uint8ClampedArray): boolean {
  for (let index = 3; index < rgba.length; index += 4) if (rgba[index] !== 255) return false;

  return true;
}

/** Photos become JPEG, because a PNG of a 48-megapixel photo would fill the document. */
function encodeImage({ width, height, rgba }: RgbaImage): string {
  if ("document" in globalThis) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    if (ctx !== null) {
      ctx.putImageData(new ImageData(rgba, width, height), 0, 0);

      const uri = isOpaque(rgba)
        ? canvas.toDataURL("image/jpeg", 0.95)
        : canvas.toDataURL("image/png");

      if (uri.length > "data:,".length) return uri;
    }
  }

  return encodePngDataUrl(rgba, width, height);
}

/** Try the browser's own image decoder, which already applies the container's orientation. */
async function decodeNatively(
  bytes: Uint8Array,
  mime: "image/heic" | "image/heif",
): Promise<RgbaImage | undefined> {
  if (!("createImageBitmap" in globalThis) || !("document" in globalThis)) return undefined;

  try {
    const blob = new Blob([bytes.slice()], { type: mime });
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });

    try {
      const { width, height } = bitmap;

      if (width > maxHeicDimension || height > maxHeicDimension || width * height > maxHeicPixels)
        return undefined;

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");

      if (ctx === null) return undefined;

      ctx.drawImage(bitmap, 0, 0);

      return { width, height, rgba: ctx.getImageData(0, 0, width, height).data };
    } finally {
      bitmap.close();
    }
  } catch {
    return undefined;
  }
}

/** Injectable options for HEIC decoding limits and the HEVC decoder. */
export type HeicDecodeOptions = {
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  /** Replaces the operating system's HEVC decoder. */
  readonly decodeTiles?: TileDecoder;
};

/**
 * Decode HEIC/HEIF bytes to upright RGBA pixels with decoders the browser already has.
 * Tries the browser's image decoder first and its HEVC video decoder second. Fails with
 * `SystemDecoderMissing` when the file is sound but neither can read it.
 */
export const decodeHeicToRgba = Effect.fn("heic.decodeToRgba")(function* (
  bytes: Uint8Array,
  options: HeicDecodeOptions = {},
): Effect.fn.Return<RgbaImage, HeicFailure> {
  if (bytes.byteLength === 0) return yield* heicFailure("DamagedFile");

  if (bytes.byteLength > (options.maxBytes ?? maxHeicBytes))
    return yield* heicFailure("FileTooLarge");

  const mime = detectHeicBrand(bytes, true);

  if (mime === undefined) return yield* heicFailure("DamagedFile");

  // Read the container first, so the size limits apply before any decoder runs.
  const image = yield* Effect.fromResult(readHeifImage(bytes));
  const native = yield* Effect.promise(() => decodeNatively(bytes, mime));

  if (native !== undefined) return native;

  if (image.coding === "other") return yield* heicFailure("DamagedFile");

  return yield* decodeHevcImage(image, options.decodeTiles ?? decodeTilesWithSystem).pipe(
    Effect.timeoutOrElse({
      duration: options.timeoutMs ?? defaultHeicTimeoutMs,
      orElse: () => Effect.fail(heicFailure("Timeout")),
    }),
  );
});

/** Decode raw HEIC/HEIF bytes into a portable JPEG or PNG `ImageFill` with orientation applied once. */
export const decodeHeicBytes = Effect.fn("heic.decodeBytes")(function* (
  bytes: Uint8Array,
  options: HeicDecodeOptions = {},
): Effect.fn.Return<ImageFill, HeicFailure> {
  const decoded = yield* decodeHeicToRgba(bytes, options);

  return yield* Schema.decodeEffect(ImageFill)({
    kind: "image",
    src: encodeImage(decoded),
    width: decoded.width,
    height: decoded.height,
    fit: "cover",
  }).pipe(Effect.mapError(() => heicFailure("DamagedFile")));
});

/** Decode a HEIC/HEIF `File` with size limits before reading all bytes into memory. */
export const decodeHeicFile = Effect.fn("heic.decodeFile")(function* (
  file: File,
  options: HeicDecodeOptions = {},
): Effect.fn.Return<ImageFill, HeicFailure> {
  const maxBytes = options.maxBytes ?? maxHeicBytes;

  if (file.size === 0) return yield* heicFailure("DamagedFile");

  if (file.size > maxBytes) return yield* heicFailure("FileTooLarge");

  const buffer = yield* Effect.tryPromise({
    try: () => file.arrayBuffer(),
    catch: () => heicFailure("DamagedFile"),
  });

  return yield* decodeHeicBytes(new Uint8Array(buffer), options);
});
