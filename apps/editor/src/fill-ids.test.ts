import { assert, describe, it } from "vitest";
import { LayerId, newLayer, type FillPaint, type Layer } from "@draftroom/core";
import { reconcileFillIds } from "./fill-ids.ts";
import { changeStack, paintPatch } from "./fill-stack.ts";

const rect = LayerId.make("rect");

const paint = (fill: string, extra?: Partial<FillPaint>): FillPaint => ({
  fill,
  fillEnabled: true,
  fillOpacity: 1,
  ...extra,
});

function makeLayer(rows: readonly FillPaint[], primary: number): Layer {
  const base = newLayer(rect, "Rectangle", { x: 0, y: 0, width: 100, height: 80 });
  const own = rows[primary];
  assert.isDefined(own);

  return {
    ...base,
    ...own,
    fillStack: { above: rows.slice(0, primary), below: rows.slice(primary + 1) },
  };
}

function makeIds() {
  let seq = 0;

  return () => {
    seq += 1;

    return "fill-" + String(seq);
  };
}

describe("reconcileFillIds", () => {
  it("keeps every fill ID across drag reorders and undo", () => {
    const nextId = makeIds();
    const start = makeLayer([paint("#ff0000"), paint("#00ff00"), paint("#0000ff")], 1);
    const initial = reconcileFillIds(undefined, start, nextId);
    assert.deepEqual(
      initial.rows.map((row) => row.id),
      ["fill-1", "base", "fill-2"],
    );

    const moved = { ...start, ...changeStack(start, { kind: "move", from: 0, to: 2 })?.patch };
    const afterMove = reconcileFillIds(initial, moved, nextId, { from: 0, to: 2 });
    assert.deepEqual(
      afterMove.rows.map((row) => row.id),
      ["base", "fill-2", "fill-1"],
    );

    // Undo restores the original order without an explicit move hint.
    const afterUndo = reconcileFillIds(afterMove, start, nextId);
    assert.deepEqual(
      afterUndo.rows.map((row) => row.id),
      ["fill-1", "base", "fill-2"],
    );
  });

  it("keeps the moved fill ID even when two non-primary fills share the same color", () => {
    const nextId = makeIds();
    const start = makeLayer([paint("#111111"), paint("#222222"), paint("#111111")], 1);
    const initial = reconcileFillIds(undefined, start, nextId);
    const moved = { ...start, ...changeStack(start, { kind: "move", from: 0, to: 1 })?.patch };
    const afterMove = reconcileFillIds(initial, moved, nextId, { from: 0, to: 1 });
    assert.deepEqual(
      afterMove.rows.map((row) => row.id),
      ["base", "fill-1", "fill-2"],
    );
  });

  it("keeps IDs across in-place color, opacity, blend mode and visibility edits", () => {
    const nextId = makeIds();
    const start = makeLayer([paint("#ff0000"), paint("#00ff00")], 1);
    const initial = reconcileFillIds(undefined, start, nextId);

    const edited = {
      ...start,
      ...paintPatch(start, 0, {
        fill: "#abcdef",
        fillOpacity: 0.4,
        fillBlendMode: "multiply",
        fillEnabled: false,
      }),
    };

    const afterEdit = reconcileFillIds(initial, edited, nextId);
    assert.deepEqual(
      afterEdit.rows.map((row) => row.id),
      ["fill-1", "base"],
    );
  });

  it("drops the removed fill ID and keeps the promoted fill ID when removing the primary", () => {
    const nextId = makeIds();
    const start = makeLayer([paint("#ff0000"), paint("#00ff00"), paint("#0000ff")], 0);
    const initial = reconcileFillIds(undefined, start, nextId);
    assert.deepEqual(
      initial.rows.map((row) => row.id),
      ["base", "fill-1", "fill-2"],
    );

    const removed = { ...start, ...changeStack(start, { kind: "remove", index: 0 })?.patch };
    const afterRemove = reconcileFillIds(initial, removed, nextId);
    assert.deepEqual(
      afterRemove.rows.map((row) => row.id),
      ["fill-1", "fill-2"],
    );
  });
});
