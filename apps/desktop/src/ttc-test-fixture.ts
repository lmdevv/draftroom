import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { brotliDecompressSync, deflateSync } from "node:zlib";

const woff2KnownTags = [
  "cmap",
  "head",
  "hhea",
  "hmtx",
  "maxp",
  "name",
  "OS/2",
  "post",
  "cvt ",
  "fpgm",
  "glyf",
  "loca",
  "prep",
  "CFF ",
  "VORG",
  "EBDT",
  "EBLC",
  "gasp",
  "hdmx",
  "kern",
  "LTSH",
  "PCLT",
  "VDMX",
  "vhea",
  "vmtx",
  "BASE",
  "GDEF",
  "GPOS",
  "GSUB",
  "EBSC",
  "JSTF",
  "MATH",
  "CBDT",
  "CBLC",
  "COLR",
  "CPAL",
  "SVG ",
  "sbix",
  "acnt",
  "avar",
  "bdat",
  "bloc",
  "bsln",
  "cvar",
  "fdsc",
  "feat",
  "fmtx",
  "fvar",
  "gvar",
  "hsty",
  "just",
  "lcar",
  "mort",
  "morx",
  "opbd",
  "prop",
  "trak",
  "Zapf",
  "Silf",
  "Glat",
  "Gloc",
  "Feat",
  "Sill",
] as const;

type Cursor = {
  readonly data: Uint8Array;
  readonly view: DataView;
  offset: number;
};

function makeCursor(data: Uint8Array): Cursor {
  return {
    data,
    view: new DataView(data.buffer, data.byteOffset, data.byteLength),
    offset: 0,
  };
}

function readU8(cursor: Cursor): number {
  const value = cursor.data[cursor.offset] ?? 0;
  cursor.offset += 1;

  return value;
}

function readU16(cursor: Cursor): number {
  const value = cursor.view.getUint16(cursor.offset, false);
  cursor.offset += 2;

  return value;
}

function readI16(cursor: Cursor): number {
  const value = cursor.view.getInt16(cursor.offset, false);
  cursor.offset += 2;

  return value;
}

function read255UInt16(cursor: Cursor): number {
  const code = readU8(cursor);

  if (code === 253) return readU16(cursor);

  if (code === 255) return readU8(cursor) + 253;

  if (code === 254) return readU8(cursor) + 506;

  return code;
}

function readUIntBase128(bytes: Uint8Array, start: number) {
  let accum = 0;

  for (let i = 0; i < 5; i += 1) {
    const byte = bytes[start + i];

    if (byte === undefined) throw new Error("Unexpected EOF reading UIntBase128");
    accum = (accum << 7) | (byte & 0x7f);

    if ((byte & 0x80) === 0) return { value: accum, next: start + i + 1 };
  }

  throw new Error("Invalid UIntBase128");
}

function decodeTriplet(flag: number, glyphStream: Cursor): readonly [number, number] {
  const code = flag & 0x7f;

  if (code < 10) {
    const b0 = readU8(glyphStream);
    const dy = ((code >> 1) * 256 + b0) * ((code & 1) !== 0 ? 1 : -1);

    return [0, dy];
  }

  if (code < 20) {
    const b0 = readU8(glyphStream);
    const dx = (((code - 10) >> 1) * 256 + b0) * ((code & 1) !== 0 ? 1 : -1);

    return [dx, 0];
  }

  if (code < 84) {
    const b0 = readU8(glyphStream);
    const c = code - 20;
    const xBand = (c >> 4) & 3;
    const yBand = (c >> 2) & 3;
    const dx = (xBand * 16 + (b0 >> 4) + 1) * ((c & 1) !== 0 ? 1 : -1);
    const dy = (yBand * 16 + (b0 & 15) + 1) * ((c & 2) !== 0 ? 1 : -1);

    return [dx, dy];
  }

  if (code < 120) {
    const b0 = readU8(glyphStream);
    const b1 = readU8(glyphStream);
    const c = code - 84;
    const band = c >> 2;
    const xBand = Math.floor(band / 3);
    const yBand = band % 3;
    const dx = (xBand * 256 + b0 + 1) * ((c & 1) !== 0 ? 1 : -1);
    const dy = (yBand * 256 + b1 + 1) * ((c & 2) !== 0 ? 1 : -1);

    return [dx, dy];
  }

  if (code < 124) {
    const b0 = readU8(glyphStream);
    const b1 = readU8(glyphStream);
    const b2 = readU8(glyphStream);
    const c = code - 120;
    const dx = ((b0 << 4) | (b1 >> 4)) * ((c & 1) !== 0 ? 1 : -1);
    const dy = (((b1 & 15) << 8) | b2) * ((c & 2) !== 0 ? 1 : -1);

    return [dx, dy];
  }

  const b0 = readU8(glyphStream);
  const b1 = readU8(glyphStream);
  const b2 = readU8(glyphStream);
  const b3 = readU8(glyphStream);
  const c = code - 124;
  const dx = ((b0 << 8) | b1) * ((c & 1) !== 0 ? 1 : -1);
  const dy = ((b2 << 8) | b3) * ((c & 2) !== 0 ? 1 : -1);

  return [dx, dy];
}

