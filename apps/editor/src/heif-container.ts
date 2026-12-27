import { Result } from "effect";

/** Maximum single-edge decoded HEIC/HEIF dimension matching raster limits. */
export const maxHeicDimension = 16_384;

/** Maximum decoded pixel area matching raster limits (64 MiB RGBA). */
export const maxHeicPixels = 16 * 1024 * 1024;

/** Maximum number of grid tiles accepted for a single HEIC/HEIF image. */
export const maxHeicTiles = 512;

const maxBoxCount = 8_192;

const maxItemCount = 4_096;

const maxTotalExtents = 16_384;

const maxPropertyCount = 4_096;

const maxDerivationDepth = 8;

const heifBrands = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
]);

const unsupportedCodecItemTypes = new Set(["av01", "jpeg", "j2k1", "vvc1", "avc1"]);

/** Typed container parsing and composition failure codes. */
export type HeifParseErrorCode = "DamagedFile" | "ImageTooLarge" | "UnsupportedCodec";

/** Transformative item property recorded in `ipma` application order. */
export type HeifTransform =
  | {
      readonly kind: "clap";
      readonly widthN: number;
      readonly widthD: number;
      readonly heightN: number;
      readonly heightD: number;
      readonly horizOffN: number;
      readonly horizOffD: number;
      readonly vertOffN: number;
      readonly vertOffD: number;
    }
  | {
      readonly kind: "irot";
      readonly angle: 0 | 1 | 2 | 3;
    }
  | {
      readonly kind: "imir";
      readonly axis: 0 | 1;
    };

/** One coded HEVC still or grid tile extracted from an ISO-BMFF HEIF container. */
export type HeifTile = {
  readonly itemId: number;
  readonly width: number;
  readonly height: number;
  readonly codec: string;
  readonly hvcC: Uint8Array;
  readonly data: Uint8Array;
};

/** Parsed HEIC/HEIF primary image layout ready for tile decoding and composition. */
export type ParsedHeifImage =
  | {
      readonly kind: "single";
      readonly width: number;
      readonly height: number;
      readonly tile: HeifTile;
      readonly transforms: readonly HeifTransform[];
    }
  | {
      readonly kind: "grid";
      readonly outputWidth: number;
      readonly outputHeight: number;
      readonly rows: number;
      readonly columns: number;
      readonly tileWidth: number;
      readonly tileHeight: number;
      readonly tiles: readonly HeifTile[];
      readonly transforms: readonly HeifTransform[];
    };

/** Decoded RGBA pixel buffer with explicit pixel dimensions. */
export type RgbaImage = {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
};

/** Limits enforced while parsing an untrusted HEIF container before decoding any tiles. */
export type HeifContainerLimits = {
  readonly maxDimension?: number;
  readonly maxPixels?: number;
  readonly maxTiles?: number;
};

type BoxSlice = {
  readonly type: string;
  readonly bodyStart: number;
  readonly boxEnd: number;
};

type BoxBudget = {
  remaining: number;
};

type ItemInfo = {
  readonly id: number;
  readonly protectionIndex: number;
  readonly type: string;
};

type ItemExtent = {
  readonly offset: number;
  readonly length: number;
};

type ItemLocation = {
  readonly itemId: number;
  readonly constructionMethod: number;
  readonly dataReferenceIndex: number;
  readonly baseOffset: number;
  readonly extents: readonly ItemExtent[];
};

type IspeProperty = {
  readonly kind: "ispe";
  readonly width: number;
  readonly height: number;
};

type HvcCProperty = {
  readonly kind: "hvcC";
  readonly bytes: Uint8Array;
};

type PropertyEntry =
  | IspeProperty
  | HvcCProperty
  | HeifTransform
  | { readonly kind: "other"; readonly type: string };

type ResolvedExtentSpan = {
  readonly start: number;
  readonly end: number;
};

type ResolvedLimits = {
  readonly maxDimension: number;
  readonly maxPixels: number;
  readonly maxTiles: number;
};

type MetaTables = {
  readonly primaryItemId: number;
  readonly items: ReadonlyMap<number, ItemInfo>;
  readonly locations: ReadonlyMap<number, ItemLocation>;
  readonly properties: readonly PropertyEntry[];
  readonly associations: ReadonlyMap<number, readonly number[]>;
  readonly dimgRefs: ReadonlyMap<number, readonly number[]>;
  readonly idat: Uint8Array | undefined;
};

function readFourCc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

function readUintVariable(
  view: DataView,
  offset: number,
  size: number,
  end: number,
): number | undefined {
  if (size === 0) return 0;

  if (size === 4) {
    if (offset + 4 > end) return undefined;

    return view.getUint32(offset, false);
  }

  if (size === 8) {
    if (offset + 8 > end) return undefined;

    const hi = view.getUint32(offset, false);
    const lo = view.getUint32(offset + 4, false);

    if (hi > 0x1f_ff_ff) return undefined;

    return hi * 0x1_00_00_00_00 + lo;
  }

  return undefined;
}

function isValidFieldSize(size: number): boolean {
  return size === 0 || size === 4 || size === 8;
}

function readNextBox(
  bytes: Uint8Array,
  view: DataView,
  offset: number,
  end: number,
  budget: BoxBudget,
): Result.Result<BoxSlice, HeifParseErrorCode> {
  if (budget.remaining <= 0) return Result.fail("DamagedFile");
  budget.remaining -= 1;

  if (offset + 8 > end) return Result.fail("DamagedFile");

  const rawSize = view.getUint32(offset, false);
  const type = readFourCc(bytes, offset + 4);
  let headerSize = 8;
  let boxEnd: number;

  if (rawSize === 0) {
    boxEnd = end;
  } else if (rawSize === 1) {
    if (offset + 16 > end) return Result.fail("DamagedFile");

    const hi = view.getUint32(offset + 8, false);
    const lo = view.getUint32(offset + 12, false);

    if (hi > 0x1f_ff_ff) return Result.fail("DamagedFile");

    const largeSize = hi * 0x1_00_00_00_00 + lo;

    if (largeSize < 16 || offset + largeSize > end) return Result.fail("DamagedFile");

    headerSize = 16;
    boxEnd = offset + largeSize;
  } else if (rawSize < 8) {
    return Result.fail("DamagedFile");
  } else {
    if (offset + rawSize > end) return Result.fail("DamagedFile");

    boxEnd = offset + rawSize;
  }

  if (type === "uuid") {
    if (offset + headerSize + 16 > boxEnd) return Result.fail("DamagedFile");
    headerSize += 16;
  }

  if (boxEnd <= offset) return Result.fail("DamagedFile");

  return Result.succeed({ type, bodyStart: offset + headerSize, boxEnd });
}

