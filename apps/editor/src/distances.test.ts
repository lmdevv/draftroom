import { assert, describe, it } from "vitest";
import type { Box } from "@draftroom/core";
import { distances, type Measurement } from "./distances.ts";

function span(measure: Measurement): number {
  return measure.end[measure.axis] - measure.start[measure.axis];
}

describe("distances", () => {
  it("measures one-axis gaps along the middle of the perpendicular overlap symmetrically", () => {
    const left: Box = { x: 0, y: 10, width: 100, height: 60 };
    const right: Box = { x: 130, y: 30, width: 80, height: 80 };

    const horizontal: readonly Measurement[] = [
      { axis: "x", start: { x: 100, y: 50 }, end: { x: 130, y: 50 } },
    ];

    assert.deepEqual(distances(left, right), horizontal);
    assert.deepEqual(distances(right, left), horizontal);

    const top: Box = { x: 20, y: 0, width: 100, height: 40 };
    const bottom: Box = { x: 60, y: 75, width: 120, height: 50 };

    const vertical: readonly Measurement[] = [
      { axis: "y", start: { x: 90, y: 40 }, end: { x: 90, y: 75 } },
    ];

    assert.deepEqual(distances(top, bottom), vertical);
    assert.deepEqual(distances(bottom, top), vertical);
  });

  it("connects diagonally separated boxes via a horizontal-first elbow from selection", () => {
    const topLeft: Box = { x: 0, y: 0, width: 50, height: 40 };
    const bottomRight: Box = { x: 80, y: 90, width: 60, height: 30 };

    assert.deepEqual(distances(topLeft, bottomRight), [
      { axis: "x", start: { x: 50, y: 40 }, end: { x: 80, y: 40 } },
      { axis: "y", start: { x: 80, y: 40 }, end: { x: 80, y: 90 } },
    ]);

    assert.deepEqual(distances(bottomRight, topLeft), [
      { axis: "x", start: { x: 50, y: 90 }, end: { x: 80, y: 90 } },
      { axis: "y", start: { x: 50, y: 40 }, end: { x: 50, y: 90 } },
    ]);

    const bottomLeft: Box = { x: 10, y: 120, width: 40, height: 30 };
    const topRight: Box = { x: 90, y: 20, width: 50, height: 40 };

    assert.deepEqual(distances(bottomLeft, topRight), [
      { axis: "x", start: { x: 50, y: 120 }, end: { x: 90, y: 120 } },
      { axis: "y", start: { x: 90, y: 60 }, end: { x: 90, y: 120 } },
    ]);

    assert.deepEqual(distances(topRight, bottomLeft), [
      { axis: "x", start: { x: 50, y: 60 }, end: { x: 90, y: 60 } },
      { axis: "y", start: { x: 50, y: 60 }, end: { x: 50, y: 120 } },
    ]);
  });

  it("reports four inset distances along the inner box centerlines for containment", () => {
    const outer: Box = { x: 10, y: 20, width: 200, height: 120 };
    const inner: Box = { x: 40, y: 50, width: 80, height: 40 };

    const expected: readonly Measurement[] = [
      { axis: "x", start: { x: 10, y: 70 }, end: { x: 40, y: 70 } },
      { axis: "x", start: { x: 120, y: 70 }, end: { x: 210, y: 70 } },
      { axis: "y", start: { x: 80, y: 20 }, end: { x: 80, y: 50 } },
      { axis: "y", start: { x: 80, y: 90 }, end: { x: 80, y: 140 } },
    ];

    assert.deepEqual(distances(inner, outer), expected);
    assert.deepEqual(distances(outer, inner), expected);

    const docked: Box = { x: 10, y: 20, width: 80, height: 40 };
    assert.deepEqual(distances(docked, outer), [
      { axis: "x", start: { x: 90, y: 40 }, end: { x: 210, y: 40 } },
      { axis: "y", start: { x: 50, y: 60 }, end: { x: 50, y: 140 } },
    ]);
    assert.deepEqual(distances(outer, outer), []);
  });

  it("measures matching edge differences along the overlap centerlines for partial overlap", () => {
    const a: Box = { x: 0, y: 0, width: 100, height: 80 };
    const b: Box = { x: 60, y: 40, width: 100, height: 80 };

    const expected: readonly Measurement[] = [
      { axis: "x", start: { x: 0, y: 60 }, end: { x: 60, y: 60 } },
      { axis: "x", start: { x: 100, y: 60 }, end: { x: 160, y: 60 } },
      { axis: "y", start: { x: 80, y: 0 }, end: { x: 80, y: 40 } },
      { axis: "y", start: { x: 80, y: 80 }, end: { x: 80, y: 120 } },
    ];

    assert.deepEqual(distances(a, b), expected);
    assert.deepEqual(distances(b, a), expected);

    const sharedLeft: Box = { x: 0, y: 20, width: 140, height: 80 };
    assert.deepEqual(distances(a, sharedLeft), [
      { axis: "x", start: { x: 100, y: 50 }, end: { x: 140, y: 50 } },
      { axis: "y", start: { x: 50, y: 0 }, end: { x: 50, y: 20 } },
      { axis: "y", start: { x: 50, y: 80 }, end: { x: 50, y: 100 } },
    ]);
  });

  it("omits spurious offsets for touching neighbors and tiny floating-point noise", () => {
    const base: Box = { x: 0, y: 0, width: 100, height: 50 };

    assert.deepEqual(distances(base, { x: 100, y: 0, width: 80, height: 50 }), []);
    assert.deepEqual(distances(base, { x: 0, y: 50, width: 100, height: 60 }), []);
    assert.deepEqual(distances(base, { x: 100, y: 20, width: 80, height: 50 }), []);
    assert.deepEqual(distances(base, { x: 100, y: 50, width: 80, height: 60 }), []);

    assert.deepEqual(distances(base, { x: 100 - 1e-12, y: 1e-12, width: 80, height: 50 }), []);
    assert.deepEqual(distances(base, { x: 100 + 1e-12, y: -1e-12, width: 80, height: 50 }), []);

    assert.deepEqual(distances(base, { x: 100, y: 80, width: 80, height: 50 }), [
      { axis: "y", start: { x: 100, y: 50 }, end: { x: 100, y: 80 } },
    ]);

    const noisyInset = distances(base, { x: 1e-12, y: 10, width: 40, height: 20 });
    assert.deepEqual(
      noisyInset.map((measure) => measure.axis),
      ["x", "y", "y"],
    );
    assert.deepEqual(
      noisyInset.map((measure) => Number(span(measure).toFixed(6))),
      [60, 10, 20],
    );
  });

  it("preserves exact fractional and negative document coordinates without rounding", () => {
    const a: Box = { x: -120.75, y: -60.5, width: 40.25, height: 20.5 };
    const b: Box = { x: -65.125, y: -55.25, width: 30.5, height: 25.75 };
    const gap = distances(a, b);

    assert.deepEqual(gap, [
      { axis: "x", start: { x: -80.5, y: -47.625 }, end: { x: -65.125, y: -47.625 } },
    ]);
    assert.deepEqual(gap.map(span), [15.375]);

    const frame: Box = { x: -10.5, y: -20.25, width: 15.75, height: 12.5 };
    const child: Box = { x: -8.25, y: -17.5, width: 6.5, height: 4.5 };

    assert.deepEqual(distances(child, frame), [
      { axis: "x", start: { x: -10.5, y: -15.25 }, end: { x: -8.25, y: -15.25 } },
      { axis: "x", start: { x: -1.75, y: -15.25 }, end: { x: 5.25, y: -15.25 } },
      { axis: "y", start: { x: -5, y: -20.25 }, end: { x: -5, y: -17.5 } },
      { axis: "y", start: { x: -5, y: -13 }, end: { x: -5, y: -7.75 } },
    ]);
  });
});
