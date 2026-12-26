import { readFileSync } from "node:fs";
import { deflateRawSync, zstdCompressSync } from "node:zlib";
import {
  ByteBuffer,
  encodeBinarySchema,
  parseSchema,
  type Definition,
  type Schema as KiwiSchema,
} from "kiwi-schema";

const figmaKiwiFixtureSchemaText = `
enum NodeType {
  NONE = 0;
  DOCUMENT = 1;
  CANVAS = 2;
  GROUP = 3;
  FRAME = 4;
  BOOLEAN_OPERATION = 5;
  VECTOR = 6;
  STAR = 7;
  LINE = 8;
  ELLIPSE = 9;
  REGULAR_POLYGON = 10;
  RECTANGLE = 11;
  TEXT = 12;
  SLICE = 13;
  SYMBOL = 14;
  INSTANCE = 15;
  ROUNDED_RECTANGLE = 16;
  SECTION = 17;
  COMPONENT = 18;
  COMPONENT_SET = 19;
  SLOT = 20;
}

enum NodePhase {
  CREATED = 0;
  REMOVED = 1;
}

enum PaintType {
  SOLID = 0;
  GRADIENT_LINEAR = 1;
  GRADIENT_RADIAL = 2;
  GRADIENT_ANGULAR = 3;
  GRADIENT_DIAMOND = 4;
  IMAGE = 5;
}

enum ImageScaleMode {
  STRETCH = 0;
  FIT = 1;
  FILL = 2;
  TILE = 3;
  CROP = 4;
}

enum EffectType {
  INNER_SHADOW = 0;
  DROP_SHADOW = 1;
  FOREGROUND_BLUR = 2;
  BACKGROUND_BLUR = 3;
  LAYER_BLUR = 4;
  GLASS = 5;
  NOISE = 6;
  TEXTURE = 7;
  REPEAT = 8;
  SYMMETRY = 9;
}

enum BlendMode {
  PASS_THROUGH = 0;
  NORMAL = 1;
  DARKEN = 2;
  MULTIPLY = 3;
  COLOR_BURN = 4;
  LIGHTEN = 5;
  SCREEN = 6;
  COLOR_DODGE = 7;
  OVERLAY = 8;
  SOFT_LIGHT = 9;
  HARD_LIGHT = 10;
  DIFFERENCE = 11;
  EXCLUSION = 12;
  HUE = 13;
  SATURATION = 14;
  COLOR = 15;
  LUMINOSITY = 16;
  LINEAR_DODGE = 17;
  LINEAR_BURN = 18;
}

enum StrokeAlign {
  CENTER = 0;
  INSIDE = 1;
  OUTSIDE = 2;
}

enum WindingRule {
  NONZERO = 0;
  ODD = 1;
  EVENODD = 2;
}

enum StrokeCap {
  NONE = 0;
  ROUND = 1;
  SQUARE = 2;
  ARROW_LINES = 3;
  ARROW_EQUILATERAL = 4;
}

enum StrokeJoin {
  MITER = 0;
  BEVEL = 1;
  ROUND = 2;
}

enum BooleanOperation {
  UNION = 0;
  INTERSECT = 1;
  SUBTRACT = 2;
  XOR = 3;
}

enum StackMode {
  NONE = 0;
  HORIZONTAL = 1;
  VERTICAL = 2;
  GRID = 3;
}

enum StackAlign {
  MIN = 0;
  CENTER = 1;
  MAX = 2;
  BASELINE = 3;
  SPACE_BETWEEN = 4;
  SPACE_EVENLY = 5;
}

enum StackWrap {
  NO_WRAP = 0;
  WRAP = 1;
}

enum StackPositioning {
  AUTO = 0;
  ABSOLUTE = 1;
}

enum StackSizing {
  FIXED = 0;
  RESIZE_TO_FIT = 1;
  RESIZE_TO_FIT_WITH_IMPLICIT_SIZE = 2;
}

enum StackChildAlign {
  AUTO = 0;
  STRETCH = 1;
}

enum LayoutSizing {
  FIXED = 0;
  HUG = 1;
  FILL = 2;
}

enum ConstraintType {
  MIN = 0;
  CENTER = 1;
  MAX = 2;
  STRETCH = 3;
  SCALE = 4;
}

enum TextAlignHorizontal {
  LEFT = 0;
  CENTER = 1;
  RIGHT = 2;
  JUSTIFIED = 3;
}

enum TextAutoResize {
  NONE = 0;
  WIDTH_AND_HEIGHT = 1;
  HEIGHT = 2;
  TRUNCATE = 3;
}

enum TextTruncation {
  DISABLED = 0;
  ENDING = 1;
}

enum TextCase {
  ORIGINAL = 0;
  UPPER = 1;
  LOWER = 2;
  TITLE = 3;
}

enum TextDecoration {
  NONE = 0;
  UNDERLINE = 1;
  STRIKETHROUGH = 2;
}

enum NumberUnitsKind {
  RAW = 0;
  PIXELS = 1;
  PERCENT = 2;
}

struct GUID {
  uint sessionID;
  uint localID;
}

struct ParentIndex {
  GUID guid;
  string position;
}

struct Vector {
  float x;
  float y;
}

struct Matrix {
  float m00;
  float m01;
  float m02;
  float m10;
  float m11;
  float m12;
}

struct Color {
  float r;
  float g;
  float b;
  float a;
}

struct ColorStop {
  Color color;
  float position;
}

struct FontName {
  string family;
  string style;
  string postscript;
}

struct NumberUnits {
  float value;
  NumberUnitsKind units;
}

message Image {
  byte[] hash = 1;
  string name = 2;
}

message Paint {
  PaintType type = 1;
  Color color = 2;
  float opacity = 3;
  bool visible = 4;
  ColorStop[] stops = 5;
  Matrix transform = 6;
  Image image = 7;
  ImageScaleMode imageScaleMode = 8;
  BlendMode blendMode = 9;
}

message Effect {
  EffectType type = 1;
  bool visible = 2;
  Color color = 3;
  Vector offset = 4;
  float radius = 5;
  float spread = 6;
}

message Hyperlink {
  string url = 1;
  GUID guid = 2;
}

message PathGeometry {
  WindingRule windingRule = 1;
  uint commandsBlob = 2;
  uint styleID = 3;
}

message VectorData {
  uint vectorNetworkBlob = 1;
  Vector normalizedSize = 2;
  VectorStyle[] styleOverrideTable = 3;
}

message VectorStyle {
  uint styleID = 1;
  StrokeCap strokeCap = 2;
}

message ArcData {
  float startingAngle = 1;
  float endingAngle = 2;
  float innerRadius = 3;
}

message TextBaseline {
  float lineHeight = 1;
}

message DerivedTextData {
  TextBaseline[] baselines = 1;
}

message GUIDPath {
  GUID[] guids = 1;
}

message TextData {
  string characters = 1;
  uint[] characterStyleIDs = 2;
  NodeChange[] styleOverrideTable = 3;
}

message SymbolData {
  GUID symbolID = 1;
  NodeChange[] symbolOverrides = 2;
}

message NodeChange {
  GUID guid = 1;
  NodePhase phase = 2;
  ParentIndex parentIndex = 3;
  NodeType type = 4;
  string name = 5;
  bool internalOnly = 6;
  bool visible = 7;
  bool locked = 8;
  float opacity = 9;
  BlendMode blendMode = 10;
  Vector size = 11;
  Matrix transform = 12;
  bool frameMaskDisabled = 13;
  bool clipsContent = 14;
  bool mask = 15;
  float cornerRadius = 16;
  float rectangleTopLeftCornerRadius = 17;
  float rectangleTopRightCornerRadius = 18;
  float rectangleBottomRightCornerRadius = 19;
  float rectangleBottomLeftCornerRadius = 20;
  bool rectangleCornerRadiiIndependent = 21;
  Paint[] fillPaints = 22;
  Paint[] strokePaints = 23;
  float strokeWeight = 24;
  StrokeAlign strokeAlign = 25;
  bool borderStrokeWeightsIndependent = 26;
  float borderTopWeight = 27;
  float borderRightWeight = 28;
  float borderBottomWeight = 29;
  float borderLeftWeight = 30;
  float[] dashPattern = 31;
  bool bordersTakeSpace = 32;
  bool strokesIncludedInLayout = 33;
  Effect[] effects = 34;
  StackMode stackMode = 35;
  float stackSpacing = 36;
  float stackCounterSpacing = 37;
  StackWrap stackWrap = 38;
  StackAlign stackPrimaryAlignItems = 39;
  StackAlign stackCounterAlignItems = 40;
  StackAlign stackCounterAlignContent = 41;
  StackSizing stackPrimarySizing = 42;
  StackSizing stackCounterSizing = 43;
  float stackHorizontalPadding = 44;
  float stackVerticalPadding = 45;
  float stackPaddingRight = 46;
  float stackPaddingBottom = 47;
  StackPositioning stackPositioning = 48;
  float stackChildPrimaryGrow = 49;
  StackChildAlign stackChildAlignSelf = 50;
  LayoutSizing stackHorizontalSizing = 51;
  LayoutSizing stackVerticalSizing = 52;
  float minWidth = 53;
  float maxWidth = 54;
  float minHeight = 55;
  float maxHeight = 56;
  ConstraintType horizontalConstraint = 57;
  ConstraintType verticalConstraint = 58;
  FontName fontName = 59;
  float fontSize = 60;
  NumberUnits lineHeight = 61;
  NumberUnits letterSpacing = 62;
  TextAlignHorizontal textAlignHorizontal = 63;
  TextAutoResize textAutoResize = 64;
  TextTruncation textTruncation = 65;
  uint maxLines = 66;
  TextCase textCase = 67;
  TextDecoration textDecoration = 68;
  Hyperlink hyperlink = 69;
  TextData textData = 70;
  PathGeometry[] fillGeometry = 71;
  PathGeometry[] strokeGeometry = 72;
  VectorData vectorData = 73;
  SymbolData symbolData = 74;
  NodeChange[] derivedSymbolData = 75;
  GUID overriddenSymbolID = 76;
  GUID overrideKey = 77;
  GUIDPath guidPath = 78;
  uint styleID = 79;
  bool isSlot = 80;
  uint count = 81;
  float starInnerScale = 82;
  ArcData arcData = 83;
  BooleanOperation booleanOperation = 84;
  StrokeCap strokeCap = 85;
  StrokeJoin strokeJoin = 86;
  DerivedTextData derivedTextData = 87;
}

message Blob {
  byte[] bytes = 1;
}

message Message {
  string type = 1;
  NodeChange[] nodeChanges = 2;
  Blob[] blobs = 3;
}
`;

