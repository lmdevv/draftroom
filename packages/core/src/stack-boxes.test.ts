import { assert, describe, it } from "@effect/vitest";
import { LayerId, newLayer, type Layer } from "./index.ts";
import { stackBoxes } from "./stack-boxes.ts";

const id = (value: string) => LayerId.make(value);

const layout = {
  direction: "row",
  gap: 10,
  padding: 20,
  align: "start",
  justify: "start",
} as const;

/** A 200 by 100 stack with room for 160 by 60 inside its padding. */
const stack = (extra: Partial<Layer> = {}): Layer => ({
  ...newLayer(id("stack"), "Frame", { x: 0, y: 0, width: 200, height: 100 }),
  layout,
  ...extra,
});

const child = (name: string, width: number, height: number, extra: Partial<Layer> = {}): Layer => ({
  ...newLayer(id(name), "Rectangle", { x: 5, y: 6, width, height }, id("stack")),
  ...extra,
});

const fill = { mode: "fill", min: null, max: null } as const;

function boxes(...layers: readonly Layer[]) {
  const boxOf = stackBoxes(layers);

  return layers.slice(1).map((layer) => {
    const { x, y, width, height } = boxOf(layer);

    return [x, y, width, height];
  });
}

describe("stackBoxes", () => {
  it("lines up children with padding and gap", () => {
    assert.deepEqual(boxes(stack(), child("a", 30, 20), child("b", 40, 10)), [
      [20, 20, 30, 20],
      [60, 20, 40, 10],
    ]);
  });

  it("uses each edge of the padding, inside the border", () => {
    const framed = stack({
      layout: { ...layout, paddingSides: { right: 1, bottom: 2, left: 7 }, align: "end" },
      border: { width: 5, color: "#000000" },
    });

    // The inside is 90 high. 20 above and 2 below leave 68 for the child.
    assert.deepEqual(boxes(framed, child("a", 30, 18)), [[7, 70, 30, 18]]);
  });

  it.each([
    ["center", 60, 110],
    ["end", 100, 150],
    ["space-between", 20, 150],
  ] as const)("justifies with %s", (justify, first, second) => {
    const placed = boxes(
      stack({ layout: { ...layout, justify, align: "center" } }),
      child("a", 40, 20),
      child("b", 30, 60),
    );

    assert.deepEqual(placed, [
      [first, 40, 40, 20],
      [second, 20, 30, 60],
    ]);
  });

  it("shares the rest of the line between filling children", () => {
    const placed = boxes(
      stack(),
      child("a", 1, 1, { widthSizing: fill, heightSizing: fill }),
      child("b", 40, 10),
      child("c", 1, 10, { widthSizing: fill }),
    );

    assert.deepEqual(placed, [
      [20, 20, 50, 60],
      [80, 20, 40, 10],
      [130, 20, 50, 10],
    ]);
  });

  it("follows a column with a relative child", () => {
    const placed = boxes(
      stack({ layout: { ...layout, direction: "column" } }),
      child("a", 1, 10, { widthSizing: { mode: "relative", percent: 50, min: null, max: null } }),
      child("b", 40, 10),
    );

    assert.deepEqual(placed, [
      [20, 20, 80, 10],
      [20, 40, 40, 10],
    ]);
  });

  it("leaves hidden, pinned and changed layers out", () => {
    const pinned = child("b", 40, 10, { pins: { horizontal: "start", vertical: "start" } });
    const placed = boxes(stack(), child("a", 30, 20, { hidden: true }), pinned, child("c", 9, 9));

    assert.deepEqual(placed.slice(1), [
      [5, 6, 40, 10],
      [20, 20, 9, 9],
    ]);

    const last = child("d", 9, 9);
    assert.strictEqual(stackBoxes([stack(), last])({ ...last, x: 70 }).x, 70);
  });
});
