import { describe, expect, it } from "vitest";
import { freePlacement, placementShift } from "./css-translate.ts";
import { movedLayer, standInSides, wrapperStyles } from "./flow-styles.ts";
import { apply, newLayer, setLayoutDirection } from "./index.ts";
import { paintOrder } from "./layer-style.ts";
import { LayerId, type Layer, type Sheet } from "./model.ts";

const rowId = LayerId.make("row");

const box = { x: 20, y: 10, width: 80, height: 50 };

const item = (
  name: string,
  otherStyles?: Layer["otherStyles"],
  patch: Partial<Layer> = {},
): Layer => ({
  ...newLayer(LayerId.make(name), "Rectangle", box, rowId),
  ...(otherStyles !== undefined && { otherStyles }),
  ...patch,
});

const free: Layer = newLayer(rowId, "Frame", { x: 0, y: 0, width: 400, height: 200 });

const rowLayout = {
  direction: "row",
  gap: 0,
  padding: 0,
  align: "start",
  justify: "start",
} as const;

const row: Layer = { ...free, layout: rowLayout };

const sheetOf = (...layers: readonly Layer[]): Sheet => ({ version: 1, name: "", layers });

const layerIn = (sheet: Sheet, id: string) => sheet.layers.find((layer) => layer.id === id);

const names = (layers: readonly Layer[]) => layers.map(({ id }) => id).join("");

const grown = { "margin-left": "20px", "flex-grow": "1", "max-width": "90%", cursor: "pointer" };

describe("a layer that changes its place", () => {
  const shown = { width: 300, height: 50 };

  it("loses its placement and keeps its drawn size when it leaves a flow", () => {
    const moved = movedLayer(
      item("a", grown),
      { from: "row", to: undefined, sameParent: false },
      shown,
    );

    expect(moved.otherStyles).toEqual({ cursor: "pointer" });
    expect(moved.width).toBe(300);
  });

  it("keeps its margins in another flow, where its order and share mean something else", () => {
    const moved = movedLayer(
      item("a", { ...grown, order: "2" }),
      { from: "row", to: "column", sameParent: false },
      shown,
    );

    expect(moved.otherStyles).toEqual({ "margin-left": "20px", cursor: "pointer" });
    expect(moved.width).toBe(300);
  });

  it("stays as it is within its own flow", () => {
    const layer = item("a", grown);
    const move = { from: "row", to: "row", sameParent: true } as const;
    expect(movedLayer(layer, move, shown)).toBe(layer);
  });
});

describe("a percentage limit", () => {
  const shown = { width: 176, height: 144 };
  const limits = { "min-width": "40%", "max-height": "60%" };

  it("becomes the drawn size when the layer leaves the flow of the same parent", () => {
    const move = { from: "row", to: undefined, sameParent: true } as const;
    const moved = movedLayer(item("a", limits), move, shown);
    expect(moved).toMatchObject(shown);
    expect(moved.otherStyles).toBeUndefined();
  });

  it("stays when the layer keeps its place", () => {
    const layer = item("a", limits);
    expect(movedLayer(layer, { from: "row", to: "row", sameParent: true }, shown)).toBe(layer);
    const still = { from: undefined, to: undefined, sameParent: true } as const;
    expect(movedLayer(layer, still, shown)).toBe(layer);
  });
});

describe("the styles of a wrapper", () => {
  it("are those of the only layer in it, switched off ones included", () => {
    const layer = item("a", { ...grown, "z-index": "3" }, { otherStylesDisabled: ["z-index"] });

    expect(wrapperStyles([layer], "row")).toEqual({
      otherStyles: {
        "margin-left": "20px",
        "flex-grow": "1",
        "max-width": "90%",
        "z-index": "3",
      },
      otherStylesDisabled: ["z-index"],
    });
  });

  it("move a frame around a turned or mirrored layer along the axes of the parent", () => {
    const moved = { translate: "0 20%", transform: "translate(20px, 10%)" };

    expect(wrapperStyles([item("a", moved, { rotation: 90 })], "row")).toEqual({
      otherStyles: { translate: "-5px 30px" },
    });
    expect(wrapperStyles([item("a", moved, { flipX: true })], "row")).toEqual({
      otherStyles: { translate: "-20px 15px" },
    });
    expect(wrapperStyles([item("a", moved)], "row")).toEqual({ otherStyles: moved });
  });

  it("need the saved size where the parent divides its room", () => {
    const growing = item("a", { "flex-grow": "1" });
    const grid: Layer = { ...row, layout: setLayoutDirection(rowLayout, "grid") };

    expect(standInSides(growing, row)).toEqual(["width"]);
    expect(standInSides(growing, grid)).toEqual([]);
    expect(standInSides(growing, free)).toEqual([]);
    expect(standInSides(item("a", { "margin-left": "9px" }), row)).toEqual([]);
    expect(standInSides(item("a", { "min-height": "40%" }), row)).toEqual(["height"]);
  });

  it("are the outer margins of several layers", () => {
    const first = item("a", { "margin-left": "5px", "margin-right": "6px", "margin-top": "7px" });
    const last = item("b", { "margin-left": "8px", "margin-right": "9px" }, { x: 120, y: 30 });

    expect(wrapperStyles([first, last], "row")).toEqual({
      otherStyles: { "margin-left": "5px", "margin-right": "9px", "margin-top": "7px" },
    });
  });
});

