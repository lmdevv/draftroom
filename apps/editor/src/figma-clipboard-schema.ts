import { Schema } from "effect";

/** Structured reason codes for bounded Figma clipboard archive decoding. */
export const FigmaClipboardErrorCode = Schema.Literals([
  "InvalidArchive",
  "UnsupportedCompression",
  "InputTooLarge",
  "InflatedTooLarge",
  "LimitExceeded",
  "DecodeFailed",
  "WorkerFailed",
  "Timeout",
]);

/** Structured failure classification for Figma binary clipboard decoding. */
export type FigmaClipboardErrorCode = typeof FigmaClipboardErrorCode.Type;

/** Typed error emitted when a Figma binary clipboard payload is malformed, unsafe, or over budget. */
export class FigmaClipboardError extends Schema.TaggedError<
  FigmaClipboardError,
  { readonly brand: unique symbol }
>()("FigmaClipboardError", {
  code: FigmaClipboardErrorCode,
  reason: Schema.String,
}) {}

/** Hard bounds enforced while unpacking and decoding an untrusted Figma clipboard payload. */
export type FigmaClipboardLimits = {
  /** Maximum raw clipboard HTML string length in UTF-16 code units. */
  readonly maxInputBytes: number;
  /** Maximum decoded binary archive size in bytes before chunk decompression. */
  readonly maxArchiveBytes: number;
  /** Maximum number of length-prefixed chunks allowed in one archive. */
  readonly maxChunks: number;
  /** Maximum inflated size of the Kiwi schema chunk in bytes. */
  readonly maxInflatedSchemaBytes: number;
  /** Maximum inflated size of the Kiwi message chunk in bytes. */
  readonly maxInflatedMessageBytes: number;
  /** Maximum number of type definitions permitted in an archive schema. */
  readonly maxSchemaDefinitions: number;
  /** Maximum total fields across all definitions in an archive schema. */
  readonly maxSchemaFields: number;
  /** Maximum number of scene nodes allowed in `nodeChanges`. */
  readonly maxNodes: number;
  /** Maximum recursion depth during Kiwi message decoding and tree assembly. */
  readonly maxDepth: number;
  /** Maximum total decoded objects and array items across one message. */
  readonly maxDecodedValues: number;
  /** Maximum total bytes retained across binary vector blobs. */
  readonly maxVectorBlobBytes: number;
};

/** Default resource limits sized for large Figma pastes while blocking memory or CPU bombs. */
export const defaultFigmaClipboardLimits: FigmaClipboardLimits = {
  maxInputBytes: 16 * 1024 * 1024,
  maxArchiveBytes: 12 * 1024 * 1024,
  maxChunks: 16,
  maxInflatedSchemaBytes: 2 * 1024 * 1024,
  maxInflatedMessageBytes: 32 * 1024 * 1024,
  maxSchemaDefinitions: 2048,
  maxSchemaFields: 32768,
  maxNodes: 10_000,
  maxDepth: 64,
  maxDecodedValues: 500_000,
  maxVectorBlobBytes: 8 * 1024 * 1024,
};

const optional = Schema.optionalKey;

const finite = Schema.Finite;

const unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

/** Metadata carried alongside Figma clipboard HTML inside `(figmeta)`. */
export const FigmaClipboardMeta = Schema.Struct({
  fileKey: optional(Schema.String),
  pasteID: optional(Schema.Finite),
  dataType: optional(Schema.String),
});

/** Validated Figma clipboard metadata. */
export type FigmaClipboardMeta = typeof FigmaClipboardMeta.Type;

const FigmaKiwiGuid = Schema.Struct({
  sessionID: Schema.Int,
  localID: Schema.Int,
});

/** Validated Figma Kiwi GUID. */
export type FigmaKiwiGuid = typeof FigmaKiwiGuid.Type;

const FigmaKiwiParentIndex = Schema.Struct({
  guid: FigmaKiwiGuid,
  position: Schema.String,
});

