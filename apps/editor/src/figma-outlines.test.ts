import { LayerId, type Layer } from "@draftroom/core";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { decodeFigmaClipboardHtml } from "./figma-clipboard-decode.ts";
import { buildFigmaClipboardHtml, encodeVectorNetworkBlob } from "./figma-kiwi-fixture.ts";
import { importFigmaArchive } from "./figma-kiwi-translate.ts";
import { arcOutline, arrowhead, polygonOutline } from "./figma-outlines.ts";

// A copy from Figma's editor on 2026-12-26 had these fields and no outline for any of the shapes.

const identity = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };

const grey = [{ type: "SOLID", color: { r: 0.8, g: 0.8, b: 0.8, a: 1 }, visible: true }];

const black = [{ type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 }, visible: true }];

type Nodes = Parameters<typeof buildFigmaClipboardHtml>[0]["message"]["nodeChanges"];

type Blobs = Parameters<typeof buildFigmaClipboardHtml>[0]["message"]["blobs"];

const pageGuid = { sessionID: 0, localID: 1 };

function placed(localID: number, parent = pageGuid) {
  return {
    guid: { sessionID: 1, localID },
    parentIndex: { guid: parent, position: String.fromCodePoint(64 + localID) },
    transform: identity,
  };
}

async function paste(nodes: Nodes, blobs: Blobs = []) {
  const html = buildFigmaClipboardHtml({
    message: {
      type: "NODE_CHANGES",
      nodeChanges: [
        { guid: { sessionID: 0, localID: 0 }, type: "DOCUMENT", name: "Doc" },
        {
          guid: pageGuid,
          parentIndex: { guid: { sessionID: 0, localID: 0 }, position: "!" },
          type: "CANVAS",
          name: "Page 1",
        },
        ...nodes,
      ],
      blobs,
    },
  });

  let next = 0;
  const archive = await Effect.runPromise(decodeFigmaClipboardHtml(html));

  const { design, omissions } = await Effect.runPromise(
    importFigmaArchive(archive, () => LayerId.make(String(++next))),
  );

  const layers = design.pages[0].layers;

  return {
    omissions,
    layers,
    find: (name: string): Layer => {
      const found = layers.find((layer) => layer.name === name);

      if (found === undefined) throw new Error("Missing layer " + name);

      return found;
    },
  };
}

