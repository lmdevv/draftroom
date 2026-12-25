import { assert, describe, it } from "vitest";
import { LayerId, newLayer, type Anchor, type Layer, type Point } from "@draftroom/core";
import { pathBounds } from "./path-geometry.ts";
import { parseContours } from "./svg-contours.ts";
import { svgOutline } from "./svg-shape.ts";

function fixture(
  kind: Layer["kind"],
  width: number,
  height: number,
  radius: Layer["radius"] = 0,
): Layer {
  const base = newLayer(LayerId.make("fixture"), kind, { x: 24, y: 36, width, height });

  return { ...base, radius };
}

function evalCubic(start: Anchor, end: Anchor, t: number): Point {
  const p0 = { x: start.x, y: start.y };

  const p1 =
    start.outgoing === undefined
      ? p0
      : { x: start.x + start.outgoing.x, y: start.y + start.outgoing.y };

  const p3 = { x: end.x, y: end.y };

  const p2 =
    end.incoming === undefined ? p3 : { x: end.x + end.incoming.x, y: end.y + end.incoming.y };

  const inv = 1 - t;

  return {
    x:
      inv * inv * inv * p0.x + 3 * inv * inv * t * p1.x + 3 * inv * t * t * p2.x + t * t * t * p3.x,
    y:
      inv * inv * inv * p0.y + 3 * inv * inv * t * p1.y + 3 * inv * t * t * p2.y + t * t * t * p3.y,
  };
}

function hasAnchor(nodes: readonly Anchor[], x: number, y: number, epsilon = 1e-6): boolean {
  return nodes.some((node) => Math.abs(node.x - x) <= epsilon && Math.abs(node.y - y) <= epsilon);
}

function parseSingleClosed(d: string | undefined) {
  assert.isDefined(d);

  const contours = parseContours(d);

  assert.isDefined(contours);
  assert.equal(contours.length, 1);

  const contour = contours[0];

  assert.isDefined(contour);
  assert.equal(contour.closed, true);

  return contour;
}

