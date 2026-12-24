import { assert, it } from "vitest";
import { apply, LayerId, newLayer, type Layer, type Point } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { transformSelection, type TransformHandle } from "./handle-motion.ts";
import { pixelSnapping } from "./pixel-snapping.ts";

const left = newLayer(LayerId.make("left"), "Rectangle", { x: 0, y: 0, width: 80, height: 40 });

const right = { ...left, id: LayerId.make("right"), x: 120 };

function resize(layers: readonly Layer[], handle: TransformHandle, end: Point, shift = false) {
  const doc = { version: 1, name: "Petal", layers } as const;
  const ids = new Set(layers.map((item) => item.id));

  const edits = transformSelection(indexScene(doc), ids, handle, { x: 0, y: 0 }, end, {
    pixels: pixelSnapping(true),
    shift,
    centered: false,
  });

  return edits.size === 0 ? doc : apply(doc, { kind: "change", edits });
}

it("stops the entire selection at the tightest size limit without reversing order", () => {
  const small = { ...left, widthSizing: { mode: "fixed", min: 40, max: 120 } as const };
  const layers = [small, right];
  const shrunk = resize(layers, "se", { x: -260, y: -50 });
  assert.deepEqual(
    shrunk.layers.map((item) => [item.x, item.y, item.width, item.height]),
    [
      [0, 0, 40, 20],
      [60, 0, 40, 20],
    ],
  );
  const grown = resize(layers, "se", { x: 200, y: 40 });
  assert.deepEqual(
    grown.layers.map((item) => [item.x, item.y, item.width, item.height]),
    [
      [0, 0, 120, 60],
      [180, 0, 120, 60],
    ],
  );
});

it("keeps responsive size modes when a group drag snaps back to its origin", () => {
  const layers = [{ ...left, heightSizing: { mode: "hug", min: null, max: null } as const }, right];
  assert.strictEqual(resize(layers, "n", { x: 0, y: 0.1 }).layers, layers);
});

it("uses vertical travel for a straight Shift corner drag and keeps the opposite point fixed", () => {
  assert.deepEqual(resize([left], "nw", { x: 0, y: -20 }, true).layers, [
    { ...left, x: -40, y: -20, width: 120, height: 60 },
  ]);
});

it("keeps the west edge of a rotated layer fixed in its own coordinates", () => {
  const rotated = { ...left, rotation: 90 };
  const [after] = resize([rotated], "e", { x: 0, y: 30 }).layers;
  assert.isDefined(after);
  assert.closeTo(after.x, -15, 1e-9);
  assert.equal(after.y, 15);
  assert.equal(after.width, 110);
});

it("a height limit constrains both dimensions of a ratio-locked corner", () => {
  const item = { ...left, heightSizing: { mode: "fixed", min: null, max: 50 } as const };
  assert.deepEqual(resize([item], "se", { x: 120, y: 60 }, true).layers, [
    { ...item, width: 100, height: 50 },
  ]);
});