function reverseBits32(value: number): number {
  let input = value >>> 0;
  let output = 0;

  for (let bit = 0; bit < 32; bit += 1) {
    output = ((output << 1) | (input & 1)) >>> 0;
    input >>>= 1;
  }

  return output >>> 0;
}

function profileSpacePrefix(space: number): string {
  switch (space) {
    case 1:
      return "A";
    case 2:
      return "B";
    case 3:
      return "C";
    default:
      return "";
  }
}

/**
 * Validate an ISO/IEC 14496-15 `hvcC` (`HEVCDecoderConfigurationRecord`) payload and build
 * its RFC 6381 / ISO 14496-15 Annex E.3 codec string (for example `hvc1.1.6.L93.B0`).
 */
export function buildHevcCodecString(hvcC: Uint8Array): string | undefined {
  if (hvcC.byteLength < 23) return undefined;

  const configurationVersion = hvcC[0];

  if (configurationVersion !== 1) return undefined;

  const profileByte = hvcC[1] ?? 0;
  const profileSpace = (profileByte >> 6) & 0x03;
  const tierFlag = (profileByte >> 5) & 0x01;
  const profileIdc = profileByte & 0x1f;

  const view = new DataView(hvcC.buffer, hvcC.byteOffset, hvcC.byteLength);
  const compatFlags = view.getUint32(2, false);
  const levelIdc = hvcC[12] ?? 0;

  // Validate the NAL unit array table fits strictly within the hvcC box.
  const numArrays = hvcC[22] ?? 0;
  let pos = 23;

  for (let arrayIndex = 0; arrayIndex < numArrays; arrayIndex += 1) {
    if (pos + 3 > hvcC.byteLength) return undefined;

    const numNalus = view.getUint16(pos + 1, false);
    pos += 3;

    for (let naluIndex = 0; naluIndex < numNalus; naluIndex += 1) {
      if (pos + 2 > hvcC.byteLength) return undefined;

      const naluLength = view.getUint16(pos, false);
      pos += 2;

      if (pos + naluLength > hvcC.byteLength) return undefined;
      pos += naluLength;
    }
  }

  const compatHex = reverseBits32(compatFlags).toString(16).toUpperCase();
  const tier = tierFlag === 1 ? "H" : "L";
  let lastConstraint = 5;

  while (lastConstraint >= 0 && (hvcC[6 + lastConstraint] ?? 0) === 0) {
    lastConstraint -= 1;
  }

  let codec =
    "hvc1." +
    profileSpacePrefix(profileSpace) +
    String(profileIdc) +
    "." +
    compatHex +
    "." +
    tier +
    String(levelIdc);

  for (let i = 0; i <= lastConstraint; i += 1) {
    codec += "." + (hvcC[6 + i] ?? 0).toString(16).toUpperCase();
  }

  return codec;
}

function parseFtypHasHeifBrand(bytes: Uint8Array, bodyStart: number, boxEnd: number): boolean {
  if (bodyStart + 8 > boxEnd) return false;

  const majorBrand = readFourCc(bytes, bodyStart);

  if (heifBrands.has(majorBrand)) return true;

  for (let pos = bodyStart + 8; pos + 4 <= boxEnd; pos += 4) {
    if (heifBrands.has(readFourCc(bytes, pos))) return true;
  }

  return false;
}

function parsePitm(
  bytes: Uint8Array,
  view: DataView,
  bodyStart: number,
  boxEnd: number,
): Result.Result<number, HeifParseErrorCode> {
  if (bodyStart + 4 > boxEnd) return Result.fail("DamagedFile");

  const version = bytes[bodyStart] ?? 0;

  if (version === 0) {
    if (bodyStart + 6 > boxEnd) return Result.fail("DamagedFile");

    return Result.succeed(view.getUint16(bodyStart + 4, false));
  }

  if (version === 1) {
    if (bodyStart + 8 > boxEnd) return Result.fail("DamagedFile");

    return Result.succeed(view.getUint32(bodyStart + 4, false));
  }

  return Result.fail("DamagedFile");
}

function parseIinf(
  bytes: Uint8Array,
  view: DataView,
  bodyStart: number,
  boxEnd: number,
  budget: BoxBudget,
): Result.Result<ReadonlyMap<number, ItemInfo>, HeifParseErrorCode> {
  if (bodyStart + 4 > boxEnd) return Result.fail("DamagedFile");

  const version = bytes[bodyStart] ?? 0;
  let entryCount: number;
  let cursor: number;

  if (version === 0) {
    if (bodyStart + 6 > boxEnd) return Result.fail("DamagedFile");
    entryCount = view.getUint16(bodyStart + 4, false);
    cursor = bodyStart + 6;
  } else if (version === 1) {
    if (bodyStart + 8 > boxEnd) return Result.fail("DamagedFile");
    entryCount = view.getUint32(bodyStart + 4, false);
    cursor = bodyStart + 8;
  } else {
    return Result.fail("DamagedFile");
  }

  if (entryCount > maxItemCount) return Result.fail("DamagedFile");

  const items = new Map<number, ItemInfo>();
  let seen = 0;

  while (cursor < boxEnd) {
    const child = readNextBox(bytes, view, cursor, boxEnd, budget);

    if (Result.isFailure(child)) return Result.fail(child.failure);

    const { type, bodyStart: infeBody, boxEnd: infeEnd } = child.success;
    cursor = infeEnd;

    if (type !== "infe") continue;

    seen += 1;

    if (seen > entryCount) return Result.fail("DamagedFile");

    if (infeBody + 4 > infeEnd) return Result.fail("DamagedFile");

    const infeVersion = bytes[infeBody] ?? 0;
    let id: number;
    let protectionIndex: number;
    let itemType: string;

    if (infeVersion === 2) {
      if (infeBody + 12 > infeEnd) return Result.fail("DamagedFile");
      id = view.getUint16(infeBody + 4, false);
      protectionIndex = view.getUint16(infeBody + 6, false);
      itemType = readFourCc(bytes, infeBody + 8);
    } else if (infeVersion === 3) {
      if (infeBody + 14 > infeEnd) return Result.fail("DamagedFile");
      id = view.getUint32(infeBody + 4, false);
      protectionIndex = view.getUint16(infeBody + 8, false);
      itemType = readFourCc(bytes, infeBody + 10);
    } else if (infeVersion === 0 || infeVersion === 1) {
      if (infeBody + 8 > infeEnd) return Result.fail("DamagedFile");
      id = view.getUint16(infeBody + 4, false);
      protectionIndex = view.getUint16(infeBody + 6, false);
      itemType = "";
    } else {
      return Result.fail("DamagedFile");
    }

    if (items.has(id)) return Result.fail("DamagedFile");
    items.set(id, { id, protectionIndex, type: itemType });
  }

  if (seen !== entryCount) return Result.fail("DamagedFile");

  return Result.succeed(items);
}