describe("svgOutline", () => {
  it("emits square outlines for zero-radius rectangles and frames across zero, positive, and negative insets", () => {
    for (const kind of ["Rectangle", "Frame"] as const) {
      const layer = fixture(kind, 120, 80, 0);
      const exact = svgOutline(layer, 0);

      assert.equal(exact, "M 0 0 L 120 0 L 120 80 L 0 80 Z");

      const exactContour = parseSingleClosed(exact);

      assert.deepEqual(exactContour.nodes, [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 80 },
        { x: 0, y: 80 },
      ]);
      assert.deepEqual(pathBounds(exactContour.nodes, true), {
        x: 0,
        y: 0,
        width: 120,
        height: 80,
      });

      // Positive inset moves inward for inside strokes; negative inset moves outward while keeping square corners.
      const inside = svgOutline(layer, 4);

      assert.equal(inside, "M 4 4 L 116 4 L 116 76 L 4 76 Z");
      assert.deepEqual(pathBounds(parseSingleClosed(inside).nodes, true), {
        x: 4,
        y: 4,
        width: 112,
        height: 72,
      });

      const outside = svgOutline(layer, -5);

      assert.equal(outside, "M -5 -5 L 125 -5 L 125 85 L -5 85 Z");
      assert.notInclude(outside ?? "", "A");
      assert.deepEqual(pathBounds(parseSingleClosed(outside).nodes, true), {
        x: -5,
        y: -5,
        width: 130,
        height: 90,
      });
    }

    // Normalize negative zero to plain zero in serialized coordinates.
    assert.equal(svgOutline(fixture("Rectangle", 40, 20, 0), -0), "M 0 0 L 40 0 L 40 20 L 0 20 Z");
  });

  it("emits concentric rounded corners for uniform radii and clamps inset radii at zero", () => {
    const layer = fixture("Rectangle", 100, 60, 12);

    assert.equal(
      svgOutline(layer, 0),
      "M 12 0 L 88 0 A 12 12 0 0 1 100 12 L 100 48 A 12 12 0 0 1 88 60 L 12 60 A 12 12 0 0 1 0 48 L 0 12 A 12 12 0 0 1 12 0 Z",
    );

    // Inside stroke centerline (inset = 3): radius shrinks to 9 while keeping the same corner arc centers (12,12), (88,12), (88,48), (12,48).
    const inside = svgOutline(layer, 3);

    assert.equal(
      inside,
      "M 12 3 L 88 3 A 9 9 0 0 1 97 12 L 97 48 A 9 9 0 0 1 88 57 L 12 57 A 9 9 0 0 1 3 48 L 3 12 A 9 9 0 0 1 12 3 Z",
    );

    const insideContour = parseSingleClosed(inside);
    const insideBounds = pathBounds(insideContour.nodes, true);

    assert.closeTo(insideBounds.x, 3, 1e-5);
    assert.closeTo(insideBounds.y, 3, 1e-5);
    assert.closeTo(insideBounds.width, 94, 1e-5);
    assert.closeTo(insideBounds.height, 54, 1e-5);

    // Verify top-right quarter arc midpoint sits at radius 9 from center (88, 12).
    const trStart = insideContour.nodes[1];
    const trEnd = insideContour.nodes[2];

    assert.isDefined(trStart);
    assert.isDefined(trEnd);

    const trMid = evalCubic(trStart, trEnd, 0.5);

    assert.closeTo(trMid.x, 88 + 9 * Math.SQRT1_2, 1e-3);
    assert.closeTo(trMid.y, 12 - 9 * Math.SQRT1_2, 1e-3);

    // Outside stroke centerline (inset = -4): positive radius grows to 16 around the same corner centers.
    const outside = svgOutline(layer, -4);

    assert.equal(
      outside,
      "M 12 -4 L 88 -4 A 16 16 0 0 1 104 12 L 104 48 A 16 16 0 0 1 88 64 L 12 64 A 16 16 0 0 1 -4 48 L -4 12 A 16 16 0 0 1 12 -4 Z",
    );

    const outsideBounds = pathBounds(parseSingleClosed(outside).nodes, true);

    assert.closeTo(outsideBounds.x, -4, 1e-5);
    assert.closeTo(outsideBounds.y, -4, 1e-5);
    assert.closeTo(outsideBounds.width, 108, 1e-5);
    assert.closeTo(outsideBounds.height, 68, 1e-5);

    // Once inset reaches or exceeds the radius, corners clamp cleanly to square vertices.
    assert.equal(svgOutline(layer, 12), "M 12 12 L 88 12 L 88 48 L 12 48 Z");
    assert.equal(svgOutline(layer, 15), "M 15 15 L 85 15 L 85 45 L 15 45 Z");
  });

  it("supports independent corner radii while preserving zero corners and single-corner closures", () => {
    const mixed = fixture("Frame", 100, 60, {
      topLeft: 10,
      topRight: 0,
      bottomRight: 20,
      bottomLeft: 0,
    });

    assert.equal(
      svgOutline(mixed, 0),
      "M 10 0 L 100 0 L 100 40 A 20 20 0 0 1 80 60 L 0 60 L 0 10 A 10 10 0 0 1 10 0 Z",
    );

    // Negative inset grows positive radii (+5) while leaving zero corners sharp.
    const outset = svgOutline(mixed, -5);

    assert.equal(
      outset,
      "M 10 -5 L 105 -5 L 105 40 A 25 25 0 0 1 80 65 L -5 65 L -5 10 A 15 15 0 0 1 10 -5 Z",
    );

    const outsetBounds = pathBounds(parseSingleClosed(outset).nodes, true);

    assert.closeTo(outsetBounds.x, -5, 1e-5);
    assert.closeTo(outsetBounds.y, -5, 1e-5);
    assert.closeTo(outsetBounds.width, 110, 1e-5);
    assert.closeTo(outsetBounds.height, 70, 1e-5);

    // Positive inset clamps topLeft (10 - 12 -> 0) to sharp while keeping bottomRight curved (20 - 12 = 8).
    assert.equal(svgOutline(mixed, 12), "M 12 12 L 88 12 L 88 40 A 8 8 0 0 1 80 48 L 12 48 Z");

    // Single-corner variants exercise every closing edge branch without redundant lines.
    const bottomLeftOnly = fixture("Rectangle", 80, 50, {
      topLeft: 0,
      topRight: 0,
      bottomRight: 0,
      bottomLeft: 15,
    });

    assert.equal(
      svgOutline(bottomLeftOnly, 0),
      "M 0 0 L 80 0 L 80 50 L 15 50 A 15 15 0 0 1 0 35 Z",
    );

    const blBounds = pathBounds(parseSingleClosed(svgOutline(bottomLeftOnly, 0)).nodes, true);

    assert.closeTo(blBounds.x, 0, 1e-5);
    assert.closeTo(blBounds.y, 0, 1e-5);
    assert.closeTo(blBounds.width, 80, 1e-5);
    assert.closeTo(blBounds.height, 50, 1e-5);
  });

  it("applies CSS shared radius normalization before inset and re-normalizes after inset when required", () => {
    // Oversized uniform radius normalizes into a pill omitting zero-length side edges.
    const pill = fixture("Rectangle", 100, 40, 200);

    assert.equal(
      svgOutline(pill, 0),
      "M 20 0 L 80 0 A 20 20 0 0 1 100 20 A 20 20 0 0 1 80 40 L 20 40 A 20 20 0 0 1 0 20 A 20 20 0 0 1 20 0 Z",
    );
    assert.equal(
      svgOutline(pill, 5),
      "M 20 5 L 80 5 A 15 15 0 0 1 95 20 A 15 15 0 0 1 80 35 L 20 35 A 15 15 0 0 1 5 20 A 15 15 0 0 1 20 5 Z",
    );

    // One oversized top pair scales all four corners by the shared CSS factor f = 100 / (80 + 40) = 5/6.
    const sharedTop = fixture("Rectangle", 100, 80, {
      topLeft: 80,
      topRight: 40,
      bottomRight: 20,
      bottomLeft: 0,
    });

    const sharedTopContour = parseSingleClosed(svgOutline(sharedTop, 0));
    const sharedTopBounds = pathBounds(sharedTopContour.nodes, true);

    assert.closeTo(sharedTopBounds.x, 0, 1e-5);
    assert.closeTo(sharedTopBounds.y, 0, 1e-5);
    assert.closeTo(sharedTopBounds.width, 100, 1e-5);
    assert.closeTo(sharedTopBounds.height, 80, 1e-5);

    // Top-left and top-right arcs meet directly at x = 80 * (5/6) = 200/3, y = 0.
    assert.isTrue(hasAnchor(sharedTopContour.nodes, 200 / 3, 0));
    assert.isTrue(hasAnchor(sharedTopContour.nodes, 100, 100 / 3));

    // Bottom-right was also scaled by 5/6 -> 20 * 5/6 = 50/3, so its arc runs from (100, 80 - 50/3) to (100 - 50/3, 80).
    assert.isTrue(hasAnchor(sharedTopContour.nodes, 100, 80 - 50 / 3));
    assert.isTrue(hasAnchor(sharedTopContour.nodes, 100 - 50 / 3, 80));
    assert.isTrue(hasAnchor(sharedTopContour.nodes, 0, 80));
    assert.isTrue(hasAnchor(sharedTopContour.nodes, 0, 200 / 3));

    // When the vertical side is tighter (60 / 80 = 0.75 < 100 / 120), that shared factor governs all four corners.
    const sharedLeft = fixture("Rectangle", 100, 60, {
      topLeft: 80,
      topRight: 40,
      bottomRight: 20,
      bottomLeft: 0,
    });

    const sharedLeftContour = parseSingleClosed(svgOutline(sharedLeft, 0));

    assert.isTrue(hasAnchor(sharedLeftContour.nodes, 60, 0));
    assert.isTrue(hasAnchor(sharedLeftContour.nodes, 70, 0));
    assert.isTrue(hasAnchor(sharedLeftContour.nodes, 100, 30));
    assert.isTrue(hasAnchor(sharedLeftContour.nodes, 100, 45));
    assert.isTrue(hasAnchor(sharedLeftContour.nodes, 85, 60));
    assert.isTrue(hasAnchor(sharedLeftContour.nodes, 0, 60));

    // Re-normalization after positive inset: single 100px corner on 100x100 becomes 90px on 80x80 and must clamp to 80px.
    const quarter = fixture("Rectangle", 100, 100, {
      topLeft: 100,
      topRight: 0,
      bottomRight: 0,
      bottomLeft: 0,
    });

    assert.equal(svgOutline(quarter, 0), "M 100 0 L 100 100 L 0 100 A 100 100 0 0 1 100 0 Z");
    assert.equal(svgOutline(quarter, 10), "M 90 10 L 90 90 L 10 90 A 80 80 0 0 1 90 10 Z");

    const quarterBounds = pathBounds(parseSingleClosed(svgOutline(quarter, 10)).nodes, true);

    assert.closeTo(quarterBounds.x, 10, 1e-5);
    assert.closeTo(quarterBounds.y, 10, 1e-5);
    assert.closeTo(quarterBounds.width, 80, 1e-5);
    assert.closeTo(quarterBounds.height, 80, 1e-5);

    // Double normalization: 100x40 with (80, 20, 0, 0) normalizes to (40, 10, 0, 0), inset 5 -> (35, 5, 0, 0) on 90x30 -> re-normalizes by 30/35 to (30, 30/7, 0, 0).
    const doubleNorm = fixture("Rectangle", 100, 40, {
      topLeft: 80,
      topRight: 20,
      bottomRight: 0,
      bottomLeft: 0,
    });

    const doubleContour = parseSingleClosed(svgOutline(doubleNorm, 5));
    const doubleBounds = pathBounds(doubleContour.nodes, true);

    assert.closeTo(doubleBounds.x, 5, 1e-5);
    assert.closeTo(doubleBounds.y, 5, 1e-5);
    assert.closeTo(doubleBounds.width, 90, 1e-5);
    assert.closeTo(doubleBounds.height, 30, 1e-5);
    assert.closeTo(doubleContour.nodes[0]?.x ?? NaN, 35, 1e-6);
    assert.closeTo(doubleContour.nodes[1]?.x ?? NaN, 95 - 30 / 7, 1e-6);

    // Opposite full-size corners form a closed two-arc lens without degenerate lines.
    const lens = fixture("Rectangle", 100, 100, {
      topLeft: 0,
      topRight: 100,
      bottomRight: 0,
      bottomLeft: 100,
    });

    assert.equal(svgOutline(lens, 0), "M 0 0 A 100 100 0 0 1 100 100 A 100 100 0 0 1 0 0 Z");

    const lensBounds = pathBounds(parseSingleClosed(svgOutline(lens, 0)).nodes, true);

    assert.closeTo(lensBounds.x, 0, 1e-5);
    assert.closeTo(lensBounds.y, 0, 1e-5);
    assert.closeTo(lensBounds.width, 100, 1e-5);
    assert.closeTo(lensBounds.height, 100, 1e-5);

    // Floating-point sum overshoot (0.1 + 0.2 > 0.3) never emits a backwards top edge.
    const tinyFloat = fixture("Rectangle", 0.3, 10, {
      topLeft: 1,
      topRight: 2,
      bottomRight: 0,
      bottomLeft: 0,
    });

    const tinyPath = svgOutline(tinyFloat, 0);

    assert.isDefined(tinyPath);
    assert.notInclude(tinyPath, "L 0.099999");
    parseSingleClosed(tinyPath);
  });

  it("emits two-arc ellipses matching cardinal points, ellipse equation, and stroke insets", () => {
    // Radius property on an Ellipse layer does not alter its outline.
    const ellipse = fixture("Ellipse", 160, 80, 14);
    const exact = svgOutline(ellipse, 0);

    assert.equal(exact, "M 80 0 A 80 40 0 1 1 80 80 A 80 40 0 1 1 80 0 Z");

    const exactContour = parseSingleClosed(exact);

    assert.equal(exactContour.nodes.length, 4);
    assert.closeTo(exactContour.nodes[0]?.x ?? NaN, 80, 1e-6);
    assert.closeTo(exactContour.nodes[0]?.y ?? NaN, 0, 1e-6);
    assert.closeTo(exactContour.nodes[1]?.x ?? NaN, 160, 1e-6);
    assert.closeTo(exactContour.nodes[1]?.y ?? NaN, 40, 1e-6);
    assert.closeTo(exactContour.nodes[2]?.x ?? NaN, 80, 1e-6);
    assert.closeTo(exactContour.nodes[2]?.y ?? NaN, 80, 1e-6);
    assert.closeTo(exactContour.nodes[3]?.x ?? NaN, 0, 1e-6);
    assert.closeTo(exactContour.nodes[3]?.y ?? NaN, 40, 1e-6);

    const exactBounds = pathBounds(exactContour.nodes, true);

    assert.closeTo(exactBounds.x, 0, 1e-5);
    assert.closeTo(exactBounds.y, 0, 1e-5);
    assert.closeTo(exactBounds.width, 160, 1e-5);
    assert.closeTo(exactBounds.height, 80, 1e-5);

    // Every quarter-arc midpoint lies on the ellipse ((x - cx)/rx)^2 + ((y - cy)/ry)^2 = 1.
    for (let index = 0; index < exactContour.nodes.length; index += 1) {
      const start = exactContour.nodes[index];
      const end = exactContour.nodes[(index + 1) % exactContour.nodes.length];

      assert.isDefined(start);
      assert.isDefined(end);

      const mid = evalCubic(start, end, 0.5);
      const norm = ((mid.x - 80) / 80) ** 2 + ((mid.y - 40) / 40) ** 2;

      assert.closeTo(norm, 1, 1e-3);
    }

    // Positive inset shrinks both semi-axes; negative inset expands both around the same center.
    const inside = svgOutline(ellipse, 6);

    assert.equal(inside, "M 80 6 A 74 34 0 1 1 80 74 A 74 34 0 1 1 80 6 Z");

    const insideBounds = pathBounds(parseSingleClosed(inside).nodes, true);

    assert.closeTo(insideBounds.x, 6, 1e-5);
    assert.closeTo(insideBounds.y, 6, 1e-5);
    assert.closeTo(insideBounds.width, 148, 1e-5);
    assert.closeTo(insideBounds.height, 68, 1e-5);

    const outside = svgOutline(ellipse, -4);

    assert.equal(outside, "M 80 -4 A 84 44 0 1 1 80 84 A 84 44 0 1 1 80 -4 Z");

    const outsideBounds = pathBounds(parseSingleClosed(outside).nodes, true);

    assert.closeTo(outsideBounds.x, -4, 1e-5);
    assert.closeTo(outsideBounds.y, -4, 1e-5);
    assert.closeTo(outsideBounds.width, 168, 1e-5);
    assert.closeTo(outsideBounds.height, 88, 1e-5);
  });

  it("returns undefined for unsupported kinds, collapsed boxes, and non-finite inputs", () => {
    assert.isUndefined(svgOutline(fixture("Text", 120, 40), 0));
    assert.isUndefined(svgOutline(fixture("Path", 120, 40), 0));

    const rect = fixture("Rectangle", 100, 60, 12);
    const ellipse = fixture("Ellipse", 100, 60);

    // Inset colliding with or surpassing the shorter half-axis collapses the outline.
    assert.isUndefined(svgOutline(rect, 30));
    assert.isUndefined(svgOutline(rect, 35));
    assert.isUndefined(svgOutline(ellipse, 30));
    assert.isUndefined(svgOutline(ellipse, 50));

    // Collapsed source dimensions remain invalid even with a negative inset.
    assert.isUndefined(svgOutline({ ...rect, width: 0 }, 0));
    assert.isUndefined(svgOutline({ ...rect, width: 0 }, -10));
    assert.isUndefined(svgOutline({ ...rect, height: -5 }, -10));

    // Non-finite dimensions, insets, radii, and overflowing outsets return undefined.
    assert.isUndefined(svgOutline(rect, Number.NaN));
    assert.isUndefined(svgOutline(rect, Number.POSITIVE_INFINITY));
    assert.isUndefined(svgOutline(rect, Number.NEGATIVE_INFINITY));
    assert.isUndefined(svgOutline({ ...rect, width: Number.NaN }, 0));
    assert.isUndefined(svgOutline({ ...rect, height: Number.POSITIVE_INFINITY }, 0));
    assert.isUndefined(svgOutline({ ...rect, radius: Number.NaN }, 0));
    assert.isUndefined(
      svgOutline(
        {
          ...rect,
          radius: { topLeft: 4, topRight: Number.POSITIVE_INFINITY, bottomRight: 0, bottomLeft: 0 },
        },
        0,
      ),
    );
    assert.isUndefined(svgOutline({ ...rect, radius: -4 }, 0));
    assert.isUndefined(svgOutline({ ...rect, width: Number.MAX_VALUE }, -Number.MAX_VALUE));
  });

  it("produces parseable closed contours with exact bounding boxes across mixed geometries and insets", () => {
    const radii: readonly Layer["radius"][] = [
      0,
      8,
      25,
      120,
      { topLeft: 0, topRight: 18, bottomRight: 6, bottomLeft: 32 },
      { topLeft: 90, topRight: 0, bottomRight: 90, bottomLeft: 0 },
      { topLeft: 1e308, topRight: 1e308, bottomRight: 0, bottomLeft: 0 },
    ];

    const insets = [-6, -1.5, 0, 2.5, 10];
    const kinds = ["Rectangle", "Frame", "Ellipse"] as const;

    for (const kind of kinds) {
      for (const radius of radii) {
        for (const inset of insets) {
          const layer = fixture(kind, 90, 50, radius);
          const d = svgOutline(layer, inset);
          const contour = parseSingleClosed(d);
          const bounds = pathBounds(contour.nodes, true);

          assert.closeTo(bounds.x, inset, 1e-4);
          assert.closeTo(bounds.y, inset, 1e-4);
          assert.closeTo(bounds.width, 90 - 2 * inset, 1e-4);
          assert.closeTo(bounds.height, 50 - 2 * inset, 1e-4);
        }
      }
    }
  });
});
