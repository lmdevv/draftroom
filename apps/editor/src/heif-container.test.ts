import { Result } from "effect";
import { describe, expect, it } from "vitest";
import { readHeicFixture } from "./heic-fixture.ts";
import {
  applyHeifTransforms,
  buildHevcCodecString,
  composeHeifTiles,
  maxHeicTiles,
  parseHeifContainer,
  type RgbaImage,
} from "./heif-container.ts";

function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;

  for (const part of parts) total += part.byteLength;

  const out = new Uint8Array(total);
  let offset = 0;

  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }

  return out;
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (ch) => ch.charCodeAt(0));
}

function u16(value: number): Uint8Array {
  const buf = new Uint8Array(2);
  new DataView(buf.buffer).setUint16(0, value, false);

  return buf;
}

function u32(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setUint32(0, value, false);

  return buf;
}

function i32(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  new DataView(buf.buffer).setInt32(0, value, false);

  return buf;
}

function u64(value: number): Uint8Array {
  const hi = Math.floor(value / 0x1_00_00_00_00);
  const lo = value >>> 0;

  return concatBytes(u32(hi), u32(lo));
}

function box(type: string, ...payloads: readonly Uint8Array[]): Uint8Array {
  const body = concatBytes(...payloads);

  return concatBytes(u32(8 + body.byteLength), ascii(type), body);
}

function box64(type: string, ...payloads: readonly Uint8Array[]): Uint8Array {
  const body = concatBytes(...payloads);

  return concatBytes(u32(1), ascii(type), u64(16 + body.byteLength), body);
}

function boxToEof(type: string, ...payloads: readonly Uint8Array[]): Uint8Array {
  const body = concatBytes(...payloads);

  return concatBytes(u32(0), ascii(type), body);
}

function fullBox(
  type: string,
  version: number,
  flags: number,
  ...payloads: readonly Uint8Array[]
): Uint8Array {
  const header = new Uint8Array([
    version & 0xff,
    (flags >> 16) & 0xff,
    (flags >> 8) & 0xff,
    flags & 0xff,
  ]);

  return box(type, header, ...payloads);
}

function makeHvcC(
  profileSpace = 0,
  tier = 0,
  profileIdc = 1,
  compatFlags = 0x60_00_00_00,
  constraints: readonly [number, number, number, number, number, number] = [0xb0, 0, 0, 0, 0, 0],
  levelIdc = 93,
): Uint8Array {
  const record = new Uint8Array(23);
  record[0] = 1;
  record[1] = ((profileSpace & 3) << 6) | ((tier & 1) << 5) | (profileIdc & 0x1f);
  new DataView(record.buffer).setUint32(2, compatFlags, false);
  record.set(constraints, 6);
  record[12] = levelIdc;
  record[21] = 0xff; // 4-byte NALU lengths
  record[22] = 0; // 0 arrays

  return record;
}

function makeSolidTile(
  width: number,
  height: number,
  color: readonly [number, number, number],
): RgbaImage {
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = color[0];
    rgba[i * 4 + 1] = color[1];
    rgba[i * 4 + 2] = color[2];
    rgba[i * 4 + 3] = 255;
  }

  return { width, height, rgba };
}

function makeQuadImage(width: number, height: number): RgbaImage {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const halfW = Math.floor(width / 2);
  const halfH = Math.floor(height / 2);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const right = x >= halfW;
      const bottom = y >= halfH;

      if (!right && !bottom) {
        // TL: Red
        rgba[idx] = 240;
        rgba[idx + 1] = 20;
        rgba[idx + 2] = 20;
      } else if (right && !bottom) {
        // TR: Green
        rgba[idx] = 20;
        rgba[idx + 1] = 220;
        rgba[idx + 2] = 20;
      } else if (!right && bottom) {
        // BL: Blue
        rgba[idx] = 20;
        rgba[idx + 1] = 20;
        rgba[idx + 2] = 240;
      } else {
        // BR: Yellow
        rgba[idx] = 240;
        rgba[idx + 1] = 230;
        rgba[idx + 2] = 20;
      }

      rgba[idx + 3] = 255;
    }
  }

  return { width, height, rgba };
}

