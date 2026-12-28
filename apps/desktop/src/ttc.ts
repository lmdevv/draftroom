const ttcTag = 0x74746366; // "ttcf"

const sfntTrueType = 0x00010000;

const sfntCff = 0x4f54544f; // "OTTO"

const sfntMacTrueType = 0x74727565; // "true"

const maxTtcFaces = 4096;

const headCheckSumMagic = 0xb1b0afba;

/** Metadata for one face discovered inside a TrueType/OpenType Collection (`.ttc`/`.otc`). */
export type TtcFaceInfo = {
  readonly faceIndex: number;
  readonly family: string;
  readonly style: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly contentType: "font/ttf" | "font/otf";
};

/** Standalone SFNT font binary extracted from one face of a `.ttc`/`.otc` collection. */
type ExtractedTtcFace = {
  readonly bytes: Uint8Array;
  readonly contentType: "font/ttf" | "font/otf";
};

type TableRecord = {
  readonly tag: string;
  readonly tagInt: number;
  readonly checkSum: number;
  readonly offset: number;
  readonly length: number;
};

type ParsedFaceDirectory = {
  readonly sfntVersion: number;
  readonly contentType: "font/ttf" | "font/otf";
  readonly tables: readonly TableRecord[];
};

/** Map a font style string to a CSS numeric weight. */
export function weightOfStyle(style: string): number {
  if (/thin|hairline/i.test(style)) return 100;

  if (/extra ?light|ultra ?light/i.test(style)) return 200;

  if (/light/i.test(style)) return 300;

  if (/medium/i.test(style)) return 500;

  if (/semi ?bold|demi ?bold|demi/i.test(style)) return 600;

  if (/extra ?bold|ultra ?bold/i.test(style)) return 800;

  if (/bold/i.test(style)) return 700;

  if (/black|heavy/i.test(style)) return 900;

  return 400;
}

function isSupportedSfnt(version: number): boolean {
  return version === sfntTrueType || version === sfntCff || version === sfntMacTrueType;
}

