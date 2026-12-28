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
      [-100, -10, 40, 10],
      [-40, -10, 40, 10],
    ],
  );
  const grown = resize(layers, "se", { x: 200, y: 40 });
  assert.deepEqual(
    grown.layers.map((item) => [item.x, item.y, item.width, item.height]),
    [
      [0, 0, 120, 80],
      [180, 0, 120, 80],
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

it("resizes flipped layers keeping the opposite visual edge anchored", () => {
  const flipped: Layer = {
    ...left,
    x: 100,
    y: 100,
    width: 80,
    height: 40,
    flipX: true,
    flipY: true,
  };

  const [east] = resize([flipped], "e", { x: 30, y: 0 }).layers;
  assert.isDefined(east);
  assert.equal(east.x, 100);
  assert.equal(east.width, 110);
  assert.equal(east.y, 100);
  assert.equal(east.height, 40);

  const [west] = resize([flipped], "w", { x: -20, y: 0 }).layers;
  assert.isDefined(west);
  assert.equal(west.x, 80);
  assert.equal(west.width, 100);

  // Resizing a child inside a horizontally-flipped parent maps world drag into parent local space.
  const parent: Layer = {
    ...newLayer(LayerId.make("parent"), "Frame", { x: 0, y: 0, width: 200, height: 100 }),
    flipX: true,
  };

  const child = newLayer(
    LayerId.make("child"),
    "Rectangle",
    { x: 20, y: 20, width: 60, height: 40 },
    parent.id,
  );

  const doc = { version: 1, name: "Nested", layers: [parent, child] } as const;

  // In parent space child spans [20, 80]; in world space (flipped across x=100) visual left is x=120 (local e).
  const edits = transformSelection(
    indexScene(doc),
    new Set([child.id]),
    "e",
    { x: 120, y: 40 },
    { x: 100, y: 40 },
    { pixels: pixelSnapping(true), shift: false, centered: false },
  );

  const next = apply(doc, { kind: "change", edits });
  const resizedChild = next.layers[1];
  assert.isDefined(resizedChild);
  assert.equal(resizedChild.x, 20);
  assert.equal(resizedChild.width, 80);
});

it("Shift rotates to steps of 15 degrees inside a mirrored parent", () => {
  const parent: Layer = {
    ...newLayer(LayerId.make("parent"), "Frame", { x: 0, y: 0, width: 200, height: 200 }),
    flipX: true,
  };

  const child: Layer = {
    ...newLayer(LayerId.make("child"), "Rectangle", { x: 60, y: 60, width: 80, height: 80 }),
    parent: parent.id,
    rotation: 350,
  };

  const scene = indexScene({ version: 1, name: "Mirror", layers: [parent, child] });

  for (const [degrees, rotation] of [
    [12, 345],
    [-12, 0],
  ] as const) {
    const angle = (degrees * Math.PI) / 180;

    const edits = transformSelection(
      scene,
      new Set([child.id]),
      "rotate",
      { x: 200, y: 100 },
      { x: 100 + 100 * Math.cos(angle), y: 100 + 100 * Math.sin(angle) },
      { pixels: pixelSnapping(true), shift: true, centered: false },
    );

    assert.deepEqual(edits.get(child.id), { rotation });
  }
});

const tile = newLayer(LayerId.make("tile"), "Rectangle", { x: 0, y: 0, width: 100, height: 80 });

const boxes = (sheet: { readonly layers: readonly Layer[] }) =>
  sheet.layers.map(({ x, y, width, height }) => [x, y, width, height]);

it("resizes one layer as Paper does, including Shift and a drag past the fixed edge", () => {
  for (const [handle, end, shift, box] of [
    ["se", { x: 30, y: 40 }, false, [0, 0, 130, 120]],
    ["se", { x: 30, y: 40 }, true, [0, 0, 150, 120]],
    ["nw", { x: -20, y: -30 }, true, [-37, -30, 137, 110]],
    ["e", { x: 40, y: 10 }, true, [0, -16, 140, 112]],
    ["se", { x: -150, y: -120 }, false, [-50, -40, 50, 40]],
    ["e", { x: -150, y: 0 }, false, [-50, 0, 50, 80]],
    ["se", { x: -150, y: -100 }, true, [-50, -40, 50, 40]],
    ["se", { x: -100, y: -80 }, false, [0, 0, 1, 1]],
  ] as const)
    assert.deepEqual(boxes(resize([tile], handle, end, shift)), [[...box]]);
});

it("scales several layers as Paper does, keeping proportions only with Shift", () => {
  const first = { ...tile, width: 60, height: 60 };
  const second = { ...tile, id: LayerId.make("second"), x: 120, y: 80, width: 40, height: 40 };

  for (const [handle, end, shift, one, two] of [
    ["se", { x: 60, y: 20 }, false, [0, 0, 83, 70], [165, 93, 55, 47]],
    ["se", { x: 60, y: 20 }, true, [0, 0, 83, 83], [165, 110, 55, 55]],
    ["e", { x: 60, y: 0 }, true, [0, -22, 83, 82], [165, 88, 55, 55]],
    ["e", { x: -220, y: 0 }, false, [-60, 0, 23, 60], [-15, 80, 15, 40]],
    ["se", { x: -220, y: -180 }, false, [-60, -60, 23, 30], [-15, -20, 15, 20]],
  ] as const)
    assert.deepEqual(boxes(resize([first, second], handle, end, shift)), [[...one], [...two]]);
});

it("a stacked child stops at one pixel instead of crossing over", () => {
  const stack: Layer = {
    ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 400, height: 200 }),
    layout: { direction: "row", gap: 0, padding: 0, align: "start", justify: "start" },
  };

  const child = { ...tile, parent: stack.id };
  const doc = { version: 1, name: "Stack", layers: [stack, child] } as const;

  const edits = transformSelection(
    indexScene(doc),
    new Set([child.id]),
    "e",
    { x: 100, y: 0 },
    { x: -80, y: 0 },
    { pixels: pixelSnapping(true), shift: false, centered: false },
  );

  assert.equal(edits.get(child.id)?.width, 1);
});

