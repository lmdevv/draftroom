import { readPackedTables } from "./opentype-tables.ts";
import { writeSfnt, type SfntTable } from "./sfnt.ts";

/** More steps than any real font needs. A damaged table must not keep the editor busy. */
const maxSteps = 20_000_000;

const collectionTag = 0x74746366;

const cffTag = 0x4f54544f;

const sfntVersions = new Set([0x00010000, 0x74727565, cffTag]);

/** Tables whose glyphs are drawn in ways this file does not follow. Such fonts stay whole. */
const opaqueTables = [
  "CBDT",
  "CFF2",
  "COLR",
  "GLYF",
  "LOCA",
  "SVG ",
  "VARC",
  "kerx",
  "mort",
  "morx",
  "sbix",
];

/** Tables that text needs. Signatures, bitmaps for small sizes and tool data stay out. */
const keptTables = [
  "BASE",
  "GDEF",
  "GPOS",
  "GSUB",
  "HVAR",
  "MVAR",
  "OS/2",
  "STAT",
  "VDMX",
  "VORG",
  "VVAR",
  "avar",
  "cvar",
  "cvt ",
  "fpgm",
  "fvar",
  "gasp",
  "head",
  "hhea",
  "hmtx",
  "kern",
  "maxp",
  "name",
  "prep",
  "vhea",
  "vmtx",
];

/** Drawing instructions of an empty CFF glyph: only `endchar`. */
const emptyCharString = 14;

class DamagedFont extends Error {
  readonly _tag = "DamagedFont" as const;
}

/** A read outside the table throws a RangeError, and too many steps throw as well. */
class Reader {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly steps: { left: number };

  constructor(bytes: Uint8Array, steps: { left: number } = { left: maxSteps }) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.steps = steps;
  }

  /** Each read is a step. A loop that reads nothing but whose length the font decides counts here. */
  count(steps = 1): void {
    this.steps.left -= steps;

    if (this.steps.left < 0) throw new DamagedFont("Font tables take too long to read");
  }

  /** The same data from `start`, with the same limit on steps. */
  slice(start: number, length?: number): Reader {
    const end = length === undefined ? this.bytes.byteLength : start + length;

    if (start < 0 || start > end || end > this.bytes.byteLength)
      throw new DamagedFont("Font table outside the file");

    return new Reader(this.bytes.subarray(start, end), this.steps);
  }

  /** Unsigned 8-bit number. */
  u8(offset: number): number {
    this.count();

    return this.view.getUint8(offset);
  }

  /** Unsigned 16-bit number. */
  u16(offset: number): number {
    this.count();

    return this.view.getUint16(offset, false);
  }

  /** Signed 16-bit number. */
  i16(offset: number): number {
    this.count();

    return this.view.getInt16(offset, false);
  }

  /** Unsigned 32-bit number. */
  u32(offset: number): number {
    this.count();

    return this.view.getUint32(offset, false);
  }
}

type Tables = ReadonlyMap<string, Reader>;

function readTables(file: Reader, start: number): { version: number; tables: Tables } | undefined {
  const version = file.u32(start);

  if (!sfntVersions.has(version)) return undefined;
  const tables = new Map<string, Reader>();
  let total = 0;

  for (let index = 0; index < file.u16(start + 4); index += 1) {
    const record = start + 12 + index * 16;

    const tag = String.fromCharCode(
      file.u8(record),
      file.u8(record + 1),
      file.u8(record + 2),
      file.u8(record + 3),
    );

    const table = file.slice(file.u32(record + 8), file.u32(record + 12));
    total += table.bytes.byteLength;

    // Tables that lie on top of each other could make a small file into a huge one.
    if (total > file.bytes.byteLength) throw new DamagedFont("Font tables overlap");
    tables.set(tag, table);
  }

  return { version, tables };
}

function postScriptNames(name: Reader): readonly string[] {
  const names: string[] = [];
  const strings = name.u16(4);

  for (let index = 0; index < name.u16(2); index += 1) {
    const record = 6 + index * 12;

    if (name.u16(record + 6) !== 6) continue;
    const wide = name.u16(record) !== 1;
    const text = name.slice(strings + name.u16(record + 10), name.u16(record + 8));
    let value = "";

    for (let at = 0; at + (wide ? 1 : 0) < text.bytes.byteLength; at += wide ? 2 : 1)
      value += String.fromCharCode(wide ? text.u16(at) : text.u8(at));

    names.push(value);
  }

  return names;
}