function parseIloc(
  bytes: Uint8Array,
  view: DataView,
  bodyStart: number,
  boxEnd: number,
): Result.Result<ReadonlyMap<number, ItemLocation>, HeifParseErrorCode> {
  if (bodyStart + 6 > boxEnd) return Result.fail("DamagedFile");

  const version = bytes[bodyStart] ?? 0;

  if (version > 2) return Result.fail("DamagedFile");

  const sizeByte0 = bytes[bodyStart + 4] ?? 0;
  const sizeByte1 = bytes[bodyStart + 5] ?? 0;
  const offsetSize = (sizeByte0 >> 4) & 0x0f;
  const lengthSize = sizeByte0 & 0x0f;
  const baseOffsetSize = (sizeByte1 >> 4) & 0x0f;
  const indexSize = version === 0 ? 0 : sizeByte1 & 0x0f;

  if (
    !isValidFieldSize(offsetSize) ||
    !isValidFieldSize(lengthSize) ||
    !isValidFieldSize(baseOffsetSize) ||
    !isValidFieldSize(indexSize)
  ) {
    return Result.fail("DamagedFile");
  }

  let cursor = bodyStart + 6;
  let itemCount: number;

  if (version < 2) {
    if (cursor + 2 > boxEnd) return Result.fail("DamagedFile");
    itemCount = view.getUint16(cursor, false);
    cursor += 2;
  } else {
    if (cursor + 4 > boxEnd) return Result.fail("DamagedFile");
    itemCount = view.getUint32(cursor, false);
    cursor += 4;
  }

  if (itemCount > maxItemCount) return Result.fail("DamagedFile");

  const locations = new Map<number, ItemLocation>();
  let totalExtents = 0;

  for (let i = 0; i < itemCount; i += 1) {
    let itemId: number;

    if (version < 2) {
      if (cursor + 2 > boxEnd) return Result.fail("DamagedFile");
      itemId = view.getUint16(cursor, false);
      cursor += 2;
    } else {
      if (cursor + 4 > boxEnd) return Result.fail("DamagedFile");
      itemId = view.getUint32(cursor, false);
      cursor += 4;
    }

    if (locations.has(itemId)) return Result.fail("DamagedFile");

    let constructionMethod = 0;

    if (version === 1 || version === 2) {
      if (cursor + 2 > boxEnd) return Result.fail("DamagedFile");
      constructionMethod = view.getUint16(cursor, false) & 0x0f;
      cursor += 2;
    }

    if (cursor + 2 > boxEnd) return Result.fail("DamagedFile");
    const dataReferenceIndex = view.getUint16(cursor, false);
    cursor += 2;

    const baseOffset = readUintVariable(view, cursor, baseOffsetSize, boxEnd);

    if (baseOffset === undefined) return Result.fail("DamagedFile");
    cursor += baseOffsetSize;

    if (cursor + 2 > boxEnd) return Result.fail("DamagedFile");
    const extentCount = view.getUint16(cursor, false);
    cursor += 2;

    totalExtents += extentCount;

    if (totalExtents > maxTotalExtents) return Result.fail("DamagedFile");

    const extents: ItemExtent[] = [];

    for (let e = 0; e < extentCount; e += 1) {
      if (version >= 1 && indexSize > 0) {
        const extentIndex = readUintVariable(view, cursor, indexSize, boxEnd);

        if (extentIndex === undefined) return Result.fail("DamagedFile");
        cursor += indexSize;
      }

      const extentOffset = readUintVariable(view, cursor, offsetSize, boxEnd);

      if (extentOffset === undefined) return Result.fail("DamagedFile");
      cursor += offsetSize;

      const extentLength = readUintVariable(view, cursor, lengthSize, boxEnd);

      if (extentLength === undefined) return Result.fail("DamagedFile");
      cursor += lengthSize;

      extents.push({ offset: extentOffset, length: extentLength });
    }

    locations.set(itemId, {
      itemId,
      constructionMethod,
      dataReferenceIndex,
      baseOffset,
      extents,
    });
  }

  return Result.succeed(locations);
}

function toRotationAngle(raw: number): 0 | 1 | 2 | 3 {
  switch (raw & 0x03) {
    case 1:
      return 1;
    case 2:
      return 2;
    case 3:
      return 3;
    default:
      return 0;
  }
}

