import { LayerId } from "@draftroom/core";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { decodeFigmaClipboardHtml } from "./figma-clipboard-decode.ts";
import {
  buildFigmaClipboardHtml,
  encodeCommandsBlob,
  encodeVectorNetworkBlob,
  readCaptureFixture,
} from "./figma-kiwi-fixture.ts";
import { importFigmaArchive } from "./figma-kiwi-translate.ts";

function ids() {
  let next = 0;

  return () => LayerId.make(String(++next));
}

const doc = { guid: { sessionID: 0, localID: 0 }, type: "DOCUMENT", name: "Doc" };

const page = {
  guid: { sessionID: 0, localID: 1 },
  parentIndex: { guid: doc.guid, position: "!" },
  type: "CANVAS",
  name: "Page 1",
};

const internalCanvas = {
  guid: { sessionID: 0, localID: 2 },
  parentIndex: { guid: doc.guid, position: '"' },
  type: "CANVAS",
  name: "Internal Only Canvas",
  internalOnly: true,
};

const identity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };

describe("figma kiwi translation through shared converter", () => {
  it("resolves parents, fractional order, auto layout wrap, absolute children, constraints, and per-side strokes", async () => {
    const frameGuid = { sessionID: 1, localID: 10 };

    const html = buildFigmaClipboardHtml({
      message: {
        type: "NODE_CHANGES",
        nodeChanges: [
          doc,
          page,
          // Deliberately emit children before parent and out of fractional order.
          {
            guid: { sessionID: 1, localID: 12 },
            parentIndex: { guid: frameGuid, position: "b" },
            type: "RECTANGLE",
            name: "Second",
            size: { x: 40, y: 20 },
            transform: { ...identity, m02: 50, m12: 10 },
            stackChildPrimaryGrow: 1,
            fillPaints: [{ type: "SOLID", color: { r: 0, g: 0.5, b: 1, a: 1 }, visible: true }],
          },
          {
            guid: { sessionID: 1, localID: 11 },
            parentIndex: { guid: frameGuid, position: "a" },
            type: "ROUNDED_RECTANGLE",
            name: "First",
            size: { x: 30, y: 20 },
            transform: identity,
            cornerRadius: 6,
            fillPaints: [{ type: "SOLID", color: { r: 1, g: 0, b: 0, a: 1 }, visible: true }],
          },
          {
            guid: { sessionID: 1, localID: 13 },
            parentIndex: { guid: frameGuid, position: "c" },
            type: "ELLIPSE",
            name: "Badge",
            size: { x: 12, y: 12 },
            transform: { ...identity, m02: 180, m12: 4 },
            stackPositioning: "ABSOLUTE",
            horizontalConstraint: "MAX",
            verticalConstraint: "MIN",
            fillPaints: [{ type: "SOLID", color: { r: 0, g: 0.8, b: 0.2, a: 1 }, visible: true }],
          },
          {
            guid: frameGuid,
            parentIndex: { guid: page.guid, position: "!" },
            type: "FRAME",
            name: "Toolbar",
            size: { x: 200, y: 80 },
            transform: { ...identity, m02: 20, m12: 30 },
            frameMaskDisabled: false,
            stackMode: "HORIZONTAL",
            stackWrap: "WRAP",
            stackSpacing: -4,
            stackCounterSpacing: 12,
            stackVerticalPadding: 8,
            stackHorizontalPadding: 10,
            stackPaddingRight: 14,
            stackPaddingBottom: 16,
            stackPrimaryAlignItems: "SPACE_BETWEEN",
            stackCounterAlignItems: "CENTER",
            strokePaints: [
              { type: "SOLID", color: { r: 0.1, g: 0.1, b: 0.1, a: 1 }, visible: true },
              {
                type: "GRADIENT_LINEAR",
                stops: [
                  { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                  { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
                ],
                visible: true,
              },
            ],
            strokeAlign: "INSIDE",
            borderStrokeWeightsIndependent: true,
            borderTopWeight: 1,
            borderRightWeight: 2,
            borderBottomWeight: 3,
            borderLeftWeight: 4,
            dashPattern: [6, 3],
            bordersTakeSpace: false,
          },
        ],
      },
    });

    const archive = await Effect.runPromise(decodeFigmaClipboardHtml(html));
    const { design, omissions } = await Effect.runPromise(importFigmaArchive(archive, ids()));
    const layers = design.pages[0].layers;

    expect(layers.map((layer) => layer.name)).toEqual(["Toolbar", "First", "Second", "Badge"]);
    expect(layers[0]).toMatchObject({
      kind: "Frame",
      overflow: "hidden",
      layout: {
        direction: "row",
        gap: -4,
        padding: 8,
        paddingSides: { right: 14, bottom: 16, left: 10 },
        align: "center",
        justify: "space-between",
        wrap: { enabled: true, gap: 12 },
      },
      border: {
        width: 1,
        style: "dashed",
        placement: "inside",
        sides: {
          right: { width: 2, style: "dashed" },
          bottom: { width: 3, style: "dashed" },
          left: { width: 4, style: "dashed" },
        },
      },
    });

    expect(layers[1]).toMatchObject({ kind: "Rectangle", radius: 6, parent: layers[0]?.id });
    expect(layers[2]).toMatchObject({ widthSizing: { mode: "fill" } });
    expect(layers[3]).toMatchObject({ pins: { horizontal: "end", vertical: "start" } });
    expect(omissions).not.toContain("negative spacing");
    expect(omissions).toContain("gradient strokes");
    expect(omissions).toContain("arbitrary dash lengths");
    expect(omissions).toContain("independent strokes excluded from layout");
  });

  it("detaches instances with symbol overrides, derived data, and slots without emitting internal canvases", async () => {
    const symbolGuid = { sessionID: 2, localID: 1 };
    const labelGuid = { sessionID: 2, localID: 2 };
    const slotGuid = { sessionID: 2, localID: 3 };
    const instanceGuid = { sessionID: 3, localID: 1 };

    const html = buildFigmaClipboardHtml({
      message: {
        type: "NODE_CHANGES",
        nodeChanges: [
          doc,
          page,
          internalCanvas,
          {
            guid: symbolGuid,
            parentIndex: { guid: internalCanvas.guid, position: "!" },
            type: "SYMBOL",
            name: "Button",
            size: { x: 120, y: 40 },
            transform: identity,
            cornerRadius: 8,
            stackMode: "HORIZONTAL",
            stackSpacing: 8,
            fillPaints: [{ type: "SOLID", color: { r: 0.2, g: 0.3, b: 0.9, a: 1 }, visible: true }],
          },
          {
            guid: labelGuid,
            parentIndex: { guid: symbolGuid, position: "a" },
            type: "TEXT",
            name: "Label",
            size: { x: 80, y: 20 },
            transform: identity,
            fontName: { family: "Inter", style: "SemiBold", postscript: "Inter-SemiBold" },
            fontSize: 14,
            textData: { characters: "Default" },
            fillPaints: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 }, visible: true }],
          },
          {
            guid: slotGuid,
            parentIndex: { guid: symbolGuid, position: "b" },
            type: "SLOT",
            name: "Icon slot",
            size: { x: 16, y: 16 },
            transform: identity,
            stackMode: "HORIZONTAL",
          },
          {
            guid: instanceGuid,
            parentIndex: { guid: page.guid, position: "!" },
            type: "INSTANCE",
            name: "Primary CTA",
            size: { x: 160, y: 44 },
            transform: { ...identity, m02: 40, m12: 60 },
            symbolData: {
              symbolID: symbolGuid,
              symbolOverrides: [
                {
                  guidPath: { guids: [labelGuid] },
                  textData: { characters: "Continue" },
                },
              ],
            },
            derivedSymbolData: [
              {
                guidPath: { guids: [labelGuid] },
                size: { x: 96, y: 20 },
              },
            ],
          },
        ],
      },
    });

    const archive = await Effect.runPromise(decodeFigmaClipboardHtml(html));
    const { design } = await Effect.runPromise(importFigmaArchive(archive, ids()));
    const layers = design.pages[0].layers;

    // Internal symbol must not appear as a separate top-level layer.
    expect(layers.map((layer) => layer.name)).toEqual(["Primary CTA", "Label", "Icon slot"]);
    expect(layers[0]).toMatchObject({
      kind: "Frame",
      width: 160,
      height: 44,
      radius: 8,
      fill: "#334de5",
    });
    expect(layers[0]?.instanceOf).toBeUndefined();
    expect(layers[1]).toMatchObject({
      kind: "Text",
      text: "Continue",
      width: 96,
      typography: { weight: 600 },
    });
    expect(layers[2]).toMatchObject({ kind: "Frame", name: "Icon slot" });
  });

  it("decodes vector networks, command blobs, rich text runs, truncated text, masks, gradients, effects, and missing images", async () => {
    const rootGuid = { sessionID: 4, localID: 1 };

    const commandsBlob = encodeCommandsBlob([
      { op: "M", x: 0, y: 0 },
      { op: "L", x: 30, y: 0 },
      { op: "L", x: 15, y: 24 },
      { op: "Z" },
    ]);

    const networkBlob = encodeVectorNetworkBlob({
      vertices: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 },
        { start: 3, end: 0 },
      ],
      regions: [{ windingRule: "EVENODD", loops: [[0, 1, 2, 3]] }],
    });

    const html = buildFigmaClipboardHtml({
      message: {
        type: "NODE_CHANGES",
        nodeChanges: [
          doc,
          page,
          {
            guid: rootGuid,
            parentIndex: { guid: page.guid, position: "!" },
            type: "FRAME",
            name: "Showcase",
            size: { x: 400, y: 300 },
            transform: identity,
            effects: [
              {
                type: "DROP_SHADOW",
                visible: true,
                color: { r: 0, g: 0, b: 0, a: 0.25 },
                offset: { x: 0, y: 6 },
                radius: 12,
                spread: 1,
              },
              { type: "LAYER_BLUR", visible: true, radius: 8 },
              { type: "GLASS", visible: true, radius: 16 },
              { type: "NOISE", visible: true },
              { type: "TEXTURE", visible: true },
              { type: "REPEAT", visible: true },
              { type: "SYMMETRY", visible: true },
            ],
          },
          {
            guid: { sessionID: 4, localID: 2 },
            parentIndex: { guid: rootGuid, position: "a" },
            type: "VECTOR",
            name: "Triangle",
            size: { x: 30, y: 24 },
            transform: identity,
            fillGeometry: [{ windingRule: "NONZERO", commandsBlob: 0 }],
            fillPaints: [{ type: "SOLID", color: { r: 0.1, g: 0.2, b: 0.3, a: 1 }, visible: true }],
          },
          {
            guid: { sessionID: 4, localID: 3 },
            parentIndex: { guid: rootGuid, position: "b" },
            type: "VECTOR",
            name: "NetworkSquare",
            size: { x: 40, y: 40 },
            transform: { ...identity, m02: 40 },
            vectorData: { vectorNetworkBlob: 1, normalizedSize: { x: 10, y: 10 } },
            fillPaints: [
              {
                type: "GRADIENT_DIAMOND",
                stops: [
                  { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                  { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
                ],
                transform: identity,
                visible: true,
              },
            ],
          },
          {
            guid: { sessionID: 4, localID: 4 },
            parentIndex: { guid: rootGuid, position: "c" },
            type: "TEXT",
            name: "RichCopy",
            size: { x: 180, y: 24 },
            transform: { ...identity, m02: 0, m12: 60 },
            fontName: { family: "Inter", style: "Regular", postscript: "Inter-Regular" },
            fontSize: 16,
            textTruncation: "ENDING",
            textData: {
              characters: "Hello world",
              characterStyleIDs: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1],
              styleOverrideTable: [
                {
                  styleID: 1,
                  fontName: {
                    family: "Inter",
                    style: "Bold Italic",
                    postscript: "Inter-BoldItalic",
                  },
                  textDecoration: "UNDERLINE",
                  hyperlink: { url: "https://example.com" },
                  fillPaints: [
                    { type: "SOLID", color: { r: 0.8, g: 0.2, b: 0.1, a: 1 }, visible: true },
                  ],
                },
              ],
            },
            fillPaints: [{ type: "SOLID", color: { r: 0.1, g: 0.1, b: 0.1, a: 1 }, visible: true }],
          },
          {
            guid: { sessionID: 4, localID: 5 },
            parentIndex: { guid: rootGuid, position: "d" },
            type: "RECTANGLE",
            name: "Hero photo",
            size: { x: 120, y: 90 },
            transform: { ...identity, m02: 0, m12: 100 },
            fillPaints: [
              {
                type: "IMAGE",
                image: { hash: new Uint8Array([0xde, 0xad, 0xbe, 0xef]) },
                imageScaleMode: "FIT",
                visible: true,
                opacity: 0.9,
              },
            ],
          },
          {
            guid: { sessionID: 4, localID: 6 },
            parentIndex: { guid: rootGuid, position: "e" },
            type: "RECTANGLE",
            name: "ClipMask",
            size: { x: 50, y: 50 },
            transform: identity,
            mask: true,
            fillPaints: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, visible: true }],
          },
          {
            guid: { sessionID: 4, localID: 7 },
            parentIndex: { guid: rootGuid, position: "f" },
            type: "ELLIPSE",
            name: "MaskedCircle",
            size: { x: 50, y: 50 },
            transform: identity,
            fillPaints: [{ type: "SOLID", color: { r: 1, g: 0.5, b: 0, a: 1 }, visible: true }],
          },
        ],
        blobs: [{ bytes: commandsBlob }, { bytes: networkBlob }],
      },
    });

    const archive = await Effect.runPromise(decodeFigmaClipboardHtml(html));

    const { design, omissions, missingImages } = await Effect.runPromise(
      importFigmaArchive(archive, ids()),
    );

    const byName = new Map(design.pages[0].layers.map((layer) => [layer.name, layer]));

    expect(byName.get("Showcase")).toMatchObject({
      filters: [
        { kind: "blur", target: "layer", visible: true, value: 4, unit: "px" },
        { kind: "blur", target: "backdrop", visible: true, value: 8, unit: "px" },
      ],
      shadows: [{ inset: false, x: 0, y: 6, blur: 12, spread: 1, color: "#000000", opacity: 0.25 }],
    });

    expect(byName.get("Triangle")).toMatchObject({ kind: "Path", path: { closed: true } });
    expect(byName.get("NetworkSquare")).toMatchObject({
      kind: "Path",
      fill: { kind: "radial" },
      path: { fillRule: "evenodd", closed: true },
    });

    expect(byName.get("RichCopy")).toMatchObject({
      kind: "Text",
      heightSizing: { mode: "hug" },
      runs: [
        {
          start: 6,
          end: 11,
          bold: true,
          italic: true,
          weight: 700,
          color: "#cc331a",
          decoration: "underline",
          href: "https://example.com",
        },
      ],
    });

    // Unmasked layers stay visible; mask and subsequent sibling arrive hidden.
    expect(byName.get("Hero photo")?.hidden).toBe(false);
    expect(byName.get("ClipMask")?.hidden).toBe(true);
    expect(byName.get("MaskedCircle")?.hidden).toBe(true);

    expect(missingImages).toHaveLength(1);
    expect(missingImages[0]).toMatchObject({
      layerId: byName.get("Hero photo")?.id,
      layerName: "Hero photo",
      imageRef: "deadbeef",
      fit: "contain",
      visible: true,
    });
    expect(missingImages[0]?.opacity).toBeCloseTo(0.9, 5);

    expect(omissions).toContain("diamond gradients");
    expect(omissions).toContain("glass effects");
    expect(omissions).toContain("noise");
    expect(omissions).toContain("texture");
    expect(omissions).toContain("repeat effects");
    expect(omissions).toContain("symmetry effects");
    expect(omissions).toContain("masks");
    expect(omissions).toContain("missing images (Hero photo)");
  });

  it("handles nested instance overrides, open vector networks with curves, rotated radial and angular gradients", async () => {
    const innerSym = { sessionID: 5, localID: 1 };
    const innerText = { sessionID: 5, localID: 2 };
    const outerSym = { sessionID: 5, localID: 3 };
    const nestedInst = { sessionID: 5, localID: 4 };
    const outerInst = { sessionID: 5, localID: 5 };

    const openCurveNetwork = encodeVectorNetworkBlob({
      vertices: [
        { x: 0, y: 20 },
        { x: 40, y: 0 },
        { x: 80, y: 20 },
      ],
      segments: [
        { start: 0, end: 1, tangentStart: { x: 10, y: -15 }, tangentEnd: { x: -10, y: 0 } },
        { start: 1, end: 2 },
      ],
    });

    const html = buildFigmaClipboardHtml({
      message: {
        type: "NODE_CHANGES",
        nodeChanges: [
          doc,
          page,
          internalCanvas,
          {
            guid: innerSym,
            parentIndex: { guid: internalCanvas.guid, position: "a" },
            type: "SYMBOL",
            name: "Chip",
            size: { x: 80, y: 24 },
            transform: identity,
          },
          {
            guid: innerText,
            parentIndex: { guid: innerSym, position: "a" },
            type: "TEXT",
            name: "ChipText",
            size: { x: 60, y: 16 },
            transform: identity,
            textData: { characters: "Original" },
          },
          {
            guid: outerSym,
            parentIndex: { guid: internalCanvas.guid, position: "b" },
            type: "SYMBOL",
            name: "Card",
            size: { x: 200, y: 100 },
            transform: identity,
          },
          {
            guid: nestedInst,
            parentIndex: { guid: outerSym, position: "a" },
            type: "INSTANCE",
            name: "NestedChip",
            size: { x: 80, y: 24 },
            transform: identity,
            symbolData: { symbolID: innerSym },
          },
          {
            guid: outerInst,
            parentIndex: { guid: page.guid, position: "a" },
            type: "INSTANCE",
            name: "CardInstance",
            size: { x: 200, y: 100 },
            transform: identity,
            symbolData: {
              symbolID: outerSym,
              symbolOverrides: [
                {
                  guidPath: { guids: [nestedInst, innerText] },
                  textData: { characters: "Nested Override" },
                },
              ],
            },
          },
          {
            guid: { sessionID: 5, localID: 6 },
            parentIndex: { guid: page.guid, position: "b" },
            type: "VECTOR",
            name: "Wave",
            size: { x: 80, y: 20 },
            transform: identity,
            vectorData: { vectorNetworkBlob: 0 },
            strokePaints: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, visible: true }],
            strokeWeight: 2,
          },
          {
            guid: { sessionID: 5, localID: 7 },
            parentIndex: { guid: page.guid, position: "c" },
            type: "RECTANGLE",
            name: "RotatedRadial",
            size: { x: 120, y: 80 },
            transform: identity,
            fillPaints: [
              {
                type: "GRADIENT_RADIAL",
                stops: [
                  { position: 0, color: { r: 1, g: 1, b: 1, a: 1 } },
                  { position: 1, color: { r: 0, g: 0, b: 0, a: 1 } },
                ],
                // Rotated non-uniform ellipse gradient transform.
                transform: { m00: 0.7, m01: 0.7, m02: 0, m10: -1.4, m11: 1.4, m12: 0.5 },
                visible: true,
              },
            ],
          },
          {
            guid: { sessionID: 5, localID: 8 },
            parentIndex: { guid: page.guid, position: "d" },
            type: "RECTANGLE",
            name: "AngularFill",
            size: { x: 60, y: 60 },
            transform: identity,
            fillPaints: [
              {
                type: "GRADIENT_ANGULAR",
                stops: [
                  { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                  { position: 1, color: { r: 0, g: 1, b: 0, a: 1 } },
                ],
                transform: identity,
                visible: true,
              },
            ],
          },
        ],
        blobs: [{ bytes: openCurveNetwork }],
      },
    });

    const archive = await Effect.runPromise(decodeFigmaClipboardHtml(html));

    const { design, omissions } = await Effect.runPromise(importFigmaArchive(archive, ids()));
    const byName = new Map(design.pages[0].layers.map((layer) => [layer.name, layer]));

    expect(byName.get("ChipText")?.text).toBe("Nested Override");
    expect(byName.get("Wave")).toMatchObject({ kind: "Path", path: { closed: false } });
    expect(byName.get("Wave")?.path?.nodes[0]?.outgoing).toBeDefined();
    expect(byName.get("RotatedRadial")).toMatchObject({
      fill: { kind: "radial", contour: "ellipse" },
    });
    expect(byName.get("AngularFill")).toMatchObject({ fill: { kind: "conic" } });
    expect(omissions).toContain("radial gradient rotation");
  });

  const capturePath = process.env.FIGMA_CLIPBOARD_CAPTURE;

  it.skipIf(capturePath === undefined || capturePath === "")(
    "translates a real Figma clipboard capture from FIGMA_CLIPBOARD_CAPTURE into Draftroom layers",
    async () => {
      const raw = readCaptureFixture(capturePath ?? "");
      const archive = await Effect.runPromise(decodeFigmaClipboardHtml(raw));
      const result = await Effect.runPromise(importFigmaArchive(archive, ids()));
      expect(result.design.pages[0].layers.length).toBeGreaterThan(0);
    },
  );

  it("traces a long open vector whose segments are stored out of order", async () => {
    const count = 60_000;

    const blob = encodeVectorNetworkBlob({
      vertices: Array.from({ length: count + 1 }, (_, index) => ({ x: index, y: index % 2 })),
      segments: Array.from({ length: count }, (_, index) => ({
        start: count - index,
        end: count - index - 1,
      })).toReversed(),
      regions: [],
    });

    const archive = await Effect.runPromise(
      decodeFigmaClipboardHtml(
        buildFigmaClipboardHtml({
          message: {
            type: "NODE_CHANGES",
            nodeChanges: [
              doc,
              page,
              {
                guid: { sessionID: 9, localID: 1 },
                parentIndex: { guid: page.guid, position: "!" },
                type: "VECTOR",
                name: "Zigzag",
                size: { x: count, y: 1 },
                transform: identity,
                strokePaints: [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, visible: true }],
                strokeWeight: 1,
                vectorData: { vectorNetworkBlob: 0, normalizedSize: { x: count, y: 1 } },
              },
            ],
            blobs: [{ bytes: blob }],
          },
        }),
      ),
    );

    // Processor time, because other checks can keep this one waiting.
    const started = process.threadCpuUsage();
    await Effect.runPromise(Effect.result(importFigmaArchive(archive, ids())));
    const used = process.threadCpuUsage(started);
    expect((used.user + used.system) / 1000).toBeLessThan(3_000);
  });

  it("preserves per-fill blend modes from Figma binary clipboard paints", async () => {
    const html = buildFigmaClipboardHtml({
      message: {
        type: "NODE_CHANGES",
        nodeChanges: [
          doc,
          page,
          {
            guid: { sessionID: 4, localID: 1 },
            parentIndex: { guid: page.guid, position: "!" },
            type: "RECTANGLE",
            name: "MultiBlend",
            size: { x: 100, y: 60 },
            transform: identity,
            fillPaints: [
              {
                type: "SOLID",
                color: { r: 0.5, g: 0.75, b: 1, a: 1 },
                visible: true,
                blendMode: "NORMAL",
              },
              {
                type: "SOLID",
                color: { r: 1, g: 0.5, b: 0.5, a: 1 },
                visible: true,
                blendMode: "MULTIPLY",
              },
            ],
          },
        ],
      },
    });

    const archive = await Effect.runPromise(decodeFigmaClipboardHtml(html));
    const { design, omissions } = await Effect.runPromise(importFigmaArchive(archive, ids()));
    expect(omissions).toEqual([]);
    const rect = design.pages[0].layers[0];
    expect(rect?.fill).toBe("#ff8080");
    expect(rect?.fillBlendMode).toBe("multiply");
    expect(rect?.fillStack?.below).toEqual([
      { fill: "#80bfff", fillEnabled: true, fillOpacity: 1 },
    ]);
  });
});