function reconstructGlyfAndLoca(transformed: Uint8Array) {
  const header = new DataView(transformed.buffer, transformed.byteOffset, transformed.byteLength);
  const numGlyphs = header.getUint16(4, false);
  const nContourSize = header.getUint32(8, false);
  const nPointsSize = header.getUint32(12, false);
  const flagSize = header.getUint32(16, false);
  const glyphSize = header.getUint32(20, false);
  const compositeSize = header.getUint32(24, false);
  const bboxSize = header.getUint32(28, false);
  const instructionSize = header.getUint32(32, false);

  let pos = 36;
  const nContour = makeCursor(transformed.subarray(pos, pos + nContourSize));
  pos += nContourSize;
  const nPoints = makeCursor(transformed.subarray(pos, pos + nPointsSize));
  pos += nPointsSize;
  const flags = makeCursor(transformed.subarray(pos, pos + flagSize));
  pos += flagSize;
  const glyphStream = makeCursor(transformed.subarray(pos, pos + glyphSize));
  pos += glyphSize;
  const compositeStream = makeCursor(transformed.subarray(pos, pos + compositeSize));
  pos += compositeSize;
  const bboxBitmapBytes = ((numGlyphs + 31) >>> 5) * 4;
  const bboxBitmap = transformed.subarray(pos, pos + bboxBitmapBytes);
  const bboxStream = makeCursor(transformed.subarray(pos + bboxBitmapBytes, pos + bboxSize));
  pos += bboxSize;
  const instructions = makeCursor(transformed.subarray(pos, pos + instructionSize));

  const glyphChunks: Uint8Array[] = [];
  const loca = new Uint8Array((numGlyphs + 1) * 4);
  const locaView = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
  let glyfOffset = 0;

  for (let g = 0; g < numGlyphs; g += 1) {
    locaView.setUint32(g * 4, glyfOffset, false);
    const hasBbox = ((bboxBitmap[g >>> 3] ?? 0) & (0x80 >>> (g & 7))) !== 0;
    const contours = readI16(nContour);

    if (contours === 0) {
      if (hasBbox) bboxStream.offset += 8;
      continue;
    }

    if (contours > 0) {
      const endPts: number[] = [];
      let totalPoints = 0;

      for (let c = 0; c < contours; c += 1) {
        totalPoints += read255UInt16(nPoints);
        endPts.push(totalPoints - 1);
      }

      const ptFlags = new Uint8Array(totalPoints);
      const dxList: number[] = [];
      const dyList: number[] = [];
      let x = 0;
      let y = 0;
      let xMin = 32767;
      let yMin = 32767;
      let xMax = -32768;
      let yMax = -32768;

      for (let p = 0; p < totalPoints; p += 1) {
        const flag = readU8(flags);
        ptFlags[p] = (flag & 0x80) === 0 ? 1 : 0;
        const [dx, dy] = decodeTriplet(flag, glyphStream);
        dxList.push(dx);
        dyList.push(dy);
        x += dx;
        y += dy;

        if (x < xMin) xMin = x;

        if (x > xMax) xMax = x;

        if (y < yMin) yMin = y;

        if (y > yMax) yMax = y;
      }

      if (hasBbox) {
        xMin = readI16(bboxStream);
        yMin = readI16(bboxStream);
        xMax = readI16(bboxStream);
        yMax = readI16(bboxStream);
      } else if (totalPoints === 0) {
        xMin = 0;
        yMin = 0;
        xMax = 0;
        yMax = 0;
      }

      const instrLen = read255UInt16(glyphStream);

      const instrBytes = instructions.data.subarray(
        instructions.offset,
        instructions.offset + instrLen,
      );

      instructions.offset += instrLen;

      const rawLen = 10 + contours * 2 + 2 + instrLen + totalPoints + totalPoints * 4;
      const paddedLen = (rawLen + 3) & ~3;
      const out = new Uint8Array(paddedLen);
      const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
      outView.setInt16(0, contours, false);
      outView.setInt16(2, xMin, false);
      outView.setInt16(4, yMin, false);
      outView.setInt16(6, xMax, false);
      outView.setInt16(8, yMax, false);

      let cursor = 10;

      for (const endPt of endPts) {
        outView.setUint16(cursor, endPt, false);
        cursor += 2;
      }

      outView.setUint16(cursor, instrLen, false);
      cursor += 2;
      out.set(instrBytes, cursor);
      cursor += instrLen;
      out.set(ptFlags, cursor);
      cursor += totalPoints;

      for (const dx of dxList) {
        outView.setInt16(cursor, dx, false);
        cursor += 2;
      }

      for (const dy of dyList) {
        outView.setInt16(cursor, dy, false);
        cursor += 2;
      }

      glyphChunks.push(out);
      glyfOffset += paddedLen;
    } else {
      const xMin = readI16(bboxStream);
      const yMin = readI16(bboxStream);
      const xMax = readI16(bboxStream);
      const yMax = readI16(bboxStream);
      const compStart = compositeStream.offset;
      let hasInstructions = false;

      for (;;) {
        const compFlags = readU16(compositeStream);
        compositeStream.offset += 2; // glyphIndex
        compositeStream.offset += (compFlags & 0x0001) !== 0 ? 4 : 2;

        if ((compFlags & 0x0008) !== 0) compositeStream.offset += 2;
        else if ((compFlags & 0x0040) !== 0) compositeStream.offset += 4;
        else if ((compFlags & 0x0080) !== 0) compositeStream.offset += 8;

        if ((compFlags & 0x0100) !== 0) hasInstructions = true;

        if ((compFlags & 0x0020) === 0) break;
      }

      const compBytes = compositeStream.data.subarray(compStart, compositeStream.offset);
      const instrLen = hasInstructions ? read255UInt16(glyphStream) : 0;

      const instrBytes =
        instrLen > 0
          ? instructions.data.subarray(instructions.offset, instructions.offset + instrLen)
          : new Uint8Array(0);

      instructions.offset += instrLen;

      const rawLen = 10 + compBytes.byteLength + (hasInstructions ? 2 + instrLen : 0);
      const paddedLen = (rawLen + 3) & ~3;
      const out = new Uint8Array(paddedLen);
      const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
      outView.setInt16(0, -1, false);
      outView.setInt16(2, xMin, false);
      outView.setInt16(4, yMin, false);
      outView.setInt16(6, xMax, false);
      outView.setInt16(8, yMax, false);
      out.set(compBytes, 10);

      if (hasInstructions) {
        outView.setUint16(10 + compBytes.byteLength, instrLen, false);
        out.set(instrBytes, 12 + compBytes.byteLength);
      }

      glyphChunks.push(out);
      glyfOffset += paddedLen;
    }
  }

  locaView.setUint32(numGlyphs * 4, glyfOffset, false);

  const glyf = new Uint8Array(glyfOffset);
  let writePos = 0;

  for (const chunk of glyphChunks) {
    glyf.set(chunk, writePos);
    writePos += chunk.byteLength;
  }

  return { glyf, loca };
}

