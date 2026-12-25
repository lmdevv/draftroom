import { brotliCompressSync, constants, deflateSync } from "node:zlib";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import interWoff2Url from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?inline";
import serifWoff2Url from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2?inline";
import { decompressBrotliAsync } from "./brotli-decode.ts";
import {
  FontTableError,
  isDefaultOnOpenTypeFeature,
  isUserOpenTypeFeature,
  openTypeFeatureLabel,
  parseFeatureListTable,
  parseFontTables,
  parseFvarTable,
} from "./opentype-tables.ts";

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

function decodeDataUri(uri: string): Uint8Array {
  return Uint8Array.from(Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64"));
}

function buildFvarTable(
  axes: readonly {
    readonly tag: string;
    readonly min: number;
    readonly def: number;
    readonly max: number;
    readonly flags: number;
  }[],
): Uint8Array {
  const bytes = new Uint8Array(16 + axes.length * 20);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 1, false); // majorVersion
  view.setUint16(2, 0, false); // minorVersion
  view.setUint16(4, 16, false); // axesArrayOffset
  view.setUint16(6, 2, false); // reserved
  view.setUint16(8, axes.length, false); // axisCount
  view.setUint16(10, 20, false); // axisSize
  view.setUint16(12, 0, false); // instanceCount
  view.setUint16(14, 0, false); // instanceSize

  for (let i = 0; i < axes.length; i += 1) {
    const axis = axes[i];

    if (axis === undefined) continue;
    const base = 16 + i * 20;
    bytes.set(ascii(axis.tag), base);
    view.setInt32(base + 4, Math.round(axis.min * 65536), false);
    view.setInt32(base + 8, Math.round(axis.def * 65536), false);
    view.setInt32(base + 12, Math.round(axis.max * 65536), false);
    view.setUint16(base + 16, axis.flags, false);
    view.setUint16(base + 18, 256 + i, false);
  }

  return bytes;
}

function buildFeatureTable(tags: readonly string[]): Uint8Array {
  const featureListOffset = 10;
  const bytes = new Uint8Array(featureListOffset + 2 + tags.length * 6);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 1, false); // majorVersion
  view.setUint16(2, 0, false); // minorVersion
  view.setUint16(4, 0, false); // scriptListOffset
  view.setUint16(6, featureListOffset, false);
  view.setUint16(8, 0, false); // lookupListOffset
  view.setUint16(featureListOffset, tags.length, false);

  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i];

    if (tag === undefined) continue;
    const base = featureListOffset + 2 + i * 6;
    bytes.set(ascii(tag), base);
    view.setUint16(base + 4, 0, false);
  }

  return bytes;
}

function buildSfnt(
  tables: readonly { readonly tag: string; readonly data: Uint8Array }[],
): Uint8Array {
  const headerLen = 12 + tables.length * 16;
  const totalLen = headerLen + tables.reduce((sum, item) => sum + item.data.byteLength, 0);
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00010000, false);
  view.setUint16(4, tables.length, false);

  let dataOffset = headerLen;

  for (let i = 0; i < tables.length; i += 1) {
    const item = tables[i];

    if (item === undefined) continue;
    const rec = 12 + i * 16;
    out.set(ascii(item.tag), rec);
    view.setUint32(rec + 8, dataOffset, false);
    view.setUint32(rec + 12, item.data.byteLength, false);
    out.set(item.data, dataOffset);
    dataOffset += item.data.byteLength;
  }

  return out;
}

function buildWoff1(
  tables: readonly { readonly tag: string; readonly data: Uint8Array }[],
): Uint8Array {
  const compressed = tables.map((item) => {
    const deflated = new Uint8Array(deflateSync(item.data));

    return {
      tag: item.tag,
      origLength: item.data.byteLength,
      data: deflated.byteLength < item.data.byteLength ? deflated : item.data,
    };
  });

  const headerLen = 44 + compressed.length * 20;
  const totalLen = headerLen + compressed.reduce((sum, item) => sum + item.data.byteLength, 0);
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x774f4646, false); // wOFF
  view.setUint16(12, compressed.length, false);

  let dataOffset = headerLen;

  for (let i = 0; i < compressed.length; i += 1) {
    const item = compressed[i];

    if (item === undefined) continue;
    const rec = 44 + i * 20;
    out.set(ascii(item.tag), rec);
    view.setUint32(rec + 4, dataOffset, false);
    view.setUint32(rec + 8, item.data.byteLength, false);
    view.setUint32(rec + 12, item.origLength, false);
    out.set(item.data, dataOffset);
    dataOffset += item.data.byteLength;
  }

  return out;
}

function encodeBase128(value: number): number[] {
  const parts: number[] = [];
  let v = value;
  parts.push(v & 0x7f);
  v >>>= 7;

  while (v > 0) {
    parts.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }

  return parts.toReversed();
}

