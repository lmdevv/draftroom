import {
  commit,
  encodeWebSnapshot,
  LayerId,
  orderedFills,
  SafeUrl,
  webSnapshotClipboardMarker,
  webSnapshotClipboardVersion,
  type Sheet,
  type WebSnapshotDocument,
} from "@draftroom/core";
import { Effect, Result } from "effect";
import { describe, expect, it } from "vitest";
import {
  convertSnapshotDocument,
  importClipboardSnapshot,
  importWebSnapshot,
  isWebSnapshotMarkup,
  prepareSnapshotDocument,
  sanitizeSnapshotStylesheet,
  sanitizeSnapshotSvg,
  type SnapshotDocument,
  type SnapshotNode,
  type SnapshotStyle,
} from "./import-snapshot.ts";

const fixturePng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOwqj7yHwAE5QJ5Vx2pCwAAAABJRU5ErkJggg==";

function freshIds() {
  let next = 0;

  return () => LayerId.make("snap-" + String(++next));
}

function makeStyle(overrides: Partial<SnapshotStyle> = {}): SnapshotStyle {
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

function convertCard(style: Partial<SnapshotStyle>, bodyStyle: Partial<SnapshotStyle> = {}) {
  const card: SnapshotNode = {
    kind: "element",
    tagName: "DIV",
    name: "Card",
    rect: { x: 10, y: 10, width: 160, height: 90 },
    style: makeStyle(style),
    children: [],
    backgroundAsset: { src: "data:image/png;base64,iVBORw0KGgo=", width: 160, height: 90 },
  };

  const snapshot: SnapshotDocument = {
    title: "Backgrounds",
    viewportWidth: 320,
    contentHeight: 200,
    htmlBackgroundColor: "rgba(0, 0, 0, 0)",
    htmlBackgroundImage: "none",
    omissions: [],
    body: {
      kind: "element",
      tagName: "BODY",
      name: undefined,
      rect: { x: 0, y: 0, width: 320, height: 200 },
      style: makeStyle(bodyStyle),
      children: [card],
    },
  };

  const result = Effect.runSync(
    convertSnapshotDocument(snapshot, { viewportWidth: 320, origin: { x: 0, y: 0 } }, freshIds()),
  );

  const layer = result.layers.find((item) => item.name === "Card");

  if (layer === undefined) throw new Error("Expected the card");

  return { layer, root: result.layers[0], omissions: result.omissions };
}

const box = (
  name: string,
  rect: SnapshotNode["rect"],
  style: Partial<SnapshotStyle>,
  children: readonly SnapshotNode[] = [],
): SnapshotNode => ({
  kind: "element",
  tagName: "DIV",
  name,
  rect,
  style: makeStyle({ backgroundColor: "rgb(50, 100, 200)", ...style }),
  children,
});

const convert = (child: SnapshotNode) => {
  const snapshot: SnapshotDocument = {
    title: "Percent",
    viewportWidth: 400,
    contentHeight: 200,
    htmlBackgroundColor: "rgba(0, 0, 0, 0)",
    htmlBackgroundImage: "none",
    omissions: [],
    body: {
      kind: "element",
      tagName: "BODY",
      name: undefined,
      rect: { x: 0, y: 0, width: 400, height: 200 },
      style: makeStyle({ backgroundColor: "rgb(255, 255, 255)" }),
      children: [child],
    },
  };

  const { layers } = Effect.runSync(
    convertSnapshotDocument(snapshot, { viewportWidth: 400, origin: { x: 0, y: 0 } }, freshIds()),
  );

  return new Map(layers.map((layer) => [layer.name, layer]));
};

const flex = (direction: "row" | "column") => ({ display: "flex", flexDirection: direction });

describe("isWebSnapshotMarkup", () => {
  it("recognizes stylesheet-backed HTML snapshots while leaving Draftroom exports and inline HTML untouched", () => {
    expect(
      isWebSnapshotMarkup("<style>.hero { display: flex; }</style><div class='hero'>Hi</div>"),
    ).toBe(true);
    expect(
      isWebSnapshotMarkup(
        "<!doctype html><html><head><style>:root{--a:#fff} .card{background:var(--a)}</style></head><body><div class='card'></div></body></html>",
      ),
    ).toBe(true);

    // Draftroom round-trip exports carry metadata markers and only @font-face / helper styles.
    expect(
      isWebSnapshotMarkup(
        '<style>@font-face { font-family: "Inter"; src: url("data:font/woff2;base64,AAA"); } [data-final-line]::after { content: "\\200b"; }</style><div layer-name="Card" style="display:flex"></div>',
      ),
    ).toBe(false);
    expect(
      isWebSnapshotMarkup('<style>.x{color:red}</style><div data-draftroom-kind="Frame">Hi</div>'),
    ).toBe(false);
    expect(isWebSnapshotMarkup('<div style="color:red">Inline only</div>')).toBe(false);
  });
});

describe("sanitizeSnapshotStylesheet and prepareSnapshotDocument", () => {
  it("blocks @import and external CSS url() references while preserving gradients and valid data URIs", () => {
    const css = [
      '@import url("https://example.invalid/base.css");',
      ".hero { background-image: linear-gradient(180deg, #111827, #1e293b); }",
      '.photo { background-image: url("' + fixturePng + '"); }',
      '.leak { background-image: url("https://example.invalid/tracker.png"); }',
      '.script { background-image: url("javascript:alert(1)"); }',
    ].join("\n");

    const result = sanitizeSnapshotStylesheet(css);
    expect(result.css).not.toContain("@import");
    expect(result.css).not.toContain("example.invalid");
    expect(result.css).not.toContain("javascript:");
    expect(result.css).toContain("linear-gradient(180deg, #111827, #1e293b)");
    expect(result.css).toContain(fixturePng);
    expect(result.omissions).toEqual(["external stylesheets", "external assets", "scripts"]);
  });

  it("strips scripts, event handlers, iframes, media, external links, and external images while injecting strict CSP", () => {
    const hostile = [
      "<!doctype html>",
      "<html><head>",
      "<title>Studio Landing</title>",
      '<link rel="stylesheet" href="https://example.invalid/site.css">',
      "<style>.card { padding: 24px; background: #ffffff; }</style>",
      "<script>window.alert('boom')</script>",
      "</head><body>",
      '<div class="card" onclick="evil()">',
      '<a href="javascript:evil()">Link</a>',
      '<img src="https://example.invalid/banner.jpg" srcset="https://example.invalid/2x.jpg 2x">',
      '<img src="' + fixturePng + '" alt="Thumb">',
      '<iframe src="https://example.invalid/embed"></iframe>',
      "<video src='https://example.invalid/clip.mp4'></video>",
      "</div></body></html>",
    ].join("");

    const prepared = prepareSnapshotDocument(hostile);
    expect(prepared.title).toBe("Studio Landing");
    expect(prepared.srcdoc).toContain("Content-Security-Policy");
    expect(prepared.srcdoc).toContain(
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;",
    );
    expect(prepared.srcdoc).not.toContain("<script");
    expect(prepared.srcdoc).not.toContain("onclick");
    expect(prepared.srcdoc).not.toContain("javascript:");
    expect(prepared.srcdoc).not.toContain("<iframe");
    expect(prepared.srcdoc).not.toContain("<video");
    expect(prepared.srcdoc).not.toContain("example.invalid");
    expect(prepared.srcdoc).toContain(fixturePng);
    expect(prepared.omissions).toEqual(
      expect.arrayContaining([
        "scripts",
        "embedded frames",
        "unsupported media",
        "external stylesheets",
        "external images",
      ]),
    );
  });
});

describe("convertSnapshotDocument", () => {
  it("converts flex, grid, typography, borders, shadows, radii, images, and rotations into schema-valid Draftroom layers", () => {
    const heroHeading: SnapshotNode = {
      kind: "element",
      tagName: "H1",
      name: "hero-title",
      rect: { x: 40, y: 40, width: 640, height: 56 },
      style: makeStyle({
        fontFamily: '"Source Serif 4", serif',
        fontSize: "44px",
        fontWeight: "700",
        fontStyle: "italic",
        lineHeight: "52px",
        letterSpacing: "-0.8px",
        color: "rgb(15, 23, 42)",
        webkitTextFillColor: "rgb(15, 23, 42)",
        textAlign: "left",
        textDecorationLine: "underline",
      }),
      children: [
        {
          kind: "text",
          text: "Design at web speed",
          rect: { x: 40, y: 40, width: 640, height: 56 },
          style: makeStyle(),
        },
      ],
    };

    const avatarDot: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "avatar-dot",
      rect: { x: 40, y: 120, width: 48, height: 48 },
      style: makeStyle({
        backgroundColor: "rgb(99, 70, 237)",
        borderTopLeftRadius: "50%",
        borderTopRightRadius: "50%",
        borderBottomRightRadius: "50%",
        borderBottomLeftRadius: "50%",
      }),
      children: [],
    };

    const previewImage: SnapshotNode = {
      kind: "element",
      tagName: "IMG",
      name: "hero-preview",
      rect: { x: 108, y: 120, width: 200, height: 120 },
      style: makeStyle({
        objectFit: "contain",
        borderTopLeftRadius: "12px",
        borderTopRightRadius: "12px",
        borderBottomRightRadius: "12px",
        borderBottomLeftRadius: "12px",
      }),
      children: [],
      image: { src: fixturePng, width: 1, height: 1 },
    };

    const pinnedRibbon: SnapshotNode = {
      kind: "element",
      tagName: "SPAN",
      name: "ribbon",
      rect: { x: 1120, y: 52, width: 100, height: 28 },
      unrotatedSize: { width: 100, height: 28 },
      style: makeStyle({
        position: "absolute",
        backgroundColor: "rgba(99, 70, 237, 0.9)",
        color: "rgb(255, 255, 255)",
        webkitTextFillColor: "rgb(255, 255, 255)",
        paddingTop: "4px",
        paddingRight: "12px",
        paddingBottom: "4px",
        paddingLeft: "12px",
        borderTopLeftRadius: "999px",
        borderTopRightRadius: "999px",
        borderBottomRightRadius: "999px",
        borderBottomLeftRadius: "999px",
        transform: "matrix(0.866025, 0.5, -0.5, 0.866025, 0, 0)",
      }),
      children: [
        {
          kind: "text",
          text: "New release",
          rect: { x: 1132, y: 56, width: 76, height: 20 },
          style: makeStyle({ color: "rgb(255, 255, 255)" }),
        },
      ],
    };

    const cardA: SnapshotNode = {
      kind: "element",
      tagName: "ARTICLE",
      name: "feature-card",
      rect: { x: 40, y: 280, width: 660, height: 180 },
      style: makeStyle({
        display: "flex",
        flexDirection: "column",
        rowGap: "10px",
        paddingTop: "20px",
        paddingRight: "24px",
        paddingBottom: "20px",
        paddingLeft: "24px",
        backgroundColor: "rgb(255, 255, 255)",
        borderTopWidth: "1px",
        borderTopStyle: "solid",
        borderTopColor: "rgb(226, 232, 240)",
        borderRightWidth: "1px",
        borderRightStyle: "solid",
        borderRightColor: "rgb(226, 232, 240)",
        borderBottomWidth: "2px",
        borderBottomStyle: "dashed",
        borderBottomColor: "rgb(99, 70, 237)",
        borderLeftWidth: "1px",
        borderLeftStyle: "solid",
        borderLeftColor: "rgb(226, 232, 240)",
        borderTopLeftRadius: "16px",
        borderTopRightRadius: "16px",
        borderBottomRightRadius: "8px",
        borderBottomLeftRadius: "8px",
        boxShadow: "rgba(15, 23, 42, 0.12) 0px 12px 24px -4px",
        gridColumnStart: "1",
        gridColumnEnd: "span 1",
        backgroundImage:
          "radial-gradient(329px 177px at 164.5px 0px in oklab, rgb(255, 0, 0) 0%, rgb(0, 0, 255) 100%)",
      }),
      children: [
        {
          kind: "element",
          tagName: "P",
          name: "card-copy",
          rect: { x: 65, y: 301, width: 610, height: 24 },
          style: makeStyle({
            fontSize: "15px",
            color: "rgb(51, 65, 85)",
            webkitTextFillColor: "rgb(51, 65, 85)",
          }),
          children: [
            {
              kind: "text",
              text: "Grid card details",
              rect: { x: 65, y: 301, width: 610, height: 24 },
              style: makeStyle(),
            },
          ],
        },
      ],
    };

    const gridSection: SnapshotNode = {
      kind: "element",
      tagName: "SECTION",
      name: "features-grid",
      rect: { x: 40, y: 280, width: 1360, height: 180 },
      style: makeStyle({
        display: "grid",
        gridTemplateColumns: "660px 660px",
        gridTemplateRows: "180px",
        columnGap: "40px",
        rowGap: "24px",
        backgroundImage: "linear-gradient(135deg, rgb(248, 250, 252) 0%, rgb(238, 242, 255) 100%)",
      }),
      children: [cardA],
    };

    const snapshot: SnapshotDocument = {
      title: "Solstice Landing",
      viewportWidth: 1440,
      contentHeight: 520,
      htmlBackgroundColor: "rgb(248, 250, 252)",
      htmlBackgroundImage: "none",
      omissions: ["external images"],
      body: {
        kind: "element",
        tagName: "BODY",
        name: undefined,
        rect: { x: 0, y: 0, width: 1440, height: 520 },
        style: makeStyle({
          display: "flex",
          flexDirection: "column",
          rowGap: "24px",
          paddingTop: "40px",
          paddingRight: "40px",
          paddingBottom: "40px",
          paddingLeft: "40px",
          backgroundColor: "rgb(248, 250, 252)",
        }),
        children: [heroHeading, avatarDot, previewImage, pinnedRibbon, gridSection],
      },
    };

    const result = Effect.runSync(
      convertSnapshotDocument(
        snapshot,
        { viewportWidth: 1440, origin: { x: 80, y: 0 } },
        freshIds(),
      ),
    );

    expect(result.omissions).toEqual(["external images"]);

    // Validate the full layer hierarchy through core's strict documentSchema commit pipeline.
    const emptyDoc: Sheet = { version: 1, name: "Snapshot Test", layers: [] };
    const committed = Effect.runSync(commit(emptyDoc, { kind: "add", layers: result.layers }));
    expect(committed.layers).toHaveLength(result.layers.length);

    const byName = new Map(committed.layers.map((layer) => [layer.name, layer]));
    const artboard = byName.get("Solstice Landing");
    expect(artboard).toMatchObject({
      parent: null,
      kind: "Frame",
      x: 80,
      y: 0,
      width: 1440,
      height: 520,
      fill: "#f8fafc",
      layout: { direction: "column", gap: 24, padding: 40 },
    });

    expect(byName.get("hero-title")).toMatchObject({
      kind: "Text",
      text: "Design at web speed",
      fontSize: 44,
      bold: true,
      fill: "#0f172a",
      typography: {
        family: "Source Serif 4 Variable",
        weight: 700,
        italic: true,
        lineHeight: "52px",
        letterSpacing: "-0.8px",
        decoration: "underline",
      },
    });

    expect(byName.get("avatar-dot")).toMatchObject({
      kind: "Ellipse",
      fill: "#6346ed",
      width: 48,
      height: 48,
      radius: 0,
    });

    expect(byName.get("hero-preview")).toMatchObject({
      kind: "Rectangle",
      radius: 12,
      fill: { kind: "image", src: fixturePng, width: 1, height: 1, fit: "contain" },
    });

    expect(byName.get("ribbon")).toMatchObject({
      kind: "Frame",
      rotation: 30,
      fill: "#6346ed",
      fillOpacity: 0.9,
      pins: { horizontal: "start", vertical: "start" },
      layout: { direction: "row", padding: 4, paddingSides: { right: 12, bottom: 4, left: 12 } },
    });

    expect(byName.get("features-grid")).toMatchObject({
      kind: "Frame",
      fill: { kind: "linear", angle: 135 },
      layout: {
        direction: "grid",
        gap: 40,
        grid: { columns: "660px 660px", rows: "180px", rowGap: 24 },
      },
    });

    expect(byName.get("feature-card")).toMatchObject({
      kind: "Frame",
      // The card is 660 by 180 px, and its gradient fills the 658 by 177 px inside the border.
      fill: { kind: "radial", radius: { x: 50, y: 100 }, x: 25, y: 0, mix: "oklab" },
      radius: { topLeft: 16, topRight: 16, bottomRight: 8, bottomLeft: 8 },
      layout: {
        direction: "column",
        gap: 10,
        padding: 20,
        paddingSides: { right: 24, bottom: 20, left: 24 },
      },
      border: {
        width: 1,
        color: "#e2e8f0",
        sides: {
          right: { width: 1, color: "#e2e8f0" },
          bottom: { width: 2, color: "#6346ed", style: "dashed" },
          left: { width: 1, color: "#e2e8f0" },
        },
      },
      shadows: [
        {
          x: 0,
          y: 12,
          blur: 24,
          spread: -4,
          color: "#0f172a",
          opacity: 0.12,
          inset: false,
          visible: true,
        },
      ],
      gridCell: { column: "1 / span 1", row: "auto" },
    });
  });

  it("rejects empty markup and invalid viewport widths with typed SnapshotImportError", () => {
    const empty = Effect.runSync(
      Effect.result(importWebSnapshot("   ", { origin: { x: 0, y: 0 } }, freshIds())),
    );

    expect(Result.isFailure(empty)).toBe(true);

    for (const width of [100, 5000, 1440.5]) {
      const invalid = Effect.runSync(
        Effect.result(
          importWebSnapshot(
            "<style>.a{color:red}</style><div class='a'>Hi</div>",
            { viewportWidth: width, origin: { x: 0, y: 0 } },
            freshIds(),
          ),
        ),
      );

      expect(Result.isFailure(invalid)).toBe(true);
    }
  });

  it("imports ordered layer and backdrop filter chains from snapshots and reports unsupported functions", () => {
    const filteredNode: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "Filtered",
      rect: { x: 20, y: 20, width: 200, height: 100 },
      style: makeStyle({
        backgroundColor: "rgb(204, 102, 51)",
        filter: "invert(1) brightness(0.5) hue-rotate(45deg)",
        backdropFilter: "blur(10px) saturate(1.8)",
      }),
      children: [],
    };

    const partialNode: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "Partial",
      rect: { x: 240, y: 20, width: 120, height: 80 },
      style: makeStyle({
        backgroundColor: "rgb(30, 41, 59)",
        filter: "contrast(1.4) drop-shadow(0px 4px 8px rgb(0, 0, 0))",
      }),
      children: [],
    };

    const snapshot: SnapshotDocument = {
      title: "Filters",
      viewportWidth: 640,
      contentHeight: 320,
      htmlBackgroundColor: "rgba(0, 0, 0, 0)",
      htmlBackgroundImage: "none",
      omissions: [],
      body: {
        kind: "element",
        tagName: "BODY",
        name: undefined,
        rect: { x: 0, y: 0, width: 640, height: 320 },
        style: makeStyle({ backgroundColor: "rgb(255, 255, 255)" }),
        children: [filteredNode, partialNode],
      },
    };

    const result = Effect.runSync(
      convertSnapshotDocument(snapshot, { viewportWidth: 640, origin: { x: 0, y: 0 } }, freshIds()),
    );

    const byName = new Map(result.layers.map((layer) => [layer.name, layer]));
    expect(byName.get("Filtered")?.filters).toEqual([
      { kind: "invert", target: "layer", visible: true, value: 100, unit: "%" },
      { kind: "brightness", target: "layer", visible: true, value: 50, unit: "%" },
      { kind: "hue-rotate", target: "layer", visible: true, value: 45, unit: "deg" },
      { kind: "blur", target: "backdrop", visible: true, value: 10, unit: "px" },
      { kind: "saturate", target: "backdrop", visible: true, value: 180, unit: "%" },
    ]);
    expect(byName.get("Partial")?.filters).toEqual([
      { kind: "contrast", target: "layer", visible: true, value: 140, unit: "%" },
    ]);
    expect(result.omissions).toContain("unsupported filters");
  });

  it("imports baseline and last baseline on flex rows and grids while columns fall back to start", () => {
    const child = (name: string, x: number): SnapshotNode => ({
      kind: "element",
      tagName: "DIV",
      name,
      rect: { x, y: 0, width: 60, height: 32 },
      style: makeStyle({ backgroundColor: "rgb(30, 41, 59)" }),
      children: [],
    });

    const rowFirst: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "RowFirst",
      rect: { x: 0, y: 0, width: 240, height: 64 },
      style: makeStyle({ display: "flex", flexDirection: "row", alignItems: "baseline" }),
      children: [child("A", 0), child("B", 70)],
    };

    const rowLast: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "RowLast",
      rect: { x: 0, y: 80, width: 240, height: 64 },
      style: makeStyle({ display: "flex", flexDirection: "row", alignItems: "last baseline" }),
      children: [child("C", 0), child("D", 70)],
    };

    const colBaseline: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "ColBaseline",
      rect: { x: 0, y: 160, width: 240, height: 80 },
      style: makeStyle({ display: "flex", flexDirection: "column", alignItems: "last baseline" }),
      children: [child("E", 0), child("F", 0)],
    };

    const snapshot: SnapshotDocument = {
      title: "Baselines",
      viewportWidth: 320,
      contentHeight: 260,
      htmlBackgroundColor: "rgba(0, 0, 0, 0)",
      htmlBackgroundImage: "none",
      omissions: [],
      body: {
        kind: "element",
        tagName: "BODY",
        name: undefined,
        rect: { x: 0, y: 0, width: 320, height: 260 },
        style: makeStyle({ backgroundColor: "rgb(255, 255, 255)" }),
        children: [rowFirst, rowLast, colBaseline],
      },
    };

    const result = Effect.runSync(
      convertSnapshotDocument(snapshot, { viewportWidth: 320, origin: { x: 0, y: 0 } }, freshIds()),
    );

    const byName = new Map(result.layers.map((layer) => [layer.name, layer]));
    expect(byName.get("RowFirst")?.layout?.align).toBe("baseline");
    expect(byName.get("RowLast")?.layout?.align).toBe("last baseline");
    expect(byName.get("ColBaseline")?.layout?.align).toBe("start");
  });

  it("imports authored CSS percentage widths and heights as relative sizing", () => {
    const pctCard: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "PctCard",
      rect: { x: 20, y: 20, width: 130, height: 67 },
      style: makeStyle({
        backgroundColor: "rgb(50, 100, 200)",
        authoredWidth: "50%",
        authoredHeight: "33.5%",
      }),
      children: [],
    };

    const row: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "Row",
      rect: { x: 0, y: 0, width: 300, height: 200 },
      style: makeStyle({
        display: "flex",
        flexDirection: "row",
        paddingLeft: "20px",
        paddingRight: "20px",
      }),
      children: [pctCard],
    };

    const freeChild: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "FreeChild",
      rect: { x: 0, y: 0, width: 150, height: 80 },
      style: makeStyle({
        backgroundColor: "rgb(200, 80, 50)",
        authoredWidth: "50%",
      }),
      children: [],
    };

    const snapshot: SnapshotDocument = {
      title: "Relative",
      viewportWidth: 300,
      contentHeight: 200,
      htmlBackgroundColor: "rgba(0, 0, 0, 0)",
      htmlBackgroundImage: "none",
      omissions: [],
      body: {
        kind: "element",
        tagName: "BODY",
        name: undefined,
        rect: { x: 0, y: 0, width: 300, height: 200 },
        style: makeStyle({ backgroundColor: "rgb(255, 255, 255)" }),
        children: [row, freeChild],
      },
    };

    const result = Effect.runSync(
      convertSnapshotDocument(snapshot, { viewportWidth: 300, origin: { x: 0, y: 0 } }, freshIds()),
    );

    const byName = new Map(result.layers.map((layer) => [layer.name, layer]));
    expect(byName.get("PctCard")?.widthSizing).toEqual({
      mode: "relative",
      percent: 50,
      min: null,
      max: null,
    });
    expect(byName.get("PctCard")?.heightSizing).toEqual({
      mode: "relative",
      percent: 33.5,
      min: null,
      max: null,
    });
    expect(byName.get("FreeChild")?.widthSizing).toEqual({
      mode: "relative",
      percent: 50,
      min: null,
      max: null,
    });
  });

  it("imports percentage left/right and top/bottom insets as proportional scale pins", () => {
    const stretched: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "ScaleCard",
      rect: { x: 20, y: 32, width: 60, height: 48 },
      style: makeStyle({
        position: "absolute",
        authoredLeft: "10%",
        authoredRight: "60%",
        authoredTop: "20%",
        authoredBottom: "50%",
        backgroundColor: "rgb(59, 130, 246)",
      }),
      children: [],
    };

    const snapshot: SnapshotDocument = {
      title: "ScalePins",
      viewportWidth: 200,
      contentHeight: 160,
      htmlBackgroundColor: "rgba(0, 0, 0, 0)",
      htmlBackgroundImage: "none",
      omissions: [],
      body: {
        kind: "element",
        tagName: "BODY",
        name: undefined,
        rect: { x: 0, y: 0, width: 200, height: 160 },
        style: makeStyle({ backgroundColor: "rgb(255, 255, 255)" }),
        children: [stretched],
      },
    };

    const result = Effect.runSync(
      convertSnapshotDocument(snapshot, { viewportWidth: 200, origin: { x: 0, y: 0 } }, freshIds()),
    );

    const byName = new Map(result.layers.map((layer) => [layer.name, layer]));
    expect(byName.get("ScaleCard")?.pins).toEqual({
      horizontal: "scale",
      vertical: "scale",
      shares: { horizontal: { start: 10, end: 60 }, vertical: { start: 20, end: 50 } },
    });
  });

  describe("percentages that the browser did not draw", () => {
    it("keeps the measured size when siblings shrink the layer", () => {
      const beside = convert(
        box("Row", { x: 0, y: 0, width: 300, height: 50 }, flex("row"), [
          box("Icon", { x: 0, y: 0, width: 100, height: 50 }, {}),
          box("Rest", { x: 100, y: 0, width: 200, height: 50 }, { authoredWidth: "100%" }),
        ]),
      ).get("Rest");

      expect([beside?.width, beside?.widthSizing?.mode]).toEqual([200, "fixed"]);

      const halves = convert(
        box("Row", { x: 0, y: 0, width: 300, height: 50 }, { ...flex("row"), columnGap: "20px" }, [
          box("A", { x: 0, y: 0, width: 140, height: 50 }, { authoredWidth: "50%" }),
          box("B", { x: 160, y: 0, width: 140, height: 50 }, { authoredWidth: "50%" }),
        ]),
      );

      for (const name of ["A", "B"])
        expect([halves.get(name)?.width, halves.get(name)?.widthSizing?.mode]).toEqual([
          140,
          "fixed",
        ]);
    });

    it("keeps the measured size when padding widens the layer or its parent has no height", () => {
      const padded = convert(
        box("Row", { x: 0, y: 0, width: 400, height: 100 }, flex("row"), [
          box("Pad", { x: 0, y: 0, width: 240, height: 40 }, { authoredWidth: "50%" }),
        ]),
      ).get("Pad");

      expect([padded?.width, padded?.widthSizing?.mode]).toEqual([240, "fixed"]);

      const below = convert(
        box("Column", { x: 0, y: 0, width: 300, height: 118 }, flex("column"), [
          box("Top", { x: 0, y: 0, width: 300, height: 100 }, {}),
          box("Text", { x: 0, y: 100, width: 300, height: 18 }, { authoredHeight: "100%" }),
        ]),
      ).get("Text");

      expect([below?.height, below?.heightSizing?.mode]).toEqual([18, "fixed"]);
    });

    it("keeps pixels when a width overrides percentage insets", () => {
      const card = convert(
        box(
          "Card",
          { x: 40, y: 20, width: 60, height: 40 },
          {
            position: "absolute",
            authoredLeft: "10%",
            authoredRight: "60%",
            authoredWidth: "60px",
          },
        ),
      ).get("Card");

      expect([card?.x, card?.width]).toEqual([40, 60]);
      expect(card?.pins?.horizontal).not.toBe("scale");
    });

    it("does not give a text the percentage of the element around it", () => {
      const text: SnapshotNode = {
        kind: "text",
        text: "Hello",
        rect: { x: 0, y: 0, width: 40, height: 18 },
        style: makeStyle({ ...flex("row"), authoredWidth: "50%" }),
      };

      const layers = convert(
        box(
          "Half",
          { x: 0, y: 0, width: 200, height: 40 },
          { ...flex("row"), authoredWidth: "50%" },
          [text],
        ),
      );

      expect(layers.get("Half")?.widthSizing?.mode).toBe("relative");
      expect(layers.get("Hello")?.widthSizing?.mode).toBe("hug");
    });
  });

  it("leaves out sized backgrounds with a notice and repeats a short blend mode list", () => {
    const image = "linear-gradient(#ff0000, #ff0000), linear-gradient(#0000ff, #0000ff)";
    const notice = "unsupported backgrounds";

    const tiled = convertCard({
      backgroundImage: image,
      backgroundSize: "20px 20px, 50px 50px",
      backgroundRepeat: "no-repeat",
      backgroundColor: "rgb(0, 255, 0)",
    });

    expect(tiled.layer.fill).toBe("#00ff00");
    expect(tiled.layer.fillStack).toBeUndefined();
    expect(tiled.omissions).toContain(notice);

    const three = convertCard({
      backgroundImage: image + ", linear-gradient(#00ff00, #00ff00)",
      backgroundBlendMode: "multiply, screen",
    });

    expect(orderedFills(three.layer).map((row) => row.fillBlendMode)).toEqual([
      "multiply",
      "screen",
      "multiply",
    ]);
    expect(three.omissions).not.toContain(notice);
  });

  it("says when the padding cuts a background off", () => {
    const list = "linear-gradient(#ff0000, #ff0000), linear-gradient(#0000ff, #0000ff)";
    const clip = { backgroundImage: list, backgroundClip: "content-box, border-box" };
    const cut = convertCard({ ...clip, paddingLeft: "12px" });
    expect(cut.layer.fill).toBe("#0000ff");
    expect(cut.omissions).toContain("unsupported backgrounds");

    const color = { backgroundColor: "rgb(0, 255, 0)", backgroundClip: "content-box" };
    expect(convertCard({ ...color, paddingTop: "4px" }).omissions).toContain(
      "unsupported backgrounds",
    );

    const whole = convertCard(clip);
    expect(orderedFills(whole.layer)).toHaveLength(2);
    expect(whole.omissions).not.toContain("unsupported backgrounds");
  });

  it("keeps the shade over a photo and the backgrounds of the page itself", () => {
    const shade = "linear-gradient(rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0.5))";

    const { layer, root, omissions } = convertCard(
      {
        backgroundImage: shade + ', url("data:image/png;base64,iVBORw0KGgo=")',
        backgroundSize: "cover",
      },
      { backgroundImage: shade + ", linear-gradient(#ff0000, #ff0000)" },
    );

    expect(orderedFills(layer)).toMatchObject([
      { fill: "#000000", fillOpacity: 0.5 },
      { fill: { kind: "image", fit: "cover" } },
    ]);
    expect(root).toMatchObject({ fill: "#000000", fillOpacity: 0.5 });
    expect(root.fillStack?.below).toMatchObject([{ fill: "#ff0000" }]);
    expect(omissions).not.toContain("unsupported backgrounds");
  });

  it("imports multi-layer backgroundImage with backgroundBlendMode into stacked fills", () => {
    const card: SnapshotNode = {
      kind: "element",
      tagName: "DIV",
      name: "Blended",
      rect: { x: 10, y: 10, width: 160, height: 90 },
      style: makeStyle({
        backgroundImage: "linear-gradient(#ff8080, #ff8080), linear-gradient(#80c0ff, #80c0ff)",
        backgroundBlendMode: "multiply, normal",
      }),
      children: [],
    };

    const snapshot: SnapshotDocument = {
      title: "Blends",
      viewportWidth: 320,
      contentHeight: 200,
      htmlBackgroundColor: "rgba(0, 0, 0, 0)",
      htmlBackgroundImage: "none",
      omissions: [],
      body: {
        kind: "element",
        tagName: "BODY",
        name: undefined,
        rect: { x: 0, y: 0, width: 320, height: 200 },
        style: makeStyle({ backgroundColor: "rgb(255, 255, 255)" }),
        children: [card],
      },
    };

    const result = Effect.runSync(
      convertSnapshotDocument(snapshot, { viewportWidth: 320, origin: { x: 0, y: 0 } }, freshIds()),
    );

    const blended = result.layers.find((layer) => layer.name === "Blended");
    expect(blended?.fill).toBe("#ff8080");
    expect(blended?.fillBlendMode).toBe("multiply");
    expect(blended?.fillStack).toEqual({
      above: [],
      below: [{ fill: "#80c0ff", fillEnabled: true, fillOpacity: 1 }],
    });
  });

  it("imports clipboard snapshots in element mode with rich text runs, OpenType features, word breaks, web fonts, forms, tables, and z-index stacking", () => {
    const richHeading: WebSnapshotDocument["body"]["children"][number] = {
      kind: "element",
      tagName: "P",
      name: "rich-copy",
      rect: { x: 24, y: 24, width: 320, height: 48 },
      style: makeStyle({
        fontFamily: '"Playfair Display", Georgia, serif',
        fontSize: "20px",
        fontWeight: "400",
        color: "rgb(15, 23, 42)",
        webkitTextFillColor: "rgb(15, 23, 42)",
        textWrap: "balance",
        wordBreak: "keep-all",
        fontOpticalSizing: "none",
        fontVariationSettings: '"opsz" 24',
        fontFeatureSettings: '"ss01" 1',
        fontVariantNumeric: "tabular-nums",
      }),
      children: [
        {
          kind: "text",
          text: "Hello ",
          rect: { x: 24, y: 24, width: 50, height: 24 },
          style: makeStyle(),
        },
        {
          kind: "element",
          tagName: "STRONG",
          rect: { x: 74, y: 24, width: 60, height: 24 },
          style: makeStyle({
            fontWeight: "700",
            color: "rgb(99, 70, 237)",
            webkitTextFillColor: "rgb(99, 70, 237)",
          }),
          children: [
            {
              kind: "text",
              text: "bold",
              rect: { x: 74, y: 24, width: 60, height: 24 },
              style: makeStyle({ fontWeight: "700" }),
            },
          ],
        },
        {
          kind: "text",
          text: " and ",
          rect: { x: 134, y: 24, width: 36, height: 24 },
          style: makeStyle(),
        },
        {
          kind: "element",
          tagName: "A",
          rect: { x: 170, y: 24, width: 48, height: 24 },
          style: makeStyle({
            textDecorationLine: "underline",
            color: "rgb(37, 99, 235)",
            webkitTextFillColor: "rgb(37, 99, 235)",
          }),
          href: SafeUrl.make("https://example.test/docs"),
          children: [
            {
              kind: "text",
              text: "docs",
              rect: { x: 170, y: 24, width: 48, height: 24 },
              style: makeStyle(),
            },
          ],
        },
      ],
    };

    const formArea: WebSnapshotDocument["body"]["children"][number] = {
      kind: "element",
      tagName: "TEXTAREA",
      name: "notes-field",
      rect: { x: 24, y: 88, width: 280, height: 84 },
      style: makeStyle({
        backgroundColor: "rgb(255, 255, 255)",
        borderTopWidth: "1px",
        borderTopStyle: "solid",
        borderTopColor: "rgb(203, 213, 225)",
        borderRightWidth: "1px",
        borderRightStyle: "solid",
        borderRightColor: "rgb(203, 213, 225)",
        borderBottomWidth: "1px",
        borderBottomStyle: "solid",
        borderBottomColor: "rgb(203, 213, 225)",
        borderLeftWidth: "1px",
        borderLeftStyle: "solid",
        borderLeftColor: "rgb(203, 213, 225)",
        paddingTop: "8px",
        paddingRight: "12px",
        paddingBottom: "8px",
        paddingLeft: "12px",
      }),
      children: [],
      inputText: "Add a note...",
    };

    const frontBadge: WebSnapshotDocument["body"]["children"][number] = {
      kind: "element",
      tagName: "DIV",
      name: "front-badge",
      rect: { x: 240, y: 12, width: 80, height: 28 },
      style: makeStyle({
        position: "absolute",
        zIndex: "10",
        backgroundColor: "rgb(99, 70, 237)",
      }),
      children: [],
    };

    const backPanel: WebSnapshotDocument["body"]["children"][number] = {
      kind: "element",
      tagName: "DIV",
      name: "back-panel",
      rect: { x: 220, y: 12, width: 100, height: 48 },
      style: makeStyle({
        position: "absolute",
        zIndex: "1",
        backgroundColor: "rgb(241, 245, 249)",
      }),
      children: [],
    };

    const extImg: WebSnapshotDocument["body"]["children"][number] = {
      kind: "element",
      tagName: "IMG",
      name: "remote-photo",
      rect: { x: 24, y: 184, width: 120, height: 64 },
      style: makeStyle({
        borderTopLeftRadius: "8px",
        borderTopRightRadius: "8px",
        borderBottomRightRadius: "8px",
        borderBottomLeftRadius: "8px",
      }),
      children: [],
      externalImage: {
        url: SafeUrl.make("https://cdn.example/photo.jpg"),
        alt: "Remote photo",
        reason: "cross-origin",
      },
    };

    const payload: WebSnapshotDocument = {
      version: webSnapshotClipboardVersion,
      mode: "element",
      title: "Feature card",
      viewportWidth: 368,
      contentHeight: 272,
      htmlBackgroundColor: "rgba(0, 0, 0, 0)",
      htmlBackgroundImage: "none",
      omissions: [],
      body: {
        kind: "element",
        tagName: "ARTICLE",
        name: "feature-card",
        rect: { x: 0, y: 0, width: 368, height: 272 },
        style: makeStyle({
          backgroundColor: "rgb(255, 255, 255)",
          borderTopLeftRadius: "16px",
          borderTopRightRadius: "16px",
          borderBottomRightRadius: "16px",
          borderBottomLeftRadius: "16px",
          outlineWidth: "2px",
          outlineStyle: "dashed",
          outlineColor: "rgb(99, 70, 237)",
          outlineOffset: "4px",
        }),
        children: [frontBadge, backPanel, richHeading, formArea, extImg],
      },
    };

    const encoded = Effect.runSync(encodeWebSnapshot(payload));
    const imported = Effect.runSync(importClipboardSnapshot(encoded, freshIds()));
    const emptyDoc: Sheet = { version: 1, name: "Clipboard Snapshot", layers: [] };
    const committed = Effect.runSync(commit(emptyDoc, { kind: "add", layers: imported.layers }));

    expect(committed.layers[0]).toMatchObject({
      parent: null,
      name: "feature-card",
      radius: 16,
      outline: { width: 2, style: "dashed", color: "#6346ed", offset: 4, enabled: true },
    });

    const rich = committed.layers.find((layer) => layer.name === "rich-copy");
    expect(rich).toMatchObject({
      kind: "Text",
      text: "Hello bold and docs",
      textWrap: "balance",
      keepWords: true,
      typography: {
        family: "google:Playfair Display",
        opticalSizing: "none",
        axes: { opsz: 24 },
        features: { ss01: 1, tnum: 1 },
      },
    });
    expect(rich?.runs).toEqual([
      { start: 6, end: 10, bold: true, color: "#6346ed" },
      {
        start: 15,
        end: 19,
        color: "#2563eb",
        decoration: "underline",
        href: "https://example.test/docs",
      },
    ]);

    const textarea = committed.layers.find((layer) => layer.name === "notes-field");
    expect(textarea?.kind).toBe("Frame");

    const textareaCopy = committed.layers.find(
      (layer) => layer.parent === textarea?.id && layer.kind === "Text",
    );

    expect(textareaCopy?.text).toBe("Add a note...");

    const backIdx = committed.layers.findIndex((layer) => layer.name === "back-panel");
    const frontIdx = committed.layers.findIndex((layer) => layer.name === "front-badge");
    expect(backIdx).toBeGreaterThan(-1);
    expect(frontIdx).toBeGreaterThan(backIdx);

    // Flex auto-layout preserves DOM flow order even when a child uses `position: relative`.
    const flexOrderDoc: WebSnapshotDocument = {
      version: webSnapshotClipboardVersion,
      mode: "element",
      title: "FlexOrder",
      viewportWidth: 300,
      contentHeight: 40,
      htmlBackgroundColor: "rgba(0, 0, 0, 0)",
      htmlBackgroundImage: "none",
      omissions: [],
      body: {
        kind: "element",
        tagName: "DIV",
        name: "flex-row",
        rect: { x: 0, y: 0, width: 300, height: 40 },
        style: makeStyle({
          display: "flex",
          flexDirection: "row",
          justifyContent: "space-between",
        }),
        children: [
          {
            kind: "element",
            tagName: "SPAN",
            name: "first-relative",
            rect: { x: 0, y: 0, width: 80, height: 24 },
            style: makeStyle({ position: "relative", backgroundColor: "rgb(238, 242, 255)" }),
            children: [],
          },
          {
            kind: "element",
            tagName: "DIV",
            name: "second-static",
            rect: { x: 260, y: 0, width: 24, height: 24 },
            style: makeStyle({ position: "static", backgroundColor: "rgb(99, 70, 237)" }),
            children: [],
          },
        ],
      },
    };

    const flexImported = Effect.runSync(
      importClipboardSnapshot(Effect.runSync(encodeWebSnapshot(flexOrderDoc)), freshIds()),
    );

    const firstFlexIdx = flexImported.layers.findIndex((layer) => layer.name === "first-relative");
    const secondFlexIdx = flexImported.layers.findIndex((layer) => layer.name === "second-static");
    expect(firstFlexIdx).toBeGreaterThan(0);
    expect(secondFlexIdx).toBeGreaterThan(firstFlexIdx);

    const placeholder = committed.layers.find((layer) => layer.name === "remote-photo");
    expect(placeholder).toMatchObject({ kind: "Rectangle", fill: "#e2e8f0", radius: 8 });
    expect(imported.omissions).toContain("cross-origin images");
  });

  it("sanitizes hostile clipboard snapshots and rejects malformed payloads safely", () => {
    const omissions = new Set<string>();

    const cleanedSvg = sanitizeSnapshotSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="evil()" width="24" height="24"><script>alert(1)</script><foreignObject><div>x</div></foreignObject><a href="javascript:evil()"><circle cx="12" cy="12" r="10" onclick="evil()" fill="#6346ed"/></a></svg>',
      omissions,
    );

    expect(cleanedSvg).not.toContain("<script");
    expect(cleanedSvg).not.toContain("foreignObject");
    expect(cleanedSvg).not.toContain("onload");
    expect(cleanedSvg).not.toContain("onclick");
    expect(cleanedSvg).not.toContain("javascript:");
    expect(cleanedSvg).toContain("circle");
    expect(Array.from(omissions)).toEqual(
      expect.arrayContaining(["scripts", "unsupported SVG elements"]),
    );

    const hostileDoc: WebSnapshotDocument = {
      version: webSnapshotClipboardVersion,
      mode: "element",
      title: "Hostile",
      viewportWidth: 200,
      contentHeight: 120,
      htmlBackgroundColor: "rgba(0, 0, 0, 0)",
      htmlBackgroundImage: 'url("javascript:alert(1)")',
      omissions: [],
      body: {
        kind: "element",
        tagName: "DIV",
        name: "hostile-box",
        rect: { x: 0, y: 0, width: 200, height: 120 },
        style: makeStyle({
          backgroundColor: "rgb(255, 255, 255)",
          backgroundImage: 'url("https://tracker.invalid/px.png")',
        }),
        children: [],
      },
    };

    const encoded = Effect.runSync(encodeWebSnapshot(hostileDoc));
    const imported = Effect.runSync(importClipboardSnapshot(encoded, freshIds()));
    expect(imported.omissions).toEqual(expect.arrayContaining(["scripts", "external assets"]));
    expect(imported.layers[0].fill).toBe("#ffffff");

    const invalid = Effect.runSync(
      Effect.result(importClipboardSnapshot(webSnapshotClipboardMarker + "99\n{}", freshIds())),
    );

    expect(Result.isFailure(invalid)).toBe(true);
  });
});