type FixtureValue =
  | boolean
  | number
  | string
  | Uint8Array
  | readonly FixtureValue[]
  | { readonly [key: string]: FixtureValue | undefined };

type FixtureMessage = {
  readonly type?: string;
  readonly nodeChanges: readonly { readonly [key: string]: FixtureValue | undefined }[];
  readonly blobs?: readonly { readonly bytes: Uint8Array }[];
};

const parsedFixtureSchema = parseSchema(figmaKiwiFixtureSchemaText);

const binaryFixtureSchema = encodeBinarySchema(parsedFixtureSchema);

function isFixtureArray(value: FixtureValue): value is readonly FixtureValue[] {
  return Array.isArray(value);
}

function isFixtureString(value: FixtureValue): value is string {
  return Object.prototype.toString.call(value) === "[object String]";
}

function isFixtureRecord(
  value: FixtureValue,
): value is { readonly [key: string]: FixtureValue | undefined } {
  return !(value instanceof Uint8Array) && !isFixtureArray(value) && value instanceof Object;
}

function encodeKiwiWithSchema(
  schema: KiwiSchema,
  rootName: string,
  rootValue: FixtureMessage,
): Uint8Array {
  const definitions = new Map<string, Definition>();
  const enumValues = new Map<string, ReadonlyMap<string, number>>();

  for (const def of schema.definitions) {
    definitions.set(def.name, def);

    if (def.kind === "ENUM") {
      const mapping = new Map<string, number>();

      for (const field of def.fields) {
        mapping.set(field.name, field.value);
      }

      enumValues.set(def.name, mapping);
    }
  }

  const bb = new ByteBuffer();

  function writeSingle(typeName: string | null, value: FixtureValue) {
    switch (typeName) {
      case "bool": {
        bb.writeByte(value === true ? 1 : 0);
        break;
      }

      case "byte": {
        bb.writeByte(Number(value));
        break;
      }

      case "int": {
        bb.writeVarInt(Number(value));
        break;
      }

      case "uint": {
        bb.writeVarUint(Number(value));
        break;
      }

      case "float": {
        bb.writeVarFloat(Number(value));
        break;
      }

      case "string": {
        if (!isFixtureString(value)) throw new Error("Expected string field");
        bb.writeString(value);
        break;
      }

      case null: {
        throw new Error("Missing field type");
      }

      default: {
        const enumMap = enumValues.get(typeName);

        if (enumMap !== undefined) {
          if (!isFixtureString(value)) throw new Error("Expected enum string for " + typeName);
          const code = enumMap.get(value);

          if (code === undefined) throw new Error("Invalid enum value for " + typeName);
          bb.writeVarUint(code);

          return;
        }

        const nested = definitions.get(typeName);

        if (nested === undefined || !isFixtureRecord(value)) {
          throw new Error("Invalid nested value for " + typeName);
        }

        writeDefinition(nested, value);
      }
    }
  }

  function writeDefinition(
    def: Definition,
    record: { readonly [key: string]: FixtureValue | undefined },
  ) {
    for (const field of def.fields) {
      if (field.isDeprecated) continue;
      const value = record[field.name];

      if (value === undefined) {
        if (def.kind === "STRUCT") {
          throw new Error("Missing required struct field " + def.name + "." + field.name);
        }

        continue;
      }

      if (def.kind === "MESSAGE") {
        bb.writeVarUint(field.value);
      }

      if (field.isArray) {
        if (field.type === "byte") {
          if (!(value instanceof Uint8Array)) {
            throw new Error("Expected Uint8Array for " + def.name + "." + field.name);
          }

          bb.writeByteArray(value);
        } else {
          if (!isFixtureArray(value)) {
            throw new Error("Expected array for " + def.name + "." + field.name);
          }

          bb.writeVarUint(value.length);

          for (const item of value) {
            writeSingle(field.type, item);
          }
        }
      } else {
        writeSingle(field.type, value);
      }
    }

    if (def.kind === "MESSAGE") {
      bb.writeVarUint(0);
    }
  }

  const rootDef = definitions.get(rootName);

  if (rootDef === undefined) throw new Error("Missing root definition " + rootName);
  writeDefinition(rootDef, rootValue);

  return bb.toUint8Array();
}

