import { Result } from "effect";
import { heicFailure, type HeicFailure } from "./heic-failure.ts";

/** Maximum single-edge HEIC/HEIF dimension, matching raster limits. */
export const maxHeicDimension = 16_384;

/** Maximum HEIC/HEIF pixel area. Phones take 48-megapixel photos, which need 192 MB of RGBA. */
export const maxHeicPixels = 64 * 1024 * 1024;

/** Maximum tiles in one image. A 64-megapixel photo needs 1024 tiles at 256 by 256 pixels. */
const maxTiles = 1024;

/** Maximum entries read from any one table, so a forged count cannot exhaust memory. */
const maxTableEntries = 32_768;

/** Decoder setup shared by every tile that points at the same `hvcC` property. */
export type HevcConfig = {
  /** RFC 6381 codec string, such as `hvc1.3.E.L90.B0`. */
  readonly codec: string;
  /** The raw `hvcC` payload, which holds the parameter sets. */
  readonly description: Uint8Array;
};

/** One independently decodable HEVC keyframe. */
type HevcTile = {
  readonly config: HevcConfig;
  /** Length-prefixed NAL units, in the form `hvcC` describes. */
  readonly data: Uint8Array;
};

type HeifCrop = Size & {
  readonly kind: "crop";
  readonly left: number;
  readonly top: number;
};

/** One display step with coordinates already resolved against the image size before that step. */
export type HeifTransform =
  | HeifCrop
  | { readonly kind: "rotate"; readonly quarterTurnsCounterclockwise: 1 | 2 | 3 }
  | { readonly kind: "mirror"; readonly swaps: "left-right" | "top-bottom" };

/** An HEVC still, stored as one tile or as a row-major grid of equal tiles. */
export type HevcImage = {
  readonly coding: "hevc";
  /** Size after tiles are joined and cropped, before `transforms`. */
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly tileWidth: number;
  readonly tileHeight: number;
  readonly tiles: readonly HevcTile[];
  /** Steps to apply once each, in order. Exif orientation repeats them and must be ignored. */
  readonly transforms: readonly HeifTransform[];
};

/** The primary image of a HEIF file. `other` covers AVIF and layouts this reader does not join. */
export type HeifImage = HevcImage | { readonly coding: "other" };

type Parsed<A> = Result.Result<A, HeicFailure>;

type Span = { readonly start: number; readonly end: number };

type Size = { readonly width: number; readonly height: number };

type Box = Span & { readonly type: string };

type ItemLocation = {
  readonly constructionMethod: number;
  readonly dataReference: number;
  readonly baseOffset: number;
  readonly extentCount: number;
  readonly extents: Span;
  readonly indexBytes: number;
  readonly offsetBytes: number;
  readonly lengthBytes: number;
};

type AssociationList = {
  readonly count: number;
  readonly wideIndex: boolean;
  readonly entries: Span;
};

type Container = {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  readonly types: ReadonlyMap<number, string>;
  readonly locations: ReadonlyMap<number, ItemLocation>;
  readonly associations: ReadonlyMap<number, AssociationList>;
  readonly properties: readonly Box[];
  readonly itemData: Box | undefined;
  readonly references: Box | undefined;
};

type ItemProperties = Size & {
  readonly hevc: Box | undefined;
  readonly transforms: readonly HeifTransform[];
  /** False when the file demands a property this reader does not know. */
  readonly understood: boolean;
};

/** Properties that describe an image without changing how its pixels are joined or placed. */
const descriptiveProperties = new Set(["auxC", "clli", "colr", "ispe", "mdcv", "pasp", "pixi"]);

const damaged = () => Result.fail(heicFailure("DamagedFile"));

/** Reads big-endian fields from one span and fails instead of reading past its end. */
class SpanReader {
  readonly #view: DataView;
  readonly #end: number;
  #position: number;

  constructor(view: DataView, span: Span) {
    this.#view = view;
    this.#position = span.start;
    this.#end = span.end;
  }

