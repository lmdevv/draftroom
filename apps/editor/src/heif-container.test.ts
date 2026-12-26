import { Result } from "effect";
import { describe, expect, it } from "vitest";
import {
  box,
  fullBox,
  heicFixtureNames,
  hvcC,
  ispe,
  readHeicFixture,
  syntheticGrid,
  uint,
  writeHeif,
  type SyntheticHeif,
  type SyntheticItem,
} from "./heic-fixture.ts";
import { maxHeicPixels, readHeifImage, type HevcImage } from "./heif-container.ts";

function readHevc(bytes: Uint8Array): HevcImage {
  const image = Result.getOrThrow(readHeifImage(bytes));

  if (image.coding !== "hevc") throw new Error("Expected an HEVC image");

  return image;
}

/** The failure code, or the coding of an image that was read. */
function outcome(bytes: Uint8Array): string {
  return Result.match(readHeifImage(bytes), {
    onFailure: (failure) => failure.code,
    onSuccess: (image) => image.coding,
  });
}

function changeItem(id: number, change: Partial<SyntheticItem>): SyntheticHeif {
  return {
    ...syntheticGrid,
    items: syntheticGrid.items.map((item) => (item.id === id ? { ...item, ...change } : item)),
  };
}

/** Overwrite bytes at the start of the first box payload of this type. */
function patchBox(bytes: Uint8Array, type: string, offset: number, patch: readonly number[]) {
  const position = Buffer.from(bytes).indexOf(type, 0, "latin1");
  expect(position).toBeGreaterThan(0);
  const copy = bytes.slice();
  copy.set(patch, position + 4 + offset);

  return copy;
}

function single(properties: SyntheticHeif["properties"]): Uint8Array {
  return writeHeif({
    ...syntheticGrid,
    primary: 2,
    properties,
    items: [
      {
        id: 2,
        type: "hvc1",
        properties: properties.map((_, index) => index + 1),
        extents: [[0, 2]],
      },
    ],
  });
}

