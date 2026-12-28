import { writeSfnt, type SfntTable } from "@draftroom/editor/sfnt";
import { Effect } from "effect";
import { FontFileError, type FontFile } from "./font-file.ts";

const ttcTag = 0x74746366; // "ttcf"

const sfntTrueType = 0x00010000;

const sfntCff = 0x4f54544f; // "OTTO"

const sfntMacTrueType = 0x74727565; // "true"

/** The largest known collections hold a few hundred faces. */
const maxTtcFaces = 1024;

/** Real faces have about 30 tables. */
const maxFaceTables = 128;

const maxNameBytes = 256 * 1024;

/** Bytes to read from one collection while listing it. Its outlines are never needed for that. */
const maxInspectBytes = 8 * 1024 * 1024;

/** Metadata for one face discovered inside a TrueType/OpenType Collection (`.ttc`/`.otc`). */
export type TtcFaceInfo = {
  readonly faceIndex: number;
  readonly family: string;
  readonly style: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly contentType: "font/ttf" | "font/otf";
};

type TableRecord = {
  readonly tag: string;
  readonly offset: number;
  readonly length: number;
};

type ParsedFaceDirectory = {
  readonly sfntVersion: number;
  readonly contentType: "font/ttf" | "font/otf";
  readonly tables: ReadonlyMap<string, TableRecord>;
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

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

const damaged = new FontFileError({ reason: "Damaged font collection" });

const readTtcOffsets = Effect.fn("ttc.offsets")(function* (file: FontFile) {
  const header = viewOf(yield* file.read(0, 12));
  const majorVersion = header.getUint16(4, false);

  if (header.getUint32(0, false) !== ttcTag || (majorVersion !== 1 && majorVersion !== 2))
    return yield* damaged;

  const count = header.getUint32(8, false);

  if (count === 0 || count > maxTtcFaces) return yield* damaged;
  const offsets = viewOf(yield* file.read(12, count * 4));

  return Array.from({ length: count }, (_, index) => offsets.getUint32(index * 4, false));
});

/** Read which tables a face has. Tables can be shared by faces, but one face cannot outgrow the file. */
const readFaceDirectory = Effect.fn("ttc.directory")(function* (file: FontFile, start: number) {
  const header = viewOf(yield* file.read(start, 12));
  const sfntVersion = header.getUint32(0, false);

  if (sfntVersion !== sfntTrueType && sfntVersion !== sfntCff && sfntVersion !== sfntMacTrueType)
    return yield* damaged;

  const count = header.getUint16(4, false);

  if (count === 0 || count > maxFaceTables) return yield* damaged;
  const bytes = yield* file.read(start + 12, count * 16);
  const view = viewOf(bytes);
  const tables = new Map<string, TableRecord>();
  let total = 0;

  for (let base = 0; base < bytes.byteLength; base += 16) {
    const tag = String.fromCharCode(...bytes.subarray(base, base + 4));
    const offset = view.getUint32(base + 8, false);
    const length = view.getUint32(base + 12, false);
    total += length;

    if (tables.has(tag) || offset + length > file.size || total > file.size) return yield* damaged;
    tables.set(tag, { tag, offset, length });
  }

  const directory: ParsedFaceDirectory = {
    sfntVersion,
    contentType: sfntVersion === sfntCff ? "font/otf" : "font/ttf",
    tables,
  };

  return directory;
});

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
  // Many records can point at the same long text. Real ones hold the table once at most.
  let left = table.byteLength;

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
    left -= length;

    if (left < 0) return result;
    const slice = table.subarray(start, start + length);

    const decoded = platformId === 1 ? decodeMacRoman(slice).trim() : decodeUtf16Be(slice).trim();

    if (decoded.length === 0) continue;
    priorities.set(nameId, priority);
    result.set(nameId, decoded);
  }

  return result;
}

const readFaceMetadata = Effect.fn("ttc.metadata")(function* (
  file: FontFile,
  faceIndex: number,
  start: number,
) {
  const directory = yield* readFaceDirectory(file, start);
  const nameRecord = directory.tables.get("name");

  if (nameRecord === undefined || nameRecord.length > maxNameBytes) return yield* damaged;
  const names = parseNameStrings(yield* file.read(nameRecord.offset, nameRecord.length));
  const family = names.get(16) ?? names.get(1);

  if (family === undefined || family.length === 0) return yield* damaged;
  const style = names.get(17) ?? names.get(2) ?? "Regular";

  let weight: number | undefined;
  let italic: boolean | undefined;

  const os2Record = directory.tables.get("OS/2");

  if (os2Record !== undefined && os2Record.length >= 64) {
    const view = viewOf(yield* file.read(os2Record.offset, 64));
    const weightClass = view.getUint16(4, false);

    if (weightClass >= 1 && weightClass <= 1000) weight = weightClass;
    const fsSelection = view.getUint16(62, false);
    italic = (fsSelection & 0x0001) !== 0 || (fsSelection & 0x0200) !== 0;
  }

  const headRecord = directory.tables.get("head");

  if (headRecord !== undefined && headRecord.length >= 46) {
    const macStyle = viewOf(yield* file.read(headRecord.offset, 46)).getUint16(44, false);

    if (italic === undefined && (macStyle & 0x0002) !== 0) italic = true;

    if (weight === undefined && (macStyle & 0x0001) !== 0) weight = 700;
  }

  const info: TtcFaceInfo = {
    faceIndex,
    family,
    style,
    weight: weight ?? weightOfStyle(style),
    italic: italic ?? /italic|oblique/i.test(style),
    contentType: directory.contentType,
  };

  return info;
});

/** Fail every read after `limit` bytes, however the tables of a file point at each other. */
function limited(file: FontFile, limit: number): FontFile {
  let left = limit;

  return {
    size: file.size,
    read: (offset, length) =>
      Effect.suspend(() => {
        left -= length;

        return left < 0 ? Effect.fail(damaged) : file.read(offset, length);
      }),
  };
}

/**
 * List the faces of a TrueType/OpenType Collection (`.ttc`/`.otc`) from its headers and names.
 * A damaged face is left out, and a damaged header leaves no faces.
 */
export const inspectTtc = Effect.fn("ttc.inspect")(function* (source: FontFile) {
  const file = limited(source, maxInspectBytes);
  const offsets = yield* readTtcOffsets(file).pipe(Effect.orElseSucceed((): number[] => []));

  const faces = yield* Effect.forEach(offsets, (offset, faceIndex) =>
    readFaceMetadata(file, faceIndex, offset).pipe(Effect.orElseSucceed(() => undefined)),
  );

  return faces.filter((face) => face !== undefined);
});

/** Copy one face of a `.ttc`/`.otc` collection into a standalone `.ttf`/`.otf` file. */
export const extractTtcFace = Effect.fn("ttc.extract")(function* (
  file: FontFile,
  faceIndex: number,
) {
  const start = (yield* readTtcOffsets(file))[faceIndex];

  if (start === undefined) return yield* damaged;
  const directory = yield* readFaceDirectory(file, start);

  const tables = yield* Effect.forEach(directory.tables.values(), ({ tag, offset, length }) =>
    file.read(offset, length).pipe(Effect.map((bytes): SfntTable => ({ tag, bytes }))),
  );

  return {
    bytes: writeSfnt(directory.sfntVersion, tables),
    contentType: directory.contentType,
  };
});