function pixelAt(image: RgbaImage, x: number, y: number): readonly [number, number, number] {
  const idx = (y * image.width + x) * 4;

  return [image.rgba[idx] ?? 0, image.rgba[idx + 1] ?? 0, image.rgba[idx + 2] ?? 0];
}

function buildSyntheticGridHeic(options?: {
  readonly outputWidth?: number;
  readonly outputHeight?: number;
  readonly rows?: number;
  readonly columns?: number;
  readonly tileWidth?: number;
  readonly tileHeight?: number;
  readonly ilocVersion?: 1 | 2;
  readonly useBox64AndEof?: boolean;
  readonly transforms?: readonly ("clap" | "irot1" | "imir1")[];
}): Uint8Array {
  const rows = options?.rows ?? 2;
  const columns = options?.columns ?? 2;
  const tileWidth = options?.tileWidth ?? 32;
  const tileHeight = options?.tileHeight ?? 24;
  const outputWidth = options?.outputWidth ?? 56;
  const outputHeight = options?.outputHeight ?? 40;
  const ilocVersion = options?.ilocVersion ?? 1;
  const transforms = options?.transforms ?? [];
  const tileCount = rows * columns;

  const ftyp =
    options?.useBox64AndEof === true
      ? box64("ftyp", ascii("heic"), u32(0), ascii("mif1"), ascii("heic"))
      : box("ftyp", ascii("heic"), u32(0), ascii("mif1"), ascii("heic"));

  const hdlr = fullBox(
    "hdlr",
    0,
    0,
    u32(0),
    ascii("pict"),
    u32(0),
    u32(0),
    u32(0),
    new Uint8Array([0]),
  );

  const pitm = fullBox("pitm", ilocVersion === 2 ? 1 : 0, 0, ilocVersion === 2 ? u32(1) : u16(1));

  const infeBoxes: Uint8Array[] = [
    fullBox(
      "infe",
      ilocVersion === 2 ? 3 : 2,
      0,
      ilocVersion === 2 ? u32(1) : u16(1),
      u16(0),
      ascii("grid"),
      new Uint8Array([0]),
    ),
  ];

  for (let i = 0; i < tileCount; i += 1) {
    const id = i + 2;

    infeBoxes.push(
      fullBox(
        "infe",
        ilocVersion === 2 ? 3 : 2,
        1, // hidden tile item
        ilocVersion === 2 ? u32(id) : u16(id),
        u16(0),
        ascii("hvc1"),
        new Uint8Array([0]),
      ),
    );
  }

  const iinf = fullBox(
    "iinf",
    ilocVersion === 2 ? 1 : 0,
    0,
    ilocVersion === 2 ? u32(1 + tileCount) : u16(1 + tileCount),
    ...infeBoxes,
  );

  // ImageGrid payload stored inside idat (construction_method = 1).
  const gridPayload = concatBytes(
    new Uint8Array([0, 0, rows - 1, columns - 1]),
    u16(outputWidth),
    u16(outputHeight),
  );

  const idat = box("idat", gridPayload);

  // iref dimg: primary item 1 references tiles 2..(1 + tileCount).
  const irefVersion = ilocVersion === 2 ? 1 : 0;

  const dimgTargets = Array.from({ length: tileCount }, (_, i) =>
    irefVersion === 1 ? u32(i + 2) : u16(i + 2),
  );

  const dimgBox = box("dimg", irefVersion === 1 ? u32(1) : u16(1), u16(tileCount), ...dimgTargets);

  const iref = fullBox("iref", irefVersion, 0, dimgBox);

  // ipco: 1 = tile ispe, 2 = hvcC, 3 = grid ispe, 4+ = optional transforms.
  const propBoxes: Uint8Array[] = [
    fullBox("ispe", 0, 0, u32(tileWidth), u32(tileHeight)),
    box("hvcC", makeHvcC()),
    fullBox("ispe", 0, 0, u32(outputWidth), u32(outputHeight)),
  ];

  const primaryPropIndices: number[] = [3];

  for (const transform of transforms) {
    const nextIndex = propBoxes.length + 1;

    if (transform === "clap") {
      // Crop 40x28 shifted (+4, +2) from center.
      propBoxes.push(box("clap", u32(40), u32(1), u32(28), u32(1), i32(4), u32(1), i32(2), u32(1)));
    } else if (transform === "irot1") {
      propBoxes.push(box("irot", new Uint8Array([1])));
    } else {
      propBoxes.push(box("imir", new Uint8Array([1])));
    }

    primaryPropIndices.push(nextIndex);
  }

  const ipco = box("ipco", ...propBoxes);

  // ipma: grid item 1 gets its properties in exact order; each tile gets [1 (tile ispe), 2 (hvcC)].
  const ipmaEntries: Uint8Array[] = [
    concatBytes(
      ilocVersion === 2 ? u32(1) : u16(1),
      new Uint8Array([primaryPropIndices.length, ...primaryPropIndices]),
    ),
  ];

  for (let i = 0; i < tileCount; i += 1) {
    const id = i + 2;

    ipmaEntries.push(
      concatBytes(ilocVersion === 2 ? u32(id) : u16(id), new Uint8Array([2, 1, 0x80 | 2])),
    );
  }

  const ipma = fullBox("ipma", ilocVersion === 2 ? 1 : 0, 0, u32(1 + tileCount), ...ipmaEntries);
  const iprp = box("iprp", ipco, ipma);

  const tilePayloads = Array.from(
    { length: tileCount },
    (_, i) => new Uint8Array([0x00, 0x00, 0x00, 0x04, 0xaa, 0xbb, 0xcc, i]),
  );

  // Two-pass build so iloc file offsets point directly into mdat.
  const buildIloc = (mdatPayloadOffset: number): Uint8Array => {
    const offsetLenByte = ilocVersion === 2 ? 0x88 : 0x44;
    const encodeNum = (val: number) => (ilocVersion === 2 ? u64(val) : u32(val));
    const entries: Uint8Array[] = [];

    // Item 1 (grid) in idat (construction_method = 1).
    entries.push(
      concatBytes(
        ilocVersion === 2 ? u32(1) : u16(1),
        u16(1), // construction_method = 1 (idat)
        u16(0), // data_reference_index = 0
        u16(1), // extent_count = 1
        encodeNum(0),
        encodeNum(gridPayload.byteLength),
      ),
    );

    let cursor = mdatPayloadOffset;

    for (let i = 0; i < tileCount; i += 1) {
      const payload = tilePayloads[i];
      const len = payload?.byteLength ?? 0;

      entries.push(
        concatBytes(
          ilocVersion === 2 ? u32(i + 2) : u16(i + 2),
          u16(0), // construction_method = 0 (file offset)
          u16(0),
          u16(1),
          encodeNum(cursor),
          encodeNum(len),
        ),
      );

      cursor += len;
    }

    return fullBox(
      "iloc",
      ilocVersion,
      0,
      new Uint8Array([offsetLenByte, 0x00]),
      ilocVersion === 2 ? u32(1 + tileCount) : u16(1 + tileCount),
      ...entries,
    );
  };

  const dummyIloc = buildIloc(0);
  const dummyMeta = fullBox("meta", 0, 0, hdlr, pitm, iinf, iref, iprp, idat, dummyIloc);
  const mdatHeaderSize = 8;
  const mdatPayloadOffset = ftyp.byteLength + dummyMeta.byteLength + mdatHeaderSize;
  const realIloc = buildIloc(mdatPayloadOffset);
  const meta = fullBox("meta", 0, 0, hdlr, pitm, iinf, iref, iprp, idat, realIloc);

  const mdat =
    options?.useBox64AndEof === true
      ? boxToEof("mdat", ...tilePayloads)
      : box("mdat", ...tilePayloads);

  return concatBytes(ftyp, meta, mdat);
}

