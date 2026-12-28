import { Array as Arr, Effect, Schema } from "effect";
import { isRasterDataUrl } from "./raster-data.ts";
import { SafeUrl } from "./rich-text.ts";

/** Identifies versioned Draftroom web snapshot clipboard payloads produced by the browser extension. */
export const webSnapshotClipboardMarker = "Draftroom snapshot v";

/** Current schema version for browser snapshot clipboard payloads. */
export const webSnapshotClipboardVersion = 1;

const webSnapshotClipboardPrefix =
  webSnapshotClipboardMarker + String(webSnapshotClipboardVersion) + "\n";

/** Maximum encoded UTF-16 character length accepted for a pasted snapshot payload (5 MiB). */
export const maxWebSnapshotBytes = 5 * 1024 * 1024;

/** Maximum total nodes (elements, text nodes, SVGs) permitted inside a single snapshot tree. */
export const maxWebSnapshotNodes = 5_000;

/** Maximum nesting depth permitted inside a single snapshot tree. */
export const maxWebSnapshotDepth = 64;

/** Maximum encoded character length for a single inline raster data URI (~1 MiB base64). */
export const maxWebSnapshotImageChars = 1_048_576;

/** Maximum combined encoded character length of all inline raster data URIs in one snapshot. */
export const maxWebSnapshotTotalImageChars = 3 * 1024 * 1024;

/** Maximum character length for a single inline SVG markup string. */
export const maxWebSnapshotSvgChars = 256 * 1024;

/** Maximum character length for a single text node payload. */
export const maxWebSnapshotTextChars = 100_000;

/** Maximum number of omission labels attached to a snapshot. */
export const maxWebSnapshotOmissions = 64;

/** Maximum character length for a snapshot title or element name. */
export const maxWebSnapshotTitleChars = 256;

const maxCssValueChars = 4_096;

const maxInputTextChars = 4_096;

const maxOmissionChars = 200;

/** Widest page or element in pixels. A copy ends there. */
export const maxWebSnapshotWidth = 16_384;

/** Highest page or element in pixels. A copy ends there. */
export const maxWebSnapshotHeight = 65_536;

/** Maximum number of lines that all texts and wrapped elements of one snapshot name together. */
export const maxWebSnapshotLines = 20_000;

/** Farther away than any browser puts a box, and near enough to calculate with. */
const farthest = 1e8;

/** Elements of the largest page that the message still names. */
const mostElements = 10_000_000;

const omissionLabels = [
  "background pictures that were not loaded",
  "choices in forms",
  "deeply nested elements",
  "embedded frames",
  "external assets",
  "external images",
  "external stylesheets",
  "frames from other sites",
  "further background pictures",
  "icons from another file",
  "large pictures",
  "oversized SVG elements",
  "PDF documents",
  "picture bullets",
  "pictures from other sites",
  "pictures in generated content",
  "pictures that were not loaded",
  "scripts",
  "skewed, stretched or 3D transforms",
  "slow styles",
  "text in fields",
  "the part beyond the size limit",
  "unsupported media",
  "unsupported SVG elements",
  "videos and canvas drawings",
] as const;

/** What a snapshot can name as left out. The message shows these words, and no others. */
export type WebSnapshotOmission = (typeof omissionLabels)[number];

const knownOmissions: ReadonlySet<string> = new Set(omissionLabels);

/** HTML tag names that are never allowed in a serialized snapshot tree. */
export const forbiddenWebSnapshotTags: ReadonlySet<string> = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "IFRAME",
  "FRAME",
  "FRAMESET",
  "OBJECT",
  "EMBED",
  "APPLET",
  "PORTAL",
  "BASE",
  "META",
  "LINK",
  "TEMPLATE",
]);

/** Typed failure returned when encoding or decoding an invalid, unsupported, or oversized snapshot. */
export class WebSnapshotError extends Schema.TaggedError<
  WebSnapshotError,
  { readonly brand: unique symbol }
>()("WebSnapshotError", { reason: Schema.String }) {}

const boundedCss = Schema.String.check(Schema.isMaxLength(maxCssValueChars));

const optionalBoundedCss = Schema.optionalKey(boundedCss);

const boundedName = Schema.String.check(Schema.isMaxLength(maxWebSnapshotTitleChars));