const FigmaKiwiVector = Schema.Struct({
  x: finite,
  y: finite,
});

const FigmaKiwiMatrix = Schema.Struct({
  m00: finite,
  m01: finite,
  m02: finite,
  m10: finite,
  m11: finite,
  m12: finite,
});

/** Validated Figma Kiwi affine matrix. */
export type FigmaKiwiMatrix = typeof FigmaKiwiMatrix.Type;

const FigmaKiwiColor = Schema.Struct({
  r: unit,
  g: unit,
  b: unit,
  a: optional(unit),
});

const FigmaKiwiColorStop = Schema.Struct({
  color: FigmaKiwiColor,
  position: finite,
});

const FigmaKiwiImageRef = Schema.Struct({
  hash: optional(Schema.String),
  name: optional(Schema.String),
});

const FigmaKiwiPaint = Schema.Struct({
  type: optional(Schema.String),
  color: optional(FigmaKiwiColor),
  opacity: optional(unit),
  visible: optional(Schema.Boolean),
  stops: optional(Schema.Array(FigmaKiwiColorStop)),
  transform: optional(FigmaKiwiMatrix),
  image: optional(FigmaKiwiImageRef),
  imageScaleMode: optional(Schema.String),
  blendMode: optional(Schema.String),
});

/** Validated Figma Kiwi paint. */
export type FigmaKiwiPaint = typeof FigmaKiwiPaint.Type;

const FigmaKiwiEffect = Schema.Struct({
  type: optional(Schema.String),
  visible: optional(Schema.Boolean),
  color: optional(FigmaKiwiColor),
  offset: optional(FigmaKiwiVector),
  radius: optional(finite),
  spread: optional(finite),
});

/** Validated Figma Kiwi effect. */
export type FigmaKiwiEffect = typeof FigmaKiwiEffect.Type;

const FigmaKiwiFontName = Schema.Struct({
  family: Schema.String,
  style: optional(Schema.String),
  postscript: optional(Schema.String),
});

const FigmaKiwiNumberUnits = Schema.Struct({
  value: finite,
  units: optional(Schema.String),
});

const FigmaKiwiHyperlink = Schema.Struct({
  url: optional(Schema.String),
  guid: optional(FigmaKiwiGuid),
});

const FigmaKiwiPathGeometry = Schema.Struct({
  windingRule: optional(Schema.String),
  commandsBlob: optional(Schema.Int),
  styleID: optional(Schema.Int),
});

const FigmaKiwiVectorData = Schema.Struct({
  vectorNetworkBlob: optional(Schema.Int),
  normalizedSize: optional(FigmaKiwiVector),
  styleOverrideTable: optional(
    Schema.Array(
      Schema.Struct({ styleID: optional(Schema.Int), strokeCap: optional(Schema.String) }),
    ),
  ),
});

const FigmaKiwiGuidPath = Schema.Struct({
  guids: Schema.Array(FigmaKiwiGuid),
});

const textStyleFields = {
  styleID: optional(Schema.Int),
  fontName: optional(FigmaKiwiFontName),
  fontSize: optional(finite),
  lineHeight: optional(FigmaKiwiNumberUnits),
  letterSpacing: optional(FigmaKiwiNumberUnits),
  textAlignHorizontal: optional(Schema.String),
  textAlignVertical: optional(Schema.String),
  textAutoResize: optional(Schema.String),
  textTruncation: optional(Schema.String),
  maxLines: optional(Schema.Int),
  textCase: optional(Schema.String),
  textDecoration: optional(Schema.String),
  hyperlink: optional(FigmaKiwiHyperlink),
  fillPaints: optional(Schema.Array(FigmaKiwiPaint)),
};

const FigmaKiwiStyleOverride = Schema.Struct(textStyleFields);