/** Find where one font starts. A collection holds several and tells them apart by name. */
function faceStart(file: Reader, postScriptName: string | undefined): number | undefined {
  if (file.u32(0) !== collectionTag) return 0;

  if (postScriptName === undefined) return undefined;

  for (let index = 0; index < file.u32(8); index += 1) {
    const start = file.u32(12 + index * 4);
    const name = readTables(file, start)?.tables.get("name");

    if (name !== undefined && postScriptNames(name).includes(postScriptName)) return start;
  }

  return undefined;
}

type GlyphOf = (codePoint: number) => number;

function readFormat4(table: Reader): GlyphOf {
  const doubled = table.u16(6);
  const ends = 14;
  const starts = ends + doubled + 2;
  const deltas = starts + doubled;
  const ranges = deltas + doubled;

  return (codePoint) => {
    if (codePoint > 0xffff) return 0;
    let low = 0;
    let high = doubled / 2;

    while (low < high) {
      const middle = (low + high) >> 1;

      if (table.u16(ends + middle * 2) < codePoint) low = middle + 1;
      else high = middle;
    }

    if (low >= doubled / 2) return 0;
    const at = low * 2;
    const first = table.u16(starts + at);

    if (first > codePoint) return 0;
    const delta = table.u16(deltas + at);
    const range = table.u16(ranges + at);

    if (range === 0) return (codePoint + delta) & 0xffff;
    const glyph = table.u16(ranges + at + range + (codePoint - first) * 2);

    return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
  };
}

function readFormat12(table: Reader): GlyphOf {
  const groups = table.u32(12);

  return (codePoint) => {
    let low = 0;
    let high = groups;

    while (low < high) {
      const middle = (low + high) >>> 1;

      if (table.u32(16 + middle * 12 + 4) < codePoint) low = middle + 1;
      else high = middle;
    }

    if (low >= groups) return 0;
    const group = 16 + low * 12;
    const first = table.u32(group);

    return first > codePoint ? 0 : table.u32(group + 8) + codePoint - first;
  };
}

/**
 * Read which glyph stands for each character. Browsers choose among several tables in their own
 * ways, so this gives no answer when the choice could matter.
 */
function readCharacterMap(cmap: Reader): { glyphOf: GlyphOf; variants: boolean } | undefined {
  const tables = new Map<number, { readonly glyphOf: GlyphOf; readonly basic: boolean }>();
  let variants = false;

  for (let index = 0; index < cmap.u16(2); index += 1) {
    const record = 4 + index * 8;
    const platform = cmap.u16(record);
    const encoding = cmap.u16(record + 2);
    const at = cmap.u32(record + 4);

    // A symbol table goes before the others and has its own idea of the letters.
    if (platform === 3 && encoding === 0) return undefined;

    if (platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) continue;

    if (tables.has(at)) continue;
    const table = cmap.slice(at);
    const format = table.u16(0);

    if (format === 14) variants = true;
    else if (format === 12) tables.set(at, { glyphOf: readFormat12(table), basic: false });
    else if (format === 4) tables.set(at, { glyphOf: readFormat4(table), basic: true });
    else return undefined;
  }

  if (tables.size === 0) return undefined;

  const glyphOf = (codePoint: number) => {
    let found: number | undefined;

    for (const table of tables.values()) {
      if (table.basic && codePoint > 0xffff) continue;
      const glyph = table.glyphOf(codePoint);

      if (found !== undefined && found !== glyph)
        throw new DamagedFont("Character tables contradict each other");
      found = glyph;
    }

    return found ?? 0;
  };

  return { glyphOf, variants };
}

/** Call `visit` with each covered glyph that is in use, and its place in the coverage. */
function eachCovered(
  coverage: Reader,
  used: ReadonlySet<number>,
  visit: (index: number, glyph: number) => void,
) {
  const format = coverage.u16(0);
  const count = coverage.u16(2);

  if (format !== 1 && format !== 2) throw new DamagedFont("Unknown coverage format");

  for (let index = 0; index < count; index += 1) {
    if (format === 1) {
      const glyph = coverage.u16(4 + index * 2);

      if (used.has(glyph)) visit(index, glyph);
      continue;
    }

    const range = 4 + index * 6;
    const first = coverage.u16(range);
    const last = coverage.u16(range + 2);
    const start = coverage.u16(range + 4);

    if (last < first) continue;
    coverage.count(Math.min(last - first + 1, used.size));

    // A range can span the whole font, so go through whichever side is smaller.
    if (last - first > used.size) {
      for (const glyph of Array.from(used))
        if (glyph >= first && glyph <= last) visit(start + glyph - first, glyph);
    } else {
      for (let glyph = first; glyph <= last; glyph += 1)
        if (used.has(glyph)) visit(start + glyph - first, glyph);
    }
  }
}

