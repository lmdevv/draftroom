import { assert, describe, it } from "vitest";
import { apply, LayerId, newLayer, type Layer, type Sheet, type Command } from "@draftroom/core";
import { drawnBefore, flowInsertion, stackDropBefore } from "./flow-insertion.ts";

const parentId = LayerId.make("stack");

function box(
  name: string,
  x: number,
  y: number,
  width = 80,
  height = 40,
  extra?: Partial<Pick<Layer, "hidden" | "pins">>,
): Layer {
  return {
    ...newLayer(LayerId.make(name), "Rectangle", { x, y, width, height }, parentId),
    ...extra,
  };
}

function reorderedIds(items: readonly Layer[], command: Command | null) {
  const frame = newLayer(parentId, "Frame", { x: 0, y: 0, width: 300, height: 300 });
  const doc: Sheet = { version: 1, name: "Flow", layers: [frame, ...items] };
  const next = command === null ? doc : apply(doc, command);

  return next.layers.filter((layer) => layer.parent === parentId).map((layer) => layer.id);
}

describe("flowInsertion", () => {
  it("reorders wrapped row items across lines and to the end of the last line", () => {
    const a = box("a", 0, 0);
    const b = box("b", 90, 0);
    const c = box("c", 0, 50);
    const d = box("d", 90, 50);
    const e = box("e", 0, 100);
    const items = [a, b, c, d, e];

    const afterB = flowInsertion(items, "row", a.id)({ x: 130, y: 20 }, false);
    assert.deepEqual(afterB, { kind: "insert", id: a.id, before: c.id });
    assert.deepEqual(reorderedIds(items, afterB), [b.id, a.id, c.id, d.id, e.id]);

    assert.strictEqual(flowInsertion(items, "row", a.id)({ x: 60, y: 70 }, false)?.before, d.id);

    assert.strictEqual(flowInsertion(items, "row", a.id)({ x: 160, y: 70 }, false)?.before, e.id);

    assert.strictEqual(flowInsertion(items, "row", a.id)({ x: 39, y: 120 }, false)?.before, e.id);
    const toEnd = flowInsertion(items, "row", a.id)({ x: 40, y: 120 }, false);
    assert.deepEqual(toEnd, { kind: "insert", id: a.id, before: null });
    assert.deepEqual(reorderedIds(items, toEnd), [b.id, c.id, d.id, e.id, a.id]);

    assert.strictEqual(flowInsertion(items, "row", e.id)({ x: 10, y: -20 }, false)?.before, a.id);
  });

  it("reorders wrapped column items along the vertical main axis and horizontal cross axis", () => {
    const a = box("a", 0, 0, 70, 50);
    const b = box("b", 0, 60, 70, 50);
    const c = box("c", 90, 0, 70, 50);
    const d = box("d", 90, 60, 70, 50);
    const items = [a, b, c, d];

    assert.strictEqual(
      flowInsertion(items, "column", d.id)({ x: 76, y: 120 }, false)?.before,
      c.id,
    );
    assert.strictEqual(flowInsertion(items, "column", a.id)({ x: 84, y: 10 }, false)?.before, c.id);

    assert.strictEqual(
      flowInsertion(items, "column", a.id)({ x: 180, y: 130 }, false)?.before,
      null,
    );

    assert.strictEqual(flowInsertion(items, "column", d.id)({ x: 20, y: 20 }, false)?.before, a.id);
  });

  it("uses combined line cross-axis extents for variable sizes, cross gaps, and subpixel touching", () => {
    const a = box("a", 0, 30, 60, 40);
    const b = box("b", 59.7, 0, 100, 100);
    const c = box("c", 0, 120, 140, 40);
    const items = [a, b, c];

    assert.strictEqual(flowInsertion(items, "row", c.id)({ x: 20, y: 95 }, false)?.before, a.id);

    assert.strictEqual(flowInsertion(items, "row", c.id)({ x: 20, y: 108 }, false)?.before, a.id);
    assert.strictEqual(flowInsertion(items, "row", a.id)({ x: 20, y: 112 }, false)?.before, c.id);
  });

  it("ignores hidden and pinned siblings for line splits, extents, targets, and no-op checks", () => {
    const a = box("a", 0, 0, 80, 40);
    const hidden = box("hidden", 0, 10, 80, 200, { hidden: true });

    const pinned = box("pinned", 0, 0, 80, 200, {
      pins: { horizontal: "start", vertical: "start" },
    });

    const b = box("b", 90, 0, 80, 40);
    const c = box("c", 0, 60, 80, 40);
    const items = [a, hidden, pinned, b, c];

    assert.isNull(flowInsertion(items, "row", a.id)({ x: 100, y: 20 }, false));

    assert.strictEqual(flowInsertion(items, "row", a.id)({ x: 10, y: 75 }, false)?.before, c.id);

    assert.isNull(flowInsertion([hidden, pinned], "row", a.id)({ x: 10, y: 10 }, false));
  });

  it("preserves same-line and cross-line-boundary no-op semantics", () => {
    const a = box("a", 0, 0);
    const b = box("b", 90, 0);
    const c = box("c", 0, 50);
    const d = box("d", 0, 100);
    const items = [a, b, c, d];

    assert.isNull(flowInsertion(items, "row", a.id)({ x: 20, y: 20 }, false));
    assert.isNull(flowInsertion(items, "row", a.id)({ x: 120, y: 20 }, false));

    assert.isNull(flowInsertion(items, "row", b.id)({ x: 120, y: 20 }, false));
    assert.isNull(flowInsertion(items, "row", b.id)({ x: 10, y: 70 }, false));

    assert.isNull(flowInsertion(items, "row", c.id)({ x: 40, y: 70 }, false));
    assert.isNull(flowInsertion(items, "row", c.id)({ x: 200, y: 20 }, false));

    assert.isNull(flowInsertion(items, "row", d.id)({ x: 40, y: 120 }, false));
    assert.isNull(flowInsertion(items, "row", d.id)({ x: 200, y: 70 }, false));

    assert.isNull(flowInsertion([a], "row", a.id)({ x: 10, y: 10 }, false));
    assert.isNull(flowInsertion([a], "row", a.id)({ x: 200, y: 10 }, false));
  });

  it("supports Alt-copy before source, after source, across lines, and at end", () => {
    const a = box("a", 0, 0);
    const b = box("b", 90, 0);
    const c = box("c", 0, 50);
    const d = box("d", 90, 50);
    const items = [a, b, c, d];

    assert.strictEqual(flowInsertion(items, "row", c.id)({ x: 20, y: 70 }, true)?.before, c.id);

    assert.strictEqual(flowInsertion(items, "row", c.id)({ x: 150, y: 20 }, true)?.before, c.id);

    assert.strictEqual(flowInsertion(items, "row", c.id)({ x: 60, y: 70 }, true)?.before, d.id);

    assert.strictEqual(flowInsertion(items, "row", c.id)({ x: 150, y: 70 }, true)?.before, null);

    assert.strictEqual(flowInsertion([a], "row", a.id)({ x: 10, y: 20 }, true)?.before, a.id);
    assert.strictEqual(flowInsertion([a], "row", a.id)({ x: 50, y: 20 }, true)?.before, null);
  });
});

