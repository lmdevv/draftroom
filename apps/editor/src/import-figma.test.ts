import { LayerId, readDesign, writeDesign } from "@draftroom/core";
import { Effect, Result } from "effect";
import { expect, it } from "vitest";
import { figmaJson, figmaMarkup, figmaPayload, importFigma } from "./import-figma.ts";

function ids() {
  let next = 0;

  return () => LayerId.make(String(++next));
}

const ink = { type: "SOLID", color: { r: 0.2, g: 0.4, b: 0.6, a: 0.8 }, opacity: 0.5 };

const block = {
  type: "RECTANGLE",
  name: "Inset",
  absoluteBoundingBox: { x: 130, y: 260, width: 40, height: 60 },
  rectangleCornerRadii: [1, 2, 3, 4],
  fills: [ink],
  strokes: [{ ...ink, visible: false }],
  strokeWeight: 3,
  strokeAlign: "OUTSIDE",
  constraints: { horizontal: "RIGHT", vertical: "TOP_BOTTOM" },
  locked: true,
  visible: false,
  opacity: 0.6,
};

const group = {
  type: "GROUP",
  name: "Pair",
  absoluteBoundingBox: { x: 120, y: 250, width: 100, height: 80 },
  children: [block, { type: "ELLIPSE", width: 30, height: 30, x: 55, y: 5, rotation: 20 }],
};

it("keeps page, sibling and local coordinate order across a native file round trip", () => {
  const source = JSON.stringify({
    name: "Kitchen",
    document: {
      type: "DOCUMENT",
      children: [
        { type: "CANVAS", name: "Blank", children: [] },
        {
          type: "CANVAS",
          name: "Cards",
          children: [
            group,
            {
              type: "COMPONENT",
              width: 100,
              height: 50,
              children: [{ type: "INSTANCE", width: 32, height: 32 }],
            },
          ],
        },
      ],
    },
  });

  expect(figmaJson(source)).toBe(true);
  const { design, omissions } = Effect.runSync(importFigma(source, ids()));
  expect(design.pages.map((page) => page.name)).toEqual(["Blank", "Cards"]);
  expect(design.activePageId).toBe(design.pages[1]?.id);
  expect(omissions).toEqual(["component links"]);
  const layers = design.pages[1]?.layers;
  expect(layers?.map((layer) => [layer.kind, layer.parent])).toEqual([
    ["Frame", null],
    ["Rectangle", "1"],
    ["Ellipse", "1"],
    ["Frame", null],
    ["Frame", "4"],
  ]);
  expect(layers?.[0]).toMatchObject({ group: true, x: 120, y: 250 });
  expect(layers?.[1]).toMatchObject({
    x: 10,
    y: 10,
    locked: true,
    hidden: true,
    opacity: 0.6,
    fill: "#336699",
    fillOpacity: 0.4,
    pins: { horizontal: "end", vertical: "stretch" },
    radius: { topLeft: 1, topRight: 2, bottomRight: 3, bottomLeft: 4 },
    border: { enabled: false, color: "#336699", width: 3, opacity: 0.4, placement: "outside" },
  });
  expect(layers?.[2]).toMatchObject({ x: 55, y: 5, rotation: 20 });
  const native = Effect.runSync(writeDesign(design));
  expect(figmaJson(native)).toBe(false);
  expect(Effect.runSync(readDesign(native))).toEqual(design);
});

