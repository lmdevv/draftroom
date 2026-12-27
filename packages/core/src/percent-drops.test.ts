import { assert, describe, it } from "@effect/vitest";
import {
  apply,
  LayerId,
  newLayer,
  relativeSizing,
  type Command,
  type Layer,
  type Sheet,
} from "./index.ts";

const id = (name: string) => LayerId.make(name);

const row = { direction: "row", gap: 0, padding: 0, align: "start", justify: "start" } as const;

const stretch = { pins: { horizontal: "scale", vertical: "start" } } as const;

const half = { widthSizing: relativeSizing(50) };

const layer = (
  name: string,
  kind: Layer["kind"],
  box: readonly [x: number, width: number],
  parent: string | null,
  rest: Partial<Layer> = {},
): Layer => ({
  ...newLayer(
    id(name),
    kind,
    { x: box[0], y: 0, width: box[1], height: 50 },
    parent === null ? null : id(parent),
  ),
  ...rest,
});

const sheetOf = (...layers: Layer[]): Sheet => ({ version: 1, name: "Drops", layers });

const find = (sheet: Sheet, name: string) => {
  const found = sheet.layers.find((item) => item.id === id(name));
  assert(found !== undefined);

  return found;
};

const drop = (
  name: string,
  parent: string,
  x: number,
  before: string | null,
  size: Partial<Layer> = {},
): Command => ({
  kind: "reparent",
  parent: id(parent),
  before: before === null ? null : id(before),
  placements: new Map([[id(name), { x, y: 0, rotation: 0, ...size }]]),
});

const order = (sheet: Sheet, parent: string) =>
  sheet.layers.filter((item) => item.parent === id(parent)).map((item) => item.id);

describe("a drop at a slot follows the size rules of every other move", () => {
  const board = layer("board", "Frame", [0, 400], null);

  const stack = layer("stack", "Frame", [500, 200], null, {
    layout: row,
    widthSizing: { mode: "hug", min: null, max: null },
  });

  const inside = layer("inside", "Rectangle", [0, 200], "stack");

  it("a Stretch layer enters the flow at its size on screen", () => {
    const sheet = sheetOf(
      board,
      layer("span", "Rectangle", [40, 120], "board", stretch),
      stack,
      inside,
    );

    // The browser shows the board at twice its saved width.
    const shown = () =>
      new Map(
        sheet.layers.map((item) => [
          item.id,
          item.id === id("span") ? { ...item, x: 80, width: 240 } : item,
        ]),
      );

    const next = apply(sheet, drop("span", "stack", -420, "inside", { width: 240 }), shown);
    assert.deepEqual(order(next, "stack"), [id("span"), id("inside")]);
    assert.isNull(find(next, "span").pins);
    assert.equal(find(next, "span").width, 240);
    assert.equal(find(next, "stack").widthSizing?.mode, "hug");
  });

  it("an absolute Stretch layer takes its part of the stack it moves to", () => {
    const other = layer("other", "Frame", [0, 400], null, { layout: row });

    const wide = {
      ...stack,
      width: 800,
      widthSizing: { mode: "fixed", min: null, max: null },
    } as const;

    const sheet = sheetOf(
      other,
      layer("span", "Rectangle", [40, 120], "other", stretch),
      wide,
      inside,
    );

    const span = find(apply(sheet, drop("span", "stack", 80, "inside")), "span");
    assert.deepEqual([span.x, span.width], [80, 120]);
    assert.deepEqual(span.pins?.shares?.horizontal, { start: 10, end: 75 });
  });

  it("another slot in the same parent changes no share", () => {
    const shares = { horizontal: { start: 100 / 3, end: 100 / 6 } };

    const sheet = sheetOf(
      { ...board, layout: row },
      layer("part", "Rectangle", [0, 200], "board", half),
      layer("span", "Rectangle", [133.5, 200], "board", { pins: { ...stretch.pins, shares } }),
      layer("other", "Rectangle", [0, 50], "board"),
    );

    const moved = apply(
      apply(sheet, drop("part", "board", 0, null)),
      drop("span", "board", 133.5, "other"),
    );

    assert.deepEqual(order(moved, "board"), [id("span"), id("other"), id("part")]);
    assert.deepEqual(find(moved, "part").widthSizing, half.widthSizing);
    assert.deepEqual(find(moved, "span").pins?.shares, shares);
  });

  it("a Relative copy at a slot fixes a Fit stack, as one at the end does", () => {
    const copy = layer("copy", "Rectangle", [0, 100], "stack", half);

    for (const before of [id("inside"), null]) {
      const next = apply(sheetOf(stack, inside), { kind: "add", layers: [copy], before });
      assert.equal(find(next, "stack").widthSizing?.mode, "fixed");
      assert.equal(find(next, "stack").width, 200);
      assert.deepEqual(find(next, "copy").widthSizing, half.widthSizing);
    }
  });
});
