import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const fixturesDir = resolve(import.meta.dirname, "../e2e/fixtures");

/** Names of the real ffmpeg-encoded fixtures. */
export const heicFixtureNames = [
  "quad-normal.heic",
  "quad-rot90-exif.heic",
  "quad-mirror.heif",
] as const;

/** Read a real ffmpeg-encoded HEIC/HEIF test fixture from disk for unit tests. */
export async function readHeicFixture(name: (typeof heicFixtureNames)[number]) {
  return new Uint8Array(await readFile(resolve(fixturesDir, name)));
}

type Bytes = readonly number[];

/** Big-endian unsigned integer of `size` bytes. Negative values wrap, as in two's complement. */
export function uint(size: number, value: number): Bytes {
  const bytes: number[] = [];
  let rest = value < 0 ? value + 256 ** size : value;

  for (let index = 0; index < size; index += 1) {
    bytes.unshift(rest % 256);
    rest = Math.floor(rest / 256);
  }

  return bytes;
}

/** An ISO-BMFF box with a 32-bit size. */
export function box(type: string, ...parts: readonly Bytes[]): Bytes {
  const payload = parts.flat();

  return [
    ...uint(4, payload.length + 8),
    ...Array.from(type, (char) => char.charCodeAt(0)),
    ...payload,
  ];
}

/** An ISO-BMFF box that starts with a version and flags. */
export function fullBox(
  type: string,
  version: number,
  flags: number,
  ...parts: readonly Bytes[]
): Bytes {
  return box(type, uint(1, version), uint(3, flags), ...parts);
}

/** Image size property. */
export function ispe(width: number, height: number): Bytes {
  return fullBox("ispe", 0, 0, uint(4, width), uint(4, height));
}

/** HEVC setup property for the Main Still Picture profile at level 3, with no parameter sets. */
export const hvcC = box(
  "hvcC",
  [1, 0x03, 0x70, 0, 0, 0, 0xb0, 0, 0, 0, 0, 0, 90, 0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8, 0, 0, 0x0f, 0],
);

/** One item of a synthetic HEIF file. Properties are 1-based indexes into the file's list. */
export type SyntheticItem = {
  readonly id: number;
  readonly type: string;
  readonly properties: readonly number[];
  /** Byte ranges in `mdat`, or in `idat` when `inline` is true. */
  readonly extents: readonly (readonly [offset: number, length: number])[];
  readonly inline?: boolean;
};

/** Parts of a synthetic HEIF file. Tests override single fields to make hostile ones. */
export type SyntheticHeif = {
  readonly primary: number;
  readonly items: readonly SyntheticItem[];
  readonly properties: readonly Bytes[];
  readonly tiles: { readonly from: number; readonly to: readonly number[] };
  readonly mdat: Bytes;
  readonly idat: Bytes;
  readonly locationVersion: 0 | 1 | 2;
};

const ftyp = box(
  "ftyp",
  ...["heic", "\0\0\0\0", "mif1", "heic"].map((text) =>
    Array.from(text, (char) => char.charCodeAt(0)),
  ),
);

/** Serialize a synthetic HEIF file. `mdat` comes before `meta`, so its offsets are fixed. */
export function writeHeif(file: SyntheticHeif): Uint8Array {
  const { locationVersion: version } = file;
  const idBytes = version === 2 ? 4 : 2;
  const mediaStart = ftyp.length + 8;

  const locations = file.items.map((item) => [
    ...uint(idBytes, item.id),
    ...(version === 0 ? [] : uint(2, item.inline === true ? 1 : 0)),
    ...uint(2, 0),
    ...uint(4, item.inline === true ? 0 : mediaStart),
    ...uint(2, item.extents.length),
    ...item.extents.flatMap(([offset, length]) => [...uint(4, offset), ...uint(4, length)]),
  ]);

  const infos = file.items.map((item) =>
    fullBox(
      "infe",
      2,
      0,
      uint(2, item.id),
      uint(2, 0),
      Array.from(item.type, (char) => char.charCodeAt(0)),
      [0],
    ),
  );

  const associations = file.items.map((item) => [
    ...uint(2, item.id),
    item.properties.length,
    ...item.properties.map((index) => index | 0x80),
  ]);

  return Uint8Array.from([
    ...ftyp,
    ...box("mdat", file.mdat),
    ...fullBox(
      "meta",
      0,
      0,
      fullBox(
        "hdlr",
        0,
        0,
        uint(4, 0),
        Array.from("pict", (char) => char.charCodeAt(0)),
        [...uint(8, 0), ...uint(4, 0), 0],
      ),
      fullBox("pitm", 0, 0, uint(2, file.primary)),
      fullBox("iinf", 0, 0, uint(2, infos.length), ...infos),
      fullBox("iloc", version, 0, [0x44, 0x40], uint(idBytes, file.items.length), ...locations),
      fullBox(
        "iref",
        0,
        0,
        box(
          "dimg",
          uint(2, file.tiles.from),
          uint(2, file.tiles.to.length),
          ...file.tiles.to.map((id) => uint(2, id)),
        ),
      ),
      box(
        "iprp",
        box("ipco", ...file.properties),
        fullBox("ipma", 0, 0, uint(4, file.items.length), ...associations),
      ),
      box("idat", file.idat),
    ),
  ]);
}

/**
 * A 3 by 2 grid of 4 by 4 tiles, cropped to 10 by 7. Tile `n` holds the bytes `[n, n]`, and
 * `fillTileDecoder` paints it with that number.
 */
export const syntheticGrid: SyntheticHeif = {
  primary: 1,
  items: [
    { id: 1, type: "grid", properties: [1], extents: [[0, 8]], inline: true },
    ...[1, 2, 3, 4, 5, 6].map((tile): SyntheticItem => ({
      id: tile + 1,
      type: "hvc1",
      properties: [2, 3],
      extents: [[(tile - 1) * 2, 2]],
    })),
  ],
  properties: [ispe(10, 7), ispe(4, 4), hvcC],
  tiles: { from: 1, to: [2, 3, 4, 5, 6, 7] },
  mdat: [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6],
  idat: [0, 0, 1, 2, 0, 10, 0, 7],
  locationVersion: 1,
};