describe("commands", () => {
  it("move a free layer by the difference when a style that shifts it is switched off", () => {
    const layer = item("a", { "margin-left": "10%", translate: "0px 50%" }, { x: 60, y: 35 });

    const next = apply(sheetOf(free, layer), {
      kind: "change",
      edits: new Map([[layer.id, { otherStylesDisabled: ["margin-left"] }]]),
    });

    expect(layerIn(next, "a")).toMatchObject({ x: 20, y: 35 });
  });

  it("give the styles of a layer to the frame around it, and back when that is ungrouped", () => {
    const layer = item(
      "a",
      { "margin-left": "20px", order: "-1", "min-width": "50%", cursor: "pointer" },
      { pins: null, otherStylesDisabled: ["order"] },
    );

    const start = sheetOf(row, layer);
    const frame = newLayer(LayerId.make("wrap"), "Frame", box, rowId);

    const drawn = (...ids: readonly LayerId[]) =>
      new Map(ids.map((id) => [id, { ...layer, width: 200 }]));

    const wrapped = apply(
      start,
      {
        kind: "wrap",
        frame: { ...frame, ...wrapperStyles([layer], "row") },
        members: new Map([[layer.id, { x: 0, y: 0 }]]),
      },
      () => drawn(layer.id),
    );

    expect(layerIn(wrapped, "wrap")).toMatchObject({
      width: 80,
      otherStyles: { "margin-left": "20px", order: "-1", "min-width": "50%" },
      otherStylesDisabled: ["order"],
    });
    expect(layerIn(wrapped, "a")).toMatchObject({ width: 200, otherStyles: { cursor: "pointer" } });

    const back = apply(
      wrapped,
      {
        kind: "ungroup",
        ids: new Set([frame.id]),
        placements: new Map([[layer.id, { x: layer.x, y: layer.y, rotation: 0 }]]),
      },
      () => drawn(layer.id, frame.id),
    );

    expect(back).toEqual(start);
  });
});

describe("commands on a layer with children", () => {
  const inner = LayerId.make("inner");

  const styled = [
    item("b", { "margin-left": "9px", order: "1" }, { parent: inner }),
    item("c", { "flex-grow": "1", "z-index": "2" }, { parent: inner }),
    item("d", { "min-width": "40%", translate: "4px 0px" }, { parent: inner }),
  ];

  const stack: Layer = { ...item("inner", { "margin-top": "3px" }), kind: "Frame" };
  const holder: Layer = { ...stack, ...(row.layout !== undefined && { layout: row.layout }) };
  const sheet = sheetOf(row, item("a"), holder, ...styled);

  const kept = (next: Sheet) => styled.map(({ id }) => layerIn(next, id));

  it("leave the styles inside it alone when it gets a wrapper", () => {
    for (const layout of [row.layout, undefined]) {
      const frame = {
        ...newLayer(LayerId.make("wrap"), "Frame", box, rowId),
        ...(layout !== undefined && { layout }),
      };

      const next = apply(sheet, {
        kind: "wrap",
        frame,
        members: new Map([[inner, { x: 0, y: 0 }]]),
      });

      expect(layerIn(next, "inner")?.parent).toBe(frame.id);
      expect(kept(next)).toEqual(styled);
    }
  });

  it("leave the styles inside it alone when it moves or its own parent is dissolved", () => {
    const edits = new Map([[inner, { x: 5, y: 5, rotation: 0 }]]);
    const moved = apply(sheet, { kind: "reparent", parent: null, placements: edits });
    expect(kept(moved)).toEqual(styled);

    const pose = { x: 0, y: 0, rotation: 0 };

    const freed = apply(sheet, {
      kind: "ungroup",
      ids: new Set([rowId]),
      placements: new Map([
        [LayerId.make("a"), pose],
        [inner, pose],
      ]),
    });

    expect(kept(freed)).toEqual(styled);
  });
});

describe("ungrouping a frame around one layer", () => {
  it("keeps a style that was switched off on the frame switched off", () => {
    const frame = {
      ...item("frame", { "margin-left": "20px", order: "2" }, { kind: "Frame" as const }),
      otherStylesDisabled: ["margin-left"] as const,
    };

    const child = item(
      "a",
      { cursor: "pointer", "text-indent": "2px" },
      { parent: frame.id, otherStylesDisabled: ["cursor"] },
    );

    const next = apply(sheetOf(row, frame, child), {
      kind: "ungroup",
      ids: new Set([frame.id]),
      placements: new Map([[child.id, { x: 0, y: 0, rotation: 0 }]]),
    });

    expect(layerIn(next, "a")).toMatchObject({
      otherStyles: {
        cursor: "pointer",
        "text-indent": "2px",
        "margin-left": "20px",
        order: "2",
      },
      otherStylesDisabled: ["cursor", "margin-left"],
    });
  });
});

describe("a free layer", () => {
  const layer = item("a", { "margin-left": "10%", translate: "50% 4px", "min-width": "25%" });

  it("counts its margins and translations in its place", () => {
    expect(placementShift(layer, free)).toEqual({ x: 80, y: 4 });
  });

  it("is drawn on the canvas without them and written to code in pixels", () => {
    expect(freePlacement(layer, free, "canvas")).toEqual({
      styles: { "min-width": "25%" },
      shift: { x: 0, y: 0 },
    });

    expect(freePlacement(layer, free, "code")).toEqual({
      styles: { "min-width": "25%", "margin-left": "40px", translate: "40px 4px" },
      shift: { x: 80, y: 4 },
    });
  });

  it("has nothing to take a percentage of at the top level", () => {
    expect(freePlacement(layer, undefined, "code").styles).toEqual({});
  });
});

describe("the paint order", () => {
  it("follows z-index, then order, then the list", () => {
    const layers = [item("a", { "z-index": "1" }), item("b", { order: "1" }), item("c"), item("d")];
    expect(names(paintOrder(row, layers))).toBe("cdba");
  });

  it("ignores order outside a flow", () => {
    expect(names(paintOrder(free, [item("a", { order: "1" }), item("b")]))).toBe("ab");
  });
});
