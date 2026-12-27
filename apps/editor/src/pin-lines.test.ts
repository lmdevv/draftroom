import { LayerId, newLayer } from "@draftroom/core";
import { assert, it } from "vitest";
import { pinLines } from "./pin-lines.ts";

const frame = { width: 240, height: 200 };

const layer = newLayer(LayerId.make("card"), "Rectangle", {
  x: 30,
  y: 30,
  width: 120,
  height: 120,
});

it("joins a layer to the sides it is pinned to", () => {
  assert.deepEqual(pinLines(layer, frame, 1), [
    { from: { x: 0, y: 90 }, to: { x: 30, y: 90 } },
    { from: { x: 90, y: 0 }, to: { x: 90, y: 30 } },
  ]);
  assert.deepEqual(
    pinLines({ ...layer, pins: { horizontal: "stretch", vertical: "end" } }, frame, 1),
    [
      { from: { x: 0, y: 90 }, to: { x: 30, y: 90 } },
      { from: { x: 240, y: 90 }, to: { x: 150, y: 90 } },
      { from: { x: 90, y: 200 }, to: { x: 90, y: 150 } },
    ],
  );
});

it("marks a centered layer with a cross of one size on the screen", () => {
  assert.deepEqual(
    pinLines({ ...layer, pins: { horizontal: "center", vertical: "center" } }, frame, 2),
    [
      { from: { x: 86, y: 90 }, to: { x: 94, y: 90 } },
      { from: { x: 90, y: 86 }, to: { x: 90, y: 94 } },
    ],
  );
});

it("draws no lines for a Stretch pin, which holds no side at a distance", () => {
  assert.deepEqual(
    pinLines({ ...layer, pins: { horizontal: "scale", vertical: "scale" } }, frame, 1),
    [],
  );
  assert.deepEqual(
    pinLines({ ...layer, pins: { horizontal: "scale", vertical: "start" } }, frame, 1),
    [{ from: { x: 90, y: 0 }, to: { x: 90, y: 30 } }],
  );
});

it("stops at the edge of a turned layer and leaves out a side the layer covers", () => {
  const [left] = pinLines({ ...layer, rotation: 30 }, frame, 1);
  assert.closeTo(left?.to.x ?? 0, 90 - 60 / Math.cos(Math.PI / 6), 0.001);
  assert.lengthOf(pinLines({ ...layer, x: -10 }, frame, 1), 1);
});

it("follows scrolled parent offsets and hides edges the layer touches", () => {
  const scrolled = newLayer(LayerId.make("scrolled"), "Rectangle", {
    x: 40,
    y: 140,
    width: 80,
    height: 40,
  });

  assert.deepEqual(pinLines(scrolled, frame, 1, { x: 0, y: 100 }), [
    { from: { x: 0, y: 60 }, to: { x: 40, y: 60 } },
    { from: { x: 80, y: 0 }, to: { x: 80, y: 40 } },
  ]);

  assert.deepEqual(
    pinLines({ ...scrolled, pins: { horizontal: "center", vertical: "end" } }, frame, 2, {
      x: 10,
      y: 100,
    }),
    [
      { from: { x: 70, y: 200 }, to: { x: 70, y: 80 } },
      { from: { x: 66, y: 60 }, to: { x: 74, y: 60 } },
    ],
  );

  // Scrolled so top edge touches the top of the frame: top line disappears, left stays.
  assert.deepEqual(pinLines(scrolled, frame, 1, { x: 0, y: 140 }), [
    { from: { x: 0, y: 20 }, to: { x: 40, y: 20 } },
  ]);
});

it("omits zero-length lines at floating-point end edges and stays finite on zero-size rotated layers", () => {
  const touchingEnd = {
    ...newLayer(LayerId.make("touch-end"), "Rectangle", {
      x: 100.1,
      y: 50,
      width: 100.2,
      height: 40,
    }),
    pins: { horizontal: "end", vertical: "start" } as const,
  };

  assert.deepEqual(pinLines(touchingEnd, { width: 200.3, height: 200 }, 1), [
    { from: { x: 150.2, y: 0 }, to: { x: 150.2, y: 50 } },
  ]);

  const flat = newLayer(LayerId.make("flat"), "Rectangle", {
    x: 50,
    y: 50,
    width: 0,
    height: 40,
  });

  const rotated90 = pinLines({ ...flat, rotation: 90 }, frame, 1);
  assert.deepEqual(rotated90, [
    { from: { x: 0, y: 70 }, to: { x: 30, y: 70 } },
    { from: { x: 50, y: 0 }, to: { x: 50, y: 70 } },
  ]);
});
