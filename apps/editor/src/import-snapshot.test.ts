import { assert, describe, expect, it } from "vitest";
import { Effect, Schema } from "effect";
import { Layer, LayerId, commit, newLayer } from "@draftroom/core";
import { omissionSummary } from "./import-snapshot.ts";
import {
  snapshotLayers,
  type SnapshotBox,
  type SnapshotDisplay,
  type SnapshotElement,
  type SnapshotItem,
  type SnapshotNode,
  type SnapshotPage,
  type SnapshotText,
} from "./snapshot-layers.ts";

const none = { top: 0, right: 0, bottom: 0, left: 0 };

const item: SnapshotItem = {
  positioned: false,
  margin: none,
  grow: 0,
  alignSelf: "auto",
  order: 0,
  gridCell: undefined,
};

function ids() {
  let next = 0;

  return () => LayerId.make("snap-" + String(++next));
}

function element(
  name: string,
  box: SnapshotBox,
  children: readonly SnapshotNode[],
  options: Partial<Omit<SnapshotElement, "kind" | "name" | "box" | "children">> = {},
): SnapshotElement {
  return {
    kind: "element",
    name,
    box,
    children,
    rotation: 0,
    item,
    figure: children.length === 0 ? "Rectangle" : "Frame",
    paint: { fill: "#f4efe6", fillEnabled: true, overflow: "hidden" },
    border: none,
    padding: none,
    display: { kind: "block" },
    ...options,
  };
}

function text(content: string, box: SnapshotBox, hug = false): SnapshotText {
  return {
    kind: "text",
    name: content,
    text: content,
    box,
    hug,
    rotation: 0,
    item,
    type: { fill: "#1d2b3a", fontSize: 18, bold: true },
  };
}

function page(children: readonly SnapshotNode[]): SnapshotPage {
  return { name: "Harbor · 1440", width: 1440, height: 900, fill: "#fbfaf7", children };
}

const row: SnapshotDisplay = {
  kind: "flex",
  direction: "row",
  wrap: undefined,
  rowGap: 0,
  columnGap: 16,
  justify: "start",
  align: "center",
};

function capture(children: readonly SnapshotNode[]) {
  const { layers, root } = snapshotLayers(page(children), { x: 2000, y: 0 }, ids());
  const byName = new Map(layers.map((layer) => [layer.name, layer]));

  function named(name: string) {
    const layer = byName.get(name);
    assert.isDefined(layer, name);

    return layer;
  }

  return { layers, root, named };
}

