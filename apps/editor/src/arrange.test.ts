import { assert, it } from "vitest";
import { apply, LayerId, newLayer, type Layer, type Sheet } from "@draftroom/core";
import { indexScene } from "./geometry.ts";
import { enclosingBox } from "./hierarchy.ts";
import { selectionBounds } from "./viewport.ts";
import { arrangementEdits, type Arrangement } from "./arrange.ts";

const frame = {
  ...newLayer(LayerId.make("frame"), "Frame", { x: 0, y: 0, width: 300, height: 180 }),
  rotation: 45,
  border: { width: 10, color: "#123456" },
};

const tile = newLayer(
  LayerId.make("tile"),
  "Rectangle",
  { x: 50, y: 60, width: 80, height: 40 },
  frame.id,
);

const second = { ...tile, id: LayerId.make("second"), x: 100, y: 80 };

const third = { ...tile, id: LayerId.make("third"), x: 200, y: 130 };

const across: Arrangement = { axis: "x", mode: "distribute" };

function documentWith(layers: readonly Layer[]): Sheet {
  return { version: 1, name: "Intervals", layers };
}

it("skips lone roots, empty selections and distributions with fewer than three layers", () => {
  const scene = indexScene(documentWith([frame, tile, second]));

  for (const mode of ["start", "center", "end", "distribute"] as const) {
    assert.isEmpty(arrangementEdits(scene, [], { axis: "x", mode }));
    assert.isEmpty(arrangementEdits(scene, [frame], { axis: "x", mode }));
  }

  assert.isEmpty(arrangementEdits(scene, [tile], across));
  assert.isEmpty(arrangementEdits(scene, [tile, second], across));
});

it("aligns a rotated child to its unscrolled parent and keeps the other axis fixed", () => {
  const item = { ...tile, rotation: 30 };
  const doc = documentWith([frame, item]);
  const scene = { ...indexScene(doc), scroll: new Map([[frame.id, { x: 15, y: 25 }]]) };
  const action: Arrangement = { axis: "x", mode: "end" };
  const edits = arrangementEdits(scene, [item], action);
  const moved = { ...item, ...edits.get(item.id) };
  const box = enclosingBox([moved]);
  assert.closeTo(box.x + box.width, 280, 1e-9);
  assert.equal(moved.y, item.y);
  const next = apply(doc, { kind: "change", edits });
  assert.isEmpty(arrangementEdits(indexScene(next), [moved], action));
});

it("uses measured parent and child sizes, even when a border consumes all the space", () => {
  const narrow = { ...frame, width: 15 };
  const measured = { ...tile, width: 40 };

  for (const [parent, x] of [
    [frame, 240],
    [narrow, -40],
  ] as const) {
    const scene = indexScene(documentWith([parent, measured]));
    const edits = arrangementEdits(scene, [tile], { axis: "x", mode: "end" });
    assert.deepEqual(edits.get(tile.id), { x });
  }
});

it("centers rotated siblings in shared parent coordinates without rounding fractions", () => {
  const a = { ...tile, x: 10.25, width: 30.5 };
  const b = { ...second, rotation: 90 };
  const c = { ...third, x: 116.75, width: 44 };
  const members = [a, b, c];
  const scene = indexScene(documentWith([frame, ...members]));
  const edits = arrangementEdits(scene, members, { axis: "x", mode: "center" });

  for (const layer of members) {
    const moved = { ...layer, ...edits.get(layer.id) };
    const box = enclosingBox([moved]);
    assert.closeTo(box.x + box.width / 2, 85.5, 1e-9);
    assert.equal(moved.y, layer.y);
  }
});

it("keeps tie order and uses measured dimensions for both axes", () => {
  const a = { ...tile, x: 10, width: 20 };
  const b = { ...second, x: 10, width: 30 };
  const c = { ...third, x: 100 };
  const members = [a, b, c];
  const initial = indexScene(documentWith([frame, ...members]));
  assert.deepEqual(arrangementEdits(initial, members, across), new Map([[b.id, { x: 50 }]]));

  const measured = indexScene(
    documentWith([frame, { ...a, width: 32, height: 20 }, { ...b, width: 40, height: 40 }, c]),
  );

  assert.deepEqual(arrangementEdits(measured, members, across), new Map([[b.id, { x: 51 }]]));
  const down = arrangementEdits(measured, members, { axis: "y", mode: "distribute" });
  assert.deepEqual(down, new Map([[b.id, { y: 85 }]]));
});