it("keeps frame children fixed on the canvas when Mod (keepChildren) is held during resize", () => {
  const frame: Layer = {
    ...newLayer(LayerId.make("frame"), "Frame", { x: 100, y: 100, width: 200, height: 150 }),
    name: "Frame",
  };

  const pinnedEnd: Layer = {
    ...newLayer(
      LayerId.make("end"),
      "Rectangle",
      { x: 120, y: 20, width: 50, height: 40 },
      frame.id,
    ),
    pins: { horizontal: "end", vertical: "stretch" },
  };

  const plain: Layer = newLayer(
    LayerId.make("plain"),
    "Rectangle",
    { x: 20, y: 30, width: 40, height: 40 },
    frame.id,
  );

  const doc = { version: 1, name: "KeepChildren", layers: [frame, pinnedEnd, plain] } as const;

  const edits = transformSelection(
    indexScene(doc),
    new Set([frame.id]),
    "nw",
    { x: 100, y: 100 },
    { x: 60, y: 70 },
    { pixels: pixelSnapping(true), shift: false, centered: false, keepChildren: true },
  );

  const next = apply(doc, { kind: "change", edits });
  const afterFrame = next.layers.find((item) => item.id === frame.id);
  const afterEnd = next.layers.find((item) => item.id === pinnedEnd.id);
  const afterPlain = next.layers.find((item) => item.id === plain.id);
  assert.isDefined(afterFrame);
  assert.isDefined(afterEnd);
  assert.isDefined(afterPlain);
  assert.equal(afterFrame.x, 60);
  assert.equal(afterFrame.y, 70);
  assert.equal(afterFrame.width, 240);
  assert.equal(afterFrame.height, 180);
  assert.equal(afterFrame.x + afterEnd.x, 220);
  assert.equal(afterFrame.y + afterEnd.y, 120);
  assert.equal(afterEnd.width, 50);
  assert.equal(afterEnd.height, 40);
  assert.equal(afterFrame.x + afterPlain.x, 120);
  assert.equal(afterFrame.y + afterPlain.y, 130);
});

it("keeps children fixed in a rotated frame and leaves stack flow children to flow", () => {
  const rotated: Layer = {
    ...newLayer(LayerId.make("rot"), "Frame", { x: 100, y: 100, width: 200, height: 100 }),
    rotation: 90,
  };

  const child = newLayer(
    LayerId.make("rot-child"),
    "Rectangle",
    { x: 20, y: 15, width: 40, height: 30 },
    rotated.id,
  );

  const rotDoc = { version: 1, name: "RotKeep", layers: [rotated, child] } as const;

  // Drag the rotated frame's local west handle (which points up in canvas space at 90deg).
  const rotEdits = transformSelection(
    indexScene(rotDoc),
    new Set([rotated.id]),
    "w",
    { x: 200, y: 50 },
    { x: 200, y: 20 },
    { pixels: pixelSnapping(true), shift: false, centered: false, keepChildren: true },
  );

  const afterRot = apply(rotDoc, { kind: "change", edits: rotEdits });
  const afterFrame = afterRot.layers.find((item) => item.id === rotated.id);
  const afterChild = afterRot.layers.find((item) => item.id === child.id);
  assert.isDefined(afterFrame);
  assert.isDefined(afterChild);
  assert.equal(afterFrame.width, 230);
  assert.closeTo(afterChild.x, 50, 1e-9);
  assert.closeTo(afterChild.y, 15, 1e-9);

  // In a stack frame, in-flow children follow CSS flow while absolute children stay fixed.
  const stack: Layer = {
    ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 200, height: 120 }),
    layout: { direction: "row", gap: 8, padding: 8, align: "start", justify: "start" },
  };

  const flowChild = newLayer(
    LayerId.make("flow"),
    "Rectangle",
    { x: 0, y: 0, width: 50, height: 40 },
    stack.id,
  );

  const absChild: Layer = {
    ...newLayer(
      LayerId.make("abs"),
      "Rectangle",
      { x: 30, y: 20, width: 40, height: 30 },
      stack.id,
    ),
    pins: { horizontal: "end", vertical: "start" },
  };

  const stackDoc = { version: 1, name: "StackKeep", layers: [stack, flowChild, absChild] } as const;

  const stackEdits = transformSelection(
    indexScene(stackDoc),
    new Set([stack.id]),
    "w",
    { x: 0, y: 60 },
    { x: -40, y: 60 },
    { pixels: pixelSnapping(true), shift: false, centered: false, keepChildren: true },
  );

  assert.isFalse(stackEdits.has(flowChild.id));
  assert.isTrue(stackEdits.has(absChild.id));
  const afterStack = apply(stackDoc, { kind: "change", edits: stackEdits });
  const movedAbs = afterStack.layers.find((item) => item.id === absChild.id);
  assert.isDefined(movedAbs);
  assert.equal(movedAbs.x, 70);
});
