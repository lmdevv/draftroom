import { assert, it } from "@effect/vitest";
import { LayerId, newLayer, type Layer } from "./index.ts";
import { effectiveStackGap, stackGapEdits } from "./stack-gap.ts";

const box = { x: 0, y: 0, width: 100, height: 40 };

function makeStack(direction: "row" | "column", gap: number, wrap = false): Layer {
  return {
    ...newLayer(LayerId.make("stack"), "Frame", { x: 0, y: 0, width: 300, height: 120 }),
    layout: {
      direction,
      gap,
      padding: 0,
      align: "start",
      justify: "start",
      ...(wrap && { wrap: { enabled: true, gap: 8, align: "start" } }),
    },
  };
}

function makeChild(id: string, otherStyles?: Layer["otherStyles"], extra?: Partial<Layer>): Layer {
  return {
    ...newLayer(LayerId.make(id), "Rectangle", box, LayerId.make("stack")),
    ...(otherStyles !== undefined && { otherStyles }),
    ...extra,
  };
}

it("reads uniform negative leading margins as the effective stack gap", () => {
  const row = makeStack("row", 0);

  const children = [
    makeChild("a"),
    makeChild("b", { "margin-left": "-12px" }),
    makeChild("c", { "margin-left": "-12px" }),
    makeChild("pinned", undefined, { pins: { horizontal: "start", vertical: "start" } }),
    makeChild("hidden", undefined, { hidden: true }),
  ];

  assert.strictEqual(effectiveStackGap(row, children), -12);

  // Mixed negative margins or a margin on the first item report 0 instead of guessing.
  const mixed = [
    makeChild("a"),
    makeChild("b", { "margin-left": "-12px" }),
    makeChild("c", { "margin-left": "-8px" }),
  ];

  assert.strictEqual(effectiveStackGap(row, mixed), 0);

  const shiftedFirst = [
    makeChild("a", { "margin-left": "-4px" }),
    makeChild("b", { "margin-left": "-12px" }),
  ];

  assert.strictEqual(effectiveStackGap(row, shiftedFirst), 0);
});

it("applies and clears negative stack gaps atomically across children", () => {
  const col = makeStack("column", 10);
  const a = makeChild("a");
  const b = makeChild("b");
  const c = makeChild("c");
  const locked = makeChild("locked", undefined, { locked: true });

  const neg = stackGapEdits(col, [a, b, c, locked], -8);
  assert.strictEqual(neg.get(col.id)?.layout?.gap, 0);
  assert.isUndefined(neg.get(a.id));
  assert.deepEqual(neg.get(b.id)?.otherStyles, { "margin-top": "-8px" });
  assert.deepEqual(neg.get(c.id)?.otherStyles, { "margin-top": "-8px" });
  assert.deepEqual(neg.get(locked.id)?.otherStyles, { "margin-top": "-8px" });

  const nextCol: Layer = { ...col, ...neg.get(col.id) };
  const nextB: Layer = { ...b, ...neg.get(b.id) };
  const nextC: Layer = { ...c, ...neg.get(c.id) };
  const nextLocked: Layer = { ...locked, ...neg.get(locked.id) };
  assert.strictEqual(effectiveStackGap(nextCol, [a, nextB, nextC, nextLocked]), -8);

  const pos = stackGapEdits(nextCol, [a, nextB, nextC, nextLocked], 14);
  assert.strictEqual(pos.get(col.id)?.layout?.gap, 14);
  assert.deepEqual(pos.get(b.id)?.otherStyles, {});
  assert.deepEqual(pos.get(c.id)?.otherStyles, {});
  assert.deepEqual(pos.get(locked.id)?.otherStyles, {});
});
