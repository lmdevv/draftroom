import { Effect, Predicate, Schema } from "effect";
import { ImageFill } from "@draftroom/core";
import { decodeHeicFile, isHeicFile } from "./heic.ts";
import { detectHeicBrand } from "./heif-brand.ts";

/** Raster formats accepted by both the insert and replace pickers. */
export const imageTypes =
  "image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif,.heic,.heif";

class ImageFailure extends Schema.TaggedError<ImageFailure, { readonly brand: unique symbol }>()(
  "ImageFailure",
  { reason: Schema.String },
) {}

function invalid() {
  return new ImageFailure({
    reason: "Choose a readable PNG, JPEG, GIF, WebP, HEIC or HEIF image.",
  });
}

function withMime(file: File) {
  if (file.type && file.type !== "application/octet-stream") return file;
  const extension = file.name.split(".").pop()?.toLowerCase();

  if (extension === "jpg" || extension === "jpeg") return file.slice(0, file.size, "image/jpeg");

  if (extension === "gif" || extension === "webp" || extension === "png")
    return file.slice(0, file.size, "image/" + extension);

  return file;
}

/** Validate both the bytes and the browser's ability to decode the file before committing a layer. */
export const readImage = Effect.fn("images.read")(function* (file: File) {
  let treatAsHeic = isHeicFile(file);

  if (!treatAsHeic && file.size >= 12) {
    const header = yield* Effect.tryPromise({
      try: () => file.slice(0, 512).arrayBuffer(),
      catch: invalid,
    });

    treatAsHeic = detectHeicBrand(new Uint8Array(header)) !== undefined;
  }

  if (treatAsHeic) {
    return yield* decodeHeicFile(file).pipe(
      Effect.mapError((error) => new ImageFailure({ reason: error.reason })),
    );
  }

  const src = yield* Effect.tryPromise({
    try: () =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener("error", () => reject(invalid()));
        reader.addEventListener("abort", () => reject(invalid()));
        reader.addEventListener("load", () => {
          if (Predicate.isString(reader.result)) resolve(reader.result);
          else reject(invalid());
        });

        reader.readAsDataURL(withMime(file));
      }),
    catch: invalid,
  });

  if (!Schema.is(ImageFill.fields.src)(src)) return yield* invalid();

  const image = yield* Effect.tryPromise({
    try: async () => {
      const element = new Image();
      element.src = src;
      await element.decode();

      return element;
    },
    catch: invalid,
  });

  return yield* Schema.decodeEffect(ImageFill)({
    kind: "image",
    src,
    width: image.naturalWidth,
    height: image.naturalHeight,
    fit: "cover",
  }).pipe(Effect.mapError(invalid));
});
