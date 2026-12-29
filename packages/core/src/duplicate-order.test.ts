import { assert, it } from "vitest";
import { apply, LayerId, newLayer, type Layer, type Sheet } from "./index.ts";

const box = { x: 0, y: 0, width: 40, height: 40 };

const id = (name: string) => LayerId.make(name);

it("places each copied branch directly above its source", () => {
  const card = newLayer(id("card"), "Frame", box);
  const label = newLayer(id("label"), "Text", box, card.id);
  const dot = newLayer(id("dot"), "Ellipse", box);
  const line = newLayer(id("line"), "Rectangle", box);
  const cardCopy = { ...card, id: id("card-copy") };
  const labelCopy = { ...label, id: id("label-copy"), parent: cardCopy.id };
  const lineCopy = { ...line, id: id("line-copy") };

  const next = apply(
    { version: 1, name: "Order", layers: [card, dot, label, line] },
    {
      kind: "duplicate",
      layers: [cardCopy, labelCopy, lineCopy],
      sources: new Map([
        [cardCopy.id, card.id],
        [lineCopy.id, line.id],
      ]),
    },
  );

  const order = (parent: LayerId | null) =>
    next.layers.filter((layer) => layer.parent === parent).map((layer) => layer.id);

  assert.deepEqual(order(null), [card.id, cardCopy.id, dot.id, line.id, lineCopy.id]);
  assert.deepEqual(order(cardCopy.id), [labelCopy.id]);
});

const left = newLayer(id("left"), "Frame", box);

const leftDot = newLayer(id("left-dot"), "Ellipse", box, left.id);

const leftTag = newLayer(id("left-tag"), "Text", box, left.id);

const right = newLayer(id("right"), "Frame", box);

const rightDot = newLayer(id("right-dot"), "Ellipse", box, right.id);

const loose = newLayer(id("loose"), "Rectangle", box);

const doc = {
  version: 1,
  name: "Order",
  layers: [left, leftDot, leftTag, right, rightDot, loose],
} as const;

const tree = (sheet: Sheet, parent: LayerId | null) =>
  sheet.layers.filter((layer) => layer.parent === parent).map((layer) => layer.id);

const at = { x: 0, y: 0, rotation: 0 };

it("places a copy above the frame it left, and in front inside a frame it enters", () => {
  const copyTo = (parent: LayerId | null) => {
    const copy = { ...leftDot, id: id("copy"), parent };

    return apply(doc, {
      kind: "duplicate",
      layers: [copy],
      sources: new Map([[copy.id, leftDot.id]]),
    });
  };

  assert.deepEqual(tree(copyTo(null), null), [left.id, id("copy"), right.id, loose.id]);
  assert.deepEqual(tree(copyTo(right.id), right.id), [rightDot.id, id("copy")]);
});

it("places moved layers above the frame they left and keeps the rest of the selection in place", () => {
  const out = apply(doc, {
    kind: "reparent",
    parent: null,
    placements: new Map([
      [loose.id, at],
      [leftTag.id, at],
      [leftDot.id, at],
    ]),
  });

  assert.deepEqual(tree(out, null), [left.id, leftDot.id, leftTag.id, right.id, loose.id]);
  assert.deepEqual(tree(out, left.id), []);

  const across = apply(doc, {
    kind: "reparent",
    parent: right.id,
    placements: new Map([[leftDot.id, at]]),
  });

  assert.deepEqual(tree(across, right.id), [rightDot.id, leftDot.id]);
});

it("keeps a copy whose source someone deleted, and drops one whose frame is gone", () => {
  const add = (copy: Layer) =>
    apply(doc, {
      kind: "duplicate",
      layers: [copy],
      sources: new Map([[copy.id, id("deleted")]]),
    });

  const copy = { ...leftDot, id: id("copy") };
  assert.deepEqual(tree(add(copy), left.id), [leftDot.id, leftTag.id, copy.id]);
  assert.strictEqual(add({ ...copy, parent: id("deleted-frame") }), doc);
});

it("puts whole branches that have no source on this page in front", () => {
  const card = newLayer(id("card"), "Frame", box);
  const label = newLayer(id("label"), "Text", box, card.id);
  const dot = newLayer(id("dot"), "Ellipse", box, right.id);

  const next = apply(doc, { kind: "duplicate", layers: [card, label, dot], sources: new Map() });

  assert.deepEqual(tree(next, null), [left.id, right.id, loose.id, card.id]);
  assert.deepEqual(tree(next, card.id), [label.id]);
  assert.deepEqual(tree(next, right.id), [rightDot.id, dot.id]);
});

it("adds a new layer in front when the sibling it belongs before is gone", () => {
  const added = newLayer(id("new"), "Text", box, left.id);
  const next = apply(doc, { kind: "add", layers: [added], before: id("deleted") });
  assert.deepEqual(tree(next, left.id), [leftDot.id, leftTag.id, added.id]);
});

it("drops several layers in the order the layer list shows, not the order they were saved in", () => {
  const first = newLayer(id("first"), "Frame", box);
  const second = newLayer(id("second"), "Frame", box);
  const third = newLayer(id("third"), "Frame", box);
  const inSecond = newLayer(id("in-second"), "Rectangle", box, second.id);
  // Dragged into the first frame last, so it is saved after everything else.
  const late = newLayer(id("late"), "Rectangle", box, first.id);

  const saved = {
    version: 1,
    name: "Order",
    layers: [first, second, inSecond, third, late],
  } as const;

  const placements = new Map([
    [inSecond.id, at],
    [late.id, at],
  ]);

  const dropped = apply(saved, { kind: "reparent", parent: third.id, placements, before: null });
  assert.deepEqual(tree(dropped, third.id), [late.id, inSecond.id]);
  const entered = apply(saved, { kind: "reparent", parent: third.id, placements });
  assert.deepEqual(tree(entered, third.id), [late.id, inSecond.id]);
});

it("adds only the layers that share a sibling's parent before that sibling", () => {
  const front = newLayer(id("front"), "Text", box);
  const board = newLayer(id("board"), "Frame", box, right.id);
  const label = newLayer(id("label"), "Text", box, board.id);

  const next = apply(doc, { kind: "add", layers: [front, board, label], before: rightDot.id });

  assert.deepEqual(tree(next, null), [left.id, right.id, loose.id, front.id]);
  assert.deepEqual(tree(next, right.id), [board.id, rightDot.id]);
  assert.deepEqual(tree(next, board.id), [label.id]);
});