describe("readHeifImage", () => {
  it("reads the size, decoder setup, keyframe and transforms of the real fixtures", async () => {
    const transforms = {
      "quad-normal.heic": [],
      "quad-rot90-exif.heic": [{ kind: "rotate", quarterTurnsCounterclockwise: 1 }],
      "quad-mirror.heif": [{ kind: "mirror", swaps: "left-right" }],
    };

    const files = await Promise.all(heicFixtureNames.map(readHeicFixture));

    for (const [index, name] of heicFixtureNames.entries()) {
      const image = readHevc(files[index] ?? new Uint8Array(0));
      const [tile] = image.tiles;

      expect(image).toMatchObject({ width: 64, height: 48, columns: 1 });
      expect(image.tiles).toHaveLength(1);
      expect(image.transforms).toEqual(transforms[name]);
      expect(tile?.config.codec).toBe("hvc1.1.6.L30.90");
      expect(tile?.config.description[0]).toBe(1);

      // The item holds whole length-prefixed NAL units and nothing else.
      const data = Buffer.from(tile?.data ?? []);
      let position = 0;

      while (position < data.length) position += 4 + data.readUInt32BE(position);
      expect(position).toBe(data.length);
      expect(data.length).toBeGreaterThan(0);
    }
  });

  it.each([0, 1, 2] as const)("reads a grid through iloc version %i", (locationVersion) => {
    const file: SyntheticHeif =
      locationVersion === 0
        ? {
            // Version 0 cannot point into idat, so the grid descriptor moves to mdat.
            ...changeItem(1, { extents: [[12, 8]], inline: false }),
            mdat: [...syntheticGrid.mdat, ...syntheticGrid.idat],
            locationVersion,
          }
        : { ...syntheticGrid, locationVersion };

    const image = readHevc(writeHeif(file));

    expect(image).toMatchObject({
      width: 10,
      height: 7,
      columns: 3,
      tileWidth: 4,
      tileHeight: 4,
      transforms: [],
    });

    expect(image.tiles.map((tile) => [...tile.data])).toEqual(
      [1, 2, 3, 4, 5, 6].map((tile) => [tile, tile]),
    );

    expect(new Set(image.tiles.map((tile) => tile.config)).size).toBe(1);
    expect(image.tiles[0]?.config.codec).toBe("hvc1.3.E.L90.B0");
  });

  it("joins an item that is split into several extents", () => {
    const image = readHevc(
      writeHeif({
        ...changeItem(2, {
          extents: [
            [12, 1],
            [0, 2],
          ],
        }),
        mdat: [...syntheticGrid.mdat, 9],
      }),
    );

    expect([...(image.tiles[0]?.data ?? [])]).toEqual([9, 1, 1]);
  });

  it("accepts a 64-bit box size and a last box that runs to the end of the file", () => {
    const bytes = writeHeif(syntheticGrid);
    const metaStart = Buffer.from(bytes).indexOf("meta", 0, "latin1") - 4;
    const openEnded = bytes.slice();
    openEnded.set([0, 0, 0, 0], metaStart);
    expect(outcome(openEnded)).toBe("hevc");

    const wide = Uint8Array.from([
      ...bytes.subarray(0, metaStart),
      ...uint(4, 1),
      ...bytes.subarray(metaStart + 4, metaStart + 8),
      ...uint(8, bytes.length - metaStart + 8),
      ...bytes.subarray(metaStart + 8),
    ]);

    expect(outcome(wide)).toBe("hevc");
  });

  it("resolves transforms in file order against the size each step sees", () => {
    const clap = box("clap", ...[2, 1, 6, 1, 1, 1, -1, 1].map((value) => uint(4, value)));

    const irot = box("irot", [1]);

    expect(readHevc(single([ispe(8, 6), hvcC, irot, clap])).transforms).toEqual([
      { kind: "rotate", quarterTurnsCounterclockwise: 1 },
      // After the turn the image is 6 by 8. The crop center moves right by 1 and up by 1.
      { kind: "crop", left: 3, top: 0, width: 2, height: 6 },
    ]);

    expect(readHevc(single([ispe(8, 6), hvcC, box("imir", [0]), irot])).transforms).toEqual([
      { kind: "mirror", swaps: "top-bottom" },
      { kind: "rotate", quarterTurnsCounterclockwise: 1 },
    ]);
  });

  it("reports images it cannot join as another coding, so the browser can still try them", () => {
    expect(outcome(writeHeif(changeItem(3, { type: "av01" })))).toBe("other");

    // The writer marks every property essential, and this one is unknown.
    expect(outcome(single([ispe(4, 4), hvcC, box("lsel", [0, 0])]))).toBe("other");
  });

  it("rejects a declared size over the limits before reading any image data", () => {
    expect(outcome(single([ispe(16_385, 1), hvcC]))).toBe("ImageTooLarge");
    expect(outcome(single([ispe(8193, 8192), hvcC]))).toBe("ImageTooLarge");
    expect(outcome(single([ispe(0xffffffff, 0xffffffff), hvcC]))).toBe("ImageTooLarge");
    // A 48-megapixel phone photo.
    expect(outcome(single([ispe(8064, 6048), hvcC]))).toBe("hevc");
  });

  it("rejects every truncation of a file", async () => {
    const files = await Promise.all(heicFixtureNames.map(readHeicFixture));

    for (const file of [...files, writeHeif(syntheticGrid)]) {
      const accepted: number[] = [];

      for (let length = 0; length < file.length; length += 1)
        if (outcome(file.slice(0, length)) !== "DamagedFile") accepted.push(length);

      expect(accepted).toEqual([]);
    }
  });

  it("survives every single-byte corruption without throwing or leaving the file", async () => {
    // This fixture has every box the other two have.
    for (const file of [await readHeicFixture("quad-rot90-exif.heic"), writeHeif(syntheticGrid)]) {
      const copy = file.slice();

      for (const [index, original] of file.entries()) {
        for (const value of [0, 0xff, original ^ 1]) {
          copy[index] = value;
          const result = readHeifImage(copy);

          if (Result.isSuccess(result) && result.success.coding === "hevc") {
            const { tiles, width, height } = result.success;
            const total = tiles.reduce((sum, tile) => sum + tile.data.length, 0);

            if (total > file.length || width * height > maxHeicPixels)
              throw new Error("Corrupt byte " + String(index) + " escaped the limits");
          }
        }

        copy[index] = original;
      }
    }
  });

  const good = writeHeif(syntheticGrid);

  const hostile: readonly (readonly [string, Uint8Array])[] = [
    ["a box shorter than its header", patchBox(good, "pitm", -8, uint(4, 7))],
    ["an open-ended box inside another box", patchBox(good, "pitm", -8, uint(4, 0))],
    ["a 64-bit size of zero", patchBox(good, "mdat", -8, [...uint(4, 1)])],
    [
      "a 64-bit size far past the file",
      Uint8Array.from([...good, ...uint(4, 1), 102, 114, 101, 101, ...uint(8, 2 ** 63)]),
    ],
    ["an extent past the file", writeHeif(changeItem(2, { extents: [[0xfffffff0, 2]] }))],
    ["an extent past idat", writeHeif(changeItem(1, { extents: [[4, 8]] }))],
    ["an empty extent", writeHeif(changeItem(2, { extents: [[0, 0]] }))],
    ["an item without extents", writeHeif(changeItem(2, { extents: [] }))],
    ["tiles that share bytes", writeHeif(changeItem(3, { extents: [[1, 2]] }))],
    [
      "one item with overlapping extents",
      writeHeif(
        changeItem(2, {
          extents: [
            [0, 2],
            [0, 1],
          ],
        }),
      ),
    ],
    [
      "a grid that contains itself",
      writeHeif({ ...syntheticGrid, tiles: { from: 1, to: [1, 2, 3, 4, 5, 6] } }),
    ],
    ["a grid that contains another grid", writeHeif(changeItem(4, { type: "grid" }))],
    [
      "a tile listed twice",
      writeHeif({ ...syntheticGrid, tiles: { from: 1, to: [2, 2, 3, 4, 5, 6] } }),
    ],
    [
      "a reference to a missing item",
      writeHeif({ ...syntheticGrid, tiles: { from: 1, to: [2, 3, 4, 5, 6, 99] } }),
    ],
    [
      "fewer tiles than the grid needs",
      writeHeif({ ...syntheticGrid, tiles: { from: 1, to: [2] } }),
    ],
    ["a grid without references", writeHeif({ ...syntheticGrid, tiles: { from: 9, to: [2] } })],
    [
      "a 256 by 256 grid",
      writeHeif({
        ...syntheticGrid,
        idat: [0, 0, 255, 255, 0, 10, 0, 7],
        tiles: { from: 1, to: Array.from({ length: 65_535 }, (_, index) => index) },
      }),
    ],
    [
      "tiles that do not cover the image",
      writeHeif({
        ...syntheticGrid,
        properties: [ispe(13, 7), ispe(4, 4), hvcC],
        idat: [0, 0, 1, 2, 0, 13, 0, 7],
      }),
    ],
    [
      "tiles completely outside the image",
      writeHeif({
        ...syntheticGrid,
        properties: [ispe(8, 7), ispe(4, 4), hvcC],
        idat: [0, 0, 1, 2, 0, 8, 0, 7],
      }),
    ],
    [
      "a grid size that differs from its size property",
      writeHeif({ ...syntheticGrid, idat: [0, 0, 1, 2, 0, 9, 0, 7] }),
    ],
    ["a property index past the list", writeHeif(changeItem(2, { properties: [2, 3, 9] }))],
    ["an image without a size", writeHeif(changeItem(2, { properties: [3] }))],
    ["an image without decoder setup", writeHeif(changeItem(2, { properties: [2] }))],
    ["an empty image", single([ispe(0, 4), hvcC])],
    ["a repeated rotation", single([ispe(4, 4), hvcC, box("irot", [1]), box("irot", [1])])],
    [
      "a crop with a zero denominator",
      single([ispe(4, 4), hvcC, box("clap", ...[2, 0, 2, 1, 0, 1, 0, 1].map((n) => uint(4, n)))]),
    ],
    [
      "a crop outside the image",
      single([ispe(4, 4), hvcC, box("clap", ...[4, 1, 4, 1, 1, 1, 0, 1].map((n) => uint(4, n)))]),
    ],
    ["a huge item count in iloc", patchBox(good, "iloc", 6, uint(2, 0xffff))],
    ["a huge item count in iinf", patchBox(good, "iinf", 4, uint(2, 0xffff))],
    ["a huge entry count in ipma", patchBox(good, "ipma", 4, uint(4, 0xffffffff))],
    ["a file without metadata", Uint8Array.from(good.subarray(0, 24))],
    ["a file that does not start with ftyp", Uint8Array.from(fullBox("meta", 0, 0))],
  ];

  it.each(hostile)("rejects %s", (_, bytes) => {
    const started = performance.now();

    expect(outcome(bytes)).toBe("DamagedFile");
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("does not loop over forged extents that take no space", () => {
    // Every offset and length field is zero bytes wide, so 65,535 extents fit in no space at all.
    const item = [...uint(2, 1), ...uint(2, 0), ...uint(2, 0xffff)];

    const iloc = fullBox(
      "iloc",
      0,
      0,
      [0, 0],
      uint(2, 32_000),
      Array.from({ length: 32_000 }, (_, id) => [...uint(2, id + 1), ...item.slice(2)]).flat(),
    );

    const start = Buffer.from(good).indexOf("iloc", 0, "latin1") - 4;
    const oldLength = Buffer.from(good).readUInt32BE(start);

    const bytes = Uint8Array.from([
      ...good.subarray(0, start),
      ...iloc,
      ...good.subarray(start + oldLength),
    ]);

    const meta = Buffer.from(bytes).indexOf("meta", 0, "latin1") - 4;
    bytes.set(uint(4, bytes.length - meta), meta);
    const started = performance.now();

    expect(outcome(bytes)).toBe("DamagedFile");
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