function tagToInt(tag: string): number {
  return (
    (((tag.charCodeAt(0) & 0xff) << 24) |
      ((tag.charCodeAt(1) & 0xff) << 16) |
      ((tag.charCodeAt(2) & 0xff) << 8) |
      (tag.charCodeAt(3) & 0xff)) >>>
    0
  );
}

function tableCheckSum(bytes: Uint8Array): number {
  const padded = new Uint8Array((bytes.byteLength + 3) & ~3);
  padded.set(bytes);
  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  let sum = 0;

  for (let i = 0; i < padded.byteLength; i += 4) {
    sum = (sum + view.getUint32(i, false)) >>> 0;
  }

  return sum;
}

/** Write tables into a font, with checksums. */
export function buildSfnt(
  sfntVersion: number,
  tables: ReadonlyMap<string, Uint8Array>,
): Uint8Array {
  const sorted = Array.from(tables.entries()).toSorted(([a], [b]) => tagToInt(a) - tagToInt(b));

  const numTables = sorted.length;

  let maxPow2 = 1;
  let entrySelector = 0;

  while (maxPow2 * 2 <= numTables) {
    maxPow2 *= 2;
    entrySelector += 1;
  }

  const searchRange = maxPow2 * 16;
  const rangeShift = numTables * 16 - searchRange;
  const headerSize = 12 + numTables * 16;

  let totalSize = headerSize;

  for (const [, data] of sorted) totalSize += (data.byteLength + 3) & ~3;

  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, sfntVersion, false);
  view.setUint16(4, numTables, false);
  view.setUint16(6, searchRange, false);
  view.setUint16(8, entrySelector, false);
  view.setUint16(10, rangeShift, false);

  let writeOffset = headerSize;
  let headOffset: number | undefined;

  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i];

    if (entry === undefined) continue;
    const [tag, raw] = entry;
    const data = tag === "head" ? new Uint8Array(raw) : raw;

    if (tag === "head" && data.byteLength >= 12) {
      new DataView(data.buffer, data.byteOffset, data.byteLength).setUint32(8, 0, false);
      headOffset = writeOffset;
    }

    const base = 12 + i * 16;
    view.setUint32(base, tagToInt(tag), false);
    view.setUint32(base + 4, tableCheckSum(data), false);
    view.setUint32(base + 8, writeOffset, false);
    view.setUint32(base + 12, data.byteLength, false);
    out.set(data, writeOffset);
    writeOffset += (data.byteLength + 3) & ~3;
  }

  if (headOffset !== undefined) {
    const adjustment = (0xb1b0afba - tableCheckSum(out)) >>> 0;
    view.setUint32(headOffset + 8, adjustment, false);
  }

  return out;
}