function buildWoff2(
  tables: readonly { readonly tag: string; readonly data: Uint8Array }[],
): Uint8Array {
  const knownIndex = new Map<string, number>([
    ["GPOS", 27],
    ["GSUB", 28],
    ["fvar", 47],
  ]);

  const dir: number[] = [];

  for (const item of tables) {
    const idx = knownIndex.get(item.tag);

    if (idx !== undefined) {
      dir.push(idx);
    } else {
      dir.push(63, ...ascii(item.tag));
    }

    dir.push(...encodeBase128(item.data.byteLength));
  }

  const rawLen = tables.reduce((sum, item) => sum + item.data.byteLength, 0);
  const raw = new Uint8Array(rawLen);
  let off = 0;

  for (const item of tables) {
    raw.set(item.data, off);
    off += item.data.byteLength;
  }

  const compressed = new Uint8Array(
    brotliCompressSync(raw, {
      params: { [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_FONT },
    }),
  );

  const out = new Uint8Array(48 + dir.length + compressed.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x774f4632, false); // wOF2
  view.setUint16(12, tables.length, false);
  view.setUint32(20, compressed.byteLength, false);
  out.set(dir, 48);
  out.set(compressed, 48 + dir.length);

  return out;
}

describe("OpenType fvar, GSUB and GPOS table parsing", () => {
  const sampleFvar = buildFvarTable([
    { tag: "wght", min: 100, def: 400, max: 900, flags: 0 },
    { tag: "opsz", min: 8, def: 14, max: 144, flags: 0 },
    { tag: "XOPQ", min: 27, def: 96, max: 175, flags: 1 }, // hidden axis
  ]);

  const sampleGsub = buildFeatureTable(["liga", "smcp", "tnum", "ss01", "ccmp", "liga"]);
  const sampleGpos = buildFeatureTable(["kern", "mark", "tnum"]);

  it("parses fvar axes including hidden flags and GSUB/GPOS feature lists directly", () => {
    const axes = parseFvarTable(sampleFvar);
    expect(axes).toEqual([
      { tag: "wght", min: 100, defaultValue: 400, max: 900, hidden: false },
      { tag: "opsz", min: 8, defaultValue: 14, max: 144, hidden: false },
      { tag: "XOPQ", min: 27, defaultValue: 96, max: 175, hidden: true },
    ]);

    expect(parseFeatureListTable(sampleGsub)).toEqual(["ccmp", "liga", "smcp", "ss01", "tnum"]);
    expect(parseFeatureListTable(sampleGpos)).toEqual(["kern", "mark", "tnum"]);
    expect(isUserOpenTypeFeature("smcp")).toBe(true);
    expect(isUserOpenTypeFeature("ccmp")).toBe(false);
    expect(isDefaultOnOpenTypeFeature("liga")).toBe(true);
    expect(isDefaultOnOpenTypeFeature("smcp")).toBe(false);
    expect(openTypeFeatureLabel("smcp")).toBe("Small caps");
    expect(openTypeFeatureLabel("ss02")).toBe("Stylistic set 2");
    expect(openTypeFeatureLabel("cv11")).toBe("Character variant 11");
  });

  it("extracts axes and deduplicated GSUB/GPOS features from SFNT, WOFF1 and WOFF2 containers", async () => {
    const tables = [
      { tag: "fvar", data: sampleFvar },
      { tag: "GSUB", data: sampleGsub },
      { tag: "GPOS", data: sampleGpos },
    ];

    const parsedList = await Promise.all(
      [buildSfnt(tables), buildWoff1(tables), buildWoff2(tables)].map((binary) =>
        Effect.runPromise(parseFontTables(binary)),
      ),
    );

    for (const parsed of parsedList) {
      expect(parsed.axes).toHaveLength(3);
      expect(parsed.axes.find((a) => a.tag === "XOPQ")?.hidden).toBe(true);
      expect(parsed.axes.find((a) => a.tag === "opsz")?.hidden).toBe(false);
      expect(parsed.features).toEqual(["ccmp", "kern", "liga", "mark", "smcp", "ss01", "tnum"]);
    }
  });

  it("parses real bundled Fontsource WOFF2 files and validates the pure-TS Brotli fallback", async () => {
    const interBytes = decodeDataUri(interWoff2Url);
    const serifBytes = decodeDataUri(serifWoff2Url);

    const [inter, serif] = await Promise.all([
      Effect.runPromise(parseFontTables(interBytes)),
      Effect.runPromise(parseFontTables(serifBytes)),
    ]);

    expect(
      inter.axes.some((axis) => axis.tag === "wght" && axis.min === 100 && axis.max === 900),
    ).toBe(true);
    expect(inter.features).toEqual(
      expect.arrayContaining(["calt", "frac", "kern", "pnum", "tnum"]),
    );

    expect(
      serif.axes.some((axis) => axis.tag === "wght" && axis.min === 200 && axis.max === 900),
    ).toBe(true);
    expect(serif.features).toEqual(
      expect.arrayContaining(["frac", "kern", "liga", "pnum", "tnum"]),
    );

    // Verify pure-TS Brotli fallback round-trips synthetic font-mode Brotli payload cleanly.
    const rawSample = buildSfnt([
      { tag: "fvar", data: sampleFvar },
      { tag: "GSUB", data: sampleGsub },
      { tag: "GPOS", data: sampleGpos },
    ]);

    const compressed = new Uint8Array(
      brotliCompressSync(rawSample, {
        params: { [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_FONT },
      }),
    );

    const decoded = await decompressBrotliAsync(compressed, rawSample.byteLength);
    expect(decoded).toBeDefined();
    expect(decoded?.byteLength).toBe(rawSample.byteLength);
    expect(Array.from(decoded ?? [])).toEqual(Array.from(rawSample));
  });

  it("returns typed FontTableError for truncated or unrecognized binaries", async () => {
    const errors = await Promise.all(
      [new Uint8Array([]), new Uint8Array([1, 2, 3, 4]), ascii("NOTAFONT123456")].map((bad) =>
        Effect.runPromise(Effect.flip(parseFontTables(bad))),
      ),
    );

    for (const error of errors) {
      expect(error).toBeInstanceOf(FontTableError);
    }
  });
});
