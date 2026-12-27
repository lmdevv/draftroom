import { Effect, Schema } from "effect";
import { isRasterDataUrl } from "./raster-data.ts";
import { SafeUrl } from "./rich-text.ts";
import { prefixedClipboard } from "./transfer.ts";

/** Identifies versioned Draftroom web snapshot clipboard payloads produced by the browser extension. */
export const webSnapshotClipboardMarker = "Draftroom snapshot v";

/** Current schema version for browser snapshot clipboard payloads. */
export const webSnapshotClipboardVersion = 1;

const webSnapshotClipboardPrefix =
  webSnapshotClipboardMarker + String(webSnapshotClipboardVersion) + "\n";

/** Maximum encoded UTF-16 character length accepted for a pasted snapshot payload (5 MiB). */
export const maxWebSnapshotBytes = 5 * 1024 * 1024;

/** Maximum total nodes (elements, text nodes, SVGs) permitted inside a single snapshot tree. */
export const maxWebSnapshotNodes = 4_000;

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

const maxBackgroundCssChars = maxWebSnapshotImageChars + 8_192;

const maxInputTextChars = 4_096;

const maxOmissionChars = 200;

const maxViewportSpan = 16_384;

const maxContentSpan = 65_536;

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

const boundedBackgroundCss = Schema.String.check(Schema.isMaxLength(maxBackgroundCssChars));

const optionalBoundedCss = Schema.optionalKey(boundedCss);

const boundedName = Schema.String.check(Schema.isMaxLength(maxWebSnapshotTitleChars));

const nonNegativeFinite = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

const positiveFinite = Schema.Finite.check(Schema.isGreaterThan(0));

const positiveInt = Schema.Int.check(Schema.isGreaterThan(0));

/** Viewport- or root-relative bounding box of a captured DOM node. */
export const WebSnapshotRect = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: nonNegativeFinite,
  height: nonNegativeFinite,
});

export type WebSnapshotRect = typeof WebSnapshotRect.Type;

/** Unrotated intrinsic layout dimensions of a transformed DOM element. */
export const WebSnapshotSize = Schema.Struct({
  width: positiveFinite,
  height: positiveFinite,
});

export type WebSnapshotSize = typeof WebSnapshotSize.Type;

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
export const webSnapshotImageOmissionReasons = ["cross-origin", "too-large", "not-loaded"] as const;

export type WebSnapshotImageOmissionReason = (typeof webSnapshotImageOmissionReasons)[number];

/** Address and reason recorded when an image could not be inlined without network access. */
export const WebSnapshotExternalImage = Schema.Struct({
  url: SafeUrl,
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
  backgroundImage: boundedBackgroundCss,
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
  transform: boundedCss,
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
});

export type WebSnapshotStyle = typeof WebSnapshotStyle.Type;

/** Text leaf captured from a DOM `Text` node. */
export const WebSnapshotTextNode = Schema.Struct({
  kind: Schema.Literal("text"),
  text: Schema.String.check(Schema.isMaxLength(maxWebSnapshotTextChars)),
  rect: WebSnapshotRect,
  style: WebSnapshotStyle,
});

export type WebSnapshotTextNode = typeof WebSnapshotTextNode.Type;

/** Serialized inline SVG element captured from the page. */
export const WebSnapshotSvgNode = Schema.Struct({
  kind: Schema.Literal("svg"),
  name: Schema.optionalKey(boundedName),
  markup: Schema.String.check(Schema.isMaxLength(maxWebSnapshotSvgChars)),
  rect: WebSnapshotRect,
  style: WebSnapshotStyle,
});

export type WebSnapshotSvgNode = typeof WebSnapshotSvgNode.Type;

