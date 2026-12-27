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