function readTag(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

function readTtcOffsets(bytes: Uint8Array): readonly number[] | undefined {
  if (bytes.byteLength < 12) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (view.getUint32(0, false) !== ttcTag) return undefined;
  const majorVersion = view.getUint16(4, false);

  if (majorVersion !== 1 && majorVersion !== 2) return undefined;
  const numFonts = view.getUint32(8, false);

  if (numFonts === 0 || numFonts > maxTtcFaces) return undefined;

  if (12 + numFonts * 4 > bytes.byteLength) return undefined;

  const offsets: number[] = [];

  for (let index = 0; index < numFonts; index += 1) {
    offsets.push(view.getUint32(12 + index * 4, false));
  }

  return offsets;
}

function readFaceDirectory(bytes: Uint8Array, faceOffset: number): ParsedFaceDirectory | undefined {
  if (faceOffset + 12 > bytes.byteLength) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sfntVersion = view.getUint32(faceOffset, false);

  if (!isSupportedSfnt(sfntVersion)) return undefined;
  const numTables = view.getUint16(faceOffset + 4, false);

  if (numTables === 0 || faceOffset + 12 + numTables * 16 > bytes.byteLength) return undefined;

  const tables: TableRecord[] = [];

  for (let index = 0; index < numTables; index += 1) {
    const base = faceOffset + 12 + index * 16;
    const tagInt = view.getUint32(base, false);
    const tag = readTag(bytes, base);
    const checkSum = view.getUint32(base + 4, false);
    const offset = view.getUint32(base + 8, false);
    const length = view.getUint32(base + 12, false);

    if (offset + length > bytes.byteLength) return undefined;
    tables.push({ tag, tagInt, checkSum, offset, length });
  }

  return {
    sfntVersion,
    contentType: sfntVersion === sfntCff ? "font/otf" : "font/ttf",
    tables,
  };
}

function decodeUtf16Be(slice: Uint8Array): string {
  const codeUnits: number[] = [];

  for (let index = 0; index + 1 < slice.byteLength; index += 2) {
    const high = slice[index] ?? 0;
    const low = slice[index + 1] ?? 0;
    codeUnits.push((high << 8) | low);
  }

  return String.fromCharCode(...codeUnits);
}

function decodeMacRoman(slice: Uint8Array): string {
  let result = "";

  for (const byte of slice) {
    result += String.fromCharCode(byte);
  }

  return result;
}

function namePriority(platformId: number, encodingId: number, languageId: number): number {
  // Prefer Windows Unicode English, then other Windows Unicode, then Unicode, then Mac English.
  if (platformId === 3 && (encodingId === 1 || encodingId === 10)) {
    return languageId === 0x0409 ? 5 : 4;
  }

  if (platformId === 0) return 3;

  if (platformId === 1 && encodingId === 0) {
    return languageId === 0 ? 2 : 1;
  }

  return 0;
}

function parseNameStrings(table: Uint8Array): ReadonlyMap<number, string> {
  const result = new Map<number, string>();

  if (table.byteLength < 6) return result;
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint16(2, false);
  const stringOffset = view.getUint16(4, false);

  if (6 + count * 12 > table.byteLength || stringOffset > table.byteLength) return result;

  const priorities = new Map<number, number>();

  for (let index = 0; index < count; index += 1) {
    const base = 6 + index * 12;
    const platformId = view.getUint16(base, false);
    const encodingId = view.getUint16(base + 2, false);
    const languageId = view.getUint16(base + 4, false);
    const nameId = view.getUint16(base + 6, false);
    const length = view.getUint16(base + 8, false);
    const offset = view.getUint16(base + 10, false);

    if (nameId !== 1 && nameId !== 2 && nameId !== 16 && nameId !== 17) continue;
    const priority = namePriority(platformId, encodingId, languageId);

    if (priority === 0 || priority <= (priorities.get(nameId) ?? 0)) continue;

    const start = stringOffset + offset;

    if (start + length > table.byteLength) continue;
    const slice = table.subarray(start, start + length);

    const decoded = platformId === 1 ? decodeMacRoman(slice).trim() : decodeUtf16Be(slice).trim();

    if (decoded.length === 0) continue;
    priorities.set(nameId, priority);
    result.set(nameId, decoded);
  }

  return result;
}

function parseFaceMetadata(
  bytes: Uint8Array,
  faceIndex: number,
  directory: ParsedFaceDirectory,
): TtcFaceInfo | undefined {
  const byTag = new Map(directory.tables.map((table) => [table.tag, table]));
  const nameRecord = byTag.get("name");

  if (nameRecord === undefined) return undefined;

  const names = parseNameStrings(
    bytes.subarray(nameRecord.offset, nameRecord.offset + nameRecord.length),
  );

  const family = names.get(16) ?? names.get(1);

  if (family === undefined || family.length === 0) return undefined;
  const style = names.get(17) ?? names.get(2) ?? "Regular";

  let weight: number | undefined;
  let italic: boolean | undefined;

  const os2Record = byTag.get("OS/2");

  if (os2Record !== undefined && os2Record.length >= 64) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + os2Record.offset, os2Record.length);
    const weightClass = view.getUint16(4, false);

    if (weightClass >= 1 && weightClass <= 1000) weight = weightClass;
    const fsSelection = view.getUint16(62, false);
    italic = (fsSelection & 0x0001) !== 0 || (fsSelection & 0x0200) !== 0;
  }

  const headRecord = byTag.get("head");

  if (headRecord !== undefined && headRecord.length >= 46) {
    const view = new DataView(
      bytes.buffer,
      bytes.byteOffset + headRecord.offset,
      headRecord.length,
    );

    const macStyle = view.getUint16(44, false);

    if (italic === undefined && (macStyle & 0x0002) !== 0) italic = true;

    if (weight === undefined && (macStyle & 0x0001) !== 0) weight = 700;
  }

  return {
    faceIndex,
    family,
    style,
    weight: weight ?? weightOfStyle(style),
    italic: italic ?? /italic|oblique/i.test(style),
    contentType: directory.contentType,
  };
}

