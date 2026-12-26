import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { hvcC, ispe, syntheticGrid, writeHeif } from "./heic-fixture.ts";
import { decodeHeicToRgba } from "./heic.ts";
import type { HeifTransform, HevcImage } from "./heif-container.ts";
import { decodeHevcImage, type RgbaImage, type TileDecoder } from "./hevc-image.ts";
import { fillTileDecoder } from "./tile-decoder-fixture.ts";

/** Rows of the red channel. */
function rows(pixels: RgbaImage): readonly (readonly number[])[] {
  return Array.from({ length: pixels.height }, (_, y) =>
    Array.from(
      { length: pixels.width },
      (_unused, x) => pixels.rgba[(y * pixels.width + x) * 4] ?? -1,
    ),
  );
}

const config = { codec: "hvc1.3.E.L90.B0", description: new Uint8Array(23) };

function stillImage(transforms: readonly HeifTransform[]): HevcImage {
  return {
    coding: "hevc",
    width: 3,
    height: 2,
    columns: 1,
    tileWidth: 3,
    tileHeight: 2,
    tiles: [{ config, data: new Uint8Array(1) }],
    transforms,
  };
}

/** Paints 1 to 6 in reading order, with a different value in every channel. */
const countingDecoder: TileDecoder = (_, onTile) =>
  Effect.sync(() => {
    const rgba = new Uint8ClampedArray([1, 2, 3, 4, 5, 6].flatMap((n) => [n, n + 10, n + 20, 255]));
    onTile(0, { width: 3, height: 2, rgba });
  });

/** Delivers tile 4 twice and tile 5 never. */
const skipLastTile: TileDecoder = (grid, onTile) =>
  fillTileDecoder(grid, (index, tile) => onTile(index === 5 ? 4 : index, tile));

const resizeTiles: TileDecoder = (grid, onTile) =>
  fillTileDecoder(grid, (index, tile) => onTile(index, { ...tile, width: 2, height: 8 }));

const cases: readonly {
  readonly name: string;
  readonly transforms: readonly HeifTransform[];
  readonly expected: readonly (readonly number[])[];
}[] = [
  {
    name: "nothing",
    transforms: [],
    expected: [
      [1, 2, 3],
      [4, 5, 6],
    ],
  },
  {
    name: "one turn",
    transforms: [{ kind: "rotate", quarterTurnsCounterclockwise: 1 }],
    expected: [
      [3, 6],
      [2, 5],
      [1, 4],
    ],
  },
  {
    name: "two turns",
    transforms: [{ kind: "rotate", quarterTurnsCounterclockwise: 2 }],
    expected: [
      [6, 5, 4],
      [3, 2, 1],
    ],
  },
  {
    name: "three turns",
    transforms: [{ kind: "rotate", quarterTurnsCounterclockwise: 3 }],
    expected: [
      [4, 1],
      [5, 2],
      [6, 3],
    ],
  },
  {
    name: "a left-right mirror",
    transforms: [{ kind: "mirror", swaps: "left-right" }],
    expected: [
      [3, 2, 1],
      [6, 5, 4],
    ],
  },
  {
    name: "a top-bottom mirror",
    transforms: [{ kind: "mirror", swaps: "top-bottom" }],
    expected: [
      [4, 5, 6],
      [1, 2, 3],
    ],
  },
  {
    name: "a crop",
    transforms: [{ kind: "crop", left: 1, top: 1, width: 2, height: 1 }],
    expected: [[5, 6]],
  },
  {
    name: "a crop, then a turn, then a mirror",
    transforms: [
      { kind: "crop", left: 1, top: 0, width: 2, height: 2 },
      { kind: "rotate", quarterTurnsCounterclockwise: 1 },
      { kind: "mirror", swaps: "left-right" },
    ],
    expected: [
      [6, 3],
      [5, 2],
    ],
  },
  {
    name: "a mirror, then a turn",
    transforms: [
      { kind: "mirror", swaps: "left-right" },
      { kind: "rotate", quarterTurnsCounterclockwise: 1 },
    ],
    expected: [
      [1, 4],
      [2, 5],
      [3, 6],
    ],
  },
];

describe("decodeHevcImage", () => {
  it.each(cases)("applies $name", async ({ transforms, expected }) => {
    const result = await Effect.runPromise(
      decodeHevcImage(stillImage(transforms), countingDecoder),
    );

    expect(rows(result)).toEqual(expected);
    expect([...result.rgba.subarray(0, 4)]).toEqual(
      [0, 10, 20].map((offset) => (expected[0]?.[0] ?? 0) + offset).concat(255),
    );
  });

  it("joins grid tiles that arrive out of order and crops them to the image", async () => {
    const result = await Effect.runPromise(
      decodeHeicToRgba(writeHeif(syntheticGrid), { decodeTiles: fillTileDecoder }),
    );

    const upper = [1, 1, 1, 1, 2, 2, 2, 2, 3, 3];
    const lower = [4, 4, 4, 4, 5, 5, 5, 5, 6, 6];

    expect(rows(result)).toEqual([upper, upper, upper, upper, lower, lower, lower]);
  });

  it("rotates a joined grid as one image", async () => {
    const result = await Effect.runPromise(
      decodeHeicToRgba(
        writeHeif({
          ...syntheticGrid,
          properties: [ispe(10, 7), ispe(4, 4), hvcC, [0, 0, 0, 9, 105, 114, 111, 116, 3]],
          items: syntheticGrid.items.map((item) =>
            item.id === 1 ? { ...item, properties: [1, 4] } : item,
          ),
        }),
        { decodeTiles: fillTileDecoder },
      ),
    );

    expect(rows(result)).toEqual(
      [1, 1, 1, 1, 2, 2, 2, 2, 3, 3].map((top) => [top + 3, top + 3, top + 3, top, top, top, top]),
    );
  });

  it.each([
    ["a tile is missing", skipLastTile],
    ["a tile has another size", resizeTiles],
  ])("fails when %s", async (_, decodeTiles) => {
    const failure = await Effect.runPromise(
      Effect.flip(decodeHeicToRgba(writeHeif(syntheticGrid), { decodeTiles })),
    );

    expect(failure.code).toBe("DamagedFile");
  });
});