describe("shapes that Figma copies without an outline", () => {
  it("draws stars and polygons with the first point at the top", async () => {
    const { find, omissions } = await paste([
      {
        ...placed(1),
        type: "STAR",
        name: "Star",
        size: { x: 50, y: 50 },
        fillPaints: grey,
        count: 5,
        starInnerScale: 0.382,
      },
      {
        ...placed(2),
        type: "REGULAR_POLYGON",
        name: "Triangle",
        size: { x: 40, y: 36 },
        fillPaints: grey,
        count: 3,
      },
    ]);

    expect(omissions).toEqual([]);
    expect(find("Star").path?.nodes).toHaveLength(10);
    expect(find("Star").path?.nodes[0]).toMatchObject({ x: 25, y: 0 });
    expect(find("Triangle").path?.closed).toBe(true);

    expect(
      find("Triangle").path?.nodes.map(({ x, y }) => [Math.round(x * 10) / 10, Math.round(y)]),
    ).toEqual([
      [20, 0],
      [37.3, 27],
      [2.7, 27],
    ]);
  });

  it("keeps a plain ellipse and turns pies and rings into paths", async () => {
    const ellipse = { type: "ELLIPSE", size: { x: 40, y: 20 }, fillPaints: grey };
    const turn = Math.PI * 2;

    const { find } = await paste([
      {
        ...placed(1),
        ...ellipse,
        name: "Plain",
        arcData: { startingAngle: 0, endingAngle: turn, innerRadius: 0 },
      },
      {
        ...placed(2),
        ...ellipse,
        name: "Quarter",
        arcData: { startingAngle: 0, endingAngle: turn / 4, innerRadius: 0 },
      },
      {
        ...placed(3),
        ...ellipse,
        name: "Ring",
        arcData: { startingAngle: 0, endingAngle: turn, innerRadius: 0.5 },
      },
    ]);

    expect(find("Plain").kind).toBe("Ellipse");
    expect(find("Quarter").path?.nodes.map(({ x, y }) => [x, y])).toEqual([
      [40, 10],
      [20, 20],
      [20, 10],
    ]);
    expect(find("Ring").path).toMatchObject({ fillRule: "evenodd", closed: true });
    expect(find("Ring").path?.subpaths).toHaveLength(1);
  });

  it("draws a line arrow at the marked end only, with flat ends", async () => {
    const network = encodeVectorNetworkBlob({
      vertices: [
        { x: 0, y: 0 },
        { x: 100, y: 0, styleID: 1 },
      ],
      segments: [{ start: 0, end: 1 }],
    });

    const { find, omissions } = await paste(
      [
        {
          ...placed(1),
          type: "VECTOR",
          name: "Arrow",
          size: { x: 50, y: 0 },
          strokePaints: black,
          strokeWeight: 2,
          vectorData: {
            vectorNetworkBlob: 0,
            normalizedSize: { x: 100, y: 0 },
            styleOverrideTable: [{ styleID: 1, strokeCap: "ARROW_LINES" }],
          },
        },
      ],
      [{ bytes: network }],
    );

    const { path } = find("Arrow");
    expect(omissions).toEqual([]);
    expect(path).toMatchObject({ lineCap: "butt", lineJoin: "miter" });
    expect(path?.subpaths).toHaveLength(1);
    expect(path?.subpaths?.[0]?.nodes[1]).toMatchObject({ x: 50, y: 0 });
    expect(path?.subpaths?.[0]?.nodes[0]?.x).toBeCloseTo(50 - 9 * Math.SQRT1_2, 3);
  });

  it("reports line ends and corners it cannot draw", async () => {
    const { omissions } = await paste([
      {
        ...placed(1),
        type: "LINE",
        name: "Line",
        size: { x: 50, y: 0 },
        strokePaints: black,
        strokeCap: "ARROW_EQUILATERAL",
      },
      {
        ...placed(2),
        type: "REGULAR_POLYGON",
        name: "Soft",
        size: { x: 40, y: 36 },
        fillPaints: grey,
        count: 3,
        cornerRadius: 4,
      },
    ]);

    expect(omissions).toEqual(["line end shapes", "rounded corners on stars and polygons"]);
  });

  it("keeps a combined shape as a group in its own place", async () => {
    const union = { sessionID: 1, localID: 1 };

    const pieces = [
      { ...placed(2, union), type: "RECTANGLE", name: "Box", size: { x: 30, y: 30 } },
      {
        ...placed(3, union),
        type: "ELLIPSE",
        name: "Dot",
        size: { x: 35, y: 35 },
        transform: { ...identity, m02: 15, m12: 10 },
        opacity: 0.5,
        fillPaints: black,
      },
    ];

    const combined = {
      ...placed(1),
      type: "BOOLEAN_OPERATION",
      name: "Combined",
      size: { x: 50, y: 45 },
      transform: { ...identity, m02: 303, m12: 242 },
      fillPaints: grey,
    };

    const joined = await paste([{ ...combined, booleanOperation: "UNION" }, ...pieces]);
    expect(joined.omissions).toEqual([]);
    expect(joined.find("Combined")).toMatchObject({ group: true, x: 303, y: 242 });

    expect(joined.find("Dot")).toMatchObject({
      parent: joined.find("Combined").id,
      x: 15,
      y: 10,
      fill: "#cccccc",
      opacity: 1,
      hidden: false,
    });

    const cut = await paste([{ ...combined, booleanOperation: "SUBTRACT" }, ...pieces]);
    expect(cut.omissions).toEqual(["subtracted, intersected or excluded shapes"]);
    expect(cut.find("Box").hidden).toBe(false);
    expect(cut.find("Dot").hidden).toBe(true);
  });

  it("reads an automatic line height from the measured lines", async () => {
    const text = {
      type: "TEXT",
      size: { x: 100, y: 30 },
      fontSize: 12,
      fontName: { family: "Inter", style: "Regular", postscript: "" },
      lineHeight: { value: 100, units: "PERCENT" },
      textData: { characters: "Hello" },
    };

    const { find } = await paste([
      {
        ...placed(1),
        ...text,
        name: "Measured",
        derivedTextData: { baselines: [{ lineHeight: 15 }] },
      },
      { ...placed(2), ...text, name: "Unmeasured" },
      { ...placed(3), ...text, name: "Relative", lineHeight: { value: 1.5, units: "RAW" } },
    ]);

    expect(find("Measured").typography?.lineHeight).toBe("125%");
    expect(find("Unmeasured").typography?.lineHeight).toBe("121%");
    expect(find("Relative").typography?.lineHeight).toBe("150%");
  });

  it("ignores impossible parameters", () => {
    expect(polygonOutline(10, 10, 2)).toBeUndefined();
    expect(polygonOutline(10, 10, 1e9)).toBeUndefined();
    expect(polygonOutline(10, 10, undefined)).toBeUndefined();
    expect(arcOutline(10, 10, { startingAngle: 1, endingAngle: 1 })).toBeUndefined();
    expect(arrowhead({ x: 0, y: 0 }, { x: 0, y: 0 }, 1)).toBeUndefined();
  });
});
