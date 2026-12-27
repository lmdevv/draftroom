import { assert, describe, it } from "vitest";
import type { Box } from "@draftroom/core";
import { distances, type Measurement } from "./distances.ts";

const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });

/** "x 100>150 @50" is a horizontal line from 100 to 150 at a height of 50. */
function text({ axis, start, end }: Measurement) {
  const other = axis === "x" ? "y" : "x";

  return axis + " " + String(start[axis]) + ">" + String(end[axis]) + " @" + String(start[other]);
}

function drawn(selection: Box, target: Box) {
  const { measures, extensions } = distances(selection, target);

  return { measures: measures.map(text), extensions: extensions.map(text) };
}

const selection = box(0, 0, 100, 100);

// Every case was measured in Paper with a 100 × 100 selection.
describe("distances", () => {
  it("measures the gap and the edges that do not line up when layers sit side by side", () => {
    assert.deepEqual(drawn(selection, box(150, 20, 60, 40)), {
      measures: ["x 100>150 @50", "y 0>20 @180", "y 60>100 @180"],
      extensions: ["x 100>210 @0", "x 100>210 @100"],
    });
    assert.deepEqual(drawn(selection, box(150, 60, 60, 100)), {
      measures: ["x 100>150 @50", "y 0>60 @180", "y 100>160 @50"],
      extensions: ["y 0>60 @150", "x 100>210 @0", "x 0>150 @160"],
    });
    assert.deepEqual(drawn(selection, box(60, 150, 100, 40)), {
      measures: ["x 0>60 @170", "x 100>160 @50", "y 100>150 @50"],
      extensions: ["y 100>190 @0", "y 0>150 @160", "x 0>60 @150"],
    });
    assert.deepEqual(drawn(selection, box(20, 160, 20, 20)), {
      measures: ["x 0>20 @170", "x 40>100 @170", "y 100>160 @50"],
      extensions: ["y 100>180 @0", "y 100>180 @100", "x 0>20 @160", "x 40>100 @160"],
    });
  });

  it("joins edges that line up", () => {
    assert.deepEqual(drawn(selection, box(150, 0, 60, 100)), {
      measures: ["x 100>150 @50"],
      extensions: ["x 100>150 @0", "x 100>150 @100"],
    });
    assert.deepEqual(drawn(selection, box(150, 0, 60, 40)), {
      measures: ["x 100>150 @50", "y 40>100 @180"],
      extensions: ["y 40>100 @150", "x 100>150 @0", "x 100>210 @100"],
    });
  });

  it("measures both gaps of a target that is off to a corner", () => {
    assert.deepEqual(drawn(selection, box(150, 150, 60, 40)), {
      measures: ["x 100>150 @50", "y 100>150 @50"],
      extensions: ["y 0>150 @150", "x 0>150 @150"],
    });
    assert.deepEqual(drawn(selection, box(-150, -90, 60, 40)), {
      measures: ["x -90>0 @50", "y -50>0 @50"],
      extensions: ["y -50>100 @-90", "x -90>100 @-50"],
    });
  });

  it("treats layers that touch as side by side, without a gap", () => {
    assert.deepEqual(drawn(selection, box(100, 20, 60, 40)), {
      measures: ["y 0>20 @130", "y 60>100 @130"],
      extensions: ["x 100>160 @0", "x 100>160 @100"],
    });
    assert.deepEqual(drawn(selection, box(100, 150, 60, 40)), {
      measures: ["y 100>150 @50"],
      extensions: ["y 100>150 @100", "x 0>100 @150"],
    });
    assert.deepEqual(drawn(selection, box(100, 100, 60, 40)), { measures: [], extensions: [] });
    assert.deepEqual(distances(selection, box(100 + 1e-12, 1e-12, 60, 100)).measures, []);
  });

  it("measures all four edges along the middle of an overlap", () => {
    assert.deepEqual(drawn(selection, box(60, 60, 100, 100)), {
      measures: ["x 0>60 @80", "x 100>160 @80", "y 0>60 @80", "y 100>160 @80"],
      extensions: [],
    });
    assert.deepEqual(drawn(selection, box(20, -60, 40, 100)).measures, [
      "x 0>20 @20",
      "x 60>100 @20",
      "y -60>0 @40",
      "y 40>100 @40",
    ]);
  });

  it("measures the insets of a layer inside another from either one", () => {
    const outer = box(-40, -50, 200, 250);

    const insets = ["x -40>0 @50", "x 100>160 @50", "y -50>0 @50", "y 100>200 @50"];

    assert.deepEqual(drawn(selection, outer), { measures: insets, extensions: [] });
    assert.deepEqual(drawn(outer, selection), { measures: insets, extensions: [] });
    assert.deepEqual(drawn(outer, outer), { measures: [], extensions: [] });
  });

  it("keeps fractions and negative coordinates", () => {
    const [gap] = distances(
      box(-120.75, -60.5, 40.25, 20.5),
      box(-65.125, -55.25, 30.5, 25.75),
    ).measures;

    assert.deepEqual(gap, {
      axis: "x",
      start: { x: -80.5, y: -50.25 },
      end: { x: -65.125, y: -50.25 },
    });
  });
});