function parseIpco(
  bytes: Uint8Array,
  view: DataView,
  bodyStart: number,
  boxEnd: number,
  budget: BoxBudget,
): Result.Result<readonly PropertyEntry[], HeifParseErrorCode> {
  const properties: PropertyEntry[] = [];
  let cursor = bodyStart;

  while (cursor < boxEnd) {
    if (properties.length >= maxPropertyCount) return Result.fail("DamagedFile");

    const child = readNextBox(bytes, view, cursor, boxEnd, budget);

    if (Result.isFailure(child)) return Result.fail(child.failure);

    const { type, bodyStart: propStart, boxEnd: propEnd } = child.success;
    const propLength = propEnd - propStart;
    cursor = propEnd;

    if (type === "ispe") {
      if (propLength !== 12 || (bytes[propStart] ?? 0) !== 0) return Result.fail("DamagedFile");

      const width = view.getUint32(propStart + 4, false);
      const height = view.getUint32(propStart + 8, false);

      if (width < 1 || height < 1) return Result.fail("DamagedFile");

      properties.push({ kind: "ispe", width, height });
    } else if (type === "hvcC") {
      if (propLength < 23) return Result.fail("DamagedFile");

      properties.push({ kind: "hvcC", bytes: bytes.subarray(propStart, propEnd) });
    } else if (type === "irot") {
      if (propLength !== 1) return Result.fail("DamagedFile");

      properties.push({ kind: "irot", angle: toRotationAngle(bytes[propStart] ?? 0) });
    } else if (type === "imir") {
      if (propLength !== 1) return Result.fail("DamagedFile");

      const axis: 0 | 1 = ((bytes[propStart] ?? 0) & 0x01) === 1 ? 1 : 0;

      properties.push({ kind: "imir", axis });
    } else if (type === "clap") {
      if (propLength !== 32) return Result.fail("DamagedFile");

      const widthN = view.getUint32(propStart, false);
      const widthD = view.getUint32(propStart + 4, false);
      const heightN = view.getUint32(propStart + 8, false);
      const heightD = view.getUint32(propStart + 12, false);
      const horizOffN = view.getInt32(propStart + 16, false);
      const horizOffD = view.getUint32(propStart + 20, false);
      const vertOffN = view.getInt32(propStart + 24, false);
      const vertOffD = view.getUint32(propStart + 28, false);

      if (widthD === 0 || heightD === 0 || horizOffD === 0 || vertOffD === 0) {
        return Result.fail("DamagedFile");
      }

      properties.push({
        kind: "clap",
        widthN,
        widthD,
        heightN,
        heightD,
        horizOffN,
        horizOffD,
        vertOffN,
        vertOffD,
      });
    } else {
      properties.push({ kind: "other", type });
    }
  }

  return Result.succeed(properties);
}

function parseIpma(
  bytes: Uint8Array,
  view: DataView,
  bodyStart: number,
  boxEnd: number,
  associations: Map<number, number[]>,
): Result.Result<void, HeifParseErrorCode> {
  if (bodyStart + 8 > boxEnd) return Result.fail("DamagedFile");

  const version = bytes[bodyStart] ?? 0;

  if (version > 1) return Result.fail("DamagedFile");

  const flags =
    ((bytes[bodyStart + 1] ?? 0) << 16) |
    ((bytes[bodyStart + 2] ?? 0) << 8) |
    (bytes[bodyStart + 3] ?? 0);

  const largeIndex = (flags & 1) !== 0;
  const entryCount = view.getUint32(bodyStart + 4, false);

  if (entryCount > maxItemCount) return Result.fail("DamagedFile");

  let cursor = bodyStart + 8;

  for (let i = 0; i < entryCount; i += 1) {
    let itemId: number;

    if (version < 1) {
      if (cursor + 2 > boxEnd) return Result.fail("DamagedFile");
      itemId = view.getUint16(cursor, false);
      cursor += 2;
    } else {
      if (cursor + 4 > boxEnd) return Result.fail("DamagedFile");
      itemId = view.getUint32(cursor, false);
      cursor += 4;
    }

    if (cursor + 1 > boxEnd) return Result.fail("DamagedFile");
    const assocCount = bytes[cursor] ?? 0;
    cursor += 1;

    let list = associations.get(itemId);

    if (list === undefined) {
      list = [];
      associations.set(itemId, list);
    }

    for (let a = 0; a < assocCount; a += 1) {
      let propIndex: number;

      if (largeIndex) {
        if (cursor + 2 > boxEnd) return Result.fail("DamagedFile");
        propIndex = view.getUint16(cursor, false) & 0x7f_ff;
        cursor += 2;
      } else {
        if (cursor + 1 > boxEnd) return Result.fail("DamagedFile");
        propIndex = (bytes[cursor] ?? 0) & 0x7f;
        cursor += 1;
      }

      if (propIndex > 0) list.push(propIndex);
    }
  }

  return Result.succeed(undefined);
}

function parseIprp(
  bytes: Uint8Array,
  view: DataView,
  bodyStart: number,
  boxEnd: number,
  budget: BoxBudget,
): Result.Result<
  {
    readonly properties: readonly PropertyEntry[];
    readonly associations: ReadonlyMap<number, readonly number[]>;
  },
  HeifParseErrorCode
> {
  let properties: readonly PropertyEntry[] | undefined;
  const associations = new Map<number, number[]>();
  let cursor = bodyStart;

  while (cursor < boxEnd) {
    const child = readNextBox(bytes, view, cursor, boxEnd, budget);

    if (Result.isFailure(child)) return Result.fail(child.failure);

    const { type, bodyStart: childStart, boxEnd: childEnd } = child.success;
    cursor = childEnd;

    if (type === "ipco") {
      if (properties !== undefined) return Result.fail("DamagedFile");
      const parsed = parseIpco(bytes, view, childStart, childEnd, budget);

      if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
      properties = parsed.success;
    } else if (type === "ipma") {
      const parsed = parseIpma(bytes, view, childStart, childEnd, associations);

      if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
    }
  }

  if (properties === undefined) return Result.fail("DamagedFile");

  for (const propIndices of associations.values()) {
    for (const index of propIndices) {
      if (index > properties.length) return Result.fail("DamagedFile");
    }
  }

  return Result.succeed({ properties, associations });
}

function parseIref(
  bytes: Uint8Array,
  view: DataView,
  bodyStart: number,
  boxEnd: number,
  budget: BoxBudget,
): Result.Result<ReadonlyMap<number, readonly number[]>, HeifParseErrorCode> {
  if (bodyStart + 4 > boxEnd) return Result.fail("DamagedFile");

  const version = bytes[bodyStart] ?? 0;

  if (version > 1) return Result.fail("DamagedFile");

  const idSize = version === 0 ? 2 : 4;
  const dimgRefs = new Map<number, number[]>();
  let cursor = bodyStart + 4;

  while (cursor < boxEnd) {
    const child = readNextBox(bytes, view, cursor, boxEnd, budget);

    if (Result.isFailure(child)) return Result.fail(child.failure);

    const { type, bodyStart: refStart, boxEnd: refEnd } = child.success;
    cursor = refEnd;

    if (refStart + idSize + 2 > refEnd) return Result.fail("DamagedFile");

    const fromItemId =
      version === 0 ? view.getUint16(refStart, false) : view.getUint32(refStart, false);

    const refCount = view.getUint16(refStart + idSize, false);

    if (refCount > maxItemCount) return Result.fail("DamagedFile");

    let pos = refStart + idSize + 2;

    if (pos + refCount * idSize > refEnd) return Result.fail("DamagedFile");

    if (type !== "dimg") continue;

    let targets = dimgRefs.get(fromItemId);

    if (targets === undefined) {
      targets = [];
      dimgRefs.set(fromItemId, targets);
    }

    for (let i = 0; i < refCount; i += 1) {
      const toItemId = version === 0 ? view.getUint16(pos, false) : view.getUint32(pos, false);
      pos += idSize;
      targets.push(toItemId);
    }
  }

  return Result.succeed(dimgRefs);
}

