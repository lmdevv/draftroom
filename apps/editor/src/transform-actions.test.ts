import { assert, it } from "vitest";
import { LayerId, apply, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { flipSelection, rotateSelectionQuarter } from "./transform-actions.ts";

function makeDoc(layers: readonly Layer[]): Sheet {
  return { version: 1, name: "Transform test", layers };
}

it("rotates a single layer by 90 degrees and returns to 0 after four turns", () => {
  const rect = newLayer(LayerId.make("rect"), "Rectangle", {
    x: 40,
    y: 60,
    width: 120,
    height: 60,
  });

  let doc = makeDoc([rect]);

  for (const expected of [90, 180, 270, 0]) {
    const scene = indexScene(doc);
    const current = scene.byId.get(rect.id);
    assert.isDefined(current);
    const edits = rotateSelectionQuarter(scene, [current]);
    doc = apply(doc, { kind: "change", edits });
    const updated = doc.layers[0];
    assert.equal(updated?.rotation, expected);
    assert.equal(updated?.x, rect.x);
    assert.equal(updated?.y, rect.y);
  }
});

it("flips a single rotated layer horizontally and vertically and restores on double flip", () => {
  const rect: Layer = {
    ...newLayer(LayerId.make("rect"), "Rectangle", { x: 50, y: 50, width: 100, height: 60 }),
    rotation: 30,
  };

  const doc = makeDoc([rect]);

  const flipped = apply(doc, {
    kind: "change",
    edits: flipSelection(indexScene(doc), [rect], "horizontal"),
  });

  assert.equal(flipped.layers[0]?.flipX, true);
  assert.equal(flipped.layers[0]?.flipY, false);
  assert.equal(flipped.layers[0]?.rotation, 330);

  const restored = apply(flipped, {
    kind: "change",
    edits: flipSelection(indexScene(flipped), flipped.layers, "horizontal"),
  });

  assert.equal(restored.layers[0]?.flipX, false);
  assert.equal(restored.layers[0]?.rotation, 30);

  const flippedV = apply(doc, {
    kind: "change",
    edits: flipSelection(indexScene(doc), [rect], "vertical"),
  });

  assert.equal(flippedV.layers[0]?.flipX, false);
  assert.equal(flippedV.layers[0]?.flipY, true);
  assert.equal(flippedV.layers[0]?.rotation, 330);
});

it("rotates and flips a multiple selection about its shared center in one change map", () => {
  const left = newLayer(LayerId.make("left"), "Rectangle", { x: 0, y: 0, width: 40, height: 20 });

  const right = newLayer(LayerId.make("right"), "Rectangle", {
    x: 160,
    y: 80,
    width: 40,
    height: 20,
  });

  // Shared bounds: x in [0, 200], y in [0, 100], pivot = (100, 50).
  const doc = makeDoc([left, right]);

  const flipH = apply(doc, {
    kind: "change",
    edits: flipSelection(indexScene(doc), [left, right], "horizontal"),
  });

  // Left center (20, 10) -> mirrored across x=100 -> (180, 10) => x=160, y=0.
  assert.closeTo(flipH.layers[0]?.x ?? 0, 160, 1e-6);
  assert.closeTo(flipH.layers[0]?.y ?? 0, 0, 1e-6);
  assert.equal(flipH.layers[0]?.flipX, true);
  // Right center (180, 90) -> mirrored across x=100 -> (20, 90) => x=0, y=80.
  assert.closeTo(flipH.layers[1]?.x ?? 0, 0, 1e-6);
  assert.closeTo(flipH.layers[1]?.y ?? 0, 80, 1e-6);
  assert.equal(flipH.layers[1]?.flipX, true);

  // Rotate 90 degrees clockwise about (100, 50):
  // Left center (20, 10) -> offset (-80, -40) -> rotated (+40, -80) -> (140, -30) => x=120, y=-40.
  const turned = apply(doc, {
    kind: "change",
    edits: rotateSelectionQuarter(indexScene(doc), [left, right]),
  });

  assert.closeTo(turned.layers[0]?.x ?? 0, 120, 1e-6);
  assert.closeTo(turned.layers[0]?.y ?? 0, -40, 1e-6);
  assert.equal(turned.layers[0]?.rotation, 90);
  // Right center (180, 90) -> offset (+80, +40) -> rotated (-40, +80) -> (60, 130) => x=40, y=120.
  assert.closeTo(turned.layers[1]?.x ?? 0, 40, 1e-6);
  assert.closeTo(turned.layers[1]?.y ?? 0, 120, 1e-6);
  assert.equal(turned.layers[1]?.rotation, 90);
});