/** Validated per-run text style override. */
export type FigmaKiwiStyleOverride = typeof FigmaKiwiStyleOverride.Type;

const FigmaKiwiTextData = Schema.Struct({
  characters: Schema.String,
  characterStyleIDs: optional(Schema.Array(Schema.Int)),
  styleOverrideTable: optional(Schema.Array(FigmaKiwiStyleOverride)),
});

const commonNodeFields = {
  guid: optional(FigmaKiwiGuid),
  phase: optional(Schema.String),
  parentIndex: optional(FigmaKiwiParentIndex),
  type: optional(Schema.String),
  name: optional(Schema.String),
  internalOnly: optional(Schema.Boolean),
  visible: optional(Schema.Boolean),
  locked: optional(Schema.Boolean),
  opacity: optional(unit),
  blendMode: optional(Schema.String),
  size: optional(FigmaKiwiVector),
  transform: optional(FigmaKiwiMatrix),
  frameMaskDisabled: optional(Schema.Boolean),
  clipsContent: optional(Schema.Boolean),
  mask: optional(Schema.Boolean),
  maskType: optional(Schema.String),
  cornerRadius: optional(finite),
  rectangleTopLeftCornerRadius: optional(finite),
  rectangleTopRightCornerRadius: optional(finite),
  rectangleBottomRightCornerRadius: optional(finite),
  rectangleBottomLeftCornerRadius: optional(finite),
  rectangleCornerRadiiIndependent: optional(Schema.Boolean),
  fillPaints: optional(Schema.Array(FigmaKiwiPaint)),
  strokePaints: optional(Schema.Array(FigmaKiwiPaint)),
  strokeWeight: optional(finite),
  strokeAlign: optional(Schema.String),
  strokeCap: optional(Schema.String),
  strokeJoin: optional(Schema.String),
  borderStrokeWeightsIndependent: optional(Schema.Boolean),
  borderTopWeight: optional(finite),
  borderRightWeight: optional(finite),
  borderBottomWeight: optional(finite),
  borderLeftWeight: optional(finite),
  dashPattern: optional(Schema.Array(finite)),
  bordersTakeSpace: optional(Schema.Boolean),
  strokesIncludedInLayout: optional(Schema.Boolean),
  effects: optional(Schema.Array(FigmaKiwiEffect)),
  stackMode: optional(Schema.String),
  stackSpacing: optional(finite),
  stackCounterSpacing: optional(finite),
  stackWrap: optional(Schema.String),
  stackPrimaryAlignItems: optional(Schema.String),
  stackCounterAlignItems: optional(Schema.String),
  stackCounterAlignContent: optional(Schema.String),
  stackPrimarySizing: optional(Schema.String),
  stackCounterSizing: optional(Schema.String),
  stackHorizontalPadding: optional(finite),
  stackVerticalPadding: optional(finite),
  stackPaddingRight: optional(finite),
  stackPaddingBottom: optional(finite),
  stackPositioning: optional(Schema.String),
  stackChildPrimaryGrow: optional(finite),
  stackChildAlignSelf: optional(Schema.String),
  stackHorizontalSizing: optional(Schema.String),
  stackVerticalSizing: optional(Schema.String),
  minWidth: optional(finite),
  maxWidth: optional(finite),
  minHeight: optional(finite),
  maxHeight: optional(finite),
  horizontalConstraint: optional(Schema.String),
  verticalConstraint: optional(Schema.String),
  fontName: optional(FigmaKiwiFontName),
  fontSize: optional(finite),
  lineHeight: optional(FigmaKiwiNumberUnits),
  letterSpacing: optional(FigmaKiwiNumberUnits),
  textAlignHorizontal: optional(Schema.String),
  textAlignVertical: optional(Schema.String),
  textAutoResize: optional(Schema.String),
  textTruncation: optional(Schema.String),
  maxLines: optional(Schema.Int),
  textCase: optional(Schema.String),
  textDecoration: optional(Schema.String),
  hyperlink: optional(FigmaKiwiHyperlink),
  textData: optional(FigmaKiwiTextData),
  derivedTextData: optional(
    Schema.Struct({
      baselines: optional(Schema.Array(Schema.Struct({ lineHeight: optional(finite) }))),
    }),
  ),
  count: optional(Schema.Int),
  starInnerScale: optional(finite),
  arcData: optional(
    Schema.Struct({
      startingAngle: optional(finite),
      endingAngle: optional(finite),
      innerRadius: optional(finite),
    }),
  ),
  booleanOperation: optional(Schema.String),
  fillGeometry: optional(Schema.Array(FigmaKiwiPathGeometry)),
  strokeGeometry: optional(Schema.Array(FigmaKiwiPathGeometry)),
  vectorData: optional(FigmaKiwiVectorData),
  overriddenSymbolID: optional(FigmaKiwiGuid),
  overrideKey: optional(FigmaKiwiGuid),
  guidPath: optional(FigmaKiwiGuidPath),
  styleID: optional(Schema.Int),
  isSlot: optional(Schema.Boolean),
};

