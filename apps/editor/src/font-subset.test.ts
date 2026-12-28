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

/** Random whole numbers below a limit, the same ones in every run. */
function seeded(start: number): (limit: number) => number {
  let seed = start;

  return (limit) => {
    seed = (seed * 48_271) % 2_147_483_647;

    return seed % limit;
  };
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

/**
 * Give a font CFF outlines: 100 bytes for each glyph, then a list of glyph names and private data
 * that must move along.
 *
 * @param firstName - Name of the first glyph. The others follow. Standard names end at 149.
 */
function withCffOutlines(font: Uint8Array, firstName = 1000) {
  const { tables } = unpackSfnt(font);
  const count = viewOf(table(font, "maxp")).getUint16(4, false);
  const glyphs = Array.from({ length: count }, (_, glyph) => new Uint8Array(100).fill(glyph % 200));
  const charStrings = cffIndex(glyphs);
  const privateData = byte(139, 20, 140, 21);
  const names = byte(2, firstName >> 8, firstName & 255, (count - 2) >> 8, (count - 2) & 255);
  const operand = (value: number) => byte(29, value >>> 24, value >>> 16, value >>> 8, value);

  const build = (outlineStart: number, nameStart: number) =>
    joined(
      byte(1, 0, 4, 2),
      cffIndex([new TextEncoder().encode("Test")]),
      cffIndex([
        joined(
          operand(outlineStart),
          byte(17),
          operand(nameStart),
          byte(15),
          operand(privateData.byteLength),
          operand(nameStart + names.byteLength),
          byte(18),
        ),
      ]),
      cffIndex([]),
      cffIndex([]),
    );

  const start = build(0, 0).byteLength;
  const cff = joined(build(start, start + charStrings.byteLength), charStrings, names, privateData);

  for (const tag of ["glyf", "loca", "gvar", "fvar"]) tables.delete(tag);
  tables.set("CFF ", cff);

  return { font: buildSfnt(0x4f54544f, tables), start, names, privateData, count };
}

const u16 = (...values: readonly number[]) =>
  joined(...values.map((value) => byte(value >> 8, value & 255)));

const u32 = (value: number) => byte(value >>> 24, value >>> 16, value >>> 8, value);

function withTables(font: Uint8Array, changes: Readonly<Record<string, Uint8Array>>): Uint8Array {
  const { sfntVersion, tables } = unpackSfnt(font);

  for (const [tag, bytes] of Object.entries(changes)) tables.set(tag, bytes);

  return buildSfnt(sfntVersion, tables);
}

/** Substitutions with one coverage table, whose ranges all span the whole font. */
function hostileSubstitutions(ranges: number): Uint8Array {
  return joined(
    u16(1, 0, 0, 0, 10),
    // One lookup with one part, which adds 1 to the number of every covered glyph.
    u16(1, 4, 1, 0, 1, 8, 1, 6, 1),
    u16(2, ranges),
    ...Array.from({ length: ranges }, () => u16(0, 65_535, 0)),
  );
}

/** A character table that gives one letter another glyph, under a chosen platform and encoding. */
function secondCharacterTable(font: Uint8Array, platform: number, encoding: number): Uint8Array {
  const cmap = table(font, "cmap");
  const view = viewOf(cmap);
  const count = view.getUint16(2, false);
  const records = cmap.slice(4, 4 + count * 8);

  for (let index = 0; index < count; index += 1)
    viewOf(records).setUint32(index * 8 + 4, viewOf(records).getUint32(index * 8 + 4, false) + 8);

  const added = joined(u16(12, 0), u32(28), u32(0), u32(1), u32(0x48), u32(0x48), u32(1));

  return joined(
    u16(0, count + 1),
    records,
    u16(platform, encoding),
    u32(cmap.byteLength + 8),
    cmap.subarray(4 + count * 8),
    added,
  );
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
    const { font, start, names, privateData, count } = withCffOutlines(await readVariableTtf());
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
    expect(
      cff.subarray(-privateData.byteLength - names.byteLength, -privateData.byteLength),
    ).toEqual(names);
    // The offset is the last number before the last operator of the only dictionary.
    expect(view.getUint32(start - 4 - 5, false)).toBe(cff.byteLength - privateData.byteLength);
    expect(cff.byteLength).toBeLessThan(table(font, "CFF ").byteLength / 4);
  });

  it("keeps the standard letters and accents that old CFF outlines draw others with", async () => {
    const { font, start, count } = withCffOutlines(await readVariableTtf(), 100);
    const subset = subsetFont(font, "H");

    if (subset === undefined) throw new Error("Expected a subset");
    const cff = table(subset, "CFF ");

    const lengthOf = (glyph: number) =>
      viewOf(cff).getUint32(start + 3 + (glyph + 1) * 4, false) -
      viewOf(cff).getUint32(start + 3 + glyph * 4, false);

    // The acute accent has the standard name 125, and glyph 1 has the name 100.
    expect(lengthOf(26)).toBe(100);
    expect(lengthOf(50)).toBe(100);
    const used = new Set(characterMap(subset).values());
    const others = Array.from({ length: count - 51 }, (_, index) => 51 + index);
    expect(others.filter((glyph) => lengthOf(glyph) === 100 && !used.has(glyph))).toEqual([]);
  });

  it("uses a font whole when browsers could read its characters in two ways", async () => {
    const whole = await readVariableTtf();
    const symbols = withTables(whole, { cmap: secondCharacterTable(whole, 3, 0) });
    expect(subsetFont(symbols, "H")).toBeUndefined();
    const contradiction = withTables(whole, { cmap: secondCharacterTable(whole, 0, 4) });
    expect(subsetFont(contradiction, "H")).toBeUndefined();
    const other = withTables(whole, { cmap: secondCharacterTable(whole, 1, 0) });
    expect(subsetFont(other, "H")).toBeDefined();
  });

  it("gives up quickly on fonts made to keep it busy", async () => {
    const whole = await readVariableTtf();

    const substitutions = [1, 20, 5000].map((ranges) =>
      withTables(whole, { GSUB: hostileSubstitutions(ranges) }),
    );

    // Every other glyph claims all outlines as its own.
    const count = viewOf(table(whole, "maxp")).getUint16(4, false);
    const size = table(whole, "glyf").byteLength;
    const places = Array.from({ length: count + 1 }, (_, glyph) => u32(glyph % 2 === 0 ? 0 : size));
    const overlapping = withTables(whole, { loca: joined(...places) });

    for (const hostile of [...substitutions, overlapping]) {
      const started = performance.now();
      expect(subsetFont(hostile, "Harbor")).toBeUndefined();
      expect(performance.now() - started).toBeLessThan(3000);
    }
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
  });

  it("ends in a font or in nothing, and soon, whatever is damaged", async () => {
    const plain = await readVariableTtf();
    const fonts = [plain, withCffOutlines(plain, 100).font];
    const random = seeded(7);
    const until = performance.now() + 4000;
    let slowest = 0;
    let rounds = 0;

    // The first rounds always run, and more follow while there is time.
    while (rounds < 60 || (rounds < 2000 && performance.now() < until)) {
      const { sfntVersion, tables } = unpackSfnt(fonts[rounds % fonts.length] ?? plain);
      const structured = ["cmap", "GSUB", "loca", "glyf", "gvar", "CFF ", "maxp", "head"];
      const present = structured.filter((tag) => tables.has(tag));
      const target = tables.get(present[random(present.length)] ?? "cmap");

      if (target === undefined) throw new Error("Missing table");
      // The start of a table holds its counts and offsets, where damage does the most.
      const reach = random(3) === 0 ? target.byteLength : Math.min(200, target.byteLength);

      for (let index = 0; index < 1 + random(12); index += 1)
        target[random(reach)] = [0, 1, 7, 127, 128, 254, 255, random(256)][random(8)] ?? 0;

      const damaged = buildSfnt(sfntVersion, tables);
      const started = performance.now();
      expect(() => subsetFont(damaged, "Harbor fi Á")).not.toThrow();
      slowest = Math.max(slowest, performance.now() - started);
      rounds += 1;
    }

    expect(slowest).toBeLessThan(3000);
  });

  it("reads what the license of a font allows", async () => {
    const font = await readVariableTtf();
    expect(await fontEmbedding(withLicense(font, 0))).toBe("allowed");
    expect(await fontEmbedding(withLicense(font, 0x0002))).toBe("forbidden");
    expect(await fontEmbedding(withLicense(font, 0x0004))).toBe("allowed");
    expect(await fontEmbedding(withLicense(font, 0x0006))).toBe("allowed");
    expect(await fontEmbedding(withLicense(font, 0x0100))).toBe("whole-only");
    expect(await fontEmbedding(withLicense(font, 0x0200))).toBe("forbidden");
    expect(await fontEmbedding(withTables(font, { "OS/2": new Uint8Array(4) }))).toBe("unknown");
    expect(await fontEmbedding(new Uint8Array(10))).toBe("unknown");
    const { sfntVersion, tables } = unpackSfnt(font);
    tables.delete("OS/2");
    expect(await fontEmbedding(buildSfnt(sfntVersion, tables))).toBe("allowed");
  });
});
