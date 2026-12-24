import { assert, describe, it } from "vitest";
import type { Box } from "@draftroom/core";
import { distances, type Measurement } from "./distances.ts";
import { spacing } from "./equal-gap.ts";

function equalGap(axis: "x" | "y", moving: Box, neighbors: readonly Box[], tolerance: number) {
  return spacing(axis, neighbors)(moving, tolerance, "move");
}

function span(measure: Measurement): number {
  return measure.end[measure.axis] - measure.start[measure.axis];
}

function shiftBox(box: Box, axis: "x" | "y", delta: number): Box {
  return axis === "x" ? { ...box, x: box.x + delta } : { ...box, y: box.y + delta };
}

describe("equalGap", () => {
  it("centers a moving box horizontally between two siblings and reports final gap guides", () => {
    const left: Box = { x: 0, y: 10, width: 50, height: 60 };
    const right: Box = { x: 150, y: 30, width: 50, height: 80 };
    const moving: Box = { x: 78, y: 20, width: 50, height: 60 };

    const result = equalGap("x", moving, [right, left], 5);

    assert.deepEqual(result, {
      delta: -3,
      gaps: [
        { axis: "x", start: { x: 50, y: 45 }, end: { x: 75, y: 45 } },
        { axis: "x", start: { x: 125, y: 55 }, end: { x: 150, y: 55 } },
      ],
    });

    assert.ok(result !== undefined);

    const snapped = shiftBox(moving, "x", result.delta);

    assert.deepEqual(result.gaps, [...distances(left, snapped), ...distances(snapped, right)]);
  });

  it("centers a moving box vertically and extends in both vertical directions", () => {
    const top: Box = { x: 10, y: 0, width: 80, height: 40 };
    const bottom: Box = { x: 30, y: 120, width: 100, height: 40 };
    const centeredMoving: Box = { x: 20, y: 58, width: 90, height: 40 };

    assert.deepEqual(equalGap("y", centeredMoving, [top, bottom], 5), {
      delta: 2,
      gaps: [
        { axis: "y", start: { x: 55, y: 40 }, end: { x: 55, y: 60 } },
        { axis: "y", start: { x: 70, y: 100 }, end: { x: 70, y: 120 } },
      ],
    });

    const first: Box = { x: 20, y: 0, width: 60, height: 40 };
    const second: Box = { x: 20, y: 70, width: 60, height: 40 };

    // Extend downward after two previous vertical siblings (gap = 30).
    assert.deepEqual(equalGap("y", { x: 20, y: 143, width: 60, height: 40 }, [first, second], 5), {
      delta: -3,
      gaps: [
        { axis: "y", start: { x: 50, y: 40 }, end: { x: 50, y: 70 } },
        { axis: "y", start: { x: 50, y: 110 }, end: { x: 50, y: 140 } },
      ],
    });

    // Extend upward before two next vertical siblings (gap = 30).
    assert.deepEqual(equalGap("y", { x: 20, y: -74, width: 60, height: 40 }, [second, first], 5), {
      delta: 4,
      gaps: [
        { axis: "y", start: { x: 50, y: -30 }, end: { x: 50, y: 0 } },
        { axis: "y", start: { x: 50, y: 40 }, end: { x: 50, y: 70 } },
      ],
    });
  });

  it("extends horizontal gaps both after previous siblings and before next siblings", () => {
    const a: Box = { x: 0, y: 0, width: 40, height: 40 };
    const b: Box = { x: 60, y: 0, width: 40, height: 40 };

    // Extend right after (a, b) with gap 20 -> final x = 120.
    assert.deepEqual(equalGap("x", { x: 117, y: 0, width: 40, height: 40 }, [b, a], 5), {
      delta: 3,
      gaps: [
        { axis: "x", start: { x: 40, y: 20 }, end: { x: 60, y: 20 } },
        { axis: "x", start: { x: 100, y: 20 }, end: { x: 120, y: 20 } },
      ],
    });

    // Extend left before (a, b) with gap 20 -> final x = -60.
    assert.deepEqual(equalGap("x", { x: -57, y: 0, width: 40, height: 40 }, [a, b], 5), {
      delta: -3,
      gaps: [
        { axis: "x", start: { x: -20, y: 20 }, end: { x: 0, y: 20 } },
        { axis: "x", start: { x: 40, y: 20 }, end: { x: 60, y: 20 } },
      ],
    });
  });

  it("picks the nearest candidate within tolerance and prefers centering on exact ties", () => {
    const a: Box = { x: 0, y: 0, width: 40, height: 40 };
    const b: Box = { x: 60, y: 0, width: 40, height: 40 }; // gap(a, b) = 20 -> extend right to 120
    const c: Box = { x: 200, y: 0, width: 40, height: 40 }; // center(b, c) with width 40 -> 130 (gap 30)

    // Closer to extending (a, b) right (120) than centering between (b, c) (130).
    const nearExtend = equalGap("x", { x: 122, y: 0, width: 40, height: 40 }, [a, b, c], 10);

    assert.equal(nearExtend?.delta, -2);
    assert.deepEqual(nearExtend?.gaps.map(span), [20, 20]);

    // Closer to centering between (b, c) (130) than extending (a, b) right (120).
    const nearCenter = equalGap("x", { x: 128, y: 0, width: 40, height: 40 }, [a, b, c], 10);

    assert.equal(nearCenter?.delta, 2);
    assert.deepEqual(nearCenter?.gaps.map(span), [30, 30]);

    // Exact tie: moving at 120 when c is at 180 makes both center(b, c) and extend(a, b) have delta 0.
    const cEqual: Box = { x: 180, y: 0, width: 40, height: 40 };
    const tied = equalGap("x", { x: 120, y: 0, width: 40, height: 40 }, [a, b, cEqual], 5);

    assert.deepEqual(tied, {
      delta: 0,
      gaps: [
        { axis: "x", start: { x: 100, y: 20 }, end: { x: 120, y: 20 } },
        { axis: "x", start: { x: 160, y: 20 }, end: { x: 180, y: 20 } },
      ],
    });
  });

  it("restricts siblings to those with positive cross-axis overlap with the moving box", () => {
    const moving: Box = { x: 121, y: 50, width: 40, height: 40 };
    const alignedA: Box = { x: 0, y: 50, width: 40, height: 40 };
    const alignedB: Box = { x: 60, y: 50, width: 40, height: 40 };
    const disjointBlocker: Box = { x: 120, y: 0, width: 40, height: 40 };
    const touchingBlocker: Box = { x: 120, y: 90, width: 40, height: 40 };
    const noisyTouchBlocker: Box = { x: 120, y: 90 - 1e-12, width: 40, height: 40 };

    // None of the cross-axis non-overlapping boxes block extending (alignedA, alignedB) to x = 120.
    const result = equalGap(
      "x",
      moving,
      [alignedA, alignedB, disjointBlocker, touchingBlocker, noisyTouchBlocker],
      5,
    );

    assert.equal(result?.delta, -1);

    // Without cross-overlapping siblings, no snap occurs.
    assert.equal(
      equalGap("x", moving, [disjointBlocker, touchingBlocker, noisyTouchBlocker], 10),
      undefined,
    );
  });

  it("rejects occluded gaps, overlapping extensions, and non-positive gaps", () => {
    // 1. Intervening sibling inside a wide gap prevents centering on the outer pair (0..40, 200..240).
    const outerLeft: Box = { x: 0, y: 0, width: 40, height: 40 };
    const intervening: Box = { x: 50, y: 0, width: 20, height: 40 };
    const outerRight: Box = { x: 200, y: 0, width: 40, height: 40 };

    assert.equal(
      equalGap(
        "x",
        { x: 100, y: 0, width: 40, height: 40 },
        [outerLeft, intervening, outerRight],
        5,
      ),
      undefined,
    );

    // 2. Moving box too wide or exact fit for the gap produces no positive centered gap.
    const narrowLeft: Box = { x: 0, y: 0, width: 40, height: 40 };
    const narrowRight: Box = { x: 80, y: 0, width: 40, height: 40 };

    assert.equal(
      equalGap("x", { x: 40, y: 0, width: 40, height: 40 }, [narrowLeft, narrowRight], 10),
      undefined,
    );
    assert.equal(
      equalGap("x", { x: 35, y: 0, width: 50, height: 40 }, [narrowLeft, narrowRight], 10),
      undefined,
    );

    // 3. Extending right rejected when snapped box would overlap a following neighbor.
    const a: Box = { x: 0, y: 0, width: 40, height: 40 };
    const b: Box = { x: 80, y: 0, width: 40, height: 40 }; // gap 40 -> extend right to [160, 200]
    const overlapRight: Box = { x: 180, y: 0, width: 40, height: 40 };

    assert.equal(
      equalGap("x", { x: 159, y: 0, width: 40, height: 40 }, [a, b, overlapRight], 5),
      undefined,
    );

    // 4. Extending right rejected when an intervening neighbor sits inside the extended gap without overlapping moving.
    const gapOccludedRight: Box = { x: 125, y: 0, width: 15, height: 40 };

    assert.equal(
      equalGap("x", { x: 160, y: 0, width: 40, height: 40 }, [a, b, gapOccludedRight], 5),
      undefined,
    );

    // 5. Extending left rejected when snapped box would overlap or jump across a preceding neighbor.
    const c: Box = { x: 160, y: 0, width: 40, height: 40 };
    const d: Box = { x: 240, y: 0, width: 40, height: 40 }; // gap 40 -> extend left to [80, 120]

    assert.equal(
      equalGap(
        "x",
        { x: 81, y: 0, width: 40, height: 40 },
        [{ x: 60, y: 0, width: 40, height: 40 }, c, d],
        5,
      ),
      undefined,
    );
    assert.equal(
      equalGap(
        "x",
        { x: 80, y: 0, width: 40, height: 40 },
        [{ x: 140, y: 0, width: 15, height: 40 }, c, d],
        5,
      ),
      undefined,
    );

    // 6. Touching or overlapping pair of siblings has no positive gap to extend.
    assert.equal(
      equalGap(
        "x",
        { x: 100, y: 0, width: 40, height: 40 },
        [
          { x: 0, y: 0, width: 50, height: 40 },
          { x: 50, y: 0, width: 50, height: 40 },
        ],
        10,
      ),
      undefined,
    );
    assert.equal(
      equalGap(
        "x",
        { x: 90, y: 0, width: 40, height: 40 },
        [
          { x: 0, y: 0, width: 60, height: 40 },
          { x: 40, y: 0, width: 60, height: 40 },
        ],
        10,
      ),
      undefined,
    );
  });

  it("handles nested sibling spans, pre-snap overlap within tolerance, and non-overlapping touch", () => {
    // Nested sibling inside [0, 100] must not create a bogus gap from 60 to 120.
    const outer: Box = { x: 0, y: 0, width: 100, height: 40 };
    const nested: Box = { x: 20, y: 0, width: 40, height: 40 };
    const second: Box = { x: 120, y: 0, width: 40, height: 40 }; // clear gap = 20 -> extend to 180

    assert.equal(
      equalGap("x", { x: 220, y: 0, width: 40, height: 40 }, [outer, nested, second], 5),
      undefined,
    );
    assert.deepEqual(
      equalGap("x", { x: 182, y: 0, width: 40, height: 40 }, [outer, nested, second], 5),
      {
        delta: -2,
        gaps: [
          { axis: "x", start: { x: 100, y: 20 }, end: { x: 120, y: 20 } },
          { axis: "x", start: { x: 160, y: 20 }, end: { x: 180, y: 20 } },
        ],
      },
    );

    // Moving slightly overlaps left sibling before snapping, but snaps cleanly into the centered gap.
    const left: Box = { x: 0, y: 0, width: 50, height: 40 };
    const right: Box = { x: 110, y: 0, width: 50, height: 40 };
    const preOverlap = equalGap("x", { x: 49, y: 0, width: 50, height: 40 }, [left, right], 8);

    assert.deepEqual(preOverlap, {
      delta: 6,
      gaps: [
        { axis: "x", start: { x: 50, y: 20 }, end: { x: 55, y: 20 } },
        { axis: "x", start: { x: 105, y: 20 }, end: { x: 110, y: 20 } },
      ],
    });

    // Extending right so finalEnd touches a further neighbor without overlapping is allowed.
    const a: Box = { x: 0, y: 0, width: 40, height: 40 };
    const b: Box = { x: 60, y: 0, width: 40, height: 40 }; // gap 20 -> [120, 160]
    const touchingNext: Box = { x: 160, y: 0, width: 40, height: 40 };

    assert.equal(
      equalGap("x", { x: 122, y: 0, width: 40, height: 40 }, [a, b, touchingNext], 5)?.delta,
      -2,
    );
  });

  it("enforces tolerance boundaries, fractional coordinates, and edge inputs", () => {
    const a: Box = { x: -120.5, y: -30.25, width: 40.25, height: 20.5 };
    const b: Box = { x: -60.25, y: -30.25, width: 30, height: 20.5 }; // gap = 20 -> extend right to -10.25

    // Out of tolerance.
    assert.equal(
      equalGap("x", { x: -5, y: -30.25, width: 25, height: 20.5 }, [a, b], 5),
      undefined,
    );

    // Exact boundary with floating-point representation noise (105.1 - 100.1 > 5 in IEEE 754).
    const c: Box = { x: 0.1, y: 0, width: 40, height: 20 };
    const d: Box = { x: 55.1, y: 0, width: 35, height: 20 }; // gap = 15 -> extend right to 105.1

    assert.ok(equalGap("x", { x: 100.1, y: 0, width: 20, height: 20 }, [c, d], 5) !== undefined);
    assert.equal(equalGap("x", { x: 100.09, y: 0, width: 20, height: 20 }, [c, d], 5), undefined);

    // Zero tolerance matches only exact equal-gap alignment; negative tolerance and < 2 siblings return undefined.
    const exact = equalGap("x", { x: -10.25, y: -30.25, width: 25, height: 20.5 }, [a, b], 0);

    assert.deepEqual(exact, {
      delta: 0,
      gaps: [
        { axis: "x", start: { x: -80.25, y: -20 }, end: { x: -60.25, y: -20 } },
        { axis: "x", start: { x: -30.25, y: -20 }, end: { x: -10.25, y: -20 } },
      ],
    });
    assert.equal(
      equalGap("x", { x: -10.24, y: -30.25, width: 25, height: 20.5 }, [a, b], 0),
      undefined,
    );
    assert.equal(
      equalGap("x", { x: -10.25, y: -30.25, width: 25, height: 20.5 }, [a, b], -1),
      undefined,
    );
    assert.equal(
      equalGap("x", { x: -10.25, y: -30.25, width: 25, height: 20.5 }, [a], 10),
      undefined,
    );
    assert.equal(
      equalGap("x", { x: -10.25, y: -30.25, width: 25, height: 20.5 }, [], 10),
      undefined,
    );
  });

  it("handles large sibling sets without mutating inputs and maintains equal-gap invariants", () => {
    const siblings: Box[] = [];

    for (let index = 0; index < 2000; index += 1) {
      siblings.push({ x: index * 60, y: 0, width: 40, height: 30 });
    }

    // Reverse input order to ensure sorting is internal and does not mutate caller data.
    siblings.reverse();
    const snapshot = siblings.map((box) => ({ ...box }));
    const moving: Box = { x: 2000 * 60 + 3, y: 0, width: 40, height: 30 };

    const result = equalGap("x", moving, siblings, 5);

    assert.deepEqual(siblings, snapshot);
    assert.ok(result !== undefined);
    assert.equal(result.delta, -3);
    assert.equal(result.gaps.length, 2);

    const [first, second] = result.gaps;

    assert.ok(first !== undefined && second !== undefined);
    assert.equal(span(first), 20);
    assert.equal(span(second), 20);
    assert.equal(first.end.x, 1999 * 60);
    assert.equal(second.start.x, 1999 * 60 + 40);
    assert.equal(second.end.x, 2000 * 60);
  });
});

it("resizing one edge recomputes both intervals without translating the other edge", () => {
  const west = { x: 0, y: 0, width: 40, height: 50 };
  const east = { ...west, x: 160 };
  const match = spacing("x", [east, west]);
  const moving = { ...west, x: 80, width: 37 };
  const result = match(moving, 4, "end");
  assert.equal(result?.delta, 3);
  assert.deepEqual(result?.gaps.map(span), [40, 40]);
  assert.deepEqual(match(moving, 4, "start")?.gaps.map(span), [43, 43]);
  assert.equal(match(moving, 2, "end"), undefined);
});