  /** Unread part of the span. */
  get rest(): Span {
    return { start: this.#position, end: this.#end };
  }

  /** Move past `length` bytes and return the span they cover. */
  take(length: number): Parsed<Span> {
    const start = this.#position;

    if (length > this.#end - start) return damaged();
    this.#position += length;

    return Result.succeed({ start, end: this.#position });
  }

  /** Read an unsigned integer. Values past 2^53 round, but no valid offset is that large. */
  uint(length: number): Parsed<number> {
    return Result.map(this.take(length), ({ start }) => {
      switch (length) {
        case 0:
          return 0;
        case 1:
          return this.#view.getUint8(start);
        case 2:
          return this.#view.getUint16(start);
        case 4:
          return this.#view.getUint32(start);
        default:
          return this.#view.getUint32(start) * 2 ** 32 + this.#view.getUint32(start + 4);
      }
    });
  }

  fourCc(): Parsed<string> {
    return Result.map(this.uint(4), (code) =>
      String.fromCharCode(code >>> 24, (code >>> 16) & 0xff, (code >>> 8) & 0xff, code & 0xff),
    );
  }
}

function readBoxes(view: DataView, span: Span, topLevel = false): Parsed<readonly Box[]> {
  return Result.gen(function* () {
    const boxes: Box[] = [];
    let start = span.start;

    while (start < span.end) {
      if (boxes.length === maxTableEntries) return yield* damaged();

      const reader = new SpanReader(view, { start, end: span.end });
      const shortSize = yield* reader.uint(4);
      const type = yield* reader.fourCc();
      let size = shortSize;

      if (shortSize === 1) size = yield* reader.uint(8);
      // Only the last box of a file may leave its size open.
      else if (shortSize === 0 && topLevel) size = span.end - start;

      const payload = reader.rest.start;
      const end = start + size;

      if (end < payload || end > span.end) return yield* damaged();

      boxes.push({ type, start: payload, end });
      start = end;
    }

    return boxes;
  });
}

function requireBox(boxes: readonly Box[], type: string): Parsed<Box> {
  const box = boxes.find((entry) => entry.type === type);

  return box === undefined ? damaged() : Result.succeed(box);
}

function openFullBox(view: DataView, box: Box) {
  return Result.gen(function* () {
    const reader = new SpanReader(view, box);
    const version = yield* reader.uint(1);
    const flags = ((yield* reader.uint(1)) << 16) | (yield* reader.uint(2));

    return { version, flags, reader };
  });
}

function readPrimaryId(view: DataView, box: Box): Parsed<number> {
  return Result.gen(function* () {
    const { version, reader } = yield* openFullBox(view, box);

    return yield* reader.uint(version === 0 ? 2 : 4);
  });
}

function readItemTypes(view: DataView, box: Box): Parsed<ReadonlyMap<number, string>> {
  return Result.gen(function* () {
    const { version, reader } = yield* openFullBox(view, box);
    const count = yield* reader.uint(version === 0 ? 2 : 4);
    const entries = yield* readBoxes(view, reader.rest);
    const types = new Map<number, string>();

    if (entries.length !== count) return yield* damaged();

    for (const entry of entries) {
      const info = yield* openFullBox(view, entry);

      // Versions 0 and 1 predate item types, so no image item uses them.
      if (entry.type !== "infe" || info.version < 2) continue;

      const id = yield* info.reader.uint(info.version === 2 ? 2 : 4);
      yield* info.reader.take(2);

      if (types.has(id)) return yield* damaged();
      types.set(id, yield* info.reader.fourCc());
    }

    return types;
  });
}

function readLocations(view: DataView, box: Box): Parsed<ReadonlyMap<number, ItemLocation>> {
  return Result.gen(function* () {
    const { version, reader } = yield* openFullBox(view, box);

    if (version > 2) return yield* damaged();

    const sizes = yield* reader.uint(2);
    const offsetBytes = sizes >>> 12;
    const lengthBytes = (sizes >>> 8) & 0xf;
    const baseBytes = (sizes >>> 4) & 0xf;
    const indexBytes = version === 0 ? 0 : sizes & 0xf;

    if ([offsetBytes, lengthBytes, baseBytes, indexBytes].some((size) => ![0, 4, 8].includes(size)))
      return yield* damaged();

    const idBytes = version === 2 ? 4 : 2;
    const count = yield* reader.uint(idBytes);
    const locations = new Map<number, ItemLocation>();

    if (count > maxTableEntries) return yield* damaged();

    for (let item = 0; item < count; item += 1) {
      const id = yield* reader.uint(idBytes);
      const constructionMethod = version === 0 ? 0 : (yield* reader.uint(2)) & 0xf;
      const dataReference = yield* reader.uint(2);
      const baseOffset = yield* reader.uint(baseBytes);
      const extentCount = yield* reader.uint(2);
      const extents = yield* reader.take(extentCount * (indexBytes + offsetBytes + lengthBytes));

      if (locations.has(id)) return yield* damaged();

      locations.set(id, {
        constructionMethod,
        dataReference,
        baseOffset,
        extentCount,
        extents,
        indexBytes,
        offsetBytes,
        lengthBytes,
      });
    }

    return locations;
  });
}

function readAssociations(
  view: DataView,
  boxes: readonly Box[],
): Parsed<ReadonlyMap<number, AssociationList>> {
  return Result.gen(function* () {
    const associations = new Map<number, AssociationList>();

    for (const box of boxes) {
      if (box.type !== "ipma") continue;

      const { version, flags, reader } = yield* openFullBox(view, box);
      const wideIndex = (flags & 1) === 1;
      const count = yield* reader.uint(4);

      if (count + associations.size > maxTableEntries) return yield* damaged();

      for (let entry = 0; entry < count; entry += 1) {
        const id = yield* reader.uint(version === 0 ? 2 : 4);
        const propertyCount = yield* reader.uint(1);
        const entries = yield* reader.take(propertyCount * (wideIndex ? 2 : 1));

        if (associations.has(id)) return yield* damaged();
        associations.set(id, { count: propertyCount, wideIndex, entries });
      }
    }

    return associations;
  });
}

function readContainer(bytes: Uint8Array) {
  return Result.gen(function* () {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const file = yield* readBoxes(view, { start: 0, end: bytes.byteLength }, true);

    if (file[0]?.type !== "ftyp") return yield* damaged();

    const meta = yield* openFullBox(view, yield* requireBox(file, "meta"));
    const boxes = yield* readBoxes(view, meta.reader.rest);
    const propertyBoxes = yield* readBoxes(view, yield* requireBox(boxes, "iprp"));

    const container: Container = {
      bytes,
      view,
      types: yield* readItemTypes(view, yield* requireBox(boxes, "iinf")),
      locations: yield* readLocations(view, yield* requireBox(boxes, "iloc")),
      associations: yield* readAssociations(view, propertyBoxes),
      properties: yield* readBoxes(view, yield* requireBox(propertyBoxes, "ipco")),
      itemData: boxes.find((box) => box.type === "idat"),
      references: boxes.find((box) => box.type === "iref"),
    };

    return { container, primaryId: yield* readPrimaryId(view, yield* requireBox(boxes, "pitm")) };
  });
}

/** Reject an empty size as damage and an excessive one as too large, before anything is decoded. */
function checkSize(size: Size): Parsed<Size> {
  if (size.width < 1 || size.height < 1) return damaged();

  if (
    size.width > maxHeicDimension ||
    size.height > maxHeicDimension ||
    size.width * size.height > maxHeicPixels
  )
    return Result.fail(heicFailure("ImageTooLarge"));

  return Result.succeed(size);
}

function readSize(view: DataView, box: Box): Parsed<Size> {
  return Result.gen(function* () {
    const { reader } = yield* openFullBox(view, box);

    return yield* checkSize({ width: yield* reader.uint(4), height: yield* reader.uint(4) });
  });
}

/** Resolve a `clap` box, which stores fractions and an offset between the two centers. */
function readCrop(view: DataView, box: Box, size: Size): Parsed<HeifCrop> {
  return Result.gen(function* () {
    const reader = new SpanReader(view, box);
    const fields: number[] = [];

    for (let field = 0; field < 8; field += 1) fields.push(yield* reader.uint(4));

    const [widthN = 0, widthD = 0, heightN = 0, heightD = 0, xN = 0, xD = 0, yN = 0, yD = 0] =
      fields;

    if (widthD === 0 || heightD === 0 || xD === 0 || yD === 0) return yield* damaged();

    const width = Math.round(widthN / widthD);
    const height = Math.round(heightN / heightD);
    // The two offsets are signed.
    const left = Math.round((xN | 0) / xD + (size.width - widthN / widthD) / 2);
    const top = Math.round((yN | 0) / yD + (size.height - heightN / heightD) / 2);

    if (
      width < 1 ||
      height < 1 ||
      left < 0 ||
      top < 0 ||
      left + width > size.width ||
      top + height > size.height
    )
      return yield* damaged();

    return { kind: "crop", left, top, width, height };
  });
}

function readTransforms(
  view: DataView,
  boxes: readonly Box[],
  initial: Size,
): Parsed<readonly HeifTransform[]> {
  return Result.gen(function* () {
    const transforms: HeifTransform[] = [];
    const seen = new Set<string>();
    let size = initial;

    for (const box of boxes) {
      if (box.type !== "clap" && box.type !== "irot" && box.type !== "imir") continue;

      // One of each is the most a valid image has. Repeats would only buy an attacker extra work.
      if (seen.has(box.type)) return yield* damaged();
      seen.add(box.type);

      if (box.type === "clap") {
        const crop = yield* readCrop(view, box, size);
        transforms.push(crop);
        size = crop;
        continue;
      }

      const value = yield* new SpanReader(view, box).uint(1);

      if (box.type === "imir") {
        transforms.push({
          kind: "mirror",
          swaps: (value & 1) === 1 ? "left-right" : "top-bottom",
        });

        continue;
      }

      const turns = value & 3;

      if (turns === 1 || turns === 2 || turns === 3)
        transforms.push({ kind: "rotate", quarterTurnsCounterclockwise: turns });

      if (turns === 1 || turns === 3) size = { width: size.height, height: size.width };
    }

    return transforms;
  });
}

function readProperties(container: Container, id: number): Parsed<ItemProperties> {
  return Result.gen(function* () {
    const { view, properties } = container;
    const list = container.associations.get(id);

    if (list === undefined) return yield* damaged();

    const reader = new SpanReader(view, list.entries);
    const boxes: Box[] = [];
    let understood = true;

    for (let entry = 0; entry < list.count; entry += 1) {
      const packed = yield* reader.uint(list.wideIndex ? 2 : 1);
      const essentialBit = list.wideIndex ? 0x8000 : 0x80;
      const index = packed & (essentialBit - 1);

      // Index 0 means the item has no property here.
      if (index === 0) continue;

      const box = properties[index - 1];

      if (box === undefined) return yield* damaged();
      boxes.push(box);

      if (
        (packed & essentialBit) !== 0 &&
        !descriptiveProperties.has(box.type) &&
        !["hvcC", "clap", "irot", "imir"].includes(box.type)
      )
        understood = false;
    }

    const size = yield* readSize(view, yield* requireBox(boxes, "ispe"));

    return {
      ...size,
      hevc: boxes.find((box) => box.type === "hvcC"),
      transforms: yield* readTransforms(view, boxes, size),
      understood,
    };
  });
}

/** Build the codec string of ISO/IEC 14496-15 Annex E from the `hvcC` header. */
function readHevcConfig(container: Container, box: Box): Parsed<HevcConfig> {
  return Result.gen(function* () {
    const reader = new SpanReader(container.view, box);
    const header = yield* new SpanReader(container.view, box).take(23);
    const version = yield* reader.uint(1);
    const profile = yield* reader.uint(1);
    let compatibility = yield* reader.uint(4);
    const constraintSpan = yield* reader.take(6);
    const level = yield* reader.uint(1);

    if (version !== 1) return yield* damaged();

    // The string lists the 32 compatibility flags in reverse bit order.
    let reversed = 0;

    for (let bit = 0; bit < 32; bit += 1) {
      reversed = reversed * 2 + (compatibility & 1);
      compatibility >>>= 1;
    }

    const constraints = [...container.bytes.subarray(constraintSpan.start, constraintSpan.end)];

    while (constraints.at(-1) === 0) constraints.pop();

    const space = ["", "A", "B", "C"][profile >>> 6] ?? "";
    const tier = (profile & 0x20) === 0 ? "L" : "H";

    const codec = [
      "hvc1",
      space + String(profile & 0x1f),
      reversed.toString(16).toUpperCase(),
      tier + String(level),
      ...constraints.map((byte) => byte.toString(16).toUpperCase()),
    ].join(".");

    return { codec, description: container.bytes.subarray(header.start, box.end) };
  });
}

function readExtents(container: Container, id: number): Parsed<readonly Span[]> {
  return Result.gen(function* () {
    const location = container.locations.get(id);

    if (
      location === undefined ||
      location.dataReference !== 0 ||
      location.extentCount === 0 ||
      location.extentCount > maxTableEntries
    )
      return yield* damaged();

    let source: Span | undefined;

    if (location.constructionMethod === 0) source = { start: 0, end: container.bytes.byteLength };
    else if (location.constructionMethod === 1) source = container.itemData;

    if (source === undefined) return yield* damaged();

    const reader = new SpanReader(container.view, location.extents);
    const extents: Span[] = [];

    for (let extent = 0; extent < location.extentCount; extent += 1) {
      yield* reader.take(location.indexBytes);
      const offset = yield* reader.uint(location.offsetBytes);
      const length = yield* reader.uint(location.lengthBytes);
      const start = source.start + location.baseOffset + offset;
      const end = start + length;

      if (length === 0 || end > source.end) return yield* damaged();
      extents.push({ start, end });
    }

    return extents;
  });
}

/** Read the bytes of several items. No two extents may overlap, so the total stays under the file size. */
function readItems(container: Container, ids: readonly number[]): Parsed<readonly Uint8Array[]> {
  return Result.gen(function* () {
    const items: (readonly Span[])[] = [];
    let total = 0;

    for (const id of ids) {
      const extents = yield* readExtents(container, id);
      total += extents.length;

      if (total > maxTableEntries) return yield* damaged();
      items.push(extents);
    }

    const ordered = items.flat().toSorted((a, b) => a.start - b.start);

    if (ordered.some((span, index) => index > 0 && span.start < (ordered[index - 1]?.end ?? 0)))
      return yield* damaged();

    return items.map((extents) => {
      const [first] = extents;

      if (first !== undefined && extents.length === 1)
        return container.bytes.subarray(first.start, first.end);

      const joined = new Uint8Array(
        extents.reduce((length, span) => length + span.end - span.start, 0),
      );

      let position = 0;

      for (const span of extents) {
        joined.set(container.bytes.subarray(span.start, span.end), position);
        position += span.end - span.start;
      }

      return joined;
    });
  });
}

/** Find the tiles a grid is built from, in row-major order. */
function readTileIds(container: Container, gridId: number): Parsed<readonly number[]> {
  return Result.gen(function* () {
    const { view, references } = container;

    if (references === undefined) return yield* damaged();

    const { version, reader } = yield* openFullBox(view, references);
    const idBytes = version === 0 ? 2 : 4;

    for (const box of yield* readBoxes(view, reader.rest)) {
      if (box.type !== "dimg") continue;

      const fields = new SpanReader(view, box);

      if ((yield* fields.uint(idBytes)) !== gridId) continue;

      const count = yield* fields.uint(2);
      const ids = new Set<number>();

      if (count === 0 || count > maxTiles) return yield* damaged();

      for (let tile = 0; tile < count; tile += 1) ids.add(yield* fields.uint(idBytes));

      // A reference list may name each item only once.
      if (ids.size !== count) return yield* damaged();

      return [...ids];
    }

    return yield* damaged();
  });
}

function readGridLayout(data: Uint8Array) {
  return Result.gen(function* () {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const reader = new SpanReader(view, { start: 0, end: data.byteLength });
    const version = yield* reader.uint(1);
    const sizeBytes = ((yield* reader.uint(1)) & 1) === 1 ? 4 : 2;
    const rows = (yield* reader.uint(1)) + 1;
    const columns = (yield* reader.uint(1)) + 1;
    const width = yield* reader.uint(sizeBytes);
    const height = yield* reader.uint(sizeBytes);

    if (version !== 0) return yield* damaged();

    return { rows, columns, width, height };
  });
}

function readSingle(
  container: Container,
  id: number,
  properties: ItemProperties,
): Parsed<HeifImage> {
  return Result.gen(function* () {
    if (properties.hevc === undefined) return yield* damaged();

    const config = yield* readHevcConfig(container, properties.hevc);
    const [data] = yield* readItems(container, [id]);

    if (data === undefined) return yield* damaged();

    return {
      coding: "hevc",
      width: properties.width,
      height: properties.height,
      columns: 1,
      tileWidth: properties.width,
      tileHeight: properties.height,
      tiles: [{ config, data }],
      transforms: properties.transforms,
    };
  });
}

function readGrid(container: Container, id: number, properties: ItemProperties): Parsed<HeifImage> {
  return Result.gen(function* () {
    const tileIds = yield* readTileIds(container, id);
    const tileTypes = tileIds.map((tileId) => container.types.get(tileId));

    // A grid inside a grid is invalid, which also rules out reference cycles.
    if (tileTypes.some((type) => type === undefined || type === "grid")) return yield* damaged();

    if (tileTypes.some((type) => type !== "hvc1")) return { coding: "other" };

    const [layoutData, ...tileData] = yield* readItems(container, [id, ...tileIds]);

    if (layoutData === undefined) return yield* damaged();

    const layout = yield* readGridLayout(layoutData);

    if (
      layout.rows * layout.columns !== tileIds.length ||
      layout.width !== properties.width ||
      layout.height !== properties.height
    )
      return yield* damaged();

    const configs = new Map<Box, HevcConfig>();
    const tiles: HevcTile[] = [];
    let tileSize: Size | undefined;

    for (const [index, data] of tileData.entries()) {
      const tile = yield* readProperties(container, tileIds[index] ?? 0);

      if (!tile.understood || tile.transforms.length > 0) return { coding: "other" };

      tileSize ??= tile;

      if (
        tile.hevc === undefined ||
        tile.width !== tileSize.width ||
        tile.height !== tileSize.height
      )
        return yield* damaged();

      const config = configs.get(tile.hevc) ?? (yield* readHevcConfig(container, tile.hevc));
      configs.set(tile.hevc, config);
      tiles.push({ config, data });
    }

    // The tiles must cover the image, and none may lie completely outside it.
    if (
      tileSize === undefined ||
      Math.ceil(layout.width / tileSize.width) !== layout.columns ||
      Math.ceil(layout.height / tileSize.height) !== layout.rows
    )
      return yield* damaged();

    return {
      coding: "hevc",
      width: layout.width,
      height: layout.height,
      columns: layout.columns,
      tileWidth: tileSize.width,
      tileHeight: tileSize.height,
      tiles,
      transforms: properties.transforms,
    };
  });
}

/**
 * Read the primary image of an untrusted HEIF file without decoding it.
 * Fails with `DamagedFile` for a malformed container and `ImageTooLarge` for a declared size over
 * the limits.
 */
export function readHeifImage(bytes: Uint8Array): Parsed<HeifImage> {
  return Result.gen(function* () {
    const { container, primaryId } = yield* readContainer(bytes);
    const type = container.types.get(primaryId);
    const properties = yield* readProperties(container, primaryId);

    if (type === undefined) return yield* damaged();

    if (properties.understood && type === "hvc1")
      return yield* readSingle(container, primaryId, properties);

    if (properties.understood && type === "grid")
      return yield* readGrid(container, primaryId, properties);

    return { coding: "other" };
  });
}