/** Convert a bundled `@fontsource` TrueType `.woff2` font into a valid standalone `.ttf`. */
function woff2ToTtf(woff2: Uint8Array): Uint8Array {
  const view = new DataView(woff2.buffer, woff2.byteOffset, woff2.byteLength);
  const flavor = view.getUint32(4, false);
  const numTables = view.getUint16(12, false);
  const totalCompressedSize = view.getUint32(20, false);

  const entries: {
    readonly tag: string;
    readonly streamLength: number;
    readonly transformed: boolean;
  }[] = [];

  let offset = 48;

  for (let i = 0; i < numTables; i += 1) {
    const flags = woff2[offset] ?? 0;
    offset += 1;
    const tagIdx = flags & 0x3f;
    let tag: string;

    if (tagIdx === 63) {
      tag = String.fromCharCode(
        woff2[offset] ?? 0,
        woff2[offset + 1] ?? 0,
        woff2[offset + 2] ?? 0,
        woff2[offset + 3] ?? 0,
      );
      offset += 4;
    } else {
      const known = woff2KnownTags[tagIdx];

      if (known === undefined) throw new Error("Unknown WOFF2 tag");
      tag = known;
    }

    const orig = readUIntBase128(woff2, offset);
    offset = orig.next;
    const tv = (flags >>> 6) & 3;

    const transformed = tag === "glyf" || tag === "loca" ? tv !== 3 : tag === "hmtx" && tv === 1;

    let streamLength = orig.value;

    if (transformed) {
      const tr = readUIntBase128(woff2, offset);
      offset = tr.next;
      streamLength = tr.value;
    }

    entries.push({ tag, streamLength, transformed });
  }

  const decompressed = new Uint8Array(
    brotliDecompressSync(woff2.subarray(offset, offset + totalCompressedSize)),
  );

  const tables = new Map<string, Uint8Array>();
  let cursor = 0;

  for (const entry of entries) {
    const slice = decompressed.subarray(cursor, cursor + entry.streamLength);
    cursor += entry.streamLength;

    if (entry.tag === "glyf" && entry.transformed) {
      const { glyf, loca } = reconstructGlyfAndLoca(slice);
      tables.set("glyf", glyf);
      tables.set("loca", loca);
    } else if (entry.tag === "loca" && entry.transformed) {
      continue;
    } else {
      tables.set(entry.tag, new Uint8Array(slice));
    }
  }

  const head = tables.get("head");

  if (head !== undefined && head.byteLength >= 52) {
    // Always write 32-bit `loca` offsets (`indexToLocFormat = 1`).
    new DataView(head.buffer, head.byteOffset, head.byteLength).setInt16(50, 1, false);
  }

  return buildSfnt(flavor, tables);
}

