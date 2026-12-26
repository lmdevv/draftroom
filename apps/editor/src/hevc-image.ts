import { Effect } from "effect";
import { heicFailure, type HeicFailure } from "./heic-failure.ts";
import type { HeifTransform, HevcImage } from "./heif-container.ts";

/** Decoded pixels, four bytes each, in row-major order. */
export type RgbaImage = {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
};

/**
 * Decodes every tile of an image and passes each one to `onTile` with its index in `image.tiles`.
 * Tiles may arrive in any order. Pixels are only read during the call, so a buffer can be reused.
 */
export type TileDecoder = (
  image: HevcImage,
  onTile: (index: number, tile: RgbaImage) => void,
) => Effect.Effect<void, HeicFailure>;

function blankImage(width: number, height: number): RgbaImage {
  return { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
}

/** Copy a rectangle of `source` to `target`, clipped to the target's right and bottom edges. */
function copyPixels(
  source: RgbaImage,
  target: RgbaImage,
  from: { readonly left: number; readonly top: number },
  to: { readonly left: number; readonly top: number },
) {
  const width = Math.min(source.width - from.left, target.width - to.left);
  const height = Math.min(source.height - from.top, target.height - to.top);

  for (let row = 0; row < height; row += 1) {
    const start = ((from.top + row) * source.width + from.left) * 4;

    target.rgba.set(
      source.rgba.subarray(start, start + width * 4),
      ((to.top + row) * target.width + to.left) * 4,
    );
  }
}

function applyTransform(image: RgbaImage, transform: HeifTransform): RgbaImage {
  const { width, height } = image;

  if (transform.kind === "crop") {
    const target = blankImage(transform.width, transform.height);
    copyPixels(image, target, transform, { left: 0, top: 0 });

    return target;
  }

  const turns = transform.kind === "rotate" ? transform.quarterTurnsCounterclockwise : 0;
  const target = turns === 1 || turns === 3 ? blankImage(height, width) : blankImage(width, height);
  const from = new Uint32Array(image.rgba.buffer);
  const to = new Uint32Array(target.rgba.buffer);

  // Every remaining step maps target pixel (0, 0) to a corner and walks the source from there.
  let origin = 0;
  let stepX = 1;
  let stepY = width;

  if (transform.kind === "mirror") {
    if (transform.swaps === "left-right") {
      origin = width - 1;
      stepX = -1;
    } else {
      origin = (height - 1) * width;
      stepY = -width;
    }
  } else if (turns === 1) {
    origin = width - 1;
    stepX = width;
    stepY = -1;
  } else if (turns === 2) {
    origin = width * height - 1;
    stepX = -1;
    stepY = -width;
  } else {
    origin = (height - 1) * width;
    stepX = -width;
    stepY = 1;
  }

  for (let y = 0; y < target.height; y += 1) {
    let source = origin + y * stepY;

    for (let x = 0; x < target.width; x += 1) {
      to[y * target.width + x] = from[source] ?? 0;
      source += stepX;
    }
  }

  return target;
}

/** Decode the tiles, join them, crop to the image size and apply each display step once. */
export const decodeHevcImage = Effect.fn("heic.decodeHevcImage")(function* (
  image: HevcImage,
  decodeTiles: TileDecoder,
): Effect.fn.Return<RgbaImage, HeicFailure> {
  const canvas = blankImage(image.width, image.height);
  const placed = new Set<number>();

  yield* decodeTiles(image, (index, tile) => {
    if (tile.width !== image.tileWidth || tile.height !== image.tileHeight) return;

    if (index < 0 || index >= image.tiles.length) return;

    copyPixels(
      tile,
      canvas,
      { left: 0, top: 0 },
      {
        left: (index % image.columns) * image.tileWidth,
        top: Math.floor(index / image.columns) * image.tileHeight,
      },
    );

    placed.add(index);
  });

  if (placed.size !== image.tiles.length) return yield* heicFailure("DamagedFile");

  let result = canvas;

  for (const transform of image.transforms) result = applyTransform(result, transform);

  return result;
});