function hasDimgCycle(dimgRefs: ReadonlyMap<number, readonly number[]>): boolean {
  // 1 = on current DFS stack, 2 = fully explored without cycle.
  const state = new Map<number, 1 | 2>();

  function visit(itemId: number): boolean {
    const current = state.get(itemId);

    if (current === 1) return true;

    if (current === 2) return false;

    state.set(itemId, 1);
    const targets = dimgRefs.get(itemId);

    if (targets !== undefined) {
      for (const target of targets) {
        if (visit(target)) return true;
      }
    }

    state.set(itemId, 2);

    return false;
  }

  for (const itemId of dimgRefs.keys()) {
    if (visit(itemId)) return true;
  }

  return false;
}

function hasOverlap(spans: ResolvedExtentSpan[]): boolean {
  if (spans.length < 2) return false;

  spans.sort((a, b) => a.start - b.start || a.end - b.end);

  for (let i = 1; i < spans.length; i += 1) {
    const prev = spans[i - 1];
    const curr = spans[i];

    if (prev !== undefined && curr !== undefined && curr.start < prev.end) return true;
  }

  return false;
}

function validateIlocExtents(
  locations: ReadonlyMap<number, ItemLocation>,
  fileLength: number,
  idatLength: number | undefined,
): Result.Result<void, HeifParseErrorCode> {
  const fileSpans: ResolvedExtentSpan[] = [];
  const idatSpans: ResolvedExtentSpan[] = [];

  for (const loc of locations.values()) {
    if (loc.dataReferenceIndex !== 0) continue;

    if (loc.constructionMethod !== 0 && loc.constructionMethod !== 1) continue;

    const maxLen = loc.constructionMethod === 0 ? fileLength : idatLength;

    if (maxLen === undefined) {
      if (loc.extents.length > 0) return Result.fail("DamagedFile");
      continue;
    }

    const bucket = loc.constructionMethod === 0 ? fileSpans : idatSpans;

    for (const extent of loc.extents) {
      if (extent.length === 0) return Result.fail("DamagedFile");

      const start = loc.baseOffset + extent.offset;
      const end = start + extent.length;

      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > maxLen) {
        return Result.fail("DamagedFile");
      }

      bucket.push({ start, end });
    }
  }

  if (hasOverlap(fileSpans) || hasOverlap(idatSpans)) return Result.fail("DamagedFile");

  return Result.succeed(undefined);
}

function readItemPayload(
  itemId: number,
  bytes: Uint8Array,
  locations: ReadonlyMap<number, ItemLocation>,
  idat: Uint8Array | undefined,
): Result.Result<Uint8Array, HeifParseErrorCode> {
  const loc = locations.get(itemId);

  if (loc === undefined || loc.dataReferenceIndex !== 0 || loc.extents.length === 0) {
    return Result.fail("DamagedFile");
  }

  let backing: Uint8Array;

  if (loc.constructionMethod === 0) {
    backing = bytes;
  } else if (loc.constructionMethod === 1 && idat !== undefined) {
    backing = idat;
  } else {
    return Result.fail("DamagedFile");
  }

  if (loc.extents.length === 1) {
    const only = loc.extents[0];

    if (only === undefined || only.length === 0) return Result.fail("DamagedFile");

    const start = loc.baseOffset + only.offset;
    const end = start + only.length;

    if (start < 0 || end > backing.byteLength) return Result.fail("DamagedFile");

    return Result.succeed(backing.subarray(start, end));
  }

  let totalLength = 0;

  for (const extent of loc.extents) {
    if (extent.length === 0) return Result.fail("DamagedFile");
    totalLength += extent.length;

    if (totalLength > backing.byteLength) return Result.fail("DamagedFile");
  }

  const out = new Uint8Array(totalLength);
  let writeOffset = 0;

  for (const extent of loc.extents) {
    const start = loc.baseOffset + extent.offset;
    const end = start + extent.length;

    if (start < 0 || end > backing.byteLength) return Result.fail("DamagedFile");

    out.set(backing.subarray(start, end), writeOffset);
    writeOffset += extent.length;
  }

  return Result.succeed(out);
}

function collectItemProperties(itemId: number, tables: MetaTables) {
  const indices = tables.associations.get(itemId) ?? [];
  let ispe: IspeProperty | undefined;
  let hvcC: HvcCProperty | undefined;
  let hvcCIndex: number | undefined;
  const transforms: HeifTransform[] = [];

  for (const propIndex of indices) {
    const entry = tables.properties[propIndex - 1];

    if (entry === undefined) continue;

    switch (entry.kind) {
      case "ispe":
        ispe = entry;
        break;
      case "hvcC":
        hvcC = entry;
        hvcCIndex = propIndex;
        break;
      case "clap":
      case "irot":
      case "imir":
        transforms.push(entry);
        break;
      case "other":
        break;
    }
  }

  return { ispe, hvcC, hvcCIndex, transforms };
}

function checkDimensions(
  width: number,
  height: number,
  limits: ResolvedLimits,
): Result.Result<void, HeifParseErrorCode> {
  if (width < 1 || height < 1) return Result.fail("DamagedFile");

  if (width > limits.maxDimension || height > limits.maxDimension) {
    return Result.fail("ImageTooLarge");
  }

  if (width * height > limits.maxPixels) return Result.fail("ImageTooLarge");

  return Result.succeed(undefined);
}