it("puts a drawn layer in the slot where the drag started", () => {
  const items = [box("a", 20, 20, 60, 80), box("b", 120, 20, 60, 80), box("c", 220, 20, 60, 80)];
  const before = (x: number) => drawnBefore(items, "row", { x, y: 40 });

  assert.deepEqual([30, 65, 100, 130, 292].map(before), ["a", "b", "b", "b", null]);
  assert.isNull(drawnBefore([], "row", { x: 10, y: 10 }));
});

it("resolves grid drops before the visible flow child under the pointer, or last", () => {
  const a = box("a", 10, 10, 80, 60);
  const b = box("b", 100, 10, 80, 60);
  const hidden = box("hidden", 10, 10, 80, 60, { hidden: true });

  const pinned = box("pinned", 10, 10, 80, 60, {
    pins: { horizontal: "start", vertical: "start" },
  });

  const gridFrame: Layer = {
    ...newLayer(parentId, "Frame", { x: 0, y: 0, width: 300, height: 200 }),
    layout: {
      direction: "grid",
      gap: 10,
      padding: 10,
      align: "start",
      justify: "start",
      grid: { columns: "repeat(2, 1fr)", rows: "auto", rowGap: 10, autoFlow: "row" },
    },
  };

  const items = [a, hidden, pinned, b];
  assert.strictEqual(stackDropBefore(gridFrame, items, { x: 50, y: 40 }), a.id);
  assert.strictEqual(stackDropBefore(gridFrame, items, { x: 150, y: 40 }), b.id);
  assert.isNull(stackDropBefore(gridFrame, items, { x: 250, y: 150 }));
  // With A itself in the drag, its cell is free, and the drop goes in front of the next one.
  assert.strictEqual(stackDropBefore(gridFrame, items, { x: 50, y: 40 }, new Set([a.id])), b.id);
});

