import { Option, Schema } from "effect";
import { ImageFill, imageStyle, type Point } from "@draftroom/core";

type Size = { readonly width: number; readonly height: number };

/** Resolve the original paint before moving any edge of the crop window. */
export function imageBox(fill: ImageFill, box: Size) {
  const { crop } = fill;

  if (crop)
    return {
      x: crop.x * box.width,
      y: crop.y * box.height,
      width: crop.width * box.width,
      height: crop.height * box.height,
    };

  if (fill.fit === "fill") return { x: 0, y: 0, width: box.width, height: box.height };

  const scale = (fill.fit === "cover" ? Math.max : Math.min)(
    box.width / fill.width,
    box.height / fill.height,
  );

  const width = fill.width * scale;
  const height = fill.height * scale;

  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height };
}

/** Translate a resize from the original layer's local axes into normalized paint coordinates. */
export function cropImage(fill: ImageFill, before: Size, after: Size, offset: Point): ImageFill {
  const box = imageBox(fill, before);

  return {
    ...fill,
    crop: {
      x: (box.x - offset.x) / after.width,
      y: (box.y - offset.y) / after.height,
      width: box.width / after.width,
      height: box.height / after.height,
    },
  };
}

// Keep the bytes in CSS only. The metadata restores editable dimensions and cropping.
const metadata = Schema.fromJsonString(
  Schema.Struct({
    width: ImageFill.fields.width,
    height: ImageFill.fields.height,
    fit: ImageFill.fields.fit,
    crop: ImageFill.fields.crop,
    opacity: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  }),
);

/** Describe an editable image in HTML without repeating the raster bytes. */
export function imageMetadata(fill: ImageFill, opacity = 1) {
  const { width, height, fit, crop } = fill;

  return JSON.stringify({ width, height, fit, crop, opacity });
}

/** Restore only embedded rasters whose metadata reproduces the entire CSS background image. */
export function importImagePaint(element: HTMLElement) {
  const value = element.getAttribute("data-draftroom-image");

  if (value === null) return undefined;
  const decoded = Schema.decodeOption(metadata)(value);

  if (Option.isNone(decoded)) return undefined;

  const src = /data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*/.exec(
    element.style.backgroundImage,
  )?.[0];

  const { opacity, ...geometry } = decoded.value;
  const fill = Schema.decodeUnknownOption(ImageFill)({ kind: "image", src, ...geometry });

  if (
    Option.isNone(fill) ||
    imageStyle(fill.value, opacity).backgroundImage !== element.style.backgroundImage
  )
    return undefined;

  return { fill: fill.value, opacity };
}