/**
 * Inspect all faces stored inside a TrueType/OpenType Collection (`.ttc`/`.otc`).
 * Returns `undefined` when the collection header or any table record is corrupt or truncated.
 */
export function inspectTtc(bytes: Uint8Array): readonly TtcFaceInfo[] | undefined {
  const offsets = readTtcOffsets(bytes);

  if (offsets === undefined) return undefined;

  const faces: TtcFaceInfo[] = [];

  for (let faceIndex = 0; faceIndex < offsets.length; faceIndex += 1) {
    const offset = offsets[faceIndex];

    if (offset === undefined) return undefined;
    const directory = readFaceDirectory(bytes, offset);

    if (directory === undefined) return undefined;
    const metadata = parseFaceMetadata(bytes, faceIndex, directory);

    if (metadata !== undefined) faces.push(metadata);
  }

  return faces.length > 0 ? faces : undefined;
}

function sumUint32Be(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;

  for (let offset = 0; offset + 4 <= bytes.byteLength; offset += 4) {
    sum = (sum + view.getUint32(offset, false)) >>> 0;
  }

  return sum;
}

/**
 * Extract one face from a `.ttc`/`.otc` collection into a standalone `.ttf`/`.otf` binary
 * with recomputed table offsets and `head.checkSumAdjustment`.
 */
export function extractTtcFace(bytes: Uint8Array, faceIndex: number): ExtractedTtcFace | undefined {
  if (!Number.isInteger(faceIndex) || faceIndex < 0) return undefined;
  const offsets = readTtcOffsets(bytes);

  if (offsets === undefined) return undefined;
  const faceOffset = offsets[faceIndex];

  if (faceOffset === undefined) return undefined;
  const directory = readFaceDirectory(bytes, faceOffset);

  if (directory === undefined) return undefined;

  const sortedTables = directory.tables.toSorted((a, b) => a.tagInt - b.tagInt);
  const numTables = sortedTables.length;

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

  for (const table of sortedTables) {
    totalSize += (table.length + 3) & ~3;
  }

  const output = new Uint8Array(totalSize);
  const outView = new DataView(output.buffer, output.byteOffset, output.byteLength);
  outView.setUint32(0, directory.sfntVersion, false);
  outView.setUint16(4, numTables, false);
  outView.setUint16(6, searchRange, false);
  outView.setUint16(8, entrySelector, false);
  outView.setUint16(10, rangeShift, false);

  let writeOffset = headerSize;
  let headOutOffset: number | undefined;
  let headLength = 0;

  for (let index = 0; index < numTables; index += 1) {
    const table = sortedTables[index];

    if (table === undefined) continue;
    const recordOffset = 12 + index * 16;
    outView.setUint32(recordOffset, table.tagInt, false);
    outView.setUint32(recordOffset + 4, table.checkSum, false);
    outView.setUint32(recordOffset + 8, writeOffset, false);
    outView.setUint32(recordOffset + 12, table.length, false);

    output.set(bytes.subarray(table.offset, table.offset + table.length), writeOffset);

    if (table.tag === "head") {
      headOutOffset = writeOffset;
      headLength = table.length;
    }

    writeOffset += (table.length + 3) & ~3;
  }

  if (headOutOffset !== undefined && headLength >= 12) {
    outView.setUint32(headOutOffset + 8, 0, false);
    const adjustment = (headCheckSumMagic - sumUint32Be(output)) >>> 0;
    outView.setUint32(headOutOffset + 8, adjustment, false);
  }

  return { bytes: output, contentType: directory.contentType };
}
