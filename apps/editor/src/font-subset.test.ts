import { describe, expect, it } from "vitest";
import {
  buildSfnt,
  packTtc,
  unpackSfnt,
  readVariableTtf,
} from "../../desktop/src/ttc-test-fixture.ts";
import { fontEmbedding, isFontCollection, subsetFont } from "./font-subset.ts";

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function table(font: Uint8Array, tag: string): Uint8Array {
  const found = unpackSfnt(font).tables.get(tag);

  if (found === undefined) throw new Error("No " + tag + " table");

  return found;
}

/** The outline data of every glyph, read by its own number. */
function outlines(font: Uint8Array): readonly string[] {
  const loca = viewOf(table(font, "loca"));
  const glyf = table(font, "glyf");
  const count = viewOf(table(font, "maxp")).getUint16(4, false);
  const long = viewOf(table(font, "head")).getUint16(50, false) === 1;

  const at = (glyph: number) =>
    long ? loca.getUint32(glyph * 4, false) : loca.getUint16(glyph * 2, false) * 2;

  return Array.from({ length: count }, (_, glyph) =>
    Buffer.from(glyf.subarray(at(glyph), at(glyph + 1))).toString("hex"),
  );
}

const drawnGlyphs = (font: Uint8Array) => outlines(font).filter((outline) => outline !== "").length;

/** The characters of a subset with their glyphs. It has a single table of format 12. */
function characterMap(font: Uint8Array): ReadonlyMap<string, number> {
  const cmap = viewOf(table(font, "cmap"));

  return new Map(
    Array.from({ length: cmap.getUint32(24, false) }, (_, index) => [
      String.fromCodePoint(cmap.getUint32(28 + index * 12, false)),
      cmap.getUint32(36 + index * 12, false),
    ]),
  );
}

function withLicense(font: Uint8Array, rights: number): Uint8Array {
  const { sfntVersion, tables } = unpackSfnt(font);
  const os2 = tables.get("OS/2");

  if (os2 === undefined) throw new Error("No OS/2 table");
  viewOf(os2).setUint16(8, rights, false);

  return buildSfnt(sfntVersion, tables);
}

const byte = (...values: readonly number[]) => Uint8Array.from(values);

function joined(...parts: readonly Uint8Array[]): Uint8Array {
  return new Uint8Array(Buffer.concat(parts));
}

/** A CFF INDEX with offsets of two bytes. */
function cffIndex(items: readonly Uint8Array[]): Uint8Array {
  if (items.length === 0) return byte(0, 0);
  const offsets = [1];

  for (const item of items) offsets.push((offsets.at(-1) ?? 1) + item.byteLength);

  return joined(
    byte(items.length >> 8, items.length & 255, 2),
    ...offsets.map((offset) => byte(offset >> 8, offset & 255)),
    ...items,
  );
}

/** Give a font CFF outlines: 100 bytes for each glyph, then private data that must move along. */
function withCffOutlines(font: Uint8Array) {
  const { tables } = unpackSfnt(font);
  const count = viewOf(table(font, "maxp")).getUint16(4, false);
  const glyphs = Array.from({ length: count }, (_, glyph) => new Uint8Array(100).fill(glyph % 200));
  const charStrings = cffIndex(glyphs);
  const privateData = byte(139, 20, 140, 21);
  const operand = (value: number) => byte(29, value >>> 24, value >>> 16, value >>> 8, value);

  const build = (outlineStart: number, privateStart: number) =>
    joined(
      byte(1, 0, 4, 2),
      cffIndex([new TextEncoder().encode("Test")]),
      cffIndex([
        joined(
          operand(outlineStart),
          byte(17),
          operand(privateData.byteLength),
          operand(privateStart),
          byte(18),
        ),
      ]),
      cffIndex([]),
      cffIndex([]),
    );

  const start = build(0, 0).byteLength;
  const cff = joined(build(start, start + charStrings.byteLength), charStrings, privateData);

  for (const tag of ["glyf", "loca", "gvar", "fvar"]) tables.delete(tag);
  tables.set("CFF ", cff);

  return { font: buildSfnt(0x4f54544f, tables), start, privateData, count };
}