function encodeUtf16Be(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);

  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out[i * 2] = (code >>> 8) & 0xff;
    out[i * 2 + 1] = code & 0xff;
  }

  return out;
}

function buildNameTable(family: string, style: string, postScriptName: string): Uint8Array {
  const records: { readonly nameId: number; readonly value: string }[] = [
    { nameId: 1, value: family },
    { nameId: 2, value: style },
    { nameId: 4, value: family + " " + style },
    { nameId: 6, value: postScriptName },
    { nameId: 16, value: family },
    { nameId: 17, value: style },
  ];

  const encoded = records.map((item) => ({
    nameId: item.nameId,
    bytes: encodeUtf16Be(item.value),
  }));

  const stringOffset = 6 + encoded.length * 12;
  let stringBytes = 0;

  for (const item of encoded) stringBytes += item.bytes.byteLength;

  const out = new Uint8Array(stringOffset + stringBytes);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint16(0, 0, false);
  view.setUint16(2, encoded.length, false);
  view.setUint16(4, stringOffset, false);

  let strCursor = 0;

  for (let i = 0; i < encoded.length; i += 1) {
    const item = encoded[i];

    if (item === undefined) continue;
    const base = 6 + i * 12;
    view.setUint16(base, 3, false); // Windows
    view.setUint16(base + 2, 1, false); // Unicode BMP
    view.setUint16(base + 4, 0x0409, false); // en-US
    view.setUint16(base + 6, item.nameId, false);
    view.setUint16(base + 8, item.bytes.byteLength, false);
    view.setUint16(base + 10, strCursor, false);
    out.set(item.bytes, stringOffset + strCursor);
    strCursor += item.bytes.byteLength;
  }

  return out;
}

/** Read an SFNT's tables into a mutable map so tests can customize a face's name/weight/italic. */
export function unpackSfnt(sfnt: Uint8Array) {
  const view = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength);
  const sfntVersion = view.getUint32(0, false);
  const numTables = view.getUint16(4, false);
  const tables = new Map<string, Uint8Array>();

  for (let i = 0; i < numTables; i += 1) {
    const base = 12 + i * 16;

    const tag = String.fromCharCode(
      sfnt[base] ?? 0,
      sfnt[base + 1] ?? 0,
      sfnt[base + 2] ?? 0,
      sfnt[base + 3] ?? 0,
    );

    const offset = view.getUint32(base + 8, false);
    const length = view.getUint32(base + 12, false);
    tables.set(tag, new Uint8Array(sfnt.subarray(offset, offset + length)));
  }

  return { sfntVersion, tables };
}

/** Rewrite one SFNT face's `name`, `OS/2`, and `head` metadata for distinct TTC face testing. */
function stampTtfMetadata(
  sfnt: Uint8Array,
  meta: {
    readonly family: string;
    readonly style: string;
    readonly postScriptName: string;
    readonly weight: number;
    readonly italic: boolean;
  },
): Uint8Array {
  const { sfntVersion, tables } = unpackSfnt(sfnt);
  tables.set("name", buildNameTable(meta.family, meta.style, meta.postScriptName));

  const os2 = tables.get("OS/2");

  if (os2 !== undefined && os2.byteLength >= 64) {
    const view = new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
    view.setUint16(4, meta.weight, false);
    const currentSelection = view.getUint16(62, false);
    const cleared = currentSelection & ~0x0061; // clear ITALIC (0x01), BOLD (0x20), REGULAR (0x40)

    const nextSelection =
      cleared |
      (meta.italic ? 0x0001 : 0) |
      (meta.weight >= 700 ? 0x0020 : 0) |
      (!meta.italic && meta.weight === 400 ? 0x0040 : 0);

    view.setUint16(62, nextSelection, false);
  }

  const head = tables.get("head");

  if (head !== undefined && head.byteLength >= 46) {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const macStyle = (meta.weight >= 700 ? 0x0001 : 0) | (meta.italic ? 0x0002 : 0);
    view.setUint16(44, macStyle, false);
  }

  return buildSfnt(sfntVersion, tables);
}

