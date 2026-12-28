import { Effect, Schema } from "effect";
import { FontAxisTag, FontFeatureTag } from "@draftroom/core";

/** Parsed variable axis entry from an OpenType `fvar` table. */
export type ParsedFontAxis = {
  readonly tag: FontAxisTag;
  readonly min: number;
  readonly defaultValue: number;
  readonly max: number;
  readonly hidden: boolean;
};

/** Parsed variable axes and OpenType layout feature tags from a font binary. */
export type ParsedFontTables = {
  readonly axes: readonly ParsedFontAxis[];
  readonly features: readonly FontFeatureTag[];
};

/** Failure returned when a font binary cannot be decoded into OpenType tables. */
export class FontTableError extends Schema.TaggedError<
  FontTableError,
  { readonly brand: unique symbol }
>()("FontTableError", { reason: Schema.String }) {}

const isAxisTag = Schema.is(FontAxisTag);

const isFeatureTag = Schema.is(FontFeatureTag);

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

const hiddenAxisFlag = 0x0001;

const internalFeatures = new Set([
  "aalt",
  "abvf",
  "abvm",
  "abvs",
  "akhn",
  "blwf",
  "blwm",
  "blws",
  "ccmp",
  "cjct",
  "dist",
  "fina",
  "half",
  "haln",
  "init",
  "isol",
  "locl",
  "mark",
  "medi",
  "mkmk",
  "nukt",
  "pref",
  "pres",
  "pstf",
  "psts",
  "rand",
  "rclt",
  "rlig",
  "rphf",
  "rvrn",
  "vatu",
]);

const defaultEnabledFeatures = new Set(["calt", "clig", "kern", "liga"]);

const featureLabels: ReadonlyMap<string, string> = new Map([
  ["afrc", "Alternative fractions"],
  ["c2pc", "Capitals to petite caps"],
  ["c2sc", "Capitals to small caps"],
  ["calt", "Contextual alternates"],
  ["case", "Case-sensitive forms"],
  ["clig", "Contextual ligatures"],
  ["cpsp", "Capital spacing"],
  ["cswh", "Contextual swash"],
  ["dlig", "Discretionary ligatures"],
  ["dnom", "Denominators"],
  ["frac", "Fractions"],
  ["hist", "Historical forms"],
  ["hlig", "Historical ligatures"],
  ["kern", "Kerning"],
  ["liga", "Standard ligatures"],
  ["lnum", "Lining figures"],
  ["numr", "Numerators"],
  ["onum", "Oldstyle figures"],
  ["ordn", "Ordinals"],
  ["pcap", "Petite caps"],
  ["pnum", "Proportional figures"],
  ["salt", "Stylistic alternates"],
  ["sinf", "Scientific inferiors"],
  ["smcp", "Small caps"],
  ["subs", "Subscript"],
  ["sups", "Superscript"],
  ["swsh", "Swash"],
  ["titl", "Titling alternates"],
  ["tnum", "Tabular figures"],
  ["unic", "Unicase"],
  ["zero", "Slashed zero"],
]);

/** True when an OpenType feature tag is user-facing rather than an internal shaping table. */
export function isUserOpenTypeFeature(tag: string): boolean {
  return !internalFeatures.has(tag);
}

/** True when an OpenType feature is enabled by default in CSS text layout. */
export function isDefaultOnOpenTypeFeature(tag: string): boolean {
  return defaultEnabledFeatures.has(tag);
}

/** Human-readable label for an OpenType feature tag (including `ss01`–`ss20` and `cv01`–`cv99`). */
export function openTypeFeatureLabel(tag: string): string {
  const known = featureLabels.get(tag);

  if (known !== undefined) return known;

  const ssMatch = /^ss(\d{2})$/.exec(tag);

  if (ssMatch?.[1] !== undefined) return "Stylistic set " + String(Number.parseInt(ssMatch[1], 10));

  const cvMatch = /^cv(\d{2})$/.exec(tag);

  if (cvMatch?.[1] !== undefined)
    return "Character variant " + String(Number.parseInt(cvMatch[1], 10));

  return tag;
}