describe("subsets of installed fonts", () => {
  it("keeps the outlines of the used characters and drops the others", async () => {
    const whole = await readVariableTtf();
    const subset = subsetFont(whole, "Häfen");

    if (subset === undefined) throw new Error("Expected a subset");
    const before = outlines(whole);
    const after = outlines(subset);
    const map = characterMap(subset);
    expect([...map.keys()].toSorted().join("")).toBe("Hefnä");
    expect(after).toHaveLength(before.length);

    for (const glyph of map.values()) expect(after[glyph]).toBe(before[glyph]);
    expect(drawnGlyphs(subset)).toBeLessThan(before.length / 4);
    expect(subset.byteLength).toBeLessThan(whole.byteLength / 2);
  });

  it("keeps the axes of a variable font", async () => {
    const whole = await readVariableTtf();
    const subset = subsetFont(whole, "Harbor");

    if (subset === undefined) throw new Error("Expected a subset");
    expect(table(subset, "fvar")).toEqual(table(whole, "fvar"));
    expect(table(subset, "gvar").byteLength).toBeGreaterThan(1000);
    expect(table(subset, "gvar").byteLength).toBeLessThan(table(whole, "gvar").byteLength / 2);
  });

  it("keeps the glyphs that ligatures and alternates put in place of the used ones", async () => {
    const whole = await readVariableTtf();
    const plain = subsetFont(whole, "fi");
    const { sfntVersion, tables } = unpackSfnt(whole);
    tables.delete("GSUB");
    const withoutFeatures = subsetFont(buildSfnt(sfntVersion, tables), "fi");

    if (plain === undefined || withoutFeatures === undefined) throw new Error("Expected subsets");
    expect(drawnGlyphs(plain)).toBeGreaterThan(drawnGlyphs(withoutFeatures));
  });

  it("cuts CFF outlines and moves the data behind them", async () => {
    const { font, start, privateData, count } = withCffOutlines(await readVariableTtf());
    const subset = subsetFont(font, "H");

    if (subset === undefined) throw new Error("Expected a subset");
    const cff = table(subset, "CFF ");
    const view = viewOf(cff);
    const glyph = characterMap(subset).get("H") ?? 0;

    const offset = (index: number) =>
      start + 2 + (count + 1) * 4 + view.getUint32(start + 3 + index * 4, false);

    const glyphData = (index: number) => cff.subarray(offset(index), offset(index + 1));

    expect(view.getUint16(start, false)).toBe(count);
    expect(glyphData(glyph)).toEqual(new Uint8Array(100).fill(glyph % 200));
    expect(glyphData(glyph + 1)).toEqual(byte(14));
    expect(cff.subarray(-privateData.byteLength)).toEqual(privateData);
    // The offset is the last number before the last operator of the only dictionary.
    expect(view.getUint32(start - 4 - 5, false)).toBe(cff.byteLength - privateData.byteLength);
    expect(cff.byteLength).toBeLessThan(table(font, "CFF ").byteLength / 4);
  });

  it("takes one font of a collection by its name", async () => {
    const face = await readVariableTtf();
    const collection = packTtc([face, face]);
    expect(isFontCollection(collection)).toBe(true);
    expect(subsetFont(collection, "H")).toBeUndefined();
    expect(subsetFont(collection, "H", "Unknown")).toBeUndefined();
    const name = viewOf(table(face, "name"));
    const strings = name.getUint16(4, false);
    const records = Array.from({ length: name.getUint16(2, false) }, (_, index) => 6 + index * 12);
    const record = records.find((at) => name.getUint16(at + 6, false) === 6);

    if (record === undefined) throw new Error("No PostScript name");
    const from = strings + name.getUint16(record + 10, false);
    const text = table(face, "name").subarray(from, from + name.getUint16(record + 8, false));
    const subset = subsetFont(collection, "H", Buffer.from(text).swap16().toString("utf16le"));

    if (subset === undefined) throw new Error("Expected a subset");
    expect(isFontCollection(subset)).toBe(false);
    expect(characterMap(subset).has("H")).toBe(true);
  });

  it("leaves damaged fonts and color fonts whole", async () => {
    const whole = await readVariableTtf();
    expect(subsetFont(new Uint8Array(0), "H")).toBeUndefined();
    expect(subsetFont(whole.subarray(0, 2000), "H")).toBeUndefined();
    const { sfntVersion, tables } = unpackSfnt(whole);
    tables.set("COLR", new Uint8Array(4));
    expect(subsetFont(buildSfnt(sfntVersion, tables), "H")).toBeUndefined();

    // Random damage must end in a font or in nothing, never in an error or a long wait.
    let seed = 7;

    for (let round = 0; round < 60; round += 1) {
      const damaged = whole.slice();

      for (let index = 0; index < 40; index += 1) {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        damaged[seed % damaged.byteLength] = seed >> 16;
      }

      expect(() => subsetFont(damaged, "Harbor fi")).not.toThrow();
    }
  });

  it("reads what the license of a font allows", async () => {
    const font = await readVariableTtf();
    expect(fontEmbedding(withLicense(font, 0))).toBe("allowed");
    expect(fontEmbedding(withLicense(font, 0x0002))).toBe("forbidden");
    expect(fontEmbedding(withLicense(font, 0x0004))).toBe("allowed");
    expect(fontEmbedding(withLicense(font, 0x0006))).toBe("allowed");
    expect(fontEmbedding(withLicense(font, 0x0100))).toBe("whole-only");
    expect(fontEmbedding(withLicense(font, 0x0200))).toBe("forbidden");
    expect(fontEmbedding(new Uint8Array(10))).toBe("allowed");
  });
});