const coordinate = Schema.Finite.check(Schema.isBetween({ minimum: -farthest, maximum: farthest }));

const span = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: farthest }));

const positiveFinite = Schema.Finite.check(Schema.isGreaterThan(0));

const angle = Schema.Finite.check(Schema.isBetween({ minimum: -360, maximum: 360 }));

const fraction = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

const positiveInt = Schema.Int.check(Schema.isGreaterThan(0));

/** Viewport- or root-relative bounding box of a captured DOM node. */
export const WebSnapshotRect = Schema.Struct({
  x: coordinate,
  y: coordinate,
  width: span,
  height: span,
});

export type WebSnapshotRect = typeof WebSnapshotRect.Type;

/** Validated inline raster data URI together with its intrinsic pixel dimensions. */
export const WebSnapshotImage = Schema.Struct({
  src: Schema.String.check(
    Schema.isMaxLength(maxWebSnapshotImageChars),
    Schema.makeFilter(isRasterDataUrl),
  ),
  width: positiveInt,
  height: positiveInt,
});

export type WebSnapshotImage = typeof WebSnapshotImage.Type;

/** Reason an image could not be embedded as inline raster data. */
const webSnapshotImageOmissionReasons = ["cross-origin", "too-large", "not-loaded"] as const;

export type WebSnapshotImageOmissionReason = (typeof webSnapshotImageOmissionReasons)[number];

/** Address and reason recorded when an image could not be inlined without network access. */
export const WebSnapshotExternalImage = Schema.Struct({
  url: Schema.optionalKey(SafeUrl),
  alt: Schema.optionalKey(boundedName),
  reason: Schema.Literals(webSnapshotImageOmissionReasons),
});

export type WebSnapshotExternalImage = typeof WebSnapshotExternalImage.Type;

/** Computed CSS properties captured from a live DOM node for conversion into Draftroom layers. */
export const WebSnapshotStyle = Schema.Struct({
  display: boundedCss,
  position: boundedCss,
  visibility: boundedCss,
  opacity: boundedCss,
  flexDirection: boundedCss,
  flexWrap: boundedCss,
  flexGrow: boundedCss,
  alignItems: boundedCss,
  alignSelf: boundedCss,
  alignContent: boundedCss,
  justifyContent: boundedCss,
  rowGap: boundedCss,
  columnGap: boundedCss,
  gridTemplateColumns: boundedCss,
  gridTemplateRows: boundedCss,
  gridAutoFlow: boundedCss,
  gridAutoColumns: boundedCss,
  gridAutoRows: boundedCss,
  gridColumnStart: boundedCss,
  gridColumnEnd: boundedCss,
  gridRowStart: boundedCss,
  gridRowEnd: boundedCss,
  paddingTop: boundedCss,
  paddingRight: boundedCss,
  paddingBottom: boundedCss,
  paddingLeft: boundedCss,
  minWidth: boundedCss,
  maxWidth: boundedCss,
  minHeight: boundedCss,
  maxHeight: boundedCss,
  authoredWidth: optionalBoundedCss,
  authoredHeight: optionalBoundedCss,
  authoredLeft: optionalBoundedCss,
  authoredRight: optionalBoundedCss,
  authoredTop: optionalBoundedCss,
  authoredBottom: optionalBoundedCss,
  backgroundColor: boundedCss,
  backgroundImage: boundedCss,
  backgroundBlendMode: optionalBoundedCss,
  backgroundSize: boundedCss,
  backgroundPosition: boundedCss,
  backgroundRepeat: boundedCss,
  backgroundClip: boundedCss,
  borderTopWidth: boundedCss,
  borderTopStyle: boundedCss,
  borderTopColor: boundedCss,
  borderRightWidth: boundedCss,
  borderRightStyle: boundedCss,
  borderRightColor: boundedCss,
  borderBottomWidth: boundedCss,
  borderBottomStyle: boundedCss,
  borderBottomColor: boundedCss,
  borderLeftWidth: boundedCss,
  borderLeftStyle: boundedCss,
  borderLeftColor: boundedCss,
  borderTopLeftRadius: boundedCss,
  borderTopRightRadius: boundedCss,
  borderBottomRightRadius: boundedCss,
  borderBottomLeftRadius: boundedCss,
  outlineWidth: optionalBoundedCss,
  outlineStyle: optionalBoundedCss,
  outlineColor: optionalBoundedCss,
  outlineOffset: optionalBoundedCss,
  boxShadow: boundedCss,
  filter: boundedCss,
  backdropFilter: boundedCss,
  mixBlendMode: boundedCss,
  overflow: boundedCss,
  overflowX: boundedCss,
  overflowY: boundedCss,
  color: boundedCss,
  fontFamily: boundedCss,
  fontSize: boundedCss,
  fontWeight: boundedCss,
  fontStyle: boundedCss,
  lineHeight: boundedCss,
  letterSpacing: boundedCss,
  textAlign: boundedCss,
  textTransform: boundedCss,
  textDecorationLine: boundedCss,
  textDecorationColor: optionalBoundedCss,
  textDecorationStyle: optionalBoundedCss,
  textDecorationThickness: optionalBoundedCss,
  textUnderlineOffset: optionalBoundedCss,
  textOverflow: boundedCss,
  whiteSpace: boundedCss,
  textWrap: optionalBoundedCss,
  wordBreak: optionalBoundedCss,
  overflowWrap: optionalBoundedCss,
  verticalAlign: optionalBoundedCss,
  lineClamp: boundedCss,
  fontOpticalSizing: optionalBoundedCss,
  fontVariationSettings: optionalBoundedCss,
  fontFeatureSettings: optionalBoundedCss,
  fontVariantLigatures: optionalBoundedCss,
  fontVariantNumeric: optionalBoundedCss,
  fontVariantCaps: optionalBoundedCss,
  webkitTextFillColor: boundedCss,
  webkitTextStrokeWidth: boundedCss,
  webkitTextStrokeColor: boundedCss,
  paintOrder: optionalBoundedCss,
  objectFit: boundedCss,
  zIndex: optionalBoundedCss,
  float: optionalBoundedCss,
  direction: optionalBoundedCss,
  writingMode: optionalBoundedCss,
  textOrientation: optionalBoundedCss,
  textIndent: optionalBoundedCss,
  textShadow: optionalBoundedCss,
  wordSpacing: optionalBoundedCss,
  clipPath: optionalBoundedCss,
  maskImage: optionalBoundedCss,
  accentColor: optionalBoundedCss,
  borderCollapse: optionalBoundedCss,
  /** Present where the browser draws a control. */
  appearance: optionalBoundedCss,
});