function parseMeta(
  bytes: Uint8Array,
  view: DataView,
  bodyStart: number,
  boxEnd: number,
  budget: BoxBudget,
): Result.Result<MetaTables, HeifParseErrorCode> {
  if (bodyStart + 4 > boxEnd) return Result.fail("DamagedFile");

  const version = bytes[bodyStart] ?? 0;

  if (version !== 0) return Result.fail("DamagedFile");

  let primaryItemId: number | undefined;
  let items: ReadonlyMap<number, ItemInfo> | undefined;
  let locations: ReadonlyMap<number, ItemLocation> | undefined;
  let properties: readonly PropertyEntry[] | undefined;
  let associations: ReadonlyMap<number, readonly number[]> | undefined;
  let dimgRefs: ReadonlyMap<number, readonly number[]> = new Map();
  let idat: Uint8Array | undefined;
  let cursor = bodyStart + 4;

  while (cursor < boxEnd) {
    const child = readNextBox(bytes, view, cursor, boxEnd, budget);

    if (Result.isFailure(child)) return Result.fail(child.failure);

    const { type, bodyStart: childStart, boxEnd: childEnd } = child.success;
    cursor = childEnd;

    if (type === "hdlr") {
      if (childStart + 12 > childEnd) return Result.fail("DamagedFile");
      const handlerType = readFourCc(bytes, childStart + 8);

      if (handlerType !== "pict") return Result.fail("DamagedFile");
    } else if (type === "pitm") {
      const parsed = parsePitm(bytes, view, childStart, childEnd);

      if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
      primaryItemId = parsed.success;
    } else if (type === "iinf") {
      const parsed = parseIinf(bytes, view, childStart, childEnd, budget);

      if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
      items = parsed.success;
    } else if (type === "iloc") {
      const parsed = parseIloc(bytes, view, childStart, childEnd);

      if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
      locations = parsed.success;
    } else if (type === "iprp") {
      const parsed = parseIprp(bytes, view, childStart, childEnd, budget);

      if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
      properties = parsed.success.properties;
      associations = parsed.success.associations;
    } else if (type === "iref") {
      const parsed = parseIref(bytes, view, childStart, childEnd, budget);

      if (Result.isFailure(parsed)) return Result.fail(parsed.failure);
      dimgRefs = parsed.success;
    } else if (type === "idat") {
      if (idat !== undefined) return Result.fail("DamagedFile");
      idat = bytes.subarray(childStart, childEnd);
    }
  }

  if (
    primaryItemId === undefined ||
    items === undefined ||
    locations === undefined ||
    properties === undefined ||
    associations === undefined
  ) {
    return Result.fail("DamagedFile");
  }

  if (hasDimgCycle(dimgRefs)) return Result.fail("DamagedFile");

  const ilocCheck = validateIlocExtents(locations, bytes.byteLength, idat?.byteLength);

  if (Result.isFailure(ilocCheck)) return Result.fail(ilocCheck.failure);

  return Result.succeed({
    primaryItemId,
    items,
    locations,
    properties,
    associations,
    dimgRefs,
    idat,
  });
}

function resolveHvc1Tile(
  itemId: number,
  bytes: Uint8Array,
  tables: MetaTables,
  limits: ResolvedLimits,
  codecCache: Map<number, string>,
): Result.Result<
  { readonly tile: HeifTile; readonly transforms: readonly HeifTransform[] },
  HeifParseErrorCode
> {
  const { ispe, hvcC, hvcCIndex, transforms } = collectItemProperties(itemId, tables);

  if (ispe === undefined || hvcC === undefined || hvcCIndex === undefined) {
    return Result.fail("DamagedFile");
  }

  const sizeCheck = checkDimensions(ispe.width, ispe.height, limits);

  if (Result.isFailure(sizeCheck)) return Result.fail(sizeCheck.failure);

  let codec = codecCache.get(hvcCIndex);

  if (codec === undefined) {
    const built = buildHevcCodecString(hvcC.bytes);

    if (built === undefined) return Result.fail("DamagedFile");
    codec = built;
    codecCache.set(hvcCIndex, codec);
  }

  const payload = readItemPayload(itemId, bytes, tables.locations, tables.idat);

  if (Result.isFailure(payload)) return Result.fail(payload.failure);

  return Result.succeed({
    tile: {
      itemId,
      width: ispe.width,
      height: ispe.height,
      codec,
      hvcC: hvcC.bytes,
      data: payload.success,
    },
    transforms,
  });
}