/** Captured DOM element node with computed styles, geometry, and child nodes. */
export interface WebSnapshotElementNode {
  readonly kind: "element";
  readonly tagName: string;
  readonly name?: string;
  readonly rect: WebSnapshotRect;
  readonly unrotatedSize?: WebSnapshotSize;
  readonly style: WebSnapshotStyle;
  readonly children: readonly WebSnapshotNode[];
  readonly image?: WebSnapshotImage;
  readonly externalImage?: WebSnapshotExternalImage;
  readonly backgroundAsset?: WebSnapshotImage;
  readonly inputText?: string;
  readonly inputType?: string;
  readonly checked?: boolean;
  readonly href?: SafeUrl;
  readonly pseudo?: "before" | "after";
}

/** Encoded wire representation of {@link WebSnapshotElementNode} before branding URL fields. */
interface WebSnapshotElementNodeEncoded {
  readonly kind: "element";
  readonly tagName: string;
  readonly name?: string;
  readonly rect: WebSnapshotRect;
  readonly unrotatedSize?: WebSnapshotSize;
  readonly style: WebSnapshotStyle;
  readonly children: readonly WebSnapshotNodeEncoded[];
  readonly image?: WebSnapshotImage;
  readonly externalImage?: {
    readonly url: string;
    readonly alt?: string;
    readonly reason: WebSnapshotImageOmissionReason;
  };
  readonly backgroundAsset?: WebSnapshotImage;
  readonly inputText?: string;
  readonly inputType?: string;
  readonly checked?: boolean;
  readonly href?: string;
  readonly pseudo?: "before" | "after";
}

type WebSnapshotNodeEncoded =
  | WebSnapshotElementNodeEncoded
  | WebSnapshotTextNode
  | WebSnapshotSvgNode;

/** Recursive DOM node union carried inside a {@link WebSnapshotDocument}. */
export type WebSnapshotNode = WebSnapshotElementNode | WebSnapshotTextNode | WebSnapshotSvgNode;

const allowedTagName = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9-]{0,31}$/),
  Schema.makeFilter((tag) => !forbiddenWebSnapshotTags.has(tag)),
);

const webSnapshotNodeSchema: Schema.Codec<WebSnapshotNode, WebSnapshotNodeEncoded> = Schema.suspend(
  () => Schema.Union([WebSnapshotElementNodeSchema, WebSnapshotTextNode, WebSnapshotSvgNode]),
);

const WebSnapshotElementNodeSchema = Schema.Struct({
  kind: Schema.Literal("element"),
  tagName: allowedTagName,
  name: Schema.optionalKey(boundedName),
  rect: WebSnapshotRect,
  unrotatedSize: Schema.optionalKey(WebSnapshotSize),
  style: WebSnapshotStyle,
  children: Schema.Array(webSnapshotNodeSchema),
  image: Schema.optionalKey(WebSnapshotImage),
  externalImage: Schema.optionalKey(WebSnapshotExternalImage),
  backgroundAsset: Schema.optionalKey(WebSnapshotImage),
  inputText: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(maxInputTextChars))),
  inputType: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(32))),
  checked: Schema.optionalKey(Schema.Boolean),
  href: Schema.optionalKey(SafeUrl),
  pseudo: Schema.optionalKey(Schema.Literals(["before", "after"])),
});

/** Capture scope recorded by the browser extension. */
export const webSnapshotModes = ["element", "viewport", "page"] as const;

export type WebSnapshotMode = (typeof webSnapshotModes)[number];

const rawWebSnapshotDocument = Schema.Struct({
  version: Schema.Literal(webSnapshotClipboardVersion),
  mode: Schema.Literals(webSnapshotModes),
  title: Schema.optionalKey(boundedName),
  sourceUrl: Schema.optionalKey(SafeUrl),
  viewportWidth: positiveFinite.check(Schema.isLessThanOrEqualTo(maxViewportSpan)),
  contentHeight: positiveFinite.check(Schema.isLessThanOrEqualTo(maxContentSpan)),
  htmlBackgroundColor: boundedCss,
  htmlBackgroundImage: boundedBackgroundCss,
  body: WebSnapshotElementNodeSchema,
  omissions: Schema.Array(Schema.String.check(Schema.isMaxLength(maxOmissionChars))).check(
    Schema.isMaxLength(maxWebSnapshotOmissions),
  ),
});