export type WebSnapshotStyle = typeof WebSnapshotStyle.Type;

/** Initial values. A snapshot on the clipboard only names the values that differ from these. */
export const initialWebSnapshotStyle: WebSnapshotStyle = {
  display: "block",
  position: "static",
  visibility: "visible",
  opacity: "1",
  flexDirection: "row",
  flexWrap: "nowrap",
  flexGrow: "0",
  alignItems: "normal",
  alignSelf: "auto",
  alignContent: "normal",
  justifyContent: "normal",
  rowGap: "normal",
  columnGap: "normal",
  gridTemplateColumns: "none",
  gridTemplateRows: "none",
  gridAutoFlow: "row",
  gridAutoColumns: "auto",
  gridAutoRows: "auto",
  gridColumnStart: "auto",
  gridColumnEnd: "auto",
  gridRowStart: "auto",
  gridRowEnd: "auto",
  paddingTop: "0px",
  paddingRight: "0px",
  paddingBottom: "0px",
  paddingLeft: "0px",
  minWidth: "0px",
  maxWidth: "none",
  minHeight: "0px",
  maxHeight: "none",
  backgroundColor: "rgba(0, 0, 0, 0)",
  backgroundImage: "none",
  backgroundSize: "auto",
  backgroundPosition: "0% 0%",
  backgroundRepeat: "repeat",
  backgroundClip: "border-box",
  borderTopWidth: "0px",
  borderTopStyle: "none",
  borderTopColor: "rgb(0, 0, 0)",
  borderRightWidth: "0px",
  borderRightStyle: "none",
  borderRightColor: "rgb(0, 0, 0)",
  borderBottomWidth: "0px",
  borderBottomStyle: "none",
  borderBottomColor: "rgb(0, 0, 0)",
  borderLeftWidth: "0px",
  borderLeftStyle: "none",
  borderLeftColor: "rgb(0, 0, 0)",
  borderTopLeftRadius: "0px",
  borderTopRightRadius: "0px",
  borderBottomRightRadius: "0px",
  borderBottomLeftRadius: "0px",
  boxShadow: "none",
  filter: "none",
  backdropFilter: "none",
  mixBlendMode: "normal",
  overflow: "visible",
  overflowX: "visible",
  overflowY: "visible",
  color: "rgb(0, 0, 0)",
  fontFamily: "sans-serif",
  fontSize: "16px",
  fontWeight: "400",
  fontStyle: "normal",
  lineHeight: "normal",
  letterSpacing: "normal",
  textAlign: "start",
  textTransform: "none",
  textDecorationLine: "none",
  textOverflow: "clip",
  whiteSpace: "normal",
  lineClamp: "none",
  webkitTextFillColor: "rgb(0, 0, 0)",
  webkitTextStrokeWidth: "0px",
  webkitTextStrokeColor: "rgb(0, 0, 0)",
  objectFit: "fill",
};