function resolveImageItem(
  itemId: number,
  bytes: Uint8Array,
  tables: MetaTables,
  limits: ResolvedLimits,
  visiting: Set<number>,
  depth: number,
  codecCache: Map<number, string>,
): Result.Result<ParsedHeifImage, HeifParseErrorCode> {
  if (depth > maxDerivationDepth || visiting.has(itemId)) return Result.fail("DamagedFile");

  const info = tables.items.get(itemId);

  if (info === undefined || info.protectionIndex !== 0) return Result.fail("DamagedFile");

  if (info.type === "hvc1") {
    const resolved = resolveHvc1Tile(itemId, bytes, tables, limits, codecCache);

    if (Result.isFailure(resolved)) return Result.fail(resolved.failure);

    return Result.succeed({
      kind: "single",
      width: resolved.success.tile.width,
      height: resolved.success.tile.height,
      tile: resolved.success.tile,
      transforms: resolved.success.transforms,
    });
  }

  if (info.type === "grid") {
    const { ispe, transforms } = collectItemProperties(itemId, tables);

    if (ispe !== undefined) {
      const ispeCheck = checkDimensions(ispe.width, ispe.height, limits);

      if (Result.isFailure(ispeCheck)) return Result.fail(ispeCheck.failure);
    }

    const payload = readItemPayload(itemId, bytes, tables.locations, tables.idat);

    if (Result.isFailure(payload)) return Result.fail(payload.failure);

    const gridBytes = payload.success;

    if (gridBytes.byteLength < 8) return Result.fail("DamagedFile");

    const gridVersion = gridBytes[0] ?? 0;
    const gridFlags = gridBytes[1] ?? 0;

    if (gridVersion !== 0 || (gridFlags & ~1) !== 0) return Result.fail("DamagedFile");

    const use32Bit = (gridFlags & 1) !== 0;

    if (use32Bit && gridBytes.byteLength < 12) return Result.fail("DamagedFile");

    const rows = (gridBytes[2] ?? 0) + 1;
    const columns = (gridBytes[3] ?? 0) + 1;
    const gridView = new DataView(gridBytes.buffer, gridBytes.byteOffset, gridBytes.byteLength);

    const outputWidth = use32Bit ? gridView.getUint32(4, false) : gridView.getUint16(4, false);

    const outputHeight = use32Bit ? gridView.getUint32(8, false) : gridView.getUint16(6, false);

    const outputCheck = checkDimensions(outputWidth, outputHeight, limits);

    if (Result.isFailure(outputCheck)) return Result.fail(outputCheck.failure);

    const tileCount = rows * columns;

    if (tileCount > limits.maxTiles) return Result.fail("DamagedFile");

    const tileIds = tables.dimgRefs.get(itemId);

    if (tileIds === undefined || tileIds.length !== tileCount) return Result.fail("DamagedFile");

    visiting.add(itemId);
    const tiles: HeifTile[] = [];
    let tileWidth = 0;
    let tileHeight = 0;

    for (const tileId of tileIds) {
      if (visiting.has(tileId)) {
        visiting.delete(itemId);

        return Result.fail("DamagedFile");
      }

      const tileInfo = tables.items.get(tileId);

      if (tileInfo === undefined || tileInfo.protectionIndex !== 0) {
        visiting.delete(itemId);

        return Result.fail("DamagedFile");
      }

      if (tileInfo.type !== "hvc1") {
        visiting.delete(itemId);

        return Result.fail(
          unsupportedCodecItemTypes.has(tileInfo.type) ? "UnsupportedCodec" : "DamagedFile",
        );
      }

      const resolvedTile = resolveHvc1Tile(tileId, bytes, tables, limits, codecCache);

      if (Result.isFailure(resolvedTile)) {
        visiting.delete(itemId);

        return Result.fail(resolvedTile.failure);
      }

      const tile = resolvedTile.success.tile;

      if (tiles.length === 0) {
        tileWidth = tile.width;
        tileHeight = tile.height;
      } else if (tile.width !== tileWidth || tile.height !== tileHeight) {
        visiting.delete(itemId);

        return Result.fail("DamagedFile");
      }

      tiles.push(tile);
    }

    visiting.delete(itemId);

    if (columns * tileWidth < outputWidth || rows * tileHeight < outputHeight) {
      return Result.fail("DamagedFile");
    }

    return Result.succeed({
      kind: "grid",
      outputWidth,
      outputHeight,
      rows,
      columns,
      tileWidth,
      tileHeight,
      tiles,
      transforms,
    });
  }

  if (info.type === "iden") {
    const { ispe, transforms } = collectItemProperties(itemId, tables);

    if (ispe !== undefined) {
      const ispeCheck = checkDimensions(ispe.width, ispe.height, limits);

      if (Result.isFailure(ispeCheck)) return Result.fail(ispeCheck.failure);
    }

    const targets = tables.dimgRefs.get(itemId);
    const targetId = targets?.[0];

    if (targets === undefined || targets.length !== 1 || targetId === undefined) {
      return Result.fail("DamagedFile");
    }

    visiting.add(itemId);

    const inner = resolveImageItem(
      targetId,
      bytes,
      tables,
      limits,
      visiting,
      depth + 1,
      codecCache,
    );

    visiting.delete(itemId);

    if (Result.isFailure(inner)) return Result.fail(inner.failure);

    return Result.succeed({
      ...inner.success,
      transforms: [...inner.success.transforms, ...transforms],
    });
  }

  if (unsupportedCodecItemTypes.has(info.type)) return Result.fail("UnsupportedCodec");

  return Result.fail("DamagedFile");
}

/**
 * Parse an ISO-BMFF HEIC/HEIF container into its coded HEVC tile(s) and ordered display transforms.
 * Enforces bounds, overlap, cycle, dimension, pixel-area, and tile-count checks before decoding.
 */
export function parseHeifContainer(
  bytes: Uint8Array,
  limits: HeifContainerLimits = {},
): Result.Result<ParsedHeifImage, HeifParseErrorCode> {
  if (bytes.byteLength < 12) return Result.fail("DamagedFile");

  const resolvedLimits: ResolvedLimits = {
    maxDimension: limits.maxDimension ?? maxHeicDimension,
    maxPixels: limits.maxPixels ?? maxHeicPixels,
    maxTiles: limits.maxTiles ?? maxHeicTiles,
  };

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const budget: BoxBudget = { remaining: maxBoxCount };
  let hasValidFtyp = false;
  let metaBox: BoxSlice | undefined;
  let cursor = 0;

  while (cursor < bytes.byteLength) {
    const box = readNextBox(bytes, view, cursor, bytes.byteLength, budget);

    if (Result.isFailure(box)) return Result.fail(box.failure);

    const { type, bodyStart, boxEnd } = box.success;
    cursor = boxEnd;

    if (type === "ftyp") {
      if (hasValidFtyp) return Result.fail("DamagedFile");
      hasValidFtyp = parseFtypHasHeifBrand(bytes, bodyStart, boxEnd);

      if (!hasValidFtyp) return Result.fail("DamagedFile");
    } else if (type === "meta") {
      metaBox ??= box.success;
    }
  }

  if (!hasValidFtyp || metaBox === undefined) return Result.fail("DamagedFile");

  const meta = parseMeta(bytes, view, metaBox.bodyStart, metaBox.boxEnd, budget);

  if (Result.isFailure(meta)) return Result.fail(meta.failure);

  return resolveImageItem(
    meta.success.primaryItemId,
    bytes,
    meta.success,
    resolvedLimits,
    new Set(),
    0,
    new Map(),
  );
}

function cropRgba(
  image: RgbaImage,
  left: number,
  top: number,
  cropWidth: number,
  cropHeight: number,
): Result.Result<RgbaImage, HeifParseErrorCode> {
  if (
    cropWidth < 1 ||
    cropHeight < 1 ||
    left < 0 ||
    top < 0 ||
    left + cropWidth > image.width ||
    top + cropHeight > image.height
  ) {
    return Result.fail("DamagedFile");
  }

  if (left === 0 && top === 0 && cropWidth === image.width && cropHeight === image.height) {
    return Result.succeed(image);
  }

  const out = new Uint8ClampedArray(cropWidth * cropHeight * 4);
  const rowBytes = cropWidth * 4;

  for (let y = 0; y < cropHeight; y += 1) {
    const srcStart = ((top + y) * image.width + left) * 4;
    out.set(image.rgba.subarray(srcStart, srcStart + rowBytes), y * rowBytes);
  }

  return Result.succeed({ width: cropWidth, height: cropHeight, rgba: out });
}