it("keeps absolute children out of flow and translates typography, gradients and vector contours", () => {
  const frame = {
    type: "FRAME",
    name: "Trail",
    width: 200,
    height: 90,
    layoutMode: "VERTICAL",
    itemSpacing: 8,
    primaryAxisAlignItems: "SPACE_BETWEEN",
    counterAxisAlignItems: "MAX",
    padding: 10,
    cornerRadius: 6,
    clipsContent: true,
    children: [
      {
        type: "TEXT",
        characters: "Crème",
        width: 150,
        height: 20,
        layoutSizingHorizontal: "FILL",
        layoutSizingVertical: "HUG",
        constraints: { horizontal: "LEFT", vertical: "TOP" },
        style: {
          fontFamily: "Source Serif 4",
          fontWeight: 675,
          italic: true,
          fontSize: 21,
          lineHeightPx: 26,
          letterSpacing: -0.1,
          textAlignHorizontal: "RIGHT",
        },
        strokes: [ink],
      },
      {
        type: "VECTOR",
        name: "Pennant",
        size: { x: 24, y: 18 },
        relativeTransform: [
          [0, -1, 30],
          [1, 0, 8],
        ],
        layoutPositioning: "ABSOLUTE",
        constraints: { horizontal: "CENTER", vertical: "BOTTOM" },
        fillGeometry: [{ path: "M0 0H24L12 18ZM8 4Q12 8 16 4L12 10Z", windingRule: "EVENODD" }],
        fills: [
          ink,
          {
            type: "GRADIENT_LINEAR",
            gradientHandlePositions: [
              { x: 0.25, y: 0 },
              { x: 0.75, y: 0 },
            ],
            gradientStops: [
              { position: 0, color: ink.color },
              { position: 1, color: { r: 1, g: 1, b: 1 } },
            ],
          },
        ],
      },
    ],
  };

  const source = JSON.stringify({ nodes: { "42:2": { document: frame } } });
  expect(figmaJson(source)).toBe(true);
  const { design, omissions } = Effect.runSync(importFigma(source, ids()));
  expect(omissions).toEqual([]);
  const [board, text, path] = design.pages[0].layers;
  expect(board).toMatchObject({
    radius: 6,
    overflow: "hidden",
    layout: { direction: "column", gap: 8, padding: 10, align: "end", justify: "space-between" },
  });
  expect(text).toMatchObject({
    pins: null,
    text: "Crème",
    widthSizing: { mode: "fill" },
    heightSizing: { mode: "hug" },
    fontSize: 21,
    typography: {
      family: "Source Serif 4 Variable",
      weight: 675,
      italic: true,
      lineHeight: "26px",
      letterSpacing: "-0.1px",
      align: "right",
    },
    textStroke: { color: "#336699", opacity: 0.4 },
  });
  expect(path).toMatchObject({
    kind: "Path",
    rotation: 90,
    x: 9,
    y: 11,
    pins: { horizontal: "center", vertical: "end" },
    fill: {
      kind: "linear",
      angle: 90,
      stops: [
        { position: 25, color: "#336699", opacity: 0.8 },
        { position: 75, color: "#ffffff", opacity: 1 },
      ],
    },
    fillStack: { below: [{ fill: "#336699" }] },
    path: { closed: true, fillRule: "evenodd" },
  });
  expect(path?.path?.subpaths?.[0]?.nodes[0]?.outgoing).toBeDefined();
});

it("promotes valid children of unknown containers and reports missing geometry and paint", () => {
  const source = JSON.stringify({
    nodes: [
      { type: "SECTION", children: [{ ...block, fills: [{ type: "IMAGE" }, ink] }] },
      { type: "VECTOR" },
    ],
  });

  expect(figmaJson(source)).toBe(true);
  const { design, omissions } = Effect.runSync(importFigma(source, ids()));
  expect(design.pages[0].layers).toHaveLength(1);
  expect(design.pages[0].layers[0]).toMatchObject({ parent: null, fill: "#336699" });
  expect(omissions).toEqual(["unsupported nodes", "unsupported fills", "vectors without geometry"]);
});

it("reads literal and encoded clipboard markers and prefers design bytes over metadata", () => {
  const data = JSON.stringify({ ...block, name: "雪" });

  const html =
    '<span data-metadata="<!--(figmeta)e30=(/figmeta)-->"></span><!--(figma)' +
    Buffer.from(data).toString("base64") +
    "(/figma)-->";

  expect(figmaMarkup(html)).toBe(true);
  expect(Effect.runSync(figmaPayload(html))).toBe(data);
  expect(Effect.runSync(figmaPayload("<!--(figmeta)" + data + "(/figmeta)-->"))).toBe(data);
  expect(Effect.runSync(figmaPayload("<!--(figma)<svg/>(/figma)-->"))).toBe("<svg/>");
  expect(figmaMarkup("<div>Figma</div>")).toBe(false);

  for (const broken of ["<!--(figma)", "<!--(figmeta)!(/figmeta)-->", "<!--(figma)(/figma)-->"]) {
    expect(Result.isFailure(Effect.runSync(Effect.result(figmaPayload(broken))))).toBe(true);
  }
});

it("rejects malformed descendants, impossible bounds and empty imports atomically", () => {
  for (const child of [
    { type: "FRAME" },
    { ...block, opacity: 2 },
    { ...block, absoluteBoundingBox: { x: 1, y: 1, width: -10, height: 10 } },
    { ...block, fills: [{ type: "SOLID" }] },
    { ...block, type: "VECTOR", fillGeometry: [{ path: "M0 ?" }] },
    { ...block, type: "TEXT" },
    { type: "FRAME", children: "bad" },
  ]) {
    const source = JSON.stringify({ document: { ...group, children: [block, child] } });
    const result = Effect.runSync(Effect.result(importFigma(source, ids())));
    expect(result).toMatchObject({ failure: { reason: "Invalid Figma data. No layers changed." } });
  }

  for (const source of ["{", "{}", "[]", '{"nodes":[{"type":"SLICE"}]}']) {
    expect(Result.isFailure(Effect.runSync(Effect.result(importFigma(source, ids()))))).toBe(true);
  }
});