type FigmaFixtureOptions = {
  readonly message: FixtureMessage;
  readonly meta?: {
    readonly fileKey?: string;
    readonly pasteID?: number;
    readonly dataType?: string;
  };
  readonly version?: number;
  readonly schemaCompression?: "deflate" | "zstd";
  readonly messageCompression?: "deflate" | "zstd";
};

function compressChunk(bytes: Uint8Array, method: "deflate" | "zstd"): Uint8Array {
  return method === "zstd" ? zstdCompressSync(bytes) : deflateRawSync(bytes);
}

/** Pack a binary `fig-kiwi` container from pre-compressed chunks. */
export function packFigKiwiArchive(chunks: readonly Uint8Array[], version = 15): Uint8Array {
  let total = 12;

  for (const chunk of chunks) total += 4 + chunk.byteLength;
  const buffer = new Uint8Array(total);
  const view = new DataView(buffer.buffer);
  const magic = new TextEncoder().encode("fig-kiwi");
  buffer.set(magic, 0);
  view.setUint32(8, version, true);
  let offset = 12;

  for (const chunk of chunks) {
    view.setUint32(offset, chunk.byteLength, true);
    offset += 4;
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return buffer;
}

function buildFigmaKiwiArchive(options: FigmaFixtureOptions): Uint8Array {
  const encodedMessage = encodeKiwiWithSchema(parsedFixtureSchema, "Message", options.message);
  const schemaChunk = compressChunk(binaryFixtureSchema, options.schemaCompression ?? "deflate");
  const messageChunk = compressChunk(encodedMessage, options.messageCompression ?? "deflate");

  return packFigKiwiArchive([schemaChunk, messageChunk], options.version ?? 15);
}

/** Wrap a synthetic `fig-kiwi` archive and metadata into Figma clipboard HTML markup. */
export function buildFigmaClipboardHtml(options: FigmaFixtureOptions): string {
  const archive = buildFigmaKiwiArchive(options);

  const metaJson = JSON.stringify(
    options.meta ?? { fileKey: "fixtureFileKey123", pasteID: 1, dataType: "scene" },
  );

  const metaBase64 = Buffer.from(metaJson, "utf8").toString("base64");
  const figmaBase64 = Buffer.from(archive).toString("base64");

  return (
    '<meta charset="utf-8"><div><span data-metadata="<!--(figmeta)' +
    metaBase64 +
    '(/figmeta)-->"></span><span data-buffer="<!--(figma)' +
    figmaBase64 +
    '(/figma)-->"></span></div><span style="white-space:pre-wrap;"></span>'
  );
}

type CommandBlobOp =
  | { readonly op: "Z" }
  | { readonly op: "M"; readonly x: number; readonly y: number }
  | { readonly op: "L"; readonly x: number; readonly y: number }
  | {
      readonly op: "Q";
      readonly x1: number;
      readonly y1: number;
      readonly x: number;
      readonly y: number;
    }
  | {
      readonly op: "C";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly x: number;
      readonly y: number;
    };

/** Encode vector path commands in Figma's binary `commandsBlob` layout. */
export function encodeCommandsBlob(ops: readonly CommandBlobOp[]): Uint8Array {
  let size = 0;

  for (const item of ops) {
    if (item.op === "Z") size += 1;
    else if (item.op === "M" || item.op === "L") size += 1 + 8;
    else if (item.op === "Q") size += 1 + 16;
    else size += 1 + 24;
  }

  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let offset = 0;

  for (const item of ops) {
    if (item.op === "Z") {
      view.setUint8(offset, 0);
      offset += 1;
    } else if (item.op === "M") {
      view.setUint8(offset, 1);
      view.setFloat32(offset + 1, item.x, true);
      view.setFloat32(offset + 5, item.y, true);
      offset += 9;
    } else if (item.op === "L") {
      view.setUint8(offset, 2);
      view.setFloat32(offset + 1, item.x, true);
      view.setFloat32(offset + 5, item.y, true);
      offset += 9;
    } else if (item.op === "Q") {
      view.setUint8(offset, 3);
      view.setFloat32(offset + 1, item.x1, true);
      view.setFloat32(offset + 5, item.y1, true);
      view.setFloat32(offset + 9, item.x, true);
      view.setFloat32(offset + 13, item.y, true);
      offset += 17;
    } else {
      view.setUint8(offset, 4);
      view.setFloat32(offset + 1, item.x1, true);
      view.setFloat32(offset + 5, item.y1, true);
      view.setFloat32(offset + 9, item.x2, true);
      view.setFloat32(offset + 13, item.y2, true);
      view.setFloat32(offset + 17, item.x, true);
      view.setFloat32(offset + 21, item.y, true);
      offset += 25;
    }
  }

  return out;
}

type VectorNetworkFixture = {
  readonly vertices: readonly {
    readonly x: number;
    readonly y: number;
    readonly styleID?: number;
  }[];
  readonly segments: readonly {
    readonly start: number;
    readonly end: number;
    readonly tangentStart?: { readonly x: number; readonly y: number };
    readonly tangentEnd?: { readonly x: number; readonly y: number };
    readonly styleID?: number;
  }[];
  readonly regions?: readonly {
    readonly windingRule: "NONZERO" | "EVENODD";
    readonly loops: readonly (readonly number[])[];
    readonly styleID?: number;
  }[];
};

/** Encode a vector network in Figma's binary `vectorNetworkBlob` layout. */
export function encodeVectorNetworkBlob(network: VectorNetworkFixture): Uint8Array {
  const regions = network.regions ?? [];
  let size = 12 + network.vertices.length * 12 + network.segments.length * 28;

  for (const region of regions) {
    size += 8;

    for (const loop of region.loops) {
      size += 4 + loop.length * 4;
    }
  }

  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, network.vertices.length, true);
  view.setUint32(4, network.segments.length, true);
  view.setUint32(8, regions.length, true);
  let offset = 12;

  for (const vertex of network.vertices) {
    view.setUint32(offset, vertex.styleID ?? 0, true);
    view.setFloat32(offset + 4, vertex.x, true);
    view.setFloat32(offset + 8, vertex.y, true);
    offset += 12;
  }

  for (const segment of network.segments) {
    view.setUint32(offset, segment.styleID ?? 0, true);
    view.setUint32(offset + 4, segment.start, true);
    view.setFloat32(offset + 8, segment.tangentStart?.x ?? 0, true);
    view.setFloat32(offset + 12, segment.tangentStart?.y ?? 0, true);
    view.setUint32(offset + 16, segment.end, true);
    view.setFloat32(offset + 20, segment.tangentEnd?.x ?? 0, true);
    view.setFloat32(offset + 24, segment.tangentEnd?.y ?? 0, true);
    offset += 28;
  }

  for (const region of regions) {
    const windingBit = region.windingRule === "EVENODD" ? 1 : 0;
    const styleWord = ((region.styleID ?? 0) << 1) | windingBit;
    view.setUint32(offset, styleWord >>> 0, true);
    view.setUint32(offset + 4, region.loops.length, true);
    offset += 8;

    for (const loop of region.loops) {
      view.setUint32(offset, loop.length, true);
      offset += 4;

      for (const segmentIndex of loop) {
        view.setUint32(offset, segmentIndex, true);
        offset += 4;
      }
    }
  }

  return out;
}

/** Read a local clipboard capture file for opt-in manual verification against live Figma output. */
export function readCaptureFixture(filePath: string): string {
  return readFileSync(filePath, "utf8");
}
