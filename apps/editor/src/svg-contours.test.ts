import { assert, describe, it } from "vitest";
import { Schema } from "effect";
import { LayerId, VectorPath, type Anchor, type Point } from "@draftroom/core";
import { pathBounds, pathData } from "./path-geometry.ts";
import { drawPath, type Contour } from "./pen-motion.ts";
import { parseContours } from "./svg-contours.ts";

function evalCubic(start: Anchor, end: Anchor, t: number): Point {
  const out = start.outgoing;
  const inc = end.incoming;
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

function evalQuad(p0: Point, p1: Point, p2: Point, t: number): Point {
  const inv = 1 - t;

  return {
    x: inv * inv * p0.x + 2 * inv * t * p1.x + t * t * p2.x,
    y: inv * inv * p0.y + 2 * inv * t * p1.y + t * t * p2.y,
  };
}

function assertValidVectorPath(contour: Contour): VectorPath {
  const box = pathBounds(contour.nodes, contour.closed);

  return Schema.decodeSync(VectorPath)({
    width: box.width,
    height: box.height,
    closed: contour.closed,
    nodes: contour.nodes,
  });
}

describe("parseContours", () => {
  it("round-trips open and closed paths produced by pathData including partial and closing curves", () => {
    const cases: readonly Contour[] = [
      {
        closed: false,
        nodes: [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 50, y: 40 },
        ],
      },
      {
        closed: false,
        nodes: [
          { x: 10, y: 20, outgoing: { x: 15, y: -10 } },
          { x: 60, y: 20, incoming: { x: -5, y: 12 } },
          { x: 100, y: 50, incoming: { x: -20, y: 0 } },
        ],
      },
      {
        closed: true,
        nodes: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 50, y: 80 },
        ],
      },
      {
        closed: true,
        nodes: [
          { x: 0, y: 0, incoming: { x: -10, y: 20 }, outgoing: { x: 25, y: -15 } },
          { x: 100, y: 0, incoming: { x: -12, y: 8 } },
          { x: 50, y: 80, outgoing: { x: -30, y: 10 } },
        ],
      },
      {
        closed: false,
        nodes: [
          { x: -40, y: -20, outgoing: { x: 20, y: 0 } },
          { x: 60, y: -20, incoming: { x: -20, y: 0 } },
        ],
      },
    ];

    for (const expected of cases) {
      const encoded = pathData(expected.nodes, expected.closed);
      const parsed = parseContours(encoded);

      assert.isDefined(parsed);
      assert.equal(parsed.length, 1);
      assert.deepEqual(parsed[0], expected);

      const contour = parsed[0];

      assert.isDefined(contour);
      assertValidVectorPath(contour);
      assert.equal(pathData(contour.nodes, contour.closed), encoded);
    }
  });

  it("handles absolute and relative M, L, H, V, implicit moveto pairs, and negative zero normalization", () => {
    const parsed = parseContours("m -0 -0 40 0 h 20 v 30 H 10 V -10 l -10 10 z");

    assert.isDefined(parsed);
    assert.equal(parsed.length, 1);

    const contour = parsed[0];

    assert.isDefined(contour);
    assert.equal(contour.closed, true);
    assert.deepEqual(contour.nodes, [
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 30 },
      { x: 10, y: 30 },
      { x: 10, y: -10 },
    ]);
    assert.isTrue(Object.is(contour.nodes[0]?.x, 0));
    assert.isTrue(Object.is(contour.nodes[0]?.y, 0));
    assertValidVectorPath(contour);
  });

  it("handles cubic C/c and shorthand S/s including reflection reset after non-cubic commands", () => {
    const smooth = parseContours("M 0 0 C 0 50 50 100 100 100 s 100 -50 100 -100");

    assert.isDefined(smooth);
    assert.deepEqual(smooth, [
      {
        closed: false,
        nodes: [
          { x: 0, y: 0, outgoing: { x: 0, y: 50 } },
          { x: 100, y: 100, incoming: { x: -50, y: 0 }, outgoing: { x: 50, y: 0 } },
          { x: 200, y: 0, incoming: { x: 0, y: 50 } },
        ],
      },
    ]);

    // S after Q must NOT reflect Q's control point; its first control point equals the current anchor.
    const quadThenSmooth = parseContours("M 0 0 Q 50 100 100 0 S 150 -80 200 0");

    assert.isDefined(quadThenSmooth);

    const contour = quadThenSmooth[0];

    assert.isDefined(contour);
    assert.equal(contour.nodes.length, 3);
    assert.isUndefined(contour.nodes[1]?.outgoing);
    assert.deepEqual(contour.nodes[2]?.incoming, { x: -50, y: -80 });
  });

  it("elevates quadratic Q/q and smooth quadratic T/t to exact equivalent cubics", () => {
    const parsed = parseContours("M 0 0 Q 50 100 100 0 T 200 0");

    assert.isDefined(parsed);

    const contour = parsed[0];

    assert.isDefined(contour);
    assert.equal(contour.closed, false);
    assert.equal(contour.nodes.length, 3);

    const n0 = contour.nodes[0];
    const n1 = contour.nodes[1];
    const n2 = contour.nodes[2];

    assert.isDefined(n0);
    assert.isDefined(n1);
    assert.isDefined(n2);

    for (let step = 0; step <= 20; step += 1) {
      const t = step / 20;
      const expectedFirst = evalQuad({ x: 0, y: 0 }, { x: 50, y: 100 }, { x: 100, y: 0 }, t);
      const actualFirst = evalCubic(n0, n1, t);

      assert.closeTo(actualFirst.x, expectedFirst.x, 1e-9);
      assert.closeTo(actualFirst.y, expectedFirst.y, 1e-9);

      const expectedSecond = evalQuad({ x: 100, y: 0 }, { x: 150, y: -100 }, { x: 200, y: 0 }, t);
      const actualSecond = evalCubic(n1, n2, t);

      assert.closeTo(actualSecond.x, expectedSecond.x, 1e-9);
      assert.closeTo(actualSecond.y, expectedSecond.y, 1e-9);
    }

    assertValidVectorPath(contour);

    // T after C does not reflect C's control point; its quadratic control point equals current point.
    const cubicThenSmoothQuad = parseContours("M 0 0 C 0 40 40 40 60 0 T 120 30");

    assert.isDefined(cubicThenSmoothQuad);

    const mixed = cubicThenSmoothQuad[0];

    assert.isDefined(mixed);
    assert.equal(mixed.nodes.length, 3);
    assert.isUndefined(mixed.nodes[1]?.outgoing);
    assert.closeTo(mixed.nodes[2]?.incoming?.x ?? NaN, -40, 1e-9);
    assert.closeTo(mixed.nodes[2]?.incoming?.y ?? NaN, -20, 1e-9);
    assertValidVectorPath(mixed);
  });

  it("converts elliptical arcs A/a including circles, compact flags, zero-radius lines, and omitted zero-length arcs", () => {
    const circle = parseContours("M 50 0 A 50 50 0 1 0 50 100 A 50 50 0 1 0 50 0 Z");

    assert.isDefined(circle);
    assert.equal(circle.length, 1);

    const circleContour = circle[0];

    assert.isDefined(circleContour);
    assert.equal(circleContour.closed, true);
    assert.equal(circleContour.nodes.length, 4);
    assertValidVectorPath(circleContour);

    const bounds = pathBounds(circleContour.nodes, true);

    assert.closeTo(bounds.x, 0, 1e-6);
    assert.closeTo(bounds.y, 0, 1e-6);
    assert.closeTo(bounds.width, 100, 1e-6);
    assert.closeTo(bounds.height, 100, 1e-6);

    // Compact arc flags (01 without separator), zero-radius arc -> straight line, zero-length arc -> omitted.
    const mixedArcs = parseContours("M 0 0 a 25 25 0 0150 0 A 0 20 0 0 1 80 0 A 10 10 0 0 1 80 0");

    assert.isDefined(mixedArcs);

    const mixed = mixedArcs[0];

    assert.isDefined(mixed);
    assert.equal(mixed.closed, false);
    assert.closeTo(mixed.nodes[mixed.nodes.length - 1]?.x ?? NaN, 80, 1e-9);
    assert.closeTo(mixed.nodes[mixed.nodes.length - 1]?.y ?? NaN, 0, 1e-9);
    assert.isUndefined(mixed.nodes[mixed.nodes.length - 1]?.incoming);
    assert.isUndefined(mixed.nodes[mixed.nodes.length - 2]?.outgoing);

    // Rotated elliptical large arc with non-zero x-axis rotation lands on its exact target endpoint.
    const rotated = parseContours("M 0 0 A 40 20 30 1 1 50 10");

    assert.isDefined(rotated);

    const rotatedContour = rotated[0];

    assert.isDefined(rotatedContour);
    assert.equal(rotatedContour.closed, false);
    assert.isAtLeast(rotatedContour.nodes.length, 3);
    assert.closeTo(rotatedContour.nodes[0]?.x ?? NaN, 0, 1e-9);
    assert.closeTo(rotatedContour.nodes[0]?.y ?? NaN, 0, 1e-9);
    assert.closeTo(rotatedContour.nodes[rotatedContour.nodes.length - 1]?.x ?? NaN, 50, 1e-9);
    assert.closeTo(rotatedContour.nodes[rotatedContour.nodes.length - 1]?.y ?? NaN, 10, 1e-9);
    assertValidVectorPath(rotatedContour);
  });

  it("trims repeated first point on Z while preserving incoming handles, including floating-point drift", () => {
    const drifted = parseContours("M 0.1 0.2 l 0.2 0 l 0 0.3 c -0.1 0.1 -0.2 0.1 -0.2 -0.3 z");

    assert.isDefined(drifted);

    const contour = drifted[0];

    assert.isDefined(contour);
    assert.equal(contour.closed, true);
    assert.equal(contour.nodes.length, 3);
    assert.closeTo(contour.nodes[0]?.x ?? NaN, 0.1, 1e-12);
    assert.closeTo(contour.nodes[0]?.y ?? NaN, 0.2, 1e-12);
    assert.isDefined(contour.nodes[0]?.incoming);
    assert.closeTo(contour.nodes[0].incoming.x, 0, 1e-12);
    assert.closeTo(contour.nodes[0].incoming.y, 0.4, 1e-12);
    assertValidVectorPath(contour);

    // Explicit L returning to first point trims cleanly; open path returning to start does NOT trim.
    const explicitClose = parseContours("M 0 0 L 10 0 L 5 10 L 0 0 Z");

    assert.isDefined(explicitClose);
    assert.equal(explicitClose[0]?.closed, true);
    assert.equal(explicitClose[0]?.nodes.length, 3);

    const openLoop = parseContours("M 0 0 L 10 0 L 0 0");

    assert.isDefined(openLoop);
    assert.equal(openLoop[0]?.closed, false);
    assert.equal(openLoop[0]?.nodes.length, 3);

    // Redundant zero-length L after a closing curve does not erase the incoming handle before Z.
    const redundantClose = parseContours("M 0 0 L 10 0 C 10 20 0 20 0 0 L 0 0 Z");

    assert.isDefined(redundantClose);

    const redundantContour = redundantClose[0];

    assert.isDefined(redundantContour);
    assert.equal(redundantContour.closed, true);
    assert.equal(redundantContour.nodes.length, 3);
    assert.isDefined(redundantContour.nodes[0]?.incoming);
    assertValidVectorPath(redundantContour);
  });

  it("splits a curved segment at 0.5 for two-anchor closed curves while preserving exact geometry", () => {
    // Both segments curved (oval/lens).
    const lens = parseContours("M 0 50 C 0 0 100 0 100 50 C 100 100 0 100 0 50 Z");

    assert.isDefined(lens);

    const lensContour = lens[0];

    assert.isDefined(lensContour);
    assert.equal(lensContour.closed, true);
    assert.equal(lensContour.nodes.length, 3);
    assertValidVectorPath(lensContour);

    const lensBounds = pathBounds(lensContour.nodes, true);

    assert.closeTo(lensBounds.x, 0, 1e-9);
    assert.closeTo(lensBounds.y, 12.5, 1e-9);
    assert.closeTo(lensBounds.width, 100, 1e-9);
    assert.closeTo(lensBounds.height, 75, 1e-9);

    // Only segment 0 curved (D-shape with straight closing chord).
    const topArch = parseContours("M 0 0 C 0 100 100 100 100 0 Z");

    assert.isDefined(topArch);

    const topArchContour = topArch[0];

    assert.isDefined(topArchContour);
    assert.equal(topArchContour.closed, true);
    assert.equal(topArchContour.nodes.length, 3);
    assertValidVectorPath(topArchContour);

    const topBounds = pathBounds(topArchContour.nodes, true);

    assert.closeTo(topBounds.x, 0, 1e-9);
    assert.closeTo(topBounds.y, 0, 1e-9);
    assert.closeTo(topBounds.width, 100, 1e-9);
    assert.closeTo(topBounds.height, 75, 1e-9);

    // Only closing segment 1 curved.
    const bottomArch = parseContours("M 0 0 L 100 0 C 100 100 0 100 0 0 Z");

    assert.isDefined(bottomArch);

    const bottomArchContour = bottomArch[0];

    assert.isDefined(bottomArchContour);
    assert.equal(bottomArchContour.closed, true);
    assert.equal(bottomArchContour.nodes.length, 3);
    assertValidVectorPath(bottomArchContour);

    const bottomBounds = pathBounds(bottomArchContour.nodes, true);

    assert.closeTo(bottomBounds.x, 0, 1e-9);
    assert.closeTo(bottomBounds.y, 0, 1e-9);
    assert.closeTo(bottomBounds.width, 100, 1e-9);
    assert.closeTo(bottomBounds.height, 75, 1e-9);

    // Single 90-degree arc closed with Z.
    const arcWedge = parseContours("M 0 0 A 50 50 0 0 1 50 50 Z");

    assert.isDefined(arcWedge);

    const wedgeContour = arcWedge[0];

    assert.isDefined(wedgeContour);
    assert.equal(wedgeContour.closed, true);
    assert.equal(wedgeContour.nodes.length, 3);
    assertValidVectorPath(wedgeContour);
  });

  it("parses compound subpaths including relative moveto and drawing commands after Z", () => {
    const parsed = parseContours("M 10 20 L 50 20 L 30 60 Z m 5 5 l 40 0 l -20 30 z L 0 0");

    assert.isDefined(parsed);
    assert.equal(parsed.length, 3);

    assert.deepEqual(parsed[0], {
      closed: true,
      nodes: [
        { x: 10, y: 20 },
        { x: 50, y: 20 },
        { x: 30, y: 60 },
      ],
    });

    // Relative m after Z moves from the previous subpath start (10, 20) -> (15, 25).
    assert.deepEqual(parsed[1], {
      closed: true,
      nodes: [
        { x: 15, y: 25 },
        { x: 55, y: 25 },
        { x: 35, y: 55 },
      ],
    });

    // Drawing command right after z starts at the previous subpath start (15, 25).
    assert.deepEqual(parsed[2], {
      closed: false,
      nodes: [
        { x: 15, y: 25 },
        { x: 0, y: 0 },
      ],
    });

    const layerId = Schema.decodeSync(LayerId)("layer-1");

    for (const contour of parsed) {
      const layer = drawPath(layerId, null, contour);

      assert.equal(layer.fillEnabled, contour.closed);
      assert.isDefined(layer.path);
      Schema.decodeSync(VectorPath)(layer.path);
    }
  });

  it("rejects empty, malformed, non-finite, incomplete, or partially degenerate inputs without partial output", () => {
    const invalidInputs = [
      "",
      "   \t\n  ",
      "L 10 10",
      "H 10",
      "V 10",
      "Z",
      "C 0 0 10 10 20 20",
      "10 20",
      "10 20 M 0 0 L 10 10",
      ".5 M 0 0 L 10 10",
      "-1 M 0 0 L 10 10",
      "M 0 0 L 10 0 L 5 5 Z 10",
      "M 0 0 L 10 0 L 5 5 Z -",
      "M 0 0 L 10 0 L 5 5 Z,",
      "M 0 0 L 10 0 L 5 5 Z 10 M 0 0 L 10 10",
      "M",
      "M 0",
      "M 0 0 L",
      "M 0 0 L 10",
      "M 0 0 H",
      "M 0 0 V",
      "M 0 0 C 1 2 3 4 5",
      "M 0 0 S 1 2 3",
      "M 0 0 Q 1 2 3",
      "M 0 0 T 1",
      "M 0 0 A 10 10 0 0 1 20",
      "M 0 0 A 10 10 0 2 1 20 20",
      "M 0 0 A -10 10 0 0 1 20 20",
      "M 0 0 X 10 10",
      "M 0,,0 L 10 10",
      "M 0 0 L 10 10,",
      "M 0 0, L 10 10",
      "M 0 0 L NaN 10",
      "M 0 0 L Infinity 10",
      "M 0 0 L 1e999 10",
      "M 0 0 L 1e308 0 l 1e308 0",
      "M -1e308 0 C 1e308 0 0 0 10 0",
      "M 0 0 A 1e308 1e308 0 0 1 10 10",
      "M 0 0",
      "M 0 0 Z",
      "M 0 0 L 0 0",
      "M 0 0 L 10 0 Z",
      "M 0 0 L 10 0 L 0 0 Z",
      "M 0 0 L 10 0 L 10 10 Z Z",
      // Valid subpath combined with degenerate or incomplete subpath must not return partial output.
      "M 0 0 L 10 0 L 10 10 Z M 20 20",
      "M 0 0 M 10 10 L 20 20",
      "M 0 0 L 10 0 L 10 10 Z M 20 20 L 30 20 Z",
      "M 0 0 L 10 0 L 10 10 Z M 20 20 L 30",
    ];

    for (const input of invalidInputs) {
      assert.isUndefined(
        parseContours(input),
        `expected undefined for input: ${JSON.stringify(input)}`,
      );
    }
  });
});