/** One line of a wrapped text, from a character of the text up to the next line. */
export type WebSnapshotTextLine = { readonly start: number; readonly rect: WebSnapshotRect };

/**
 * Text leaf captured from a DOM `Text` node. The rectangle holds the letters, not the line height.
 * `lines` is present when the browser drew the text on more than one line.
 */
export type WebSnapshotTextNode = {
  readonly kind: "text";
  readonly text: string;
  readonly rect: WebSnapshotRect;
  readonly style: WebSnapshotStyle;
  readonly lines?: readonly WebSnapshotTextLine[];
  /** Width of the visible space in front of the first letter. */
  readonly lead?: number;
  /** Width of the visible space behind the last letter. */
  readonly trail?: number;
};

/** A forced line break. */
type WebSnapshotBreakNode = {
  readonly kind: "break";
  readonly rect: WebSnapshotRect;
  readonly style: WebSnapshotStyle;
};

const svgMarkup = Schema.String.check(Schema.isMaxLength(maxWebSnapshotSvgChars));

/** Serialized inline SVG element captured from the page. */
export type WebSnapshotSvgNode = {
  readonly kind: "svg";
  readonly name?: string;
  readonly markup: string;
  readonly rect: WebSnapshotRect;
  readonly style: WebSnapshotStyle;
  readonly rotation?: number;
  readonly flipX?: boolean;
};

const allowedTagName = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9-]{0,31}$/),
  Schema.makeFilter((tag) => !forbiddenWebSnapshotTags.has(tag)),
);

const elementFields = {
  tagName: allowedTagName,
  name: Schema.optionalKey(boundedName),
  /** Clockwise degrees around the middle of the box. The box itself is given unrotated. */
  rotation: Schema.optionalKey(angle),
  flipX: Schema.optionalKey(Schema.Boolean),
  externalImage: Schema.optionalKey(WebSnapshotExternalImage),
  inputText: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxInputTextChars))),
  inputType: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(32))),
  /** Color of a placeholder, which differs from the color of the field. */
  inputColor: Schema.optionalKey(boundedCss),
  checked: Schema.optionalKey(Schema.Boolean),
  /** Filled part of a slider, progress bar or meter. */
  level: Schema.optionalKey(fraction),
  href: Schema.optionalKey(SafeUrl),
  pseudo: Schema.optionalKey(Schema.Literals(["before", "after"])),
  /** Rows that a table cell covers. */
  rowSpan: Schema.optionalKey(positiveInt),
};

const ElementFields = Schema.Struct(elementFields);

/**
 * Captured DOM element with computed styles, geometry and children. The rectangle is the box before
 * its rotation, in the unrotated space of its parent. `lines` holds one box per line for an inline
 * element that wraps.
 */
export interface WebSnapshotElementNode extends Schema.Schema.Type<typeof ElementFields> {
  readonly kind: "element";
  readonly rect: WebSnapshotRect;
  readonly lines?: readonly WebSnapshotRect[];
  readonly style: WebSnapshotStyle;
  readonly children: readonly WebSnapshotNode[];
  readonly image?: WebSnapshotImage;
  readonly backgroundAsset?: WebSnapshotImage;
}

