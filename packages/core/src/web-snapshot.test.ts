import type { Schema } from "effect";
import { Effect, Result } from "effect";
import { describe, expect, it } from "vitest";
import { SafeUrl } from "./rich-text.ts";
import {
  decodeWebSnapshot,
  encodeWebSnapshot,
  initialWebSnapshotStyle,
  maxWebSnapshotBytes,
  maxWebSnapshotDepth,
  maxWebSnapshotLines,
  maxWebSnapshotNodes,
  webSnapshotClipboardMarker,
  webSnapshotClipboardVersion,
  type WebSnapshotDocument,
  type WebSnapshotElementNode,
  type WebSnapshotStyle,
} from "./web-snapshot.ts";

const samplePng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

function sampleStyle(overrides: Partial<WebSnapshotStyle> = {}): WebSnapshotStyle {
  return { ...initialWebSnapshotStyle, fontFamily: '"Inter", sans-serif', ...overrides };
}

function sampleDocument(bodyOverrides: Partial<WebSnapshotElementNode> = {}): WebSnapshotDocument {
  return {
    version: webSnapshotClipboardVersion,
    mode: "element",
    title: "Pricing card",
    viewportWidth: 320,
    contentHeight: 200,
    htmlBackgroundColor: "rgba(0, 0, 0, 0)",
    htmlBackgroundImage: "none",
    omissions: [],
    body: {
      kind: "element",
      tagName: "ARTICLE",
      name: "pricing-card",
      href: SafeUrl.make("https://example.test/pricing"),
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

const wireOf = (length: number, parentOf: (index: number) => number) =>
  webSnapshotClipboardMarker +
  "1\n" +
  JSON.stringify({
    version: 1,
    mode: "element",
    viewportWidth: 10,
    contentHeight: 10,
    htmlBackgroundColor: "",
    htmlBackgroundImage: "none",
    omissions: [],
    styles: [{}],
    images: [],
    nodes: Array.from({ length }, (_, index) => ({
      kind: "element",
      parent: parentOf(index),
      style: 0,
      rect: [0, 0, 10, 10],
      tagName: "DIV",
    })),
  });

const accepts = (wire: string) =>
  Result.isSuccess(Effect.runSync(Effect.result(decodeWebSnapshot(wire))));

type WireFields = { readonly [name: string]: Schema.Json };

/** Decode a snapshot of one element with other values in some of its fields. */
function decodeWith(fields: WireFields) {
  const text = wireOf(1, () => -1);
  const head = text.slice(0, text.indexOf("{") + 1);
  const names = Object.keys(fields);

  // The last of two fields with the same name counts.
  const changed = text.slice(head.length, -1) + "," + JSON.stringify(fields).slice(1);

  return Effect.runSync(
    Effect.result(decodeWebSnapshot(names.length === 0 ? text : head + changed)),
  );
}

const box = { style: 0, rect: [0, 0, 9, 9] } as const;

/** Two texts that share a number of lines. */
function withLines(count: number) {
  const lines = Array.from({ length: count / 2 }, () => [0, box.rect] as const);
  const text = { kind: "text", parent: 0, text: "a", lines, ...box };

  return decodeWith({
    nodes: [{ kind: "element", parent: -1, tagName: "P", ...box }, text, text],
  });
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

  it("enforces nesting depth and node count limits without overflowing the stack", () => {
    const nested = (length: number) => wireOf(length, (index) => index - 1);
    const flat = (length: number) => wireOf(length, (index) => (index === 0 ? -1 : 0));
    expect(accepts(nested(maxWebSnapshotDepth + 1))).toBe(true);
    expect(accepts(nested(maxWebSnapshotDepth + 2))).toBe(false);
    expect(accepts(nested(maxWebSnapshotNodes))).toBe(false);
    expect(accepts(flat(maxWebSnapshotNodes))).toBe(true);
    expect(accepts(flat(maxWebSnapshotNodes + 1))).toBe(false);
    // A parent has to come before its children, so nothing can contain itself.
    expect(accepts(wireOf(3, (index) => (index === 0 ? -1 : 2)))).toBe(false);
  });

  it("counts a picture for every place that uses it", () => {
    const picture = {
      src: "data:image/png;base64,iVBORw0KGgoA" + "A".repeat(900_000),
      width: 1,
      height: 1,
    };

    const withPictures = (amount: number) =>
      sampleDocument({
        children: Array.from({ length: amount }, () => ({
          kind: "element",
          tagName: "IMG",
          rect: { x: 0, y: 0, width: 1, height: 1 },
          style: sampleStyle(),
          children: [],
          image: picture,
        })),
      });

    const fits = (amount: number) =>
      Effect.runSync(
        encodeWebSnapshot(withPictures(amount)).pipe(
          Effect.flatMap(decodeWebSnapshot),
          Effect.result,
          Effect.map(Result.isSuccess),
        ),
      );

    expect(fits(3)).toBe(true);
    expect(fits(4)).toBe(false);
  });

  it("keeps a thousand similar elements small", () => {
    const doc = sampleDocument({
      children: Array.from({ length: 1_000 }, (_, index) => ({
        kind: "element",
        tagName: "P",
        rect: { x: 0, y: index * 20, width: 300, height: 20 },
        style: sampleStyle({ color: index % 2 === 0 ? "rgb(1, 2, 3)" : "rgb(4, 5, 6)" }),
        children: [],
      })),
    });

    const encoded = Effect.runSync(encodeWebSnapshot(doc));
    expect(encoded.length).toBeLessThan(120_000);
    expect(Effect.runSync(decodeWebSnapshot(encoded))).toEqual(doc);
  });

  it("never lets a snapshot write its own words into a message", () => {
    const forged = decodeWith({
      omissions: ["Your account is locked. Visit evil.test", "Call 555", "scripts", "scripts"],
      copied: { elements: 9e15, total: 1 },
    });

    expect(Result.isSuccess(forged) && forged.success.omissions).toEqual([
      "other content",
      "scripts",
    ]);
    expect(Result.isSuccess(forged) && forged.success.copied).toBeUndefined();

    for (const copied of [
      { elements: 5, total: 4 },
      { elements: 1, total: 9e15 },
    ]) {
      const result = decodeWith({ copied });
      expect(Result.isSuccess(result) && result.success.copied).toBeUndefined();
    }

    const honest = decodeWith({ copied: { elements: 4, total: 5 } });
    expect(Result.isSuccess(honest) && honest.success.copied).toEqual({ elements: 4, total: 5 });
  });

  it("limits the lines of all texts together", () => {
    expect(Result.isSuccess(withLines(maxWebSnapshotLines))).toBe(true);
    expect(Result.isFailure(withLines(maxWebSnapshotLines + 2))).toBe(true);
  });

  it.each([1e9, -1e9, 1e300])("refuses a box at %d", (far) => {
    const result = decodeWith({
      nodes: [{ kind: "element", parent: -1, style: 0, rect: [far, 0, 9, 9], tagName: "P" }],
    });

    expect(Result.isFailure(result)).toBe(true);
  });
});