it("splits a fractional gap between four layers without accumulating another undo step", () => {
  const a = { ...tile, x: 0, width: 50 };
  const b = { ...second, x: 10, width: 30 };
  const c = { ...third, x: 150, width: 100 };
  const d = { ...tile, id: LayerId.make("last"), x: 200, width: 20 };
  const members = [c, a, d, b];
  const doc = documentWith([frame, ...members]);
  const edits = arrangementEdits(indexScene(doc), members, across);
  assert.equal(edits.size, 2);
  // The third layer reaches further right than the last one, so it stays in place.
  assert.closeTo(edits.get(b.id)?.x ?? NaN, 50 + 50 / 3, 1e-12);
  assert.closeTo(edits.get(d.id)?.x ?? NaN, 80 + 100 / 3, 1e-12);
  const next = apply(doc, { kind: "change", edits });
  assert.isEmpty(arrangementEdits(indexScene(next), next.layers.slice(1), across));
});

it("aligns and distributes across rotated, scrolled frames without projection drift", () => {
  const other = { ...frame, id: LayerId.make("other"), rotation: -30, x: 340 };
  const middle = { ...second, parent: other.id, rotation: 20 };
  const end = { ...third, parent: null, rotation: 35, x: 720 };
  const members = [tile, middle, end];
  const doc = documentWith([frame, other, ...members]);
  const scroll = new Map([[frame.id, { x: 10, y: 5 }]]);
  const scene = { ...indexScene(doc), scroll };

  for (const mode of ["start", "center", "end", "distribute"] as const) {
    const action: Arrangement = { axis: "x", mode };
    const edits = arrangementEdits(scene, members, action);
    const after = apply(doc, { kind: "change", edits });
    const next = { ...indexScene(after), scroll };

    const boxes = members.map((layer) => {
      const box = selectionBounds(next, new Set([layer.id]));
      assert.isDefined(box);

      return box;
    });

    const [left, mid, right] = boxes;
    assert.isDefined(left);
    assert.isDefined(mid);
    assert.isDefined(right);

    if (mode === "distribute") {
      assert.equal(edits.size, 1);
      assert.closeTo(mid.x - left.x - left.width, right.x - mid.x - mid.width, 1e-9);
    } else {
      const fraction = { start: 0, center: 0.5, end: 1 }[mode];

      for (const box of boxes)
        assert.closeTo(box.x + box.width * fraction, left.x + left.width * fraction, 1e-9);
    }

    assert.isEmpty(arrangementEdits(next, after.layers.slice(2), action));
  }
});

it("shares gaps out as Paper does when layers overlap", () => {
  for (const [before, after] of [
    [
      ["0 240", "50 20", "110 20"],
      [0, 50, 110],
    ],
    [
      ["0 200", "10 20", "100 110"],
      [0, 140, 100],
    ],
    [
      ["0 20", "40 20", "0 240"],
      [0, 0, 0],
    ],
    [
      ["0 100", "20 40", "30 170", "150 110"],
      [0, 46.67, 33.33, 150],
    ],
    [
      ["0 50", "40 260", "200 40"],
      [0, 40, 25],
    ],
    // The first of two layers that start together stays, even when the other is longer.
    [
      ["0 40", "0 60", "200 40"],
      [0, 90, 200],
    ],
  ] as const) {
    const layers = before.map((text, index) => {
      const [x = 0, width = 0] = text.split(" ").map(Number);

      return newLayer(LayerId.make(String(index)), "Rectangle", { x, y: 0, width, height: 30 });
    });

    const edits = arrangementEdits(indexScene(documentWith(layers)), layers, across);

    for (const [index, layer] of layers.entries())
      assert.closeTo(edits.get(layer.id)?.x ?? layer.x, after[index] ?? NaN, 0.01);
  }
});