function readTag(bytes: Uint8Array, offset: number): string {
  if (offset + 4 > bytes.byteLength) return "";

  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

/** Parse variation axes and hidden flags from a raw OpenType `fvar` table. */
export function parseFvarTable(bytes: Uint8Array): readonly ParsedFontAxis[] {
  if (bytes.byteLength < 16) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const majorVersion = view.getUint16(0, false);

  if (majorVersion !== 1) return [];
  const axesArrayOffset = view.getUint16(4, false);
  const axisCount = view.getUint16(8, false);
  const axisSize = view.getUint16(10, false);

  if (axisSize < 20) return [];

  const axes: ParsedFontAxis[] = [];

  for (let index = 0; index < axisCount; index += 1) {
    const base = axesArrayOffset + index * axisSize;

    if (base + 20 > bytes.byteLength) break;
    const rawTag = readTag(bytes, base);

    if (!isAxisTag(rawTag)) continue;
    const min = Number((view.getInt32(base + 4, false) / 65536).toFixed(4));
    const defaultValue = Number((view.getInt32(base + 8, false) / 65536).toFixed(4));
    const max = Number((view.getInt32(base + 12, false) / 65536).toFixed(4));
    const flags = view.getUint16(base + 16, false);

    if (min > max) continue;

    axes.push({
      tag: rawTag,
      min,
      defaultValue: Math.min(max, Math.max(min, defaultValue)),
      max,
      hidden: (flags & hiddenAxisFlag) !== 0,
    });
  }

  return axes;
}

/** Parse unique feature tags from a raw OpenType `GSUB` or `GPOS` table's FeatureList. */
export function parseFeatureListTable(bytes: Uint8Array): readonly FontFeatureTag[] {
  if (bytes.byteLength < 10) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const majorVersion = view.getUint16(0, false);

  if (majorVersion !== 1) return [];
  const featureListOffset = view.getUint16(6, false);

  if (featureListOffset + 2 > bytes.byteLength) return [];
  const featureCount = view.getUint16(featureListOffset, false);
  const seen = new Set<FontFeatureTag>();

  for (let index = 0; index < featureCount; index += 1) {
    const recordOffset = featureListOffset + 2 + index * 6;

    if (recordOffset + 6 > bytes.byteLength) break;
    const rawTag = readTag(bytes, recordOffset);

    if (isFeatureTag(rawTag)) seen.add(rawTag);
  }

  return Array.from(seen).toSorted((a, b) => a.localeCompare(b));
}

function readUIntBase128(bytes: Uint8Array, start: number) {
  let accum = 0;

  for (let i = 0; i < 5; i += 1) {
    const b = bytes[start + i];

    if (b === undefined) return undefined;

    if (i === 0 && b === 0x80) return undefined;

    if ((accum & 0xfe000000) !== 0) return undefined;
    accum = ((accum << 7) | (b & 0x7f)) >>> 0;

    if ((b & 0x80) === 0) return { value: accum, next: start + i + 1 };
  }

  return undefined;
}

/** More than any real font unpacks to. A small file can claim to hold gigabytes. */
const maxUnpackedBytes = 128 * 1024 * 1024;

/** Unpack a table, unless it holds more than the file says. */
async function inflate(bytes: Uint8Array, size: number): Promise<Uint8Array | undefined> {
  if (!("DecompressionStream" in globalThis) || size > maxUnpackedBytes) return undefined;

  try {
    const packed = new Blob([new Uint8Array(bytes)]).stream();
    const output = new Uint8Array(size);
    let at = 0;

    for await (const chunk of packed.pipeThrough(new DecompressionStream("deflate"))) {
      if (at + chunk.byteLength > size) return undefined;
      output.set(chunk, at);
      at += chunk.byteLength;
    }

    return output.subarray(0, at);
  } catch {
    return undefined;
  }
}

async function decompressWoff2Stream(
  compressed: Uint8Array,
  expectedLength: number,
): Promise<Uint8Array | undefined> {
  const { decompressBrotliAsync } = await import("./brotli-decode.ts");

  return decompressBrotliAsync(compressed, expectedLength);
}

function combineTables(
  fvarBytes: Uint8Array | undefined,
  gsubBytes: Uint8Array | undefined,
  gposBytes: Uint8Array | undefined,
): ParsedFontTables {
  const axes = fvarBytes !== undefined ? parseFvarTable(fvarBytes) : [];
  const featureSet = new Set<FontFeatureTag>();

  if (gsubBytes !== undefined) {
    for (const tag of parseFeatureListTable(gsubBytes)) featureSet.add(tag);
  }

  if (gposBytes !== undefined) {
    for (const tag of parseFeatureListTable(gposBytes)) featureSet.add(tag);
  }

  return {
    axes,
    features: Array.from(featureSet).toSorted((a, b) => a.localeCompare(b)),
  };
}

function parseSfntTables(bytes: Uint8Array): ParsedFontTables | undefined {
  if (bytes.byteLength < 12) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numTables = view.getUint16(4, false);

  if (12 + numTables * 16 > bytes.byteLength) return undefined;

  let fvar: Uint8Array | undefined;
  let gsub: Uint8Array | undefined;
  let gpos: Uint8Array | undefined;

  for (let index = 0; index < numTables; index += 1) {
    const base = 12 + index * 16;
    const tag = readTag(bytes, base);

    if (tag !== "fvar" && tag !== "GSUB" && tag !== "GPOS") continue;
    const offset = view.getUint32(base + 8, false);
    const length = view.getUint32(base + 12, false);

    if (offset + length > bytes.byteLength) continue;
    const slice = bytes.subarray(offset, offset + length);

    if (tag === "fvar") fvar = slice;
    else if (tag === "GSUB") gsub = slice;
    else gpos = slice;
  }

  return combineTables(fvar, gsub, gpos);
}

/** Tables by name. One that is in the file but cannot be unpacked is undefined. */
type PackedTables = ReadonlyMap<string, Uint8Array | undefined>;

async function readWoff1Tables(
  bytes: Uint8Array,
  wanted: ReadonlySet<string>,
): Promise<PackedTables | undefined> {
  if (bytes.byteLength < 44) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numTables = view.getUint16(12, false);

  if (44 + numTables * 20 > bytes.byteLength) return undefined;
  const tables = new Map<string, Uint8Array | undefined>();
  const packed: { readonly tag: string; readonly slice: Uint8Array; readonly size: number }[] = [];

  for (let index = 0; index < numTables; index += 1) {
    const base = 44 + index * 20;
    const tag = readTag(bytes, base);

    if (!wanted.has(tag) || tables.has(tag)) continue;
    const offset = view.getUint32(base + 4, false);
    const length = view.getUint32(base + 8, false);
    const size = view.getUint32(base + 12, false);
    const inside = offset + length <= bytes.byteLength;
    const slice = bytes.subarray(offset, offset + length);
    tables.set(tag, inside && length >= size ? slice : undefined);

    if (inside && length < size) packed.push({ tag, slice, size });
  }

  const unpacked = await Promise.all(
    packed.map(async ({ tag, slice, size }) => ({ tag, bytes: await inflate(slice, size) })),
  );

  for (const table of unpacked) tables.set(table.tag, table.bytes);

  return tables;
}

async function readWoff2Tables(
  bytes: Uint8Array,
  wanted: ReadonlySet<string>,
): Promise<PackedTables | undefined> {
  if (bytes.byteLength < 48) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numTables = view.getUint16(12, false);
  const totalCompressedSize = view.getUint32(20, false);

  const entries: { readonly tag: string; readonly streamLength: number }[] = [];
  let offset = 48;
  let totalStreamBytes = 0;

  for (let index = 0; index < numTables; index += 1) {
    const flags = bytes[offset];

    if (flags === undefined) return undefined;
    offset += 1;
    const tagIdx = flags & 0x3f;
    let tag: string;

    if (tagIdx === 63) {
      tag = readTag(bytes, offset);
      offset += 4;
    } else {
      const known = woff2KnownTags[tagIdx];

      if (known === undefined) return undefined;
      tag = known;
    }

    const orig = readUIntBase128(bytes, offset);

    if (orig === undefined) return undefined;
    offset = orig.next;

    let streamLength = orig.value;
    const transformVersion = (flags >>> 6) & 0x03;

    const isTransformed =
      tag === "glyf" || tag === "loca"
        ? transformVersion !== 3
        : tag === "hmtx" && transformVersion === 1;

    if (isTransformed) {
      const transformed = readUIntBase128(bytes, offset);

      if (transformed === undefined) return undefined;
      offset = transformed.next;
      streamLength = transformed.value;
    }

    entries.push({ tag, streamLength });
    totalStreamBytes += streamLength;
  }

  if (offset + totalCompressedSize > bytes.byteLength || totalStreamBytes > maxUnpackedBytes)
    return undefined;

  const tables = new Map<string, Uint8Array | undefined>();

  if (!entries.some(({ tag }) => wanted.has(tag))) return tables;
  const compressed = bytes.subarray(offset, offset + totalCompressedSize);
  const decompressed = await decompressWoff2Stream(compressed, totalStreamBytes);

  if (decompressed === undefined) return undefined;
  let cursor = 0;

  for (const { tag, streamLength } of entries) {
    const next = cursor + streamLength;

    if (wanted.has(tag) && !tables.has(tag))
      tables.set(
        tag,
        next <= decompressed.byteLength ? decompressed.subarray(cursor, next) : undefined,
      );

    cursor = next;
  }

  return tables;
}

const woff1Signature = 0x774f4646;

const woff2Signature = 0x774f4632;

/**
 * Unpack some tables of a WOFF or WOFF2 file.
 *
 * @returns The wanted tables that the file has, with undefined for one that cannot be unpacked. No
 * map at all means that the file itself cannot be read.
 */
export async function readPackedTables(
  bytes: Uint8Array,
  wanted: ReadonlySet<string>,
): Promise<PackedTables | undefined> {
  if (bytes.byteLength < 4) return undefined;
  const signature = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false);

  try {
    if (signature === woff1Signature) return await readWoff1Tables(bytes, wanted);

    return signature === woff2Signature ? await readWoff2Tables(bytes, wanted) : undefined;
  } catch {
    return undefined;
  }
}