function gridOf(autoFlow: "row" | "column"): Layer {
  return {
    ...newLayer(parentId, "Frame", { x: 0, y: 0, width: 300, height: 260 }),
    layout: {
      direction: "grid",
      gap: 20,
      padding: 20,
      align: "start",
      justify: "start",
      grid: { columns: "80px 80px", rows: "40px 40px 40px", rowGap: 20, autoFlow },
    },
  };
}

/** The names of the cells that drops at these points go before, or null for the end. */
function slots(
  frame: Layer,
  items: readonly Layer[],
  points: readonly (readonly [number, number])[],
): readonly (string | null)[] {
  return points.map(([x, y]) => stackDropBefore(frame, items, { x, y }));
}

describe("grid drops outside a cell", () => {
  const a = box("a", 20, 20);
  const b = box("b", 120, 20);
  const c = box("c", 20, 80);
  const d = box("d", 120, 80);
  const e = box("e", 20, 140);
  const rows = [a, b, c, d, e];

  it("goes between the cells on either side of a gap", () => {
    const row = gridOf("row");
    // Between two cells of a row, then the edges of a row.
    assert.deepEqual(
      slots(row, rows, [
        [110, 40],
        [110, 100],
        [10, 100],
        [250, 40],
      ]),
      ["b", "d", "c", "c"],
    );
    // Between two rows: the cell below the pointer, the crossing of both gaps, and past the last column.
    assert.deepEqual(
      slots(row, rows, [
        [60, 70],
        [160, 70],
        [110, 70],
        [250, 70],
      ]),
      ["c", "d", "d", "c"],
    );
    // Above the first row, and after the last cell.
    assert.deepEqual(
      slots(row, rows, [
        [60, 10],
        [160, 160],
        [60, 230],
      ]),
      ["a", null, null],
    );
    assert.isNull(stackDropBefore(row, [], { x: 40, y: 40 }));
  });

  it("follows a grid that fills its columns first, and a cell that spans two rows", () => {
    // Column order: a over c over e, then b over d.
    const columns = [a, c, e, b, d];
    assert.deepEqual(
      slots(gridOf("column"), columns, [
        [60, 70],
        [110, 40],
        [110, 100],
        [60, 230],
      ]),
      ["c", "b", "d", "b"],
    );

    const tall = { ...a, height: 100 };
    assert.deepEqual(
      slots(
        gridOf("row"),
        [tall, b, d],
        [
          [110, 40],
          [160, 70],
          [110, 100],
        ],
      ),
      ["b", "d", "d"],
    );
  });
});
