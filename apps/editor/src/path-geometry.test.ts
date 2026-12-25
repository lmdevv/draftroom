import { assert, describe, it } from "vitest";
import { Schema } from "effect";
import { VectorPath, type Anchor, type Point } from "@draftroom/core";
import {
  bendSegment,
  nearestOnSegment,
  pathBounds,
  pathData,
  splitSegment,
} from "./path-geometry.ts";

function evalSegment(start: Anchor, end: Anchor, t: number): Point {
  const out = start.outgoing;
  const inc = end.incoming;

  if (
    (out === undefined || (out.x === 0 && out.y === 0)) &&
    (inc === undefined || (inc.x === 0 && inc.y === 0))
  ) {
    return { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
  }

  const p0 = { x: start.x, y: start.y };
  const p1 = out === undefined ? p0 : { x: start.x + out.x, y: start.y + out.y };
  const p3 = { x: end.x, y: end.y };
  const p2 = inc === undefined ? p3 : { x: end.x + inc.x, y: end.y + inc.y };
  const inv = 1 - t;

  return {
    x:
      inv * inv * inv * p0.x + 3 * inv * inv * t * p1.x + 3 * inv * t * t * p2.x + t * t * t * p3.x,
    y:
      inv * inv * inv * p0.y + 3 * inv * inv * t * p1.y + 3 * inv * t * t * p2.y + t * t * t * p3.y,
  };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe("pathData", () => {
  it("handles empty and single-anchor paths", () => {
    assert.equal(pathData([], false), "");
    assert.equal(pathData([], true), "");
    assert.equal(pathData([{ x: 10, y: 20 }], false), "M 10 20");
    assert.equal(pathData([{ x: -0, y: 20 }], true), "M 0 20 Z");
  });

  it("emits L for straight segments and ignores outer handles on open paths", () => {
    const nodes: readonly Anchor[] = [
      { x: 0, y: 0, incoming: { x: -20, y: -10 } },
      { x: 50, y: 0, outgoing: { x: 0, y: 0 } },
      { x: 50, y: 40, incoming: { x: 0, y: 0 }, outgoing: { x: 25, y: 15 } },
    ];

    assert.equal(pathData(nodes, false), "M 0 0 L 50 0 L 50 40");
  });

  it("emits C with absolute coordinates from relative handle offsets, including partial handles", () => {
    const nodes: readonly Anchor[] = [
      { x: 10, y: 20, outgoing: { x: 15, y: -10 } },
      { x: 60, y: 20, incoming: { x: -5, y: 12 } },
      { x: 100, y: 50, incoming: { x: -20, y: 0 } },
    ];

    assert.equal(pathData(nodes, false), "M 10 20 C 25 10 55 32 60 20 C 60 20 80 50 100 50");
  });

  it("closes straight polygons with Z and curved closing segments with C before Z", () => {
    const triangle: readonly Anchor[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 50, y: 80 },
    ];

    assert.equal(pathData(triangle, true), "M 0 0 L 100 0 L 50 80 Z");

    const curvedClosing: readonly Anchor[] = [
      { x: 0, y: 0, incoming: { x: -10, y: 20 } },
      { x: 100, y: 0 },
      { x: 50, y: 80, outgoing: { x: -30, y: 10 } },
    ];

    assert.equal(pathData(curvedClosing, true), "M 0 0 L 100 0 L 50 80 C 20 90 -10 20 0 0 Z");
  });
});

describe("pathBounds", () => {
  it("returns a 1x1 box for empty paths and centers minimum extent on degenerate axes", () => {
    assert.deepEqual(pathBounds([], false), { x: 0, y: 0, width: 1, height: 1 });
    assert.deepEqual(pathBounds([{ x: 10, y: 20 }], false), {
      x: 9.5,
      y: 19.5,
      width: 1,
      height: 1,
    });
    assert.deepEqual(
      pathBounds(
        [
          { x: 0, y: 50 },
          { x: 100, y: 50 },
        ],
        false,
      ),
      {
        x: 0,
        y: 49.5,
        width: 100,
        height: 1,
      },
    );
    assert.deepEqual(
      pathBounds(
        [
          { x: 30, y: 10 },
          { x: 30, y: 90 },
        ],
        false,
      ),
      {
        x: 29.5,
        y: 10,
        width: 1,
        height: 80,
      },
    );
    assert.deepEqual(
      pathBounds(
        [
          { x: 10, y: 0 },
          { x: 10.4, y: 20 },
        ],
        false,
      ),
      {
        x: 9.7,
        y: 0,
        width: 1,
        height: 20,
      },
    );
  });

  it("computes exact tight cubic extrema rather than control-point hull bounds", () => {
    const arch: readonly Anchor[] = [
      { x: 0, y: 0, outgoing: { x: 0, y: 100 } },
      { x: 100, y: 0, incoming: { x: 0, y: 100 } },
    ];

    const bounds = pathBounds(arch, false);

    assert.closeTo(bounds.x, 0, 1e-9);
    assert.closeTo(bounds.y, 0, 1e-9);
    assert.closeTo(bounds.width, 100, 1e-9);
    assert.closeTo(bounds.height, 75, 1e-9);
  });

  it("finds both interior extrema of an S-curve on the same axis", () => {
    const sCurve: readonly Anchor[] = [
      { x: 0, y: 0, outgoing: { x: 0, y: 100 } },
      { x: 100, y: 0, incoming: { x: 0, y: -100 } },
    ];

    const bounds = pathBounds(sCurve, false);
    const expectedPeak = (50 * Math.sqrt(3)) / 3;

    assert.closeTo(bounds.x, 0, 1e-9);
    assert.closeTo(bounds.width, 100, 1e-9);
    assert.closeTo(bounds.y, -expectedPeak, 1e-9);
    assert.closeTo(bounds.height, expectedPeak * 2, 1e-9);
  });

  it("includes closing-segment extrema only when closed", () => {
    const nodes: readonly Anchor[] = [
      { x: 0, y: 0, incoming: { x: 0, y: -120 } },
      { x: 100, y: 0 },
      { x: 100, y: 100, outgoing: { x: 0, y: -120 } },
    ];

    const openBounds = pathBounds(nodes, false);
    const closedBounds = pathBounds(nodes, true);

    assert.deepEqual(openBounds, { x: 0, y: 0, width: 100, height: 100 });
    assert.isBelow(closedBounds.y, -40);
    assert.closeTo(closedBounds.y + closedBounds.height, 100, 1e-9);
  });
});

describe("splitSegment", () => {
  it("splits straight segments linearly and preserves neighboring handles", () => {
    const nodes: readonly Anchor[] = [
      { x: 0, y: 0, incoming: { x: -15, y: 5 } },
      { x: 80, y: 40, outgoing: { x: 12, y: -8 } },
    ];

    const next = splitSegment(nodes, 0, 0.25);

    assert.deepEqual(next, [
      { x: 0, y: 0, incoming: { x: -15, y: 5 } },
      { x: 20, y: 10 },
      { x: 80, y: 40, outgoing: { x: 12, y: -8 } },
    ]);
    assert.equal(nodes.length, 2);
  });

  it("preserves exact cubic geometry and bounds when splitting with de Casteljau", () => {
    const nodes: readonly Anchor[] = [
      { x: 10, y: 20, incoming: { x: -12, y: 4 }, outgoing: { x: 30, y: -60 } },
      { x: 130, y: 50, incoming: { x: -20, y: 90 }, outgoing: { x: 18, y: -10 } },
      { x: 200, y: 10 },
    ];

    const splitT = 0.37;
    const after = splitSegment(nodes, 0, splitT);

    assert.equal(after.length, 4);
    assert.deepEqual(after[0]?.incoming, nodes[0]?.incoming);
    assert.deepEqual(after[2]?.outgoing, nodes[1]?.outgoing);
    assert.deepEqual(after[3], nodes[2]);

    const origStart = nodes[0];
    const origEnd = nodes[1];
    const leftStart = after[0];
    const mid = after[1];
    const rightEnd = after[2];

    assert.isDefined(origStart);
    assert.isDefined(origEnd);
    assert.isDefined(leftStart);
    assert.isDefined(mid);
    assert.isDefined(rightEnd);

    for (let step = 0; step <= 40; step += 1) {
      const u = step / 40;
      const expected = evalSegment(origStart, origEnd, u);

      const actual =
        u <= splitT
          ? evalSegment(leftStart, mid, u / splitT)
          : evalSegment(mid, rightEnd, (u - splitT) / (1 - splitT));

      assert.closeTo(actual.x, expected.x, 1e-9);
      assert.closeTo(actual.y, expected.y, 1e-9);
    }

    const beforeBounds = pathBounds(nodes, false);
    const afterBounds = pathBounds(after, false);

    assert.closeTo(afterBounds.x, beforeBounds.x, 1e-9);
    assert.closeTo(afterBounds.y, beforeBounds.y, 1e-9);
    assert.closeTo(afterBounds.width, beforeBounds.width, 1e-9);
    assert.closeTo(afterBounds.height, beforeBounds.height, 1e-9);
  });

  it("wraps last-to-first when splitting the closing segment and inserts after index", () => {
    const nodes: readonly Anchor[] = [
      { x: 0, y: 0, incoming: { x: -40, y: -50 }, outgoing: { x: 25, y: 0 } },
      { x: 100, y: 0 },
      { x: 100, y: 100, incoming: { x: 0, y: -30 }, outgoing: { x: -60, y: 40 } },
    ];

    const splitT = 0.6;
    const after = splitSegment(nodes, 2, splitT);

    assert.equal(after.length, 4);
    assert.deepEqual(after[0]?.outgoing, nodes[0]?.outgoing);
    assert.deepEqual(after[1], nodes[1]);
    assert.deepEqual(after[2]?.incoming, nodes[2]?.incoming);

    const origStart = nodes[2];
    const origEnd = nodes[0];
    const newStart = after[2];
    const inserted = after[3];
    const newEnd = after[0];

    assert.isDefined(origStart);
    assert.isDefined(origEnd);
    assert.isDefined(newStart);
    assert.isDefined(inserted);
    assert.isDefined(newEnd);

    for (let step = 0; step <= 20; step += 1) {
      const u = step / 20;
      const expected = evalSegment(origStart, origEnd, u);

      const actual =
        u <= splitT
          ? evalSegment(newStart, inserted, u / splitT)
          : evalSegment(inserted, newEnd, (u - splitT) / (1 - splitT));

      assert.closeTo(actual.x, expected.x, 1e-9);
      assert.closeTo(actual.y, expected.y, 1e-9);
    }

    const beforeBounds = pathBounds(nodes, true);
    const afterBounds = pathBounds(after, true);

    assert.closeTo(afterBounds.x, beforeBounds.x, 1e-9);
    assert.closeTo(afterBounds.y, beforeBounds.y, 1e-9);
    assert.closeTo(afterBounds.width, beforeBounds.width, 1e-9);
    assert.closeTo(afterBounds.height, beforeBounds.height, 1e-9);
  });

  it("ignores invalid indices and keeps partial cubic handles clean", () => {
    const partial: readonly Anchor[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0, incoming: { x: -40, y: 60 } },
    ];

    const split = splitSegment(partial, 0, 0.5);

    assert.isUndefined(split[0]?.outgoing);
    assert.strictEqual(splitSegment(partial, -1, 0.5), partial);
    assert.strictEqual(splitSegment(partial, 2, 0.5), partial);
    assert.strictEqual(splitSegment(partial, 0, Number.NaN), partial);
  });
});

