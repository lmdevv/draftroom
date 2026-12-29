import { apply, LayerId, newLayer, type Command, type Layer } from "@draftroom/core";
import { assert, it } from "vitest";
import { indexScene } from "./geometry.ts";
import { resizeEdits } from "./resize-selection.ts";
import { holdFilledStacks, keepEmptiedStacks } from "./stack-size.ts";

const hug = { mode: "hug", min: null, max: null } as const;

const box = { x: 0, y: 0, width: 80, height: 80 };

const stack: Layer = {
  ...newLayer(LayerId.make("stack"), "Frame", { ...box, width: 200 }),
  layout: { direction: "row", gap: 40, padding: 0, align: "start", justify: "start" },
  widthSizing: hug,
  heightSizing: hug,
};

const first = newLayer(LayerId.make("first"), "Rectangle", { ...box, height: 60 }, stack.id);

const second = newLayer(LayerId.make("second"), "Rectangle", { ...box, x: 120 }, stack.id);

const doc = { version: 1, name: "Stack", layers: [stack, first, second] } as const;

const scene = indexScene(doc);

function filled(...layers: Layer[]) {
  const edits = holdFilledStacks(scene, resizeEdits(scene, layers, "fill"));

  return apply(doc, { kind: "change", edits }).layers.find((layer) => layer.id === stack.id);
}

it("a fitted stack holds the side that a filling child would close, as Paper does", () => {
  const one = filled(first);
  assert.deepEqual([one?.widthSizing?.mode, one?.width], ["fixed", 200]);
  assert.equal(one?.heightSizing?.mode, "hug");

  const both = filled(first, second);
  assert.deepEqual([both?.widthSizing?.mode, both?.width], ["fixed", 200]);
  assert.deepEqual([both?.heightSizing?.mode, both?.height], ["fixed", 80]);
});

it("a fitted stack records its measured size only when its last flowing child leaves", () => {
  // The scene measures a stack that has grown since its size was saved.
  const grown = { ...stack, width: 240 };
  const measure = () => indexScene({ ...doc, layers: [grown, first, second] });

  const after = (command: Command) => {
    const next = keepEmptiedStacks(doc, apply(doc, command), measure);
    const { width, height } = next.layers.find((layer) => layer.id === stack.id) ?? {};

    return [width, height];
  };

  const both = [first.id, second.id];
  const at = { x: 0, y: 200, rotation: 0 };
  assert.deepEqual(after({ kind: "remove", ids: new Set([first.id]) }), [200, 80]);
  assert.deepEqual(after({ kind: "remove", ids: new Set(both) }), [240, 80]);
  assert.deepEqual(
    after({ kind: "reparent", parent: null, placements: new Map(both.map((id) => [id, at])) }),
    [240, 80],
  );
  assert.deepEqual(
    after({ kind: "change", edits: new Map(both.map((id) => [id, { hidden: true }])) }),
    [240, 80],
  );
});

it("absolute children stay where they are when a stack records the size on screen", () => {
  const grown = { ...stack, width: 300 };

  for (const horizontal of ["start", "center", "end", "stretch"] as const) {
    const badge: Layer = {
      ...newLayer(LayerId.make("badge"), "Ellipse", { ...box, x: 270, width: 20 }, stack.id),
      pins: { horizontal, vertical: "end" },
    };

    const sheet = { ...doc, layers: [stack, first, badge] };
    const measured = indexScene({ ...sheet, layers: [grown, first, badge] });
    const gone = apply(sheet, { kind: "remove", ids: new Set([first.id]) });
    assert.deepEqual(keepEmptiedStacks(sheet, gone, () => measured).layers, [grown, badge]);

    const edits = holdFilledStacks(measured, resizeEdits(measured, [first], "fill"));
    const filling = apply(sheet, { kind: "change", edits }).layers;
    assert.equal(filling.find((layer) => layer.id === stack.id)?.width, 300);
    assert.deepEqual(
      filling.find((layer) => layer.id === badge.id),
      badge,
    );
  }
});

it("a size set by the edit that empties a stack is kept", () => {
  const sheet = { ...doc, layers: [stack, first] };
  const widthSizing = { mode: "fixed", min: null, max: null } as const;

  const next = apply(sheet, {
    kind: "change",
    edits: new Map<LayerId, Partial<Layer>>([
      [stack.id, { width: 500, widthSizing }],
      [first.id, { hidden: true }],
    ]),
  });

  assert.equal(keepEmptiedStacks(sheet, next, () => scene).layers[0]?.width, 500);
});

it("fits or fills only the side whose edge was double-clicked", () => {
  const frame = newLayer(LayerId.make("board"), "Frame", { x: 0, y: 0, width: 500, height: 500 });

  const card = newLayer(
    LayerId.make("card"),
    "Frame",
    { x: 50, y: 50, width: 350, height: 350 },
    frame.id,
  );

  const dot = newLayer(
    LayerId.make("dot"),
    "Ellipse",
    { x: 20, y: 30, width: 130, height: 120 },
    card.id,
  );

  const board = indexScene({ version: 1, name: "Board", layers: [frame, card, dot] });

  const patch = (...args: ["fit" | "fill", "width" | "height"]) =>
    resizeEdits(board, [card], ...args);

  assert.deepInclude(patch("fit", "width").get(card.id), { x: 70, y: 50, width: 130 });
  assert.isUndefined(patch("fit", "width").get(card.id)?.height);
  assert.deepInclude(patch("fit", "width").get(dot.id), { x: 0, y: 30 });
  assert.deepInclude(patch("fit", "height").get(card.id), { x: 50, y: 80, height: 120 });
  const stretched = patch("fill", "height").get(card.id);
  assert.deepEqual(stretched, { heightSizing: { mode: "fill", min: null, max: null }, y: 0 });
});