function validSnapshotTree(doc: Schema.Schema.Type<typeof rawWebSnapshotDocument>): boolean {
  const stack: { readonly node: WebSnapshotNode; readonly depth: number }[] = [
    { node: doc.body, depth: 0 },
  ];

  let count = 0;
  let totalImageChars = 0;

  while (stack.length > 0) {
    const entry = stack.pop();

    if (entry === undefined) break;

    if (entry.depth > maxWebSnapshotDepth) return false;
    count += 1;

    if (count > maxWebSnapshotNodes) return false;

    const { node } = entry;

    if (node.kind === "element") {
      if (forbiddenWebSnapshotTags.has(node.tagName)) return false;

      if (node.image !== undefined) totalImageChars += node.image.src.length;

      if (node.backgroundAsset !== undefined) totalImageChars += node.backgroundAsset.src.length;

      if (totalImageChars > maxWebSnapshotTotalImageChars) return false;

      for (let index = node.children.length - 1; index >= 0; index -= 1) {
        const child = node.children[index];

        if (child !== undefined) stack.push({ node: child, depth: entry.depth + 1 });
      }
    }
  }

  return true;
}

/** Versioned, bounds-checked web snapshot payload shared by the extension and editor. */
export const WebSnapshotDocument = rawWebSnapshotDocument.check(
  Schema.makeFilter(validSnapshotTree),
);

export type WebSnapshotDocument = typeof WebSnapshotDocument.Type;

const webSnapshotClipboard = prefixedClipboard(webSnapshotClipboardPrefix, WebSnapshotDocument);

const encodeSnapshotCodec = Schema.encodeEffect(webSnapshotClipboard);

const decodeSnapshotCodec = Schema.decodeEffect(webSnapshotClipboard, {
  onExcessProperty: "error",
});

const trackingParamNames = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "gbraid",
  "wbraid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "yclid",
  "igshid",
  "ref_src",
  "ref_url",
  "_ga",
  "_gl",
  "_hsenc",
  "_hsmi",
]);

/** Remove common analytics and ad-tracking query parameters from a URL string. */
export function stripTrackingParams(rawUrl: string): string {
  const trimmed = rawUrl.trim();

  if (trimmed === "") return "";

  try {
    const parsed = new URL(trimmed);

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return trimmed;
    let changed = false;

    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();

      if (lower.startsWith("utm_") || trackingParamNames.has(lower)) {
        parsed.searchParams.delete(key);
        changed = true;
      }
    }

    return changed ? parsed.toString() : trimmed;
  } catch {
    return trimmed;
  }
}

/** Encode a validated {@link WebSnapshotDocument} into the versioned clipboard string format. */
export const encodeWebSnapshot = Effect.fn("webSnapshot.encode")(function* (
  doc: WebSnapshotDocument,
) {
  const encoded = yield* encodeSnapshotCodec(doc).pipe(
    Effect.mapError(
      () =>
        new WebSnapshotError({
          reason: "Snapshot data failed validation and could not be copied.",
        }),
    ),
  );

  if (encoded.length > maxWebSnapshotBytes) {
    return yield* new WebSnapshotError({
      reason: "Snapshot exceeds the 5 MB clipboard size limit.",
    });
  }

  return encoded;
});

/**
 * Parse and strictly validate an untrusted clipboard string carrying a Draftroom web snapshot.
 * Enforces the payload byte budget before JSON parsing and rejects unknown fields, unsupported
 * versions, forbidden tags, excessive depth, and excessive node counts.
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

  return yield* decodeSnapshotCodec(normalized).pipe(
    Effect.mapError(
      () => new WebSnapshotError({ reason: "Invalid or corrupted web snapshot. Nothing pasted." }),
    ),
  );
});
