import { Effect, Option, Predicate, Result, Schema } from "effect";
import { decode } from "effect/encoding/Base64";
import { ImageFill } from "@draftroom/core";
import { encodePngDataUrl } from "./shader-render.ts";

/** Maximum HEIC/HEIF file payload accepted for decoding (25 MiB). */
export const maxHeicBytes = 25 * 1024 * 1024;

/** Maximum single-edge decoded HEIC/HEIF dimension matching raster limits. */
const maxHeicDimension = 16_384;

/** Maximum decoded pixel area matching raster limits (64 MiB RGBA). */
const maxHeicPixels = 16 * 1024 * 1024;

/** Default maximum decode wall-clock budget for the HEIC worker. */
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
    "WorkerUnavailable",
  ]),
  reason: Schema.String,
}) {}

const WorkerSuccess = Schema.Struct({
  ok: Schema.Literal(true),
  width: Schema.Int.check(Schema.isGreaterThan(0)),
  height: Schema.Int.check(Schema.isGreaterThan(0)),
});

const WorkerError = Schema.Struct({
  ok: Schema.Literal(false),
  reason: Schema.Literals(["DamagedFile", "ImageTooLarge"]),
});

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
        reason: "Could not decode HEIC image. The file appears damaged or unsupported.",
      });
    case "WorkerUnavailable":
      return new HeicFailure({
        code,
        reason: "HEIC decoder is unavailable in this environment.",
      });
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
 * Returns `"heif"` for `mif1`/`msf1`, `"heic"` for HEVC-branded still/sequence items, or undefined.
 */
export function detectHeicBrand(
  bytes: Uint8Array,
  allowAvif = false,
): "image/heic" | "image/heif" | undefined {
  if (bytes.byteLength < 12) return undefined;

  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
    0,
    false,
  );

  if (boxSize < 12 || boxSize > Math.min(bytes.byteLength, 512)) return undefined;

  if (readFourCc(bytes, 4) !== "ftyp") return undefined;

  const allowed = allowAvif ? heifNativeBrands : heicBrands;
  const brands: string[] = [readFourCc(bytes, 8)];

  for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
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

type DecodedRgba = {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
};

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

async function tryNativeHeicDecode(
  bytes: Uint8Array,
  mime: "image/heic" | "image/heif",
): Promise<ImageFill | "too-large" | undefined> {
  if (!("createImageBitmap" in globalThis) || !("document" in globalThis)) return undefined;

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

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");

      if (ctx === null) return undefined;

      ctx.drawImage(bitmap, 0, 0);
      const src = canvas.toDataURL("image/png");

      const parsed = Schema.decodeOption(ImageFill)({
        kind: "image",
        src,
        width,
        height,
        fit: "cover",
      });

      return Option.isSome(parsed) ? parsed.value : undefined;
    } finally {
      bitmap.close();
    }
  } catch {
    return undefined;
  }
}

const acquireHeicWorker = Effect.try({
  try: () => new Worker(new URL("./heic-worker.ts", import.meta.url), { type: "module" }),
  catch: () => failure("WorkerUnavailable"),
});

function decodeOnWorker(
  worker: Worker,
  bytes: Uint8Array,
  timeoutMs: number,
): Effect.Effect<DecodedRgba, HeicFailure> {
  return Effect.callback<DecodedRgba, HeicFailure>((resume) => {
    let settled = false;

    const finish = (outcome: Effect.Effect<DecodedRgba, HeicFailure>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resume(outcome);
    };

    const timer = setTimeout(() => {
      finish(Effect.fail(failure("Timeout")));
    }, timeoutMs);

    worker.addEventListener(
      "message",
      (event: MessageEvent<unknown>) => {
        const data = event.data;

        if (Schema.is(WorkerError)(data)) {
          finish(Effect.fail(failure(data.reason)));

          return;
        }

        if (
          Schema.is(WorkerSuccess)(data) &&
          Predicate.hasProperty(data, "rgba") &&
          data.rgba instanceof ArrayBuffer &&
          data.rgba.byteLength === data.width * data.height * 4
        ) {
          finish(
            Effect.succeed({
              width: data.width,
              height: data.height,
              rgba: new Uint8ClampedArray(data.rgba),
            }),
          );

          return;
        }

        finish(Effect.fail(failure("DamagedFile")));
      },
      { once: true },
    );

    worker.addEventListener(
      "error",
      (event) => {
        event.preventDefault();
        finish(Effect.fail(failure("WorkerUnavailable")));
      },
      { once: true },
    );

    worker.addEventListener(
      "messageerror",
      () => {
        finish(Effect.fail(failure("DamagedFile")));
      },
      { once: true },
    );

    const payload = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(payload).set(bytes);

    try {
      worker.postMessage(payload, [payload]);
    } catch {
      finish(Effect.fail(failure("DamagedFile")));
    }

    return Effect.sync(() => {
      clearTimeout(timer);
    });
  });
}

/** Injectable options for HEIC decoding limits and worker behavior. */
export type HeicDecodeOptions = {
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
};

/**
 * Decode raw HEIC/HEIF bytes into a portable PNG `ImageFill` with orientation applied once.
 * Prefers native browser decoding when available and otherwise loads libheif WASM lazily in a worker.
 */
export const decodeHeicBytes = Effect.fn("heic.decodeBytes")(function* (
  bytes: Uint8Array,
  options: HeicDecodeOptions = {},
): Effect.fn.Return<ImageFill, HeicFailure> {
  const maxBytes = options.maxBytes ?? maxHeicBytes;
  const timeoutMs = options.timeoutMs ?? defaultHeicTimeoutMs;

  if (bytes.byteLength === 0) return yield* failure("DamagedFile");

  if (bytes.byteLength > maxBytes) return yield* failure("FileTooLarge");

  const mime = detectHeicBrand(bytes, true);

  if (mime === undefined) return yield* failure("DamagedFile");

  // Prefer the browser / OS decoder when available (e.g. Safari on macOS/iOS, native AVIF-in-HEIF).
  const native = yield* Effect.promise(() => tryNativeHeicDecode(bytes, mime));

  if (native === "too-large") return yield* failure("ImageTooLarge");

  if (native !== undefined) return native;

  // Fall back to the lazy-loaded libheif-js WASM worker and release its heap immediately on exit.
  const decoded = yield* Effect.acquireUseRelease(
    acquireHeicWorker,
    (worker) => decodeOnWorker(worker, bytes, timeoutMs),
    (worker) => Effect.sync(() => worker.terminate()),
  );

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