/** Recursive DOM node union carried inside a {@link WebSnapshotDocument}. */
export type WebSnapshotNode =
  | WebSnapshotElementNode
  | WebSnapshotTextNode
  | WebSnapshotBreakNode
  | WebSnapshotSvgNode;

/** Capture scope recorded by the browser extension. */
const webSnapshotModes = ["element", "viewport", "page"] as const;

export type WebSnapshotMode = (typeof webSnapshotModes)[number];

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const documentFields = {
  mode: Schema.Literals(webSnapshotModes),
  title: Schema.optionalKey(boundedName),
  viewportWidth: positiveFinite.check(Schema.isLessThanOrEqualTo(maxWebSnapshotWidth)),
  contentHeight: positiveFinite.check(Schema.isLessThanOrEqualTo(maxWebSnapshotHeight)),
  htmlBackgroundColor: boundedCss,
  htmlBackgroundImage: boundedCss,
  /** Color behind a picked element that has no background of its own. */
  backdropColor: Schema.optionalKey(boundedCss),
  /** Present when the capture stopped early. */
  copied: Schema.optionalKey(Schema.Struct({ elements: count, total: count })),
  omissions: Schema.Array(Schema.String.check(Schema.isMaxLength(maxOmissionChars))).check(
    Schema.isMaxLength(maxWebSnapshotOmissions),
  ),
};

const DocumentFields = Schema.Struct(documentFields);

/** Bounds-checked web snapshot shared by the extension and the editor. */
export interface WebSnapshotDocument extends Schema.Schema.Type<typeof DocumentFields> {
  readonly version: typeof webSnapshotClipboardVersion;
  readonly body: WebSnapshotElementNode;
}

const wireRect = Schema.Tuple([coordinate, coordinate, span, span]);

type WireRect = typeof wireRect.Type;

/** Parents come first, so a reader needs no recursion to rebuild or to refuse a tree. */
const wirePlace = {
  parent: Schema.Int.check(Schema.isGreaterThanOrEqualTo(-1)),
  style: count,
  rect: wireRect,
};

const WireNode = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("element"),
    ...wirePlace,
    ...elementFields,
    lines: Schema.optionalKey(Schema.Array(wireRect)),
    image: Schema.optionalKey(count),
    backgroundImage: Schema.optionalKey(count),
  }),
  Schema.Struct({
    kind: Schema.Literal("text"),
    ...wirePlace,
    text: Schema.String.check(Schema.isMaxLength(maxWebSnapshotTextChars)),
    lines: Schema.optionalKey(Schema.Array(Schema.Tuple([count, wireRect]))),
    lead: Schema.optionalKey(span),
    trail: Schema.optionalKey(span),
  }),
  Schema.Struct({ kind: Schema.Literal("break"), ...wirePlace }),
  Schema.Struct({
    kind: Schema.Literal("svg"),
    ...wirePlace,
    name: Schema.optionalKey(boundedName),
    markup: svgMarkup,
    rotation: Schema.optionalKey(angle),
    flipX: Schema.optionalKey(Schema.Boolean),
  }),
]);

type WireNode = typeof WireNode.Type;

/** Styles and pictures repeat across a page, so nodes refer to them by position. */
const WireDocument = Schema.Struct({
  version: Schema.Literal(webSnapshotClipboardVersion),
  ...documentFields,
  styles: Schema.Array(Schema.Record(Schema.String, boundedCss)).check(
    Schema.isMaxLength(maxWebSnapshotNodes),
  ),
  images: Schema.Array(WebSnapshotImage).check(Schema.isMaxLength(maxWebSnapshotNodes)),
  nodes: Schema.NonEmptyArray(WireNode).check(Schema.isMaxLength(maxWebSnapshotNodes)),
});

type WireDocument = typeof WireDocument.Type;

const encodeWire = Schema.encodeEffect(Schema.fromJsonString(WireDocument));

const decodeWire = Schema.decodeEffect(Schema.fromJsonString(WireDocument), {
  onExcessProperty: "error",
});

const decodeStyle = Schema.decodeUnknownEffect(WebSnapshotStyle, { onExcessProperty: "error" });

/** Stands for the background picture of a node inside the background list of its style. */
export const webSnapshotBackgroundUrl = "#image";