function addList(table: Reader, at: number, used: Set<number>) {
  for (let index = 0; index < table.u16(at); index += 1) used.add(table.u16(at + 2 + index * 2));
}

function addSubstitutes(kind: number, table: Reader, used: Set<number>): void {
  const format = table.u16(0);

  if (kind === 7) {
    const inner = table.u16(2);

    if (format !== 1 || inner === 7) throw new DamagedFont("Unknown substitution");
    addSubstitutes(inner, table.slice(table.u32(4)), used);

    return;
  }

  // Lookups that depend on neighbors only call the others, and those are all followed anyway.
  if (kind === 5 || kind === 6) return;

  if (kind < 1 || kind > 8 || format < 1 || format > (kind === 1 ? 2 : 1))
    throw new DamagedFont("Unknown substitution");
  const coverage = table.slice(table.u16(2));

  if (kind === 8) {
    const before = table.u16(4);
    const after = table.u16(6 + before * 2);
    const substitutes = 6 + before * 2 + 2 + after * 2 + 2;
    eachCovered(coverage, used, (index) => used.add(table.u16(substitutes + index * 2)));

    return;
  }

  if (kind === 1) {
    const delta = table.u16(4);
    const listed = format === 2;
    eachCovered(coverage, used, (index, glyph) =>
      used.add(listed ? table.u16(6 + index * 2) : (glyph + delta) & 0xffff),
    );

    return;
  }

  eachCovered(coverage, used, (index) => {
    const at = table.u16(6 + index * 2);

    if (kind !== 4) {
      addList(table, at, used);

      return;
    }

    const set = table.slice(at);

    for (let ligature = 0; ligature < set.u16(0); ligature += 1) {
      const entry = set.u16(2 + ligature * 2);
      let complete = true;

      for (let part = 1; part < set.u16(entry + 2) && complete; part += 1)
        complete = used.has(set.u16(entry + 2 + part * 2));

      if (complete) used.add(set.u16(entry));
    }
  });
}

/** Add every glyph that ligatures, alternates and other features can put in place of a used one. */
function closeOverSubstitutions(gsub: Reader, used: Set<number>) {
  if (gsub.u16(0) !== 1) throw new DamagedFont("Unknown substitution table");
  const lookups = gsub.slice(gsub.u16(8));
  let before: number;

  do {
    before = used.size;

    for (let index = 0; index < lookups.u16(0); index += 1) {
      const lookup = lookups.slice(lookups.u16(2 + index * 2));

      for (let part = 0; part < lookup.u16(4); part += 1)
        addSubstitutes(lookup.u16(0), lookup.slice(lookup.u16(6 + part * 2)), used);
    }
  } while (used.size > before);
}

function required(tables: Tables, tag: string): Reader {
  const table = tables.get(tag);

  if (table === undefined) throw new DamagedFont("Font has no " + tag + " table");

  return table;
}

/**
 * Copy the data of the used glyphs one after another, with the start of each in `offsets`.
 *
 * @param limit - Size of the table they come from. More than that means that glyphs overlap.
 */
function packGlyphs(
  count: number,
  used: ReadonlySet<number>,
  limit: number,
  dataOf: (glyph: number) => Uint8Array,
  empty: Uint8Array = new Uint8Array(0),
  align = 4,
) {
  const parts = new Map<number, Uint8Array>();
  let size = 0;
  let copied = 0;

  for (let glyph = 0; glyph < count; glyph += 1) {
    const kept = used.has(glyph);
    const part = kept ? dataOf(glyph) : empty;

    if (kept) copied += part.byteLength;

    if (copied > limit) throw new DamagedFont("Glyphs overlap");

    if (part.byteLength > 0) parts.set(glyph, part);
    size += Math.ceil(part.byteLength / align) * align;
  }

  const data = new Uint8Array(size);
  const offsets: number[] = [];
  let at = 0;

  for (let glyph = 0; glyph < count; glyph += 1) {
    offsets.push(at);
    const part = parts.get(glyph);

    if (part === undefined) continue;
    data.set(part, at);
    at += Math.ceil(part.byteLength / align) * align;
  }

  offsets.push(at);

  return { data, offsets };
}