describe("snapshotLayers", () => {
  it("wraps the page in an artboard and keeps parents before children in document order", () => {
    const card = element("card", { x: 100, y: 80, width: 400, height: 200 }, [
      element("badge", { x: 120, y: 100, width: 40, height: 40 }, []),
      text("Tide tables", { x: 120, y: 160, width: 200, height: 24 }),
    ]);

    const { layers, root, named } = capture([card]);
    const [artboard] = layers;

    expect(artboard).toMatchObject({
      id: root,
      parent: null,
      kind: "Frame",
      name: "Harbor · 1440",
      x: 2000,
      y: 0,
      width: 1440,
      height: 900,
      fill: "#fbfaf7",
      overflow: "hidden",
    });

    expect(layers.map((layer) => layer.name)).toEqual([
      "Harbor · 1440",
      "card",
      "badge",
      "Tide tables",
    ]);

    expect(named("card")).toMatchObject({ parent: root, x: 100, y: 80, kind: "Frame" });
    expect(named("badge")).toMatchObject({ parent: named("card").id, x: 20, y: 20 });

    expect(named("Tide tables")).toMatchObject({
      kind: "Text",
      text: "Tide tables",
      fill: "#1d2b3a",
      fontSize: 18,
      bold: true,
      x: 20,
      y: 80,
    });

    for (const layer of layers) assert.isTrue(Schema.is(Layer)(layer), layer.name);

    const sheet = Effect.runSync(
      commit({ version: 1, name: "Harbor", layers: [] }, { kind: "add", layers }),
    );

    expect(sheet.layers).toHaveLength(layers.length);
  });

  it("measures children from inside the parent border", () => {
    const framed = element(
      "framed",
      { x: 0, y: 0, width: 200, height: 120 },
      [element("dot", { x: 13, y: 23, width: 10, height: 10 }, [])],
      { border: { top: 3, right: 3, bottom: 3, left: 3 } },
    );

    const { named } = capture([framed]);

    expect(named("dot")).toMatchObject({ x: 10, y: 20 });
  });

  it("turns a flex row into auto layout when Draftroom reproduces the measured positions", () => {
    const toolbar = element(
      "toolbar",
      { x: 40, y: 40, width: 400, height: 96 },
      [
        element("icon", { x: 64, y: 64, width: 48, height: 48 }, []),
        text("Departures", { x: 128, y: 77, width: 110, height: 22 }, true),
      ],
      { display: row, padding: { top: 24, right: 24, bottom: 24, left: 24 } },
    );

    const { named } = capture([toolbar]);

    expect(named("toolbar").layout).toEqual({
      direction: "row",
      gap: 16,
      padding: 24,
      align: "center",
      justify: "start",
    });

    expect(named("Departures").widthSizing).toEqual({ mode: "hug", min: null, max: null });
  });

  it("keeps measured positions when the flex model cannot reproduce them", () => {
    const first = element("first", { x: 64, y: 64, width: 48, height: 48 }, []);
    const second = element("second", { x: 140, y: 64, width: 48, height: 48 }, []);
    const children = [first, second];

    const box = { x: 40, y: 40, width: 400, height: 96 };
    const padding = { top: 24, right: 24, bottom: 24, left: 24 };
    const spaced = capture([element("spaced", box, children, { display: row, padding })]);
    expect(spaced.named("spaced").layout).toBeUndefined();
    expect(spaced.named("second")).toMatchObject({ x: 100, y: 24 });

    const uneven = { top: 24, right: 32, bottom: 24, left: 24 };

    const lopsided = capture([
      element("lopsided", box, [first, { ...second, box: { ...second.box, x: 128 } }], {
        display: row,
        padding: uneven,
      }),
    ]);

    expect(lopsided.named("lopsided").layout).toBeUndefined();
  });

  it("maps stretched and growing flex items to fill sizing and pins positioned ones", () => {
    const column: SnapshotDisplay = {
      kind: "flex",
      direction: "column",
      wrap: undefined,
      rowGap: 12,
      columnGap: 0,
      justify: "start",
      align: "stretch",
    };

    const panel = element(
      "panel",
      { x: 0, y: 0, width: 300, height: 400 },
      [
        element("header", { x: 20, y: 20, width: 260, height: 40 }, []),
        element("body", { x: 20, y: 72, width: 260, height: 308 }, [], {
          item: { ...item, grow: 1 },
        }),
        element("ribbon", { x: 250, y: 0, width: 50, height: 20 }, [], {
          item: { ...item, positioned: true },
        }),
      ],
      { display: column, padding: { top: 20, right: 20, bottom: 20, left: 20 } },
    );

    const { named } = capture([panel]);

    expect(named("panel").layout).toMatchObject({ direction: "column", gap: 12, align: "start" });
    expect(named("header").widthSizing).toEqual({ mode: "fill", min: null, max: null });
    expect(named("header").heightSizing).toBeUndefined();
    expect(named("body").heightSizing).toEqual({ mode: "fill", min: null, max: null });

    expect(named("ribbon")).toMatchObject({
      x: 250,
      y: 0,
      pins: { horizontal: "start", vertical: "start" },
    });
  });

  it("keeps grid tracks and explicit cell placement", () => {
    const grid: SnapshotDisplay = {
      kind: "grid",
      columnGap: 24,
      align: "stretch",
      grid: { columns: "200px 200px", rows: "120px", rowGap: 16, autoFlow: "row" },
    };

    const gallery = element(
      "gallery",
      { x: 0, y: 0, width: 424, height: 120 },
      [
        element("wide", { x: 0, y: 0, width: 424, height: 120 }, [], {
          item: { ...item, gridCell: { column: "1 / span 2", row: "auto" } },
        }),
      ],
      { display: grid },
    );

    const { named } = capture([gallery]);

    expect(named("gallery").layout).toEqual({
      direction: "grid",
      grid: grid.grid,
      gap: 24,
      padding: 0,
      align: "start",
      justify: "start",
    });

    expect(named("wide").gridCell).toEqual({ column: "1 / span 2", row: "auto" });
  });

  it("re-parents imported vector layers under the measured box", () => {
    const fresh = ids();
    const root = newLayer(LayerId.make("svg-root"), "Frame", { x: 0, y: 0, width: 24, height: 24 });

    const path = {
      ...newLayer(LayerId.make("svg-path"), "Rectangle", { x: 2, y: 2, width: 20, height: 20 }),
      parent: root.id,
    };

    const { layers } = snapshotLayers(
      page([
        {
          kind: "vector",
          name: "logo",
          box: { x: 30, y: 40, width: 24, height: 24 },
          rotation: 0,
          item,
          layers: [root, path],
        },
      ]),
      { x: 0, y: 0 },
      fresh,
    );

    expect(layers[1]).toMatchObject({ id: root.id, name: "logo", x: 30, y: 40 });
    expect(layers[1]?.parent).toBe(layers[0].id);
    expect(layers[2]).toEqual(path);
  });
});

describe("omissionSummary", () => {
  it("lists omitted content in a stable order and stays silent when nothing was dropped", () => {
    expect(omissionSummary(new Map())).toBeUndefined();

    expect(
      omissionSummary(
        new Map([
          ["style", 1],
          ["script", 2],
          ["external", 1],
        ]),
      ),
    ).toBe("Omitted 2 scripts, 1 external resource, 1 unsupported style");
  });
});
