import { Effect } from "effect";
import type { RgbaImage, TileDecoder } from "./hevc-image.ts";

/** Stands in for an HEVC decoder. Fills each tile with its first data byte, last tile first. */
export const fillTileDecoder: TileDecoder = (image, onTile) =>
  Effect.sync(() => {
    for (const [index, tile] of [...image.tiles.entries()].toReversed()) {
      const rgba = new Uint8ClampedArray(image.tileWidth * image.tileHeight * 4).fill(
        tile.data[0] ?? 0,
      );

      onTile(index, { width: image.tileWidth, height: image.tileHeight, rgba });
    }
  });

/** Colors of the picture encoded in the three real fixtures, as stored before any transform. */
export const quadrantColors = {
  red: [255, 0, 0, 255],
  green: [0, 255, 0, 255],
  blue: [0, 0, 255, 255],
  yellow: [255, 255, 0, 255],
} as const;

/**
 * Stands in for an HEVC decoder on the real fixtures. Ignores the bitstream and paints the stored
 * picture: red and green above blue and yellow.
 */
export const quadrantTileDecoder: TileDecoder = (image, onTile) =>
  Effect.sync(() => {
    const { tileWidth: width, tileHeight: height } = image;
    const { red, green, blue, yellow } = quadrantColors;
    const tile: RgbaImage = { width, height, rgba: new Uint8ClampedArray(width * height * 4) };

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [left, right] = y < height / 2 ? [red, green] : [blue, yellow];
        tile.rgba.set(x < width / 2 ? left : right, (y * width + x) * 4);
      }
    }

    onTile(0, tile);
  });