function longOffsets(offsets: readonly number[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(offsets.length * 4);
  const view = new DataView(bytes.buffer);

  for (const [index, offset] of offsets.entries()) view.setUint32(index * 4, offset, false);

  return bytes;
}

const compositeWords = 0x0001;

const compositeScale = 0x0008;

const compositeMore = 0x0020;

const compositeTwoScales = 0x0040;

const compositeMatrix = 0x0080;

function componentsOf(outline: Reader): readonly number[] {
  if (outline.bytes.byteLength === 0 || outline.i16(0) >= 0) return [];
  const glyphs: number[] = [];
  let at = 10;
  let flags: number;

  do {
    flags = outline.u16(at);
    glyphs.push(outline.u16(at + 2));
    at += 4 + (flags & compositeWords ? 4 : 2);

    if (flags & compositeScale) at += 2;
    else if (flags & compositeTwoScales) at += 4;
    else if (flags & compositeMatrix) at += 8;
  } while (flags & compositeMore);

  return glyphs;
}

/** Cut the outlines and their variations down to the used glyphs. Numbers of glyphs stay. */
function subsetTrueType(tables: Tables, count: number, used: Set<number>): readonly SfntTable[] {
  const head = required(tables, "head");
  const loca = required(tables, "loca");
  const glyf = required(tables, "glyf");
  const long = head.u16(50) !== 0;
  const offsetOf = (glyph: number) => (long ? loca.u32(glyph * 4) : loca.u16(glyph * 2) * 2);

  const outlineOf = (glyph: number) =>
    glyf.slice(offsetOf(glyph), offsetOf(glyph + 1) - offsetOf(glyph));

  // A set visits what is added to it while it is read, so parts of parts are found as well.
  for (const glyph of used) {
    if (glyph >= count) used.delete(glyph);
    else for (const part of componentsOf(outlineOf(glyph))) used.add(part);
  }

  const outlines = packGlyphs(
    count,
    used,
    glyf.bytes.byteLength,
    (glyph) => outlineOf(glyph).bytes,
  );

  const nextHead = head.bytes.slice();
  new DataView(nextHead.buffer).setUint16(50, 1, false);

  const result: SfntTable[] = [
    { tag: "head", bytes: nextHead },
    { tag: "loca", bytes: longOffsets(outlines.offsets) },
    { tag: "glyf", bytes: outlines.data },
  ];

  const gvar = tables.get("gvar");

  if (gvar === undefined) return result;
  const longVariations = (gvar.u16(14) & 1) !== 0;
  const variations = gvar.slice(gvar.u32(16));

  const variationOffset = (glyph: number) =>
    longVariations ? gvar.u32(20 + glyph * 4) : gvar.u16(20 + glyph * 2) * 2;

  const shared = gvar.slice(gvar.u32(8), gvar.u16(6) * gvar.u16(4) * 2).bytes;

  const varied = packGlyphs(
    Math.min(count, gvar.u16(12)),
    used,
    variations.bytes.byteLength,
    (glyph) =>
      variations.slice(variationOffset(glyph), variationOffset(glyph + 1) - variationOffset(glyph))
        .bytes,
  );

  const offsets = longOffsets(varied.offsets);
  const sharedStart = 20 + offsets.byteLength;
  const dataStart = Math.ceil((sharedStart + shared.byteLength) / 4) * 4;
  const next = new Uint8Array(dataStart + varied.data.byteLength);
  next.set(gvar.bytes.subarray(0, 20));
  next.set(offsets, 20);
  next.set(shared, sharedStart);
  next.set(varied.data, dataStart);
  const view = new DataView(next.buffer);
  view.setUint32(8, sharedStart, false);
  view.setUint16(14, gvar.u16(14) | 1, false);
  view.setUint32(16, dataStart, false);
  result.push({ tag: "gvar", bytes: next });

  return result;
}

type CffIndex = {
  readonly count: number;
  readonly end: number;
  readonly item: (index: number) => { readonly start: number; readonly length: number };
};

function readIndex(cff: Reader, start: number): CffIndex {
  const count = cff.u16(start);

  if (count === 0) {
    return {
      count,
      end: start + 2,
      item: () => {
        throw new DamagedFont("Missing CFF entry");
      },
    };
  }

  const size = cff.u8(start + 2);

  const offset = (index: number) => {
    let value = 0;

    for (let byte = 0; byte < size; byte += 1)
      value = value * 256 + cff.u8(start + 3 + index * size + byte);

    return start + 2 + (count + 1) * size + value;
  };

  return {
    count,
    end: offset(count),
    item: (index) => ({ start: offset(index), length: offset(index + 1) - offset(index) }),
  };
}

type CffNumber = { readonly at: number; readonly length: number; readonly value: number };

/** List the operators of a CFF dictionary with the place of each whole number before them. */
function readDictionary(cff: Reader, start: number, length: number) {
  const entries = new Map<number, readonly CffNumber[]>();
  let numbers: CffNumber[] = [];
  let at = start;

  while (at < start + length) {
    const first = cff.u8(at);

    if (first <= 21) {
      const operator = first === 12 ? 1200 + cff.u8(at + 1) : first;
      entries.set(operator, numbers);
      numbers = [];
      at += first === 12 ? 2 : 1;
    } else if (first === 30) {
      const begin = at;

      do at += 1;
      while ((cff.u8(at) & 0x0f) !== 0x0f);
      at += 1;
      numbers.push({ at: begin, length: 0, value: Number.NaN });
    } else if (first !== 28 && first !== 29 && (first < 32 || first > 254)) {
      throw new DamagedFont("Unknown CFF number");
    } else {
      const [size, value] =
        first === 28
          ? [3, cff.i16(at + 1)]
          : first === 29
            ? [5, cff.u32(at + 1) | 0]
            : first <= 246
              ? [1, first - 139]
              : first <= 250
                ? [2, (first - 247) * 256 + cff.u8(at + 1) + 108]
                : [2, -(first - 251) * 256 - cff.u8(at + 1) - 108];

      numbers.push({ at, length: size, value });
      at += size;
    }
  }

  return entries;
}

/** Overwrite a number without moving what follows it. */
function patchNumber(target: Uint8Array, place: CffNumber, value: number) {
  const view = new DataView(target.buffer, target.byteOffset, target.byteLength);

  if (place.length === 5) view.setInt32(place.at + 1, value, false);
  else if (place.length === 3 && value >= -32768 && value <= 32767)
    view.setInt16(place.at + 1, value, false);
  else if (place.length === 2 && value >= 108 && value <= 1131) {
    view.setUint8(place.at, 247 + ((value - 108) >> 8));
    view.setUint8(place.at + 1, (value - 108) & 0xff);
  } else throw new DamagedFont("CFF offset does not fit");
}

/** The last of the names that CFF gives to the standard letters and accents. They start at 1. */
const lastStandardName = 149;

/**
 * Keep the standard letters and accents. Older fonts draw `Á` as `A` with an accent, and only the
 * drawing instructions name the two parts, by their place in the standard encoding.
 */
function addStandardGlyphs(cff: Reader, charset: number, count: number, used: Set<number>) {
  const add = (first: number, last: number, glyph: number) => {
    for (let name = Math.max(1, first); name <= Math.min(last, lastStandardName); name += 1)
      if (glyph + name - first < count) used.add(glyph + name - first);
  };

  // The first of the three built-in lists names glyphs in the standard order.
  if (charset === 0) return add(1, lastStandardName, 1);

  if (charset <= 2) throw new DamagedFont("Built-in list of expert glyphs");
  const format = cff.u8(charset);

  if (format > 2) throw new DamagedFont("Unknown CFF glyph list");
  // Names are listed one by one, or as runs whose length takes one or two bytes.
  const size = 2 + format;
  let at = charset + 1;

  for (let glyph = 1; glyph < count; at += size) {
    const first = cff.u16(at);
    let more = 0;

    if (format === 1) more = cff.u8(at + 2);
    else if (format === 2) more = cff.u16(at + 2);

    add(first, first + more, glyph);
    glyph += more + 1;
  }
}

/** Replace every unused CFF glyph with an empty one and move what follows the outlines. */
function subsetCff(tables: Tables, used: Set<number>): readonly SfntTable[] {
  const cff = required(tables, "CFF ");
  const names = readIndex(cff, cff.u8(2));
  const fonts = readIndex(cff, names.end);

  if (fonts.count !== 1) throw new DamagedFont("Unexpected number of CFF fonts");
  const top = fonts.item(0);
  const dictionary = readDictionary(cff, top.start, top.length);
  const place = dictionary.get(17)?.[0];

  if (place === undefined) throw new DamagedFont("CFF font without outlines");

  if ((dictionary.get(1206)?.[0]?.value ?? 2) !== 2)
    throw new DamagedFont("Unknown CFF drawing instructions");
  const outlines = readIndex(cff, place.value);
  addStandardGlyphs(cff, dictionary.get(15)?.[0]?.value ?? 0, outlines.count, used);

  const packed = packGlyphs(
    outlines.count,
    used,
    cff.bytes.byteLength,
    (glyph) => {
      const { start, length } = outlines.item(glyph);

      return cff.slice(start, length).bytes;
    },
    Uint8Array.of(emptyCharString),
    1,
  );

  const indexSize = 3 + packed.offsets.length * 4 + packed.data.byteLength;
  const moved = place.value + indexSize - outlines.end;

  if (moved >= 0) throw new DamagedFont("Nothing to leave out");
  const next = new Uint8Array(cff.bytes.byteLength + moved);
  next.set(cff.bytes.subarray(0, place.value));
  next.set(cff.bytes.subarray(outlines.end), place.value + indexSize);
  const view = new DataView(next.buffer);
  view.setUint16(place.value, outlines.count, false);
  view.setUint8(place.value + 2, 4);

  for (const [index, offset] of packed.offsets.entries())
    view.setUint32(place.value + 3 + index * 4, offset + 1, false);

  next.set(packed.data, place.value + 3 + packed.offsets.length * 4);
  const movedTo = (offset: number) => (offset >= outlines.end ? offset + moved : offset);

  const patch = (number: CffNumber | undefined) => {
    if (number === undefined || movedTo(number.value) === number.value) return;
    patchNumber(next, { ...number, at: movedTo(number.at) }, movedTo(number.value));
  };

  // Charset, encoding, private data, and the list and choice of fonts inside a CID font.
  for (const operator of [15, 16, 1236, 1237]) patch(dictionary.get(operator)?.[0]);
  patch(dictionary.get(18)?.[1]);
  const inner = dictionary.get(1236)?.[0];

  if (inner !== undefined) {
    const list = readIndex(cff, inner.value);

    for (let index = 0; index < list.count; index += 1) {
      const { start, length } = list.item(index);
      patch(readDictionary(cff, start, length).get(18)?.[1]);
    }
  }

  return [{ tag: "CFF ", bytes: next }];
}

function writeCharacterMap(glyphs: ReadonlyMap<number, number>): Uint8Array<ArrayBuffer> {
  const entries = [...glyphs].toSorted(([a], [b]) => a - b);
  const bytes = new Uint8Array(12 + 16 + entries.length * 12);
  const view = new DataView(bytes.buffer);
  view.setUint16(2, 1, false);
  view.setUint16(4, 3, false);
  view.setUint16(6, 10, false);
  view.setUint32(8, 12, false);
  view.setUint16(12, 12, false);
  view.setUint32(16, 16 + entries.length * 12, false);
  view.setUint32(24, entries.length, false);

  for (const [index, [codePoint, glyph]] of entries.entries()) {
    const group = 28 + index * 12;
    view.setUint32(group, codePoint, false);
    view.setUint32(group + 4, codePoint, false);
    view.setUint32(group + 8, glyph, false);
  }

  return bytes;
}

/** The `post` table without glyph names, which can take half a megabyte in a CJK font. */
function withoutGlyphNames(post: Reader): Uint8Array {
  const bytes = post.slice(0, 32).bytes.slice();
  new DataView(bytes.buffer).setUint32(0, 0x00030000, false);

  return bytes;
}

const arabicLetter = /\p{Script=Arabic}/u;

const variationSelector = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u;

/**
 * Cut a font down to the glyphs that `characters` can need, including ligatures and alternates.
 *
 * Glyphs keep their numbers, so positioning, substitution and variation tables stay as they are.
 *
 * @param postScriptName - Which font to take when the file is a collection.
 * @returns A complete font file, or undefined when the font has to be used whole.
 */
export function subsetFont(
  bytes: Uint8Array,
  characters: string,
  postScriptName?: string,
): Uint8Array<ArrayBuffer> | undefined {
  try {
    const file = new Reader(bytes);
    const start = faceStart(file, postScriptName);

    if (start === undefined) return undefined;
    const face = readTables(file, start);

    if (face === undefined || opaqueTables.some((tag) => face.tables.has(tag))) return undefined;
    const { tables, version } = face;
    const map = readCharacterMap(required(tables, "cmap"));

    if (map === undefined || (map.variants && variationSelector.test(characters))) return undefined;
    const gsub = tables.get("GSUB");

    // Very old Arabic fonts are joined by glyph numbers that the shaper knows by heart.
    if (gsub === undefined && arabicLetter.test(characters)) return undefined;
    const count = required(tables, "maxp").u16(4);
    const glyphs = new Map<number, number>();

    for (const character of characters) {
      const codePoint = character.codePointAt(0) ?? 0;
      const glyph = map.glyphOf(codePoint);

      if (glyph > 0 && glyph < count) glyphs.set(codePoint, glyph);
    }

    const used = new Set<number>([0, ...glyphs.values()]);

    if (gsub !== undefined) closeOverSubstitutions(gsub, used);

    const outlines = tables.has("CFF ")
      ? subsetCff(tables, used)
      : subsetTrueType(tables, count, used);

    const replaced = new Set(outlines.map((table) => table.tag));

    const kept = keptTables.flatMap((tag) => {
      const table = tables.get(tag);

      return table === undefined || replaced.has(tag) ? [] : [{ tag, bytes: table.bytes }];
    });

    return writeSfnt(version, [
      ...outlines,
      ...kept,
      { tag: "cmap", bytes: writeCharacterMap(glyphs) },
      { tag: "post", bytes: withoutGlyphNames(required(tables, "post")) },
    ]);
  } catch (error) {
    if (error instanceof DamagedFont || error instanceof RangeError) return undefined;
    throw error;
  }
}

/** What the maker of a font allows for files that are passed on, or that it could not be read. */
export type FontEmbedding = "allowed" | "whole-only" | "forbidden" | "unknown";

const restrictedLicense = 0x0002;

const previewOrEditable = 0x000c;

const noSubsetting = 0x0100;

const bitmapsOnly = 0x0200;

const woffSignatures = new Set([0x774f4646, 0x774f4632]);

/** Find the OS/2 table, which a font may lack. A font that cannot be read throws. */
async function readMetrics(bytes: Uint8Array, postScriptName?: string) {
  const file = new Reader(bytes);

  if (woffSignatures.has(file.u32(0))) {
    const tables = await readPackedTables(bytes, new Set(["OS/2"]));

    if (tables === undefined) throw new DamagedFont("Compressed font cannot be read");

    if (!tables.has("OS/2")) return undefined;
    const os2 = tables.get("OS/2");

    if (os2 === undefined) throw new DamagedFont("Compressed table cannot be read");

    return new Reader(os2);
  }

  const start = faceStart(file, postScriptName);
  const face = start === undefined ? undefined : readTables(file, start);

  if (face === undefined) throw new DamagedFont("Not a font, or not in this collection");

  return face.tables.get("OS/2");
}

/** Read the embedding permission (`fsType`) of a font. A font without that field allows it. */
export async function fontEmbedding(
  bytes: Uint8Array,
  postScriptName?: string,
): Promise<FontEmbedding> {
  try {
    const os2 = await readMetrics(bytes, postScriptName);

    if (os2 === undefined) return "allowed";
    const rights = os2.u16(8);

    // Old fonts can set several of these at once. The most generous one counts then.
    if ((rights & restrictedLicense) !== 0 && (rights & previewOrEditable) === 0)
      return "forbidden";

    if ((rights & bitmapsOnly) !== 0) return "forbidden";

    return (rights & noSubsetting) !== 0 ? "whole-only" : "allowed";
  } catch (error) {
    if (error instanceof DamagedFont || error instanceof RangeError) return "unknown";
    throw error;
  }
}

/** Whether a file holds several fonts, which a stylesheet cannot choose from. */
export function isFontCollection(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false) === collectionTag
  );
}