const initialValues = new Map<string, string>(Object.entries(initialWebSnapshotStyle));

/** Keep the values that differ from the initial ones. */
export const changedWebSnapshotStyle = (style: WebSnapshotStyle) =>
  Object.fromEntries(
    Object.entries(style).filter(([name, value]) => initialValues.get(name) !== value),
  );

/** Number rows as they first appear and find them again by key. */
function table<Row>() {
  const rows: Row[] = [];
  const positions = new Map<string, number>();

  return {
    rows,
    add: (key: string, row: Row) => {
      const known = positions.get(key);

      if (known !== undefined) return known;
      positions.set(key, rows.length);

      return rows.push(row) - 1;
    },
  };
}

const toWireRect = ({ x, y, width, height }: WebSnapshotRect): WireRect => [x, y, width, height];

const fromWireRect = ([x, y, width, height]: WireRect): WebSnapshotRect => ({
  x,
  y,
  width,
  height,
});

function toWire(doc: WebSnapshotDocument): Omit<WireDocument, "nodes"> & {
  readonly nodes: readonly WireNode[];
} {
  const { body, ...fields } = doc;
  const styles = table<Record<string, string>>();
  const images = table<WebSnapshotImage>();
  const known = new Map<WebSnapshotStyle, number>();
  const nodes: WireNode[] = [];

  const waiting: { readonly node: WebSnapshotNode; readonly parent: number }[] = [
    { node: body, parent: -1 },
  ];

  const addStyle = (style: WebSnapshotStyle) => {
    const seen = known.get(style);

    if (seen !== undefined) return seen;
    const changed = changedWebSnapshotStyle(style);
    const position = styles.add(JSON.stringify(changed), changed);
    known.set(style, position);

    return position;
  };

  for (let entry = waiting.pop(); entry !== undefined; entry = waiting.pop()) {
    const { node, parent } = entry;
    const position = nodes.length;
    const place = { parent, style: addStyle(node.style), rect: toWireRect(node.rect) };

    if (node.kind !== "element") {
      if (node.kind === "text") {
        const { lines, text, lead, trail } = node;

        nodes.push({
          kind: "text",
          ...place,
          text,
          ...(lead !== undefined && { lead }),
          ...(trail !== undefined && { trail }),
          ...(lines !== undefined && {
            lines: lines.map(({ start, rect }) => [start, toWireRect(rect)] as const),
          }),
        });
      } else nodes.push({ ...node, ...place });

      continue;
    }

    const { children, image, backgroundAsset, lines, ...rest } = node;

    nodes.push({
      ...rest,
      ...place,
      ...(lines !== undefined && { lines: lines.map(toWireRect) }),
      ...(image !== undefined && { image: images.add(image.src, image) }),
      ...(backgroundAsset !== undefined && {
        backgroundImage: images.add(backgroundAsset.src, backgroundAsset),
      }),
    });

    for (const child of children.toReversed()) waiting.push({ node: child, parent: position });
  }

  return { ...fields, styles: styles.rows, images: images.rows, nodes };
}

const badTree = () => new WebSnapshotError({ reason: "Snapshot nodes do not form a tree." });