it("imports Figma layer and background blur effects in order while omitting unsupported effects", () => {
  const source = JSON.stringify({
    nodes: [
      {
        ...block,
        name: "Glass",
        effects: [
          { type: "LAYER_BLUR", radius: 8, visible: true },
          { type: "BACKGROUND_BLUR", radius: 24, visible: false },
          { type: "LAYER_BLUR", radius: 6, blurType: "PROGRESSIVE" },
          { type: "DROP_SHADOW" },
        ],
      },
    ],
  });

  const { design, omissions } = Effect.runSync(importFigma(source, ids()));
  expect(omissions).toEqual(["effects"]);
  expect(design.pages[0].layers[0]?.filters).toEqual([
    { kind: "blur", target: "layer", visible: true, value: 4, unit: "px" },
    { kind: "blur", target: "backdrop", visible: false, value: 12, unit: "px" },
  ]);
});

it("imports vertical alignment, and shadows that follow glyphs instead of the text box", () => {
  const effects = [
    {
      type: "DROP_SHADOW",
      visible: true,
      color: { r: 0, g: 0, b: 0, a: 0.5 },
      offset: { x: 2, y: 4 },
      radius: 6,
    },
  ];

  const label = {
    type: "TEXT",
    name: "Label",
    characters: "Tide",
    absoluteBoundingBox: { x: 0, y: 0, width: 100, height: 80 },
    fills: [ink],
    style: { fontSize: 16, textAlignVertical: "CENTER" },
    effects,
  };

  const source = JSON.stringify({
    nodes: [
      label,
      { ...label, name: "Low", style: { fontSize: 16, textAlignVertical: "BOTTOM" } },
      { ...block, effects },
    ],
  });

  const { design, omissions } = Effect.runSync(importFigma(source, ids()));
  const [middle, low, box] = design.pages[0].layers;
  expect(omissions).toEqual([]);
  // The CSS drop shadow's blur is a deviation, which is half of Figma's radius.
  expect(middle).toMatchObject({
    verticalAlign: "middle",
    shadowType: "drop",
    shadows: [{ x: 2, y: 4, blur: 3, opacity: 0.5 }],
  });
  expect(low).toMatchObject({ verticalAlign: "bottom" });
  expect(box).toMatchObject({ shadows: [{ x: 2, y: 4, blur: 6 }] });
  expect(box).not.toHaveProperty("shadowType");
});

it("imports Figma BASELINE alignment on horizontal auto-layout frames and falls back in columns", () => {
  const source = JSON.stringify({
    nodes: [
      {
        type: "FRAME",
        name: "PriceRow",
        width: 240,
        height: 64,
        layoutMode: "HORIZONTAL",
        counterAxisAlignItems: "BASELINE",
        primaryAxisAlignItems: "MIN",
        itemSpacing: 8,
        padding: 12,
      },
      {
        type: "FRAME",
        name: "PriceCol",
        width: 240,
        height: 120,
        layoutMode: "VERTICAL",
        counterAxisAlignItems: "BASELINE",
        primaryAxisAlignItems: "MIN",
        itemSpacing: 8,
        padding: 12,
      },
    ],
  });

  const { design, omissions } = Effect.runSync(importFigma(source, ids()));
  const [row, col] = design.pages[0].layers;
  expect(row?.layout).toMatchObject({ direction: "row", align: "baseline" });
  expect(col?.layout).toMatchObject({ direction: "column", align: "start" });
  expect(omissions).toEqual(["alignment"]);

  const rowOnly = Effect.runSync(
    importFigma(
      JSON.stringify({
        type: "FRAME",
        name: "CleanRow",
        width: 240,
        height: 64,
        layoutMode: "HORIZONTAL",
        counterAxisAlignItems: "BASELINE",
        itemSpacing: 8,
      }),
      ids(),
    ),
  );

  expect(rowOnly.omissions).toEqual([]);
  expect(rowOnly.design.pages[0].layers[0]?.layout).toMatchObject({
    direction: "row",
    align: "baseline",
  });
});