describe("nearestOnSegment", () => {
  it("projects onto straight segments including closing segments and clamps to endpoints", () => {
    const triangle: readonly Anchor[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ];

    assert.closeTo(nearestOnSegment(triangle, 0, { x: 25, y: 40 }), 0.25, 1e-9);
    assert.equal(nearestOnSegment(triangle, 0, { x: -30, y: 5 }), 0);
    assert.equal(nearestOnSegment(triangle, 0, { x: 140, y: -10 }), 1);
    assert.closeTo(nearestOnSegment(triangle, 2, { x: 50, y: 50 }), 0.5, 1e-9);
    assert.equal(nearestOnSegment(triangle, 5, { x: 10, y: 10 }), 0);
  });

  it("recovers exact parameter t on curved segments including partial and closing segments", () => {
    const loop: readonly Anchor[] = [
      { x: 0, y: 0, incoming: { x: -30, y: 80 }, outgoing: { x: 150, y: 120 } },
      { x: 100, y: 0, incoming: { x: -150, y: 120 }, outgoing: { x: 40, y: -20 } },
      { x: 50, y: -60, outgoing: { x: -60, y: -10 } },
    ];

    const start = loop[0];
    const end = loop[1];

    assert.isDefined(start);
    assert.isDefined(end);

    for (const targetT of [0, 0.12, 0.5, 0.83, 1]) {
      const pt = evalSegment(start, end, targetT);
      const found = nearestOnSegment(loop, 0, pt);
      const foundPt = evalSegment(start, end, found);

      assert.closeTo(distance(foundPt, pt), 0, 1e-7);
    }

    const closingStart = loop[2];
    const closingEnd = loop[0];

    assert.isDefined(closingStart);
    assert.isDefined(closingEnd);

    const closingTarget = evalSegment(closingStart, closingEnd, 0.42);

    assert.closeTo(nearestOnSegment(loop, 2, closingTarget), 0.42, 1e-6);
  });

  it("finds the global minimum near zero-derivative endpoints and off-curve points", () => {
    const oneHandle: readonly Anchor[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0, incoming: { x: 0, y: 100 } },
    ];

    const start = oneHandle[0];
    const end = oneHandle[1];

    assert.isDefined(start);
    assert.isDefined(end);

    const nearStartPoint = evalSegment(start, end, 0.08);

    assert.closeTo(nearestOnSegment(oneHandle, 0, nearStartPoint), 0.08, 1e-6);

    const offCurve: Point = { x: 60, y: 80 };
    const bestT = nearestOnSegment(oneHandle, 0, offCurve);
    const bestDist = distance(evalSegment(start, end, bestT), offCurve);

    for (let step = 0; step <= 200; step += 1) {
      const probeDist = distance(evalSegment(start, end, step / 200), offCurve);

      assert.isAtMost(bestDist, probeDist + 1e-9);
    }
  });
});