/** Pack multiple standalone SFNT fonts into a valid TrueType Collection (`.ttc`) binary. */
export function packTtc(faces: readonly Uint8Array[]): Uint8Array {
  const unpacked = faces.map(unpackSfnt);
  const ttcHeaderSize = 12 + unpacked.length * 4;

  const faceOffsets: number[] = [];
  let dirCursor = ttcHeaderSize;

  for (const face of unpacked) {
    faceOffsets.push(dirCursor);
    dirCursor += 12 + face.tables.size * 16;
  }

  let dataCursor = dirCursor;

  const placedFaces = unpacked.map((face) => {
    const sorted = Array.from(face.tables.entries()).toSorted(
      ([a], [b]) => tagToInt(a) - tagToInt(b),
    );

    const records = sorted.map(([tag, data]) => {
      const offset = dataCursor;
      dataCursor += (data.byteLength + 3) & ~3;

      return { tag, data, offset };
    });

    return { sfntVersion: face.sfntVersion, records };
  });

  const out = new Uint8Array(dataCursor);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, 0x74746366, false); // "ttcf"
  view.setUint16(4, 1, false);
  view.setUint16(6, 0, false);
  view.setUint32(8, placedFaces.length, false);

  for (let i = 0; i < faceOffsets.length; i += 1) {
    view.setUint32(12 + i * 4, faceOffsets[i] ?? 0, false);
  }

  for (let f = 0; f < placedFaces.length; f += 1) {
    const face = placedFaces[f];
    const base = faceOffsets[f];

    if (face === undefined || base === undefined) continue;
    const numTables = face.records.length;

    let maxPow2 = 1;
    let entrySelector = 0;

    while (maxPow2 * 2 <= numTables) {
      maxPow2 *= 2;
      entrySelector += 1;
    }

    const searchRange = maxPow2 * 16;
    const rangeShift = numTables * 16 - searchRange;
    view.setUint32(base, face.sfntVersion, false);
    view.setUint16(base + 4, numTables, false);
    view.setUint16(base + 6, searchRange, false);
    view.setUint16(base + 8, entrySelector, false);
    view.setUint16(base + 10, rangeShift, false);

    for (let i = 0; i < numTables; i += 1) {
      const rec = face.records[i];

      if (rec === undefined) continue;
      const recOffset = base + 12 + i * 16;
      view.setUint32(recOffset, tagToInt(rec.tag), false);
      view.setUint32(recOffset + 4, tableCheckSum(rec.data), false);
      view.setUint32(recOffset + 8, rec.offset, false);
      view.setUint32(recOffset + 12, rec.data.byteLength, false);
      out.set(rec.data, rec.offset);
    }
  }

  return out;
}

const repoRoot = resolve(import.meta.dirname, "../../..");

const paperMono400Path = resolve(
  repoRoot,
  "apps/editor/node_modules/@fontsource/paper-mono/files/paper-mono-latin-400-normal.woff2",
);

const paperMono800Path = resolve(
  repoRoot,
  "apps/editor/node_modules/@fontsource/paper-mono/files/paper-mono-latin-800-normal.woff2",
);

const padded = (size: number) => (size + 3) & ~3;

/** Pack a font as WOFF, with every table compressed. */
export function packWoff(sfnt: Uint8Array): Uint8Array<ArrayBuffer> {
  const { sfntVersion, tables } = unpackSfnt(sfnt);

  const packed = Array.from(tables, ([tag, bytes]) => {
    const data = deflateSync(bytes);

    // A table that does not get smaller is stored as it is.
    return { tag, size: bytes.byteLength, data: data.byteLength < bytes.byteLength ? data : bytes };
  });

  const start = 44 + packed.length * 20;
  const total = packed.reduce((size, { data }) => size + padded(data.byteLength), start);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x774f4646, false);
  view.setUint32(4, sfntVersion, false);
  view.setUint32(8, total, false);
  view.setUint16(12, packed.length, false);
  view.setUint32(16, sfnt.byteLength, false);
  view.setUint16(20, 1, false);
  let offset = start;

  for (const [index, { tag, size, data }] of packed.entries()) {
    const record = 44 + index * 20;
    view.setUint32(record, tagToInt(tag), false);
    view.setUint32(record + 4, offset, false);
    view.setUint32(record + 8, data.byteLength, false);
    view.setUint32(record + 12, size, false);
    view.setUint32(record + 16, tableCheckSum(tables.get(tag) ?? data), false);
    out.set(data, offset);
    offset += padded(data.byteLength);
  }

  return out;
}

/**
 * Give a font more characters, each drawn with a glyph that it already has. Rules of the font that
 * replace or move glyphs are removed, so only the character table decides what is drawn.
 */
