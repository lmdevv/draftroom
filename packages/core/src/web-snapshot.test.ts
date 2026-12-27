import { Effect, Result } from "effect";
import { describe, expect, it } from "vitest";
import { SafeUrl } from "./rich-text.ts";
import {
  decodeWebSnapshot,
  encodeWebSnapshot,
  maxWebSnapshotBytes,
  maxWebSnapshotDepth,
  maxWebSnapshotNodes,
  stripTrackingParams,
  webSnapshotClipboardMarker,
  webSnapshotClipboardVersion,
  type WebSnapshotDocument,
  type WebSnapshotElementNode,
  type WebSnapshotStyle,
} from "./web-snapshot.ts";

const samplePng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

function sampleStyle(overrides: Partial<WebSnapshotStyle> = {}): WebSnapshotStyle {
  return {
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
    transform: "none",
    overflow: "visible",
    overflowX: "visible",
    overflowY: "visible",
    color: "rgb(15, 23, 42)",
    fontFamily: '"Inter", sans-serif',
    fontSize: "16px",
    fontWeight: "400",
    fontStyle: "normal",
    lineHeight: "24px",
    letterSpacing: "0px",
    textAlign: "left",
    textTransform: "none",
    textDecorationLine: "none",
    textOverflow: "clip",
    whiteSpace: "normal",
    lineClamp: "",
    webkitTextFillColor: "rgb(15, 23, 42)",
    webkitTextStrokeWidth: "0px",
    webkitTextStrokeColor: "rgb(15, 23, 42)",
    objectFit: "cover",
    ...overrides,
  };
}

function sampleDocument(bodyOverrides: Partial<WebSnapshotElementNode> = {}): WebSnapshotDocument {
  return {
    version: webSnapshotClipboardVersion,
    mode: "element",
    title: "Pricing card",
    sourceUrl: SafeUrl.make("https://example.test/pricing"),
    viewportWidth: 320,
    contentHeight: 200,
    htmlBackgroundColor: "rgba(0, 0, 0, 0)",
    htmlBackgroundImage: "none",
    omissions: [],
    body: {
      kind: "element",
      tagName: "ARTICLE",
      name: "pricing-card",
      rect: { x: 0, y: 0, width: 320, height: 200 },
      style: sampleStyle({
        backgroundColor: "rgb(255, 255, 255)",
        fontFeatureSettings: '"tnum" 1',
      }),
      children: [
        {
          kind: "element",
          tagName: "IMG",
          name: "preview",
          rect: { x: 16, y: 16, width: 64, height: 64 },
          style: sampleStyle(),
          children: [],
          image: { src: samplePng, width: 1, height: 1 },
        },
      ],
      ...bodyOverrides,
    },
  };
}

describe("web snapshot clipboard codec", () => {
  it("round-trips a versioned snapshot document with CRLF tolerance", () => {
    const doc = sampleDocument();
    const encoded = Effect.runSync(encodeWebSnapshot(doc));
    expect(encoded.startsWith(webSnapshotClipboardMarker + "1\n")).toBe(true);

    const decoded = Effect.runSync(decodeWebSnapshot(encoded.replaceAll("\n", "\r\n")));
    expect(decoded).toEqual(doc);
  });

  it("rejects oversized payloads before parsing JSON", () => {
    const huge = webSnapshotClipboardMarker + "1\n" + " ".repeat(maxWebSnapshotBytes + 1);
    const result = Effect.runSync(Effect.result(decodeWebSnapshot(huge)));
    expect(Result.isFailure(result)).toBe(true);

    if (Result.isFailure(result)) {
      expect(result.failure.reason).toContain("5 MB");
    }
  });

  it("rejects unsupported versions and excess properties", () => {
    const doc = sampleDocument();
    const encoded = Effect.runSync(encodeWebSnapshot(doc));

    const v2 = encoded.replace(
      webSnapshotClipboardMarker + "1\n",
      webSnapshotClipboardMarker + "2\n",
    );

    const versionResult = Effect.runSync(Effect.result(decodeWebSnapshot(v2)));
    expect(Result.isFailure(versionResult)).toBe(true);

    if (Result.isFailure(versionResult)) {
      expect(versionResult.failure.reason).toContain("Unsupported Draftroom snapshot version");
    }

    const withExtra = encoded.replace('"mode":"element"', '"mode":"element","injected":true');
    const extraResult = Effect.runSync(Effect.result(decodeWebSnapshot(withExtra)));
    expect(Result.isFailure(extraResult)).toBe(true);
  });

  it("rejects forbidden HTML tags, unsafe URLs, and invalid image data URIs", () => {
    const valid = Effect.runSync(encodeWebSnapshot(sampleDocument()));
    const withScript = valid.replace('"tagName":"ARTICLE"', '"tagName":"SCRIPT"');
    expect(Result.isFailure(Effect.runSync(Effect.result(decodeWebSnapshot(withScript))))).toBe(
      true,
    );

    const withJsUrl = valid.replace("https://example.test/pricing", "javascript:alert(1)");
    expect(Result.isFailure(Effect.runSync(Effect.result(decodeWebSnapshot(withJsUrl))))).toBe(
      true,
    );

    const withSvgInRaster = valid.replace(samplePng, "data:image/svg+xml,<svg/>");
    expect(
      Result.isFailure(Effect.runSync(Effect.result(decodeWebSnapshot(withSvgInRaster)))),
    ).toBe(true);
  });

  it("enforces nesting depth and node count limits iteratively without overflowing the stack", () => {
    let deep: WebSnapshotElementNode = {
      kind: "element",
      tagName: "DIV",
      rect: { x: 0, y: 0, width: 10, height: 10 },
      style: sampleStyle(),
      children: [],
    };

    for (let depth = 0; depth <= maxWebSnapshotDepth; depth += 1) {
      deep = {
        kind: "element",
        tagName: "DIV",
        rect: { x: 0, y: 0, width: 10, height: 10 },
        style: sampleStyle(),
        children: [deep],
      };
    }

    const deepJson =
      webSnapshotClipboardMarker + "1\n" + JSON.stringify(sampleDocument({ children: [deep] }));

    expect(Result.isFailure(Effect.runSync(Effect.result(decodeWebSnapshot(deepJson))))).toBe(true);

    const manyChildren: WebSnapshotElementNode[] = [];

    for (let index = 0; index < maxWebSnapshotNodes; index += 1) {
      manyChildren.push({
        kind: "element",
        tagName: "DIV",
        rect: { x: 0, y: 0, width: 10, height: 10 },
        style: sampleStyle(),
        children: [],
      });
    }

    const wideJson =
      webSnapshotClipboardMarker +
      "1\n" +
      JSON.stringify(sampleDocument({ children: manyChildren }));

    expect(Result.isFailure(Effect.runSync(Effect.result(decodeWebSnapshot(wideJson))))).toBe(true);
  });

  it("strips tracking query parameters while keeping benign parameters intact", () => {
    expect(
      stripTrackingParams(
        "https://shop.example/item?id=42&utm_source=news&utm_medium=email&fbclid=abc#details",
      ),
    ).toBe("https://shop.example/item?id=42#details");
    expect(stripTrackingParams("https://shop.example/item?id=42")).toBe(
      "https://shop.example/item?id=42",
    );
  });
});