describe("bendSegment", () => {
  it("gives straight segments 1/3 chord handles and moves the curve through the pointer", () => {
    const line: readonly Anchor[] = [
      { x: 0, y: 0, incoming: { x: -10, y: -5 } },
      { x: 90, y: 0, outgoing: { x: 10, y: 5 } },
    ];

    const t = 0.25;
    const delta: Point = { x: 6, y: 30 };
    const bent = bendSegment(line, 0, t, delta);
    const start = bent[0];
    const end = bent[1];

    assert.isDefined(start);
    assert.isDefined(end);
    assert.deepEqual(start.incoming, line[0]?.incoming);
    assert.deepEqual(end.outgoing, line[1]?.outgoing);
    assert.isDefined(start.outgoing);
    assert.isDefined(end.incoming);

    const expectedShiftX = delta.x / (3 * t * (1 - t));
    const expectedShiftY = delta.y / (3 * t * (1 - t));

    assert.closeTo(start.outgoing.x, 30 + expectedShiftX, 1e-9);
    assert.closeTo(start.outgoing.y, expectedShiftY, 1e-9);
    assert.closeTo(end.incoming.x, -30 + expectedShiftX, 1e-9);
    assert.closeTo(end.incoming.y, expectedShiftY, 1e-9);

    const origStart = line[0];
    const origEnd = line[1];

    assert.isDefined(origStart);
    assert.isDefined(origEnd);

    const beforePt = evalSegment(origStart, origEnd, t);
    const afterPt = evalSegment(start, end, t);

    assert.closeTo(afterPt.x, beforePt.x + delta.x, 1e-9);
    assert.closeTo(afterPt.y, beforePt.y + delta.y, 1e-9);
  });

  it("bends existing curved segments and closing segments by exact delta", () => {
    const closed: readonly Anchor[] = [
      { x: 0, y: 0, incoming: { x: -20, y: 10 }, outgoing: { x: 15, y: -25 } },
      { x: 100, y: 20 },
      { x: 40, y: 100, incoming: { x: 10, y: 20 }, outgoing: { x: -25, y: -15 } },
    ];

    const t = 0.4;
    const delta: Point = { x: -14, y: 22 };
    const beforeStart = closed[2];
    const beforeEnd = closed[0];

    assert.isDefined(beforeStart);
    assert.isDefined(beforeEnd);

    const bent = bendSegment(closed, 2, t, delta);
    const afterStart = bent[2];
    const afterEnd = bent[0];

    assert.isDefined(afterStart);
    assert.isDefined(afterEnd);
    assert.deepEqual(afterStart.incoming, beforeStart.incoming);
    assert.deepEqual(afterEnd.outgoing, beforeEnd.outgoing);

    const beforePt = evalSegment(beforeStart, beforeEnd, t);
    const afterPt = evalSegment(afterStart, afterEnd, t);

    assert.closeTo(afterPt.x, beforePt.x + delta.x, 1e-9);
    assert.closeTo(afterPt.y, beforePt.y + delta.y, 1e-9);
  });

  it("guards extreme t values against singular handle blow-up and stays VectorPath-valid", () => {
    const triangle: readonly Anchor[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 50, y: 80 },
    ];

    for (const extremeT of [-1, 0, 0.001, 0.999, 1, 2]) {
      const bent = bendSegment(triangle, 0, extremeT, { x: 0, y: 20 });
      const bounds = pathBounds(bent, true);

      const decoded = Schema.decodeSync(VectorPath)({
        width: bounds.width,
        height: bounds.height,
        closed: true,
        nodes: bent,
      });

      assert.equal(decoded.nodes.length, 3);
      assert.isBelow(Math.abs(bent[0]?.outgoing?.y ?? Infinity), 200);
      assert.isBelow(Math.abs(bent[1]?.incoming?.y ?? Infinity), 200);
    }

    assert.strictEqual(bendSegment(triangle, 0, 0.5, { x: 0, y: 0 }), triangle);
    assert.strictEqual(bendSegment(triangle, 9, 0.5, { x: 5, y: 5 }), triangle);
  });
});
