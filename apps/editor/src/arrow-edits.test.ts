import { assert, it } from "vitest";
import { LayerId, newLayer } from "@draftroom/core";
import { indexScene, localPoint } from "./geometry.ts";
import { arrowEdits } from "./selection.ts";

const tile = {
  ...newLayer(LayerId.make("tile"), "Rectangle", { x: 16, y: 32, width: 80.5, height: 60 }),
  rotation: 35,
};

it("keeps the original top left anchored when resizing a rotated tile", () => {
  const scene = indexScene({ version: 1, name: "Mosaic", layers: [tile] });
  const edit = arrowEdits(scene, [tile], "resize", { x: -12, y: 0 }).get(tile.id);
  const next = { ...tile, ...edit };
  assert.equal(next.width, 68.5);
  assert.equal(next.height, 60);
  const point = { x: 0, y: 0 };
  const before = localPoint(tile)(point);
  const after = localPoint(next)(point);
  assert.closeTo(after.x, before.x, 1e-9);
  assert.closeTo(after.y, before.y, 1e-9);
});

it("nudges a child by a world pixel under nested rotations and scrolling", () => {
  const outer = {
    ...newLayer(LayerId.make("outer"), "Frame", { x: 10, y: 20, width: 240, height: 180 }),
    rotation: 32,
  };

  const inner = { ...outer, id: LayerId.make("inner"), rotation: 13, parent: outer.id };
  const child = { ...tile, parent: inner.id };
  const scene = indexScene({ version: 1, name: "Mosaic", layers: [outer, inner, child] });
  const scrolled = { ...scene, scroll: new Map([[inner.id, { x: 7, y: 36 }]]) };
  const edit = arrowEdits(scrolled, [child], "move", { x: 1, y: 0 }).get(child.id);
  const next = { ...child, ...edit };
  assert.closeTo(next.x, child.x + Math.SQRT1_2, 1e-9);
  assert.closeTo(next.y, child.y - Math.SQRT1_2, 1e-9);
  assert.equal(next.rotation, child.rotation);
});