export function withCharacters(font: Uint8Array, characters: Iterable<string>): Uint8Array {
  const { sfntVersion, tables } = unpackSfnt(font);
  const maxp = tables.get("maxp");

  if (maxp === undefined) throw new Error("No maxp table");
  const count = new DataView(maxp.buffer, maxp.byteOffset, maxp.byteLength).getUint16(4, false);
  const codes = Array.from(new Set(characters), (character) => character.codePointAt(0) ?? 0);
  codes.sort((a, b) => a - b);
  const cmap = new Uint8Array(28 + codes.length * 12);
  const view = new DataView(cmap.buffer);

  for (const [at, value] of [
    [2, 1],
    [4, 3],
    [6, 10],
    [12, 12],
  ] as const)
    view.setUint16(at, value, false);
  view.setUint32(8, 12, false);
  view.setUint32(16, 16 + codes.length * 12, false);
  view.setUint32(24, codes.length, false);

  for (const [index, code] of codes.entries()) {
    view.setUint32(28 + index * 12, code, false);
    view.setUint32(32 + index * 12, code, false);
    // Neighbors get glyphs far apart, so that a wrong one looks different.
    view.setUint32(36 + index * 12, 1 + ((code * 37) % (count - 1)), false);
  }

  tables.set("cmap", cmap);

  for (const tag of ["GSUB", "GPOS", "GDEF", "kern"]) tables.delete(tag);

  return buildSfnt(sfntVersion, tables);
}

/**
 * A `.ttf` file with a family name of its own, and what its license allows (`fsType`).
 *
 * @param change - Changes other tables before the file is written.
 */
export async function buildNamedTtf(
  family: string,
  rights = 0,
  change?: (tables: Map<string, Uint8Array>) => void,
): Promise<Uint8Array> {
  const font = stampTtfMetadata(woff2ToTtf(new Uint8Array(await readFile(paperMono400Path))), {
    family,
    style: "Regular",
    postScriptName: family.replaceAll(" ", "") + "-Regular",
    weight: 400,
    italic: false,
  });

  const { sfntVersion, tables } = unpackSfnt(font);
  tables.get("OS/2")?.set([rights >> 8, rights & 255], 8);
  change?.(tables);

  return buildSfnt(sfntVersion, tables);
}

/** A variable font of this repository with an optical size and a weight axis, as a `.ttf` file. */
export async function readVariableTtf(): Promise<Uint8Array> {
  const path = resolve(
    repoRoot,
    "apps/editor/node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-standard-normal.woff2",
  );

  return woff2ToTtf(new Uint8Array(await readFile(path)));
}

/**
 * Build a genuine multi-face `.ttc` collection from the repository's bundled `@fontsource/paper-mono`
 * fonts: face 0 ("Repo Duo" Regular 400), face 1 ("Repo Duo" ExtraBold Italic 800), and face 2
 * ("Repo Companion" Bold 700).
 */
export async function buildRepoTtcFixture(): Promise<{
  readonly ttc: Uint8Array;
  readonly faces: readonly {
    readonly family: string;
    readonly style: string;
    readonly postScriptName: string;
    readonly weight: number;
    readonly italic: boolean;
  }[];
}> {
  const [regularWoff2, heavyWoff2] = await Promise.all([
    readFile(paperMono400Path),
    readFile(paperMono800Path),
  ]);

  const regularTtf = woff2ToTtf(new Uint8Array(regularWoff2));
  const heavyTtf = woff2ToTtf(new Uint8Array(heavyWoff2));

  const faces = [
    {
      family: "Repo Duo",
      style: "Regular",
      postScriptName: "RepoDuo-Regular",
      weight: 400,
      italic: false,
    },
    {
      family: "Repo Duo",
      style: "ExtraBold Italic",
      postScriptName: "RepoDuo-ExtraBoldItalic",
      weight: 800,
      italic: true,
    },
    {
      family: "Repo Companion",
      style: "Bold",
      postScriptName: "RepoCompanion-Bold",
      weight: 700,
      italic: false,
    },
  ] as const;

  const face0 = stampTtfMetadata(regularTtf, faces[0]);
  const face1 = stampTtfMetadata(heavyTtf, faces[1]);
  const face2 = stampTtfMetadata(heavyTtf, faces[2]);

  return { ttc: packTtc([face0, face1, face2]), faces };
}