const capabilityTables = new Set(["fvar", "GSUB", "GPOS"]);

/** Parse `fvar`, `GSUB` and `GPOS` tables from a raw SFNT (TTF/OTF), WOFF1 or WOFF2 font binary. */
export const parseFontTables = Effect.fn("opentype.parseTables")(function* (bytes: Uint8Array) {
  if (bytes.byteLength < 12) {
    return yield* new FontTableError({ reason: "Font file is too short" });
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = view.getUint32(0, false);

  if (signature === woff1Signature || signature === woff2Signature) {
    const tables = yield* Effect.promise(() => readPackedTables(bytes, capabilityTables));

    if (tables === undefined)
      return yield* new FontTableError({
        reason:
          signature === woff1Signature
            ? "Invalid WOFF1 font binary"
            : "Invalid or unsupported WOFF2 font binary",
      });

    return combineTables(tables.get("fvar"), tables.get("GSUB"), tables.get("GPOS"));
  }

  if (
    signature === 0x00010000 ||
    signature === 0x4f54544f ||
    signature === 0x74727565 ||
    signature === 0x74797031
  ) {
    const result = parseSfntTables(bytes);

    if (result === undefined) {
      return yield* new FontTableError({ reason: "Invalid SFNT font binary" });
    }

    return result;
  }

  return yield* new FontTableError({ reason: "Unrecognized font container signature" });
});