const fromWire = Effect.fnUntraced(function* (wire: WireDocument) {
  const { styles: changed, images, nodes, copied, omissions, ...fields } = wire;
  let imageChars = 0;
  let lineCount = 0;

  const styles = yield* Effect.forEach(changed, (values) =>
    decodeStyle({ ...initialWebSnapshotStyle, ...values }),
  );

  const depths: number[] = [];
  const childLists: WebSnapshotNode[][] = [];
  let body: WebSnapshotElementNode | undefined;

  for (const [position, node] of nodes.entries()) {
    const style = styles[node.style];
    const siblings = childLists[node.parent];
    const depth = position === 0 ? 0 : (depths[node.parent] ?? maxWebSnapshotDepth) + 1;

    if (style === undefined || depth > maxWebSnapshotDepth) return yield* badTree();

    if (position === 0 ? node.parent !== -1 : siblings === undefined || node.parent >= position)
      return yield* badTree();
    depths[position] = depth;

    if ("lines" in node) lineCount += node.lines.length;

    if (lineCount > maxWebSnapshotLines) return yield* badTree();
    const rect = fromWireRect(node.rect);
    let built: WebSnapshotNode;

    if (node.kind === "element") {
      const { parent: _parent, image, backgroundImage, lines, ...rest } = node;
      const picture = image === undefined ? undefined : images[image];
      const background = backgroundImage === undefined ? undefined : images[backgroundImage];

      if (
        (image !== undefined && picture === undefined) ||
        (backgroundImage !== undefined && background === undefined)
      )
        return yield* badTree();

      // Every use becomes a copy in the saved document, so every use counts.
      imageChars += (picture?.src.length ?? 0) + (background?.src.length ?? 0);

      if (imageChars > maxWebSnapshotTotalImageChars) return yield* badTree();
      const children: WebSnapshotNode[] = [];
      childLists[position] = children;

      built = {
        ...rest,
        rect,
        style,
        children,
        ...(lines !== undefined && { lines: lines.map(fromWireRect) }),
        ...(picture !== undefined && { image: picture }),
        ...(background !== undefined && { backgroundAsset: background }),
      };

      if (position === 0) body = built;
    } else if (node.kind === "text") {
      built = {
        kind: "text",
        text: node.text,
        rect,
        style,
        ...(node.lead !== undefined && { lead: node.lead }),
        ...(node.trail !== undefined && { trail: node.trail }),
        ...(node.lines !== undefined && {
          lines: node.lines.map(([start, line]) => ({ start, rect: fromWireRect(line) })),
        }),
      };
    } else {
      const { parent: _parent, ...rest } = node;
      built = { ...rest, rect, style };
    }

    siblings?.push(built);
  }

  if (body === undefined) return yield* badTree();

  // These end up in a message of Draftroom, so nobody else may write it.
  const counted =
    copied !== undefined && copied.elements <= copied.total && copied.total <= mostElements;

  return {
    ...fields,
    ...(counted && { copied }),
    omissions: Array.from(
      new Set(omissions.map((label) => (knownOmissions.has(label) ? label : "other content"))),
    ),
    body,
  } satisfies WebSnapshotDocument;
});

const invalid = () =>
  new WebSnapshotError({ reason: "Snapshot data failed validation and could not be copied." });

/** Encode a snapshot into the versioned clipboard string format. */
export const encodeWebSnapshot = Effect.fn("webSnapshot.encode")(function* (
  doc: WebSnapshotDocument,
) {
  const { nodes, ...wire } = toWire(doc);

  if (!Arr.isReadonlyArrayNonEmpty(nodes)) return yield* invalid();

  const encoded =
    webSnapshotClipboardPrefix +
    (yield* encodeWire({ ...wire, nodes }).pipe(Effect.mapError(invalid)));

  if (encoded.length > maxWebSnapshotBytes) {
    return yield* new WebSnapshotError({
      reason: "Snapshot exceeds the 5 MB clipboard size limit.",
    });
  }

  return encoded;
});

/**
 * Parse and strictly validate an untrusted clipboard string carrying a Draftroom web snapshot.
 * Enforces the payload budget before parsing and rejects unknown fields, unsupported versions,
 * forbidden tags, too many nodes and too much nesting.
 */
export const decodeWebSnapshot = Effect.fn("webSnapshot.decode")(function* (text: string) {
  const normalized = text.replaceAll("\r\n", "\n");

  if (normalized.length > maxWebSnapshotBytes) {
    return yield* new WebSnapshotError({
      reason: "Web snapshot exceeds the 5 MB clipboard size limit. Nothing pasted.",
    });
  }

  if (!normalized.startsWith(webSnapshotClipboardMarker)) {
    return yield* new WebSnapshotError({
      reason: "Clipboard does not contain a Draftroom web snapshot.",
    });
  }

  if (!normalized.startsWith(webSnapshotClipboardPrefix)) {
    return yield* new WebSnapshotError({
      reason: "Unsupported Draftroom snapshot version. Update Draftroom or the Snapshot extension.",
    });
  }

  return yield* decodeWire(normalized.slice(webSnapshotClipboardPrefix.length)).pipe(
    Effect.flatMap(fromWire),
    Effect.mapError(
      () => new WebSnapshotError({ reason: "Invalid or corrupted web snapshot. Nothing pasted." }),
    ),
  );
});