function rotateRgba(image: RgbaImage, angle: 0 | 1 | 2 | 3): RgbaImage {
  if (angle === 0) return image;

  const { width: srcW, height: srcH, rgba: src } = image;
  const dstW = angle === 2 ? srcW : srcH;
  const dstH = angle === 2 ? srcH : srcW;
  const dst = new Uint8ClampedArray(dstW * dstH * 4);

  for (let dy = 0; dy < dstH; dy += 1) {
    for (let dx = 0; dx < dstW; dx += 1) {
      let srcX: number;
      let srcY: number;

      if (angle === 1) {
        // 90 degrees counter-clockwise (ISO/IEC 23008-12 irot angle=1).
        srcX = srcW - 1 - dy;
        srcY = dx;
      } else if (angle === 2) {
        // 180 degrees.
        srcX = srcW - 1 - dx;
        srcY = srcH - 1 - dy;
      } else {
        // 270 degrees counter-clockwise (90 degrees clockwise).
        srcX = dy;
        srcY = srcH - 1 - dx;
      }

      const srcIdx = (srcY * srcW + srcX) * 4;
      const dstIdx = (dy * dstW + dx) * 4;
      dst[dstIdx] = src[srcIdx] ?? 0;
      dst[dstIdx + 1] = src[srcIdx + 1] ?? 0;
      dst[dstIdx + 2] = src[srcIdx + 2] ?? 0;
      dst[dstIdx + 3] = src[srcIdx + 3] ?? 0;
    }
  }

  return { width: dstW, height: dstH, rgba: dst };
}

function mirrorRgba(image: RgbaImage, axis: 0 | 1): RgbaImage {
  const { width, height, rgba: src } = image;
  const dst = new Uint8ClampedArray(width * height * 4);

  if (axis === 0) {
    // ISO/IEC 23008-12 imir axis=0: top-to-bottom flip.
    const rowBytes = width * 4;

    for (let dy = 0; dy < height; dy += 1) {
      const srcRow = (height - 1 - dy) * rowBytes;
      dst.set(src.subarray(srcRow, srcRow + rowBytes), dy * rowBytes);
    }

    return { width, height, rgba: dst };
  }

  // ISO/IEC 23008-12 imir axis=1: left-to-right flip.
  for (let dy = 0; dy < height; dy += 1) {
    const rowStart = dy * width * 4;

    for (let dx = 0; dx < width; dx += 1) {
      const srcIdx = rowStart + (width - 1 - dx) * 4;
      const dstIdx = rowStart + dx * 4;
      dst[dstIdx] = src[srcIdx] ?? 0;
      dst[dstIdx + 1] = src[srcIdx + 1] ?? 0;
      dst[dstIdx + 2] = src[srcIdx + 2] ?? 0;
      dst[dstIdx + 3] = src[srcIdx + 3] ?? 0;
    }
  }

  return { width, height, rgba: dst };
}

/** Apply `clap`, `irot`, and `imir` transforms in their exact `ipma` order once. */
export function applyHeifTransforms(
  image: RgbaImage,
  transforms: readonly HeifTransform[],
): Result.Result<RgbaImage, HeifParseErrorCode> {
  let current = image;

  for (const transform of transforms) {
    switch (transform.kind) {
      case "clap": {
        const clapW = transform.widthN / transform.widthD;
        const clapH = transform.heightN / transform.heightD;
        const horizOff = transform.horizOffN / transform.horizOffD;
        const vertOff = transform.vertOffN / transform.vertOffD;
        const cropW = Math.round(clapW);
        const cropH = Math.round(clapH);
        const left = Math.round(horizOff + (current.width - clapW) / 2);
        const top = Math.round(vertOff + (current.height - clapH) / 2);
        const cropped = cropRgba(current, left, top, cropW, cropH);

        if (Result.isFailure(cropped)) return cropped;
        current = cropped.success;
        break;
      }

      case "irot":
        current = rotateRgba(current, transform.angle);
        break;

      case "imir":
        current = mirrorRgba(current, transform.axis);
        break;
    }
  }

  return Result.succeed(current);
}

/**
 * Compose decoded RGBA tile buffers into the primary image cropped to its output size,
 * then apply `clap`, `irot`, and `imir` in `ipma` order exactly once.
 */
export function composeHeifTiles(
  parsed: ParsedHeifImage,
  decodedTiles: readonly RgbaImage[],
): Result.Result<RgbaImage, HeifParseErrorCode> {
  if (parsed.kind === "single") {
    const first = decodedTiles[0];

    if (
      decodedTiles.length !== 1 ||
      first === undefined ||
      first.rgba.byteLength !== first.width * first.height * 4 ||
      first.width < parsed.width ||
      first.height < parsed.height
    ) {
      return Result.fail("DamagedFile");
    }

    const cropped = cropRgba(first, 0, 0, parsed.width, parsed.height);

    if (Result.isFailure(cropped)) return cropped;

    return applyHeifTransforms(cropped.success, parsed.transforms);
  }

  const expectedCount = parsed.rows * parsed.columns;

  if (decodedTiles.length !== expectedCount) return Result.fail("DamagedFile");

  const { outputWidth, outputHeight, rows, columns, tileWidth, tileHeight } = parsed;
  const canvas = new Uint8ClampedArray(outputWidth * outputHeight * 4);

  for (let row = 0; row < rows; row += 1) {
    const dstYStart = row * tileHeight;
    const copyHeight = Math.min(tileHeight, outputHeight - dstYStart);

    if (copyHeight <= 0) continue;

    for (let col = 0; col < columns; col += 1) {
      const dstXStart = col * tileWidth;
      const copyWidth = Math.min(tileWidth, outputWidth - dstXStart);

      if (copyWidth <= 0) continue;

      const tile = decodedTiles[row * columns + col];

      if (
        tile === undefined ||
        tile.rgba.byteLength !== tile.width * tile.height * 4 ||
        tile.width < tileWidth ||
        tile.height < tileHeight
      ) {
        return Result.fail("DamagedFile");
      }

      const rowBytes = copyWidth * 4;

      for (let y = 0; y < copyHeight; y += 1) {
        const srcStart = y * tile.width * 4;
        const dstStart = ((dstYStart + y) * outputWidth + dstXStart) * 4;
        canvas.set(tile.rgba.subarray(srcStart, srcStart + rowBytes), dstStart);
      }
    }
  }

  return applyHeifTransforms(
    { width: outputWidth, height: outputHeight, rgba: canvas },
    parsed.transforms,
  );
}