const FigmaKiwiOverride = Schema.Struct(commonNodeFields);

/** Validated instance override entry. */
export type FigmaKiwiOverride = typeof FigmaKiwiOverride.Type;

const FigmaKiwiSymbolData = Schema.Struct({
  symbolID: optional(FigmaKiwiGuid),
  symbolOverrides: optional(Schema.Array(FigmaKiwiOverride)),
});

const FigmaKiwiNodeChange = Schema.Struct({
  ...commonNodeFields,
  guid: FigmaKiwiGuid,
  symbolData: optional(FigmaKiwiSymbolData),
  derivedSymbolData: optional(Schema.Array(FigmaKiwiOverride)),
});

/** Validated Figma Kiwi node record. */
export type FigmaKiwiNodeChange = typeof FigmaKiwiNodeChange.Type;

const FigmaKiwiBlob = Schema.Struct({
  bytes: Schema.Uint8Array,
});

/** Validated binary vector blob. */
export type FigmaKiwiBlob = typeof FigmaKiwiBlob.Type;

const FigmaKiwiMessage = Schema.Struct({
  type: optional(Schema.String),
  nodeChanges: Schema.Array(FigmaKiwiNodeChange),
  blobs: optional(Schema.Array(FigmaKiwiBlob)),
});

/** Complete validated output of decoding a binary Figma clipboard HTML payload. */
export const FigmaClipboardArchive = Schema.Struct({
  version: Schema.Int,
  meta: FigmaClipboardMeta,
  message: FigmaKiwiMessage,
});

/** Complete decoded Figma clipboard archive with metadata and scene message. */
export type FigmaClipboardArchive = typeof FigmaClipboardArchive.Type;

/** Request payload sent to the dedicated Figma clipboard decoder worker. */
export const FigmaWorkerRequest = Schema.Struct({
  html: Schema.String,
  limits: optional(
    Schema.Struct({
      maxInputBytes: Schema.Int,
      maxArchiveBytes: Schema.Int,
      maxChunks: Schema.Int,
      maxInflatedSchemaBytes: Schema.Int,
      maxInflatedMessageBytes: Schema.Int,
      maxSchemaDefinitions: Schema.Int,
      maxSchemaFields: Schema.Int,
      maxNodes: Schema.Int,
      maxDepth: Schema.Int,
      maxDecodedValues: Schema.Int,
      maxVectorBlobBytes: Schema.Int,
    }),
  ),
});

/** Typed worker response validated on the UI thread before use. */
export const FigmaWorkerResponse = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    value: FigmaClipboardArchive,
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    code: FigmaClipboardErrorCode,
    reason: Schema.String,
  }),
]);

/** Validated worker response type. */
export type FigmaWorkerResponse = typeof FigmaWorkerResponse.Type;