it("imports Figma SCALE constraints as proportional scale pins without omissions", () => {
  const source = JSON.stringify({
    nodes: [
      {
        type: "FRAME",
        name: "Board",
        width: 200,
        height: 160,
        children: [
          {
            type: "RECTANGLE",
            name: "Proportional",
            x: 20,
            y: 32,
            width: 60,
            height: 48,
            fills: [ink],
            constraints: { horizontal: "SCALE", vertical: "SCALE" },
          },
        ],
      },
    ],
  });

  const { design, omissions } = Effect.runSync(importFigma(source, ids()));
  expect(omissions).toEqual([]);
  expect(design.pages[0].layers[1]).toMatchObject({
    name: "Proportional",
    x: 20,
    y: 32,
    width: 60,
    height: 48,
    pins: { horizontal: "scale", vertical: "scale" },
  });
});

it("imports per-fill blend modes from Figma JSON in front-to-back order", () => {
  const source = JSON.stringify({
    nodes: [
      {
        type: "RECTANGLE",
        name: "BlendedCard",
        width: 160,
        height: 100,
        fills: [
          { type: "SOLID", color: { r: 0.5, g: 0.75, b: 1 }, blendMode: "NORMAL" },
          { type: "SOLID", color: { r: 0.2, g: 0.6, b: 0.4 }, blendMode: "LINEAR_DODGE" },
          { type: "SOLID", color: { r: 1, g: 0.5, b: 0.5 }, blendMode: "MULTIPLY" },
        ],
      },
    ],
  });

  const { design, omissions } = Effect.runSync(importFigma(source, ids()));
  // A single fill cannot use Linear Dodge, so it gets Screen and a notice.
  expect(omissions).toEqual(["blend modes"]);
  const card = design.pages[0].layers[0];
  expect(card?.fill).toBe("#ff8080");
  expect(card?.fillBlendMode).toBe("multiply");
  expect(card?.fillStack?.below).toEqual([
    { fill: "#339966", fillEnabled: true, fillOpacity: 1, fillBlendMode: "screen" },
    { fill: "#80bfff", fillEnabled: true, fillOpacity: 1 },
  ]);
});

it("keeps negative itemSpacing from Figma stacks as negative leading margins on subsequent flow children", () => {
  const source = JSON.stringify({
    nodes: [
      {
        type: "FRAME",
        name: "Avatars",
        width: 140,
        height: 44,
        layoutMode: "HORIZONTAL",
        itemSpacing: -12,
        children: [
          { type: "ELLIPSE", name: "First", width: 40, height: 40, fills: [ink] },
          { type: "ELLIPSE", name: "Hidden", width: 40, height: 40, visible: false, fills: [ink] },
          {
            type: "RECTANGLE",
            name: "Pinned",
            width: 12,
            height: 12,
            layoutPositioning: "ABSOLUTE",
            x: 4,
            y: 4,
            fills: [ink],
          },
          { type: "ELLIPSE", name: "Second", width: 40, height: 40, fills: [ink] },
          { type: "ELLIPSE", name: "Third", width: 40, height: 40, fills: [ink] },
        ],
      },
      {
        type: "FRAME",
        name: "Cards",
        width: 120,
        height: 140,
        layoutMode: "VERTICAL",
        itemSpacing: -8,
        children: [
          { type: "RECTANGLE", name: "Top", width: 100, height: 40, fills: [ink] },
          { type: "RECTANGLE", name: "Bottom", width: 100, height: 40, fills: [ink] },
        ],
      },
    ],
  });

  const { design, omissions } = Effect.runSync(importFigma(source, ids()));
  expect(omissions).toEqual([]);
  const byName = new Map(design.pages[0].layers.map((layer) => [layer.name, layer]));

  expect(byName.get("Avatars")?.layout).toMatchObject({ direction: "row", gap: 0 });
  expect(byName.get("First")?.otherStyles).toBeUndefined();
  expect(byName.get("Hidden")?.otherStyles).toBeUndefined();
  expect(byName.get("Pinned")?.otherStyles).toBeUndefined();
  expect(byName.get("Second")?.otherStyles).toEqual({ "margin-left": "-12px" });
  expect(byName.get("Third")?.otherStyles).toEqual({ "margin-left": "-12px" });

  expect(byName.get("Cards")?.layout).toMatchObject({ direction: "column", gap: 0 });
  expect(byName.get("Top")?.otherStyles).toBeUndefined();
  expect(byName.get("Bottom")?.otherStyles).toEqual({ "margin-top": "-8px" });
});