describe("heif-container", () => {
  it("builds ISO 14496-15 codec strings from hvcC records and rejects malformed ones", () => {
    expect(buildHevcCodecString(makeHvcC(0, 0, 1, 0x60_00_00_00, [0xb0, 0, 0, 0, 0, 0], 93))).toBe(
      "hvc1.1.6.L93.B0",
    );

    expect(buildHevcCodecString(makeHvcC(0, 0, 2, 0x20_00_00_00, [0, 0, 0, 0, 0, 0], 120))).toBe(
      "hvc1.2.4.L120",
    );

    expect(
      buildHevcCodecString(makeHvcC(1, 1, 4, 0x08_00_00_00, [0x90, 0x00, 0x04, 0, 0, 0], 150)),
    ).toBe("hvc1.A4.10.H150.90.0.4");

    // Too short
    expect(buildHevcCodecString(new Uint8Array(22))).toBeUndefined();

    // Wrong configurationVersion
    const wrongVer = makeHvcC();
    wrongVer[0] = 2;
    expect(buildHevcCodecString(wrongVer)).toBeUndefined();

    // Truncated NAL array table
    const truncatedNalu = makeHvcC();
    truncatedNalu[22] = 1;
    expect(buildHevcCodecString(truncatedNalu)).toBeUndefined();
  });

  it("parses the three real HEIC/HEIF fixtures with transforms and ignores Exif orientation", async () => {
    const normal = parseHeifContainer(await readHeicFixture("quad-normal.heic"));
    expect(Result.isSuccess(normal)).toBe(true);

    if (Result.isSuccess(normal)) {
      expect(normal.success.kind).toBe("single");

      if (normal.success.kind === "single") {
        expect(normal.success.width).toBe(64);
        expect(normal.success.height).toBe(48);
        expect(normal.success.tile.codec).toBe("hvc1.1.6.L30.90");
        expect(normal.success.tile.hvcC.byteLength).toBeGreaterThan(23);
        expect(normal.success.tile.data.byteLength).toBe(108);
        expect(normal.success.transforms).toEqual([]);
      }
    }

    const rotated = parseHeifContainer(await readHeicFixture("quad-rot90-exif.heic"));
    expect(Result.isSuccess(rotated)).toBe(true);

    if (Result.isSuccess(rotated)) {
      expect(rotated.success.kind).toBe("single");

      if (rotated.success.kind === "single") {
        expect(rotated.success.width).toBe(64);
        expect(rotated.success.height).toBe(48);
        expect(rotated.success.tile.codec).toBe("hvc1.1.6.L30.90");
        // Exif item exists in the file but only the container's irot=1 is emitted.
        expect(rotated.success.transforms).toEqual([{ kind: "irot", angle: 1 }]);
      }
    }

    const mirrored = parseHeifContainer(await readHeicFixture("quad-mirror.heif"));
    expect(Result.isSuccess(mirrored)).toBe(true);

    if (Result.isSuccess(mirrored)) {
      expect(mirrored.success.kind).toBe("single");

      if (mirrored.success.kind === "single") {
        expect(mirrored.success.width).toBe(64);
        expect(mirrored.success.height).toBe(48);
        expect(mirrored.success.transforms).toEqual([{ kind: "imir", axis: 1 }]);
      }
    }
  });

  it("parses synthetic grid containers (iloc v1/v2, idat method 1, box size 0 & 64-bit) and composes tiles cropped to output size", () => {
    for (const ilocVersion of [1, 2] as const) {
      const container = buildSyntheticGridHeic({
        ilocVersion,
        useBox64AndEof: ilocVersion === 2,
        outputWidth: 56,
        outputHeight: 40,
        tileWidth: 32,
        tileHeight: 24,
      });

      const parsed = parseHeifContainer(container);
      expect(Result.isSuccess(parsed)).toBe(true);

      if (Result.isSuccess(parsed)) {
        expect(parsed.success.kind).toBe("grid");

        if (parsed.success.kind === "grid") {
          expect(parsed.success.rows).toBe(2);
          expect(parsed.success.columns).toBe(2);
          expect(parsed.success.outputWidth).toBe(56);
          expect(parsed.success.outputHeight).toBe(40);
          expect(parsed.success.tiles).toHaveLength(4);
          expect(parsed.success.tiles[0]?.codec).toBe("hvc1.1.6.L93.B0");

          // Distinct colored tiles: TL=Red, TR=Green, BL=Blue, BR=Yellow.
          const decodedTiles = [
            makeSolidTile(32, 24, [240, 10, 10]),
            makeSolidTile(32, 24, [10, 220, 10]),
            makeSolidTile(32, 24, [10, 10, 240]),
            makeSolidTile(32, 24, [240, 230, 10]),
          ];

          const composed = composeHeifTiles(parsed.success, decodedTiles);
          expect(Result.isSuccess(composed)).toBe(true);

          if (Result.isSuccess(composed)) {
            expect(composed.success.width).toBe(56);
            expect(composed.success.height).toBe(40);
            expect(pixelAt(composed.success, 5, 5)).toEqual([240, 10, 10]);
            expect(pixelAt(composed.success, 55, 5)).toEqual([10, 220, 10]);
            expect(pixelAt(composed.success, 5, 39)).toEqual([10, 10, 240]);
            expect(pixelAt(composed.success, 55, 39)).toEqual([240, 230, 10]);
          }
        }
      }
    }
  });

  it("applies clap, irot, and imir in exact ipma order once", () => {
    const quad = makeQuadImage(64, 48);

    // irot=1 (90 CCW) -> 48x64: TL=Green, TR=Yellow, BL=Red, BR=Blue
    const rot90 = applyHeifTransforms(quad, [{ kind: "irot", angle: 1 }]);
    expect(Result.isSuccess(rot90)).toBe(true);

    if (Result.isSuccess(rot90)) {
      expect(rot90.success.width).toBe(48);
      expect(rot90.success.height).toBe(64);
      expect(pixelAt(rot90.success, 8, 8)).toEqual([20, 220, 20]);
      expect(pixelAt(rot90.success, 40, 8)).toEqual([240, 230, 20]);
      expect(pixelAt(rot90.success, 8, 56)).toEqual([240, 20, 20]);
      expect(pixelAt(rot90.success, 40, 56)).toEqual([20, 20, 240]);
    }

    // imir=1 (horizontal flip) -> 64x48: TL=Green, TR=Red, BL=Yellow, BR=Blue
    const mirrorH = applyHeifTransforms(quad, [{ kind: "imir", axis: 1 }]);
    expect(Result.isSuccess(mirrorH)).toBe(true);

    if (Result.isSuccess(mirrorH)) {
      expect(pixelAt(mirrorH.success, 8, 8)).toEqual([20, 220, 20]);
      expect(pixelAt(mirrorH.success, 56, 8)).toEqual([240, 20, 20]);
      expect(pixelAt(mirrorH.success, 8, 40)).toEqual([240, 230, 20]);
      expect(pixelAt(mirrorH.success, 56, 40)).toEqual([20, 20, 240]);
    }

    // imir=0 (vertical flip) -> 64x48: TL=Blue, TR=Yellow, BL=Red, BR=Green
    const mirrorV = applyHeifTransforms(quad, [{ kind: "imir", axis: 0 }]);
    expect(Result.isSuccess(mirrorV)).toBe(true);

    if (Result.isSuccess(mirrorV)) {
      expect(pixelAt(mirrorV.success, 8, 8)).toEqual([20, 20, 240]);
      expect(pixelAt(mirrorV.success, 56, 8)).toEqual([240, 230, 20]);
      expect(pixelAt(mirrorV.success, 8, 40)).toEqual([240, 20, 20]);
      expect(pixelAt(mirrorV.success, 56, 40)).toEqual([20, 220, 20]);
    }

    // Grid container with clap -> irot1 -> imir1 vs imir1 -> irot1 produces distinct quadrants.
    const orderA = parseHeifContainer(
      buildSyntheticGridHeic({ transforms: ["clap", "irot1", "imir1"] }),
    );

    const orderB = parseHeifContainer(
      buildSyntheticGridHeic({ transforms: ["clap", "imir1", "irot1"] }),
    );

    expect(Result.isSuccess(orderA)).toBe(true);
    expect(Result.isSuccess(orderB)).toBe(true);

    const tiles = [
      makeSolidTile(32, 24, [240, 10, 10]),
      makeSolidTile(32, 24, [10, 220, 10]),
      makeSolidTile(32, 24, [10, 10, 240]),
      makeSolidTile(32, 24, [240, 230, 10]),
    ];

    if (Result.isSuccess(orderA) && Result.isSuccess(orderB)) {
      const outA = composeHeifTiles(orderA.success, tiles);
      const outB = composeHeifTiles(orderB.success, tiles);
      expect(Result.isSuccess(outA)).toBe(true);
      expect(Result.isSuccess(outB)).toBe(true);

      if (Result.isSuccess(outA) && Result.isSuccess(outB)) {
        // clap produces 40x28 (left=12, top=8 of 56x40), then irot1 swaps to 28x40.
        expect(outA.success.width).toBe(28);
        expect(outA.success.height).toBe(40);
        expect(outB.success.width).toBe(28);
        expect(outB.success.height).toBe(40);
        // irot1 then imir1 vs imir1 then irot1 flips the top-left quadrant between Yellow and Red.
        expect(pixelAt(outA.success, 2, 2)).not.toEqual(pixelAt(outB.success, 2, 2));
      }
    }
  });

  it("rejects hostile and untrusted inputs with DamagedFile or ImageTooLarge without hanging", async () => {
    const valid = await readHeicFixture("quad-normal.heic");

    // 1. Truncated boxes at several cut points
    for (const cut of [4, 10, 24, 30, 100, valid.byteLength - 1]) {
      const res = parseHeifContainer(valid.subarray(0, cut));
      expect(Result.isFailure(res)).toBe(true);

      if (Result.isFailure(res)) expect(res.failure).toBe("DamagedFile");
    }

    // 2. Box size 2..7 (illegal)
    const badSmallSize = concatBytes(u32(5), ascii("ftyp"), ascii("heic"), u32(0));
    expect(parseHeifContainer(badSmallSize)).toEqual(Result.fail("DamagedFile"));

    // 3. 64-bit box size overflow / too small / beyond EOF
    const bad64Small = concatBytes(u32(1), ascii("ftyp"), u64(12), ascii("heic"));
    expect(parseHeifContainer(bad64Small)).toEqual(Result.fail("DamagedFile"));

    const bad64Overflow = concatBytes(
      u32(1),
      ascii("ftyp"),
      u32(0xff_ff_ff_ff),
      u32(0xff_ff_ff_ff),
    );

    expect(parseHeifContainer(bad64Overflow)).toEqual(Result.fail("DamagedFile"));

    const bad64PastEof = concatBytes(u32(1), ascii("ftyp"), u64(9999), ascii("heic"), u32(0));
    expect(parseHeifContainer(bad64PastEof)).toEqual(Result.fail("DamagedFile"));

    // 4. Overlapping extents in iloc
    const ftyp = box("ftyp", ascii("heic"), u32(0), ascii("mif1"), ascii("heic"));

    const hdlr = fullBox(
      "hdlr",
      0,
      0,
      u32(0),
      ascii("pict"),
      u32(0),
      u32(0),
      u32(0),
      new Uint8Array([0]),
    );

    const pitm = fullBox("pitm", 0, 0, u16(1));

    const iinf = fullBox(
      "iinf",
      0,
      0,
      u16(1),
      fullBox("infe", 2, 0, u16(1), u16(0), ascii("hvc1"), new Uint8Array([0])),
    );

    const iprp = box(
      "iprp",
      box("ipco", fullBox("ispe", 0, 0, u32(64), u32(48)), box("hvcC", makeHvcC())),
      fullBox("ipma", 0, 0, u32(1), u16(1), new Uint8Array([2, 1, 0x82])),
    );

    const overlappingIloc = fullBox(
      "iloc",
      0,
      0,
      new Uint8Array([0x44, 0x00]),
      u16(1),
      u16(1),
      u16(0),
      u16(2), // two extents overlapping at [0, 12) and [6, 18)
      u32(0),
      u32(12),
      u32(6),
      u32(12),
    );

    const overlappingFile = concatBytes(
      ftyp,
      fullBox("meta", 0, 0, hdlr, pitm, iinf, iprp, overlappingIloc),
      box("mdat", new Uint8Array(64)),
    );

    expect(parseHeifContainer(overlappingFile)).toEqual(Result.fail("DamagedFile"));

    // 5. Out-of-range extent in iloc
    const oobIloc = fullBox(
      "iloc",
      0,
      0,
      new Uint8Array([0x44, 0x00]),
      u16(1),
      u16(1),
      u16(0),
      u16(1),
      u32(50_000),
      u32(100),
    );

    const oobFile = concatBytes(ftyp, fullBox("meta", 0, 0, hdlr, pitm, iinf, iprp, oobIloc));
    expect(parseHeifContainer(oobFile)).toEqual(Result.fail("DamagedFile"));

    // 6. Cyclic dimg references (1 -> 2 -> 1)
    const cyclicIinf = fullBox(
      "iinf",
      0,
      0,
      u16(2),
      fullBox("infe", 2, 0, u16(1), u16(0), ascii("iden"), new Uint8Array([0])),
      fullBox("infe", 2, 0, u16(2), u16(0), ascii("iden"), new Uint8Array([0])),
    );

    const cyclicIref = fullBox(
      "iref",
      0,
      0,
      box("dimg", u16(1), u16(1), u16(2)),
      box("dimg", u16(2), u16(1), u16(1)),
    );

    const emptyIloc = fullBox("iloc", 0, 0, new Uint8Array([0x44, 0x00]), u16(0));

    const cyclicFile = concatBytes(
      ftyp,
      fullBox("meta", 0, 0, hdlr, pitm, cyclicIinf, cyclicIref, iprp, emptyIloc),
    );

    expect(parseHeifContainer(cyclicFile)).toEqual(Result.fail("DamagedFile"));

    // 7. Huge iinf entry count
    const hugeIinf = fullBox("iinf", 1, 0, u32(0x7f_ff_ff_ff));

    const hugeCountFile = concatBytes(
      ftyp,
      fullBox("meta", 0, 0, hdlr, pitm, hugeIinf, iprp, emptyIloc),
    );

    expect(parseHeifContainer(hugeCountFile)).toEqual(Result.fail("DamagedFile"));

    // 8. Tile count over cap (256x256 = 65536 > maxHeicTiles)
    const hugeGridPayload = concatBytes(new Uint8Array([0, 0, 255, 255]), u16(256), u16(256));

    const hugeGridIinf = fullBox(
      "iinf",
      0,
      0,
      u16(1),
      fullBox("infe", 2, 0, u16(1), u16(0), ascii("grid"), new Uint8Array([0])),
    );

    const hugeGridIloc = fullBox(
      "iloc",
      1,
      0,
      new Uint8Array([0x44, 0x00]),
      u16(1),
      u16(1),
      u16(1),
      u16(0),
      u16(1),
      u32(0),
      u32(hugeGridPayload.byteLength),
    );

    const hugeGridFile = concatBytes(
      ftyp,
      fullBox(
        "meta",
        0,
        0,
        hdlr,
        pitm,
        hugeGridIinf,
        iprp,
        box("idat", hugeGridPayload),
        hugeGridIloc,
      ),
    );

    expect(maxHeicTiles).toBe(512);
    expect(parseHeifContainer(hugeGridFile)).toEqual(Result.fail("DamagedFile"));

    // 9. Oversized ispe rejected BEFORE decoding with ImageTooLarge
    const hugeIspeIprp = box(
      "iprp",
      box("ipco", fullBox("ispe", 0, 0, u32(20_000), u32(48)), box("hvcC", makeHvcC())),
      fullBox("ipma", 0, 0, u32(1), u16(1), new Uint8Array([2, 1, 0x82])),
    );

    const validIloc = fullBox(
      "iloc",
      0,
      0,
      new Uint8Array([0x44, 0x00]),
      u16(1),
      u16(1),
      u16(0),
      u16(1),
      u32(0),
      u32(4),
    );

    const hugeIspeFile = concatBytes(
      ftyp,
      fullBox("meta", 0, 0, hdlr, pitm, iinf, hugeIspeIprp, validIloc),
    );

    expect(parseHeifContainer(hugeIspeFile)).toEqual(Result.fail("ImageTooLarge"));
  });
});
