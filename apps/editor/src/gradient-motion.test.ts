import { assert, describe, it } from "vitest";
import type { Point } from "@draftroom/core";
import { isSizedRadial, type Gradient } from "./gradients.ts";
import { dragGradient, gradientTrack, type GradientHandle } from "./gradient-motion.ts";

const defaultOptions = { shift: false, free: false } as const;

const freeOptions = { shift: false, free: true } as const;

const shiftOptions = { shift: true, free: false } as const;

const twoStops = [
  { position: 0, color: "#ff3366", opacity: 1 },
  { position: 100, color: "#112233", opacity: 1 },
] as const;

const threeStops = [
  { position: 0, color: "#ff3366", opacity: 1 },
  { position: 50, color: "#ffaa00", opacity: 0.75 },
  { position: 100, color: "#112233", opacity: 1 },
] as const;

const linear: Gradient = { kind: "linear", angle: 90, stops: threeStops };

const radialCircle: Gradient = {
  kind: "radial",
  contour: "circle",
  x: 50,
  y: 50,
  stops: threeStops,
};

const radialEllipse: Gradient = {
  kind: "radial",
  contour: "ellipse",
  x: 25,
  y: 75,
  stops: twoStops,
};

const conic: Gradient = { kind: "conic", angle: 0, x: 50, y: 50, stops: threeStops };

function drag(
  fill: Gradient,
  handle: GradientHandle,
  point: Point,
  options: { shift: boolean; free: boolean } = defaultOptions,
) {
  return dragGradient(fill, 200, 100, 1, handle, point, options);
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function pointOnRay(center: Point, angleDeg: number, radius: number): Point {
  const rad = (angleDeg * Math.PI) / 180;

  return { x: center.x + Math.sin(rad) * radius, y: center.y - Math.cos(rad) * radius };
}

function assertAllFinite(track: ReturnType<typeof gradientTrack>): void {
  for (const pt of [track.start, track.end, track.center, ...track.stops]) {
    assert.isTrue(Number.isFinite(pt.x));
    assert.isTrue(Number.isFinite(pt.y));
  }

  if (track.angle !== undefined) {
    assert.isTrue(Number.isFinite(track.angle.x));
    assert.isTrue(Number.isFinite(track.angle.y));
  }

  assert.isTrue(Number.isFinite(track.radius));
}

const centerTo = (fill: Gradient, y: number) =>
  dragGradient(fill, 120, 80, 1, { kind: "center" }, { x: 60, y }, defaultOptions).fill;

describe("gradientTrack", () => {
  it("projects linear tracks on non-square boxes with CSS gradient line length", () => {
    const horizontal = gradientTrack(linear, 200, 100, 1);
    assert.deepEqual(horizontal.center, { x: 100, y: 50 });
    assert.deepEqual(horizontal.start, { x: 0, y: 50 });
    assert.deepEqual(horizontal.end, { x: 200, y: 50 });
    assert.equal(horizontal.radius, 0);
    assert.deepEqual(horizontal.stops, [
      { x: 0, y: 50 },
      { x: 100, y: 50 },
      { x: 200, y: 50 },
    ]);
    // Direction knob sits perpendicular above center at angle = 90°.
    assert.isDefined(horizontal.angle);
    assert.equal(horizontal.angle.x, horizontal.center.x);
    assert.isBelow(horizontal.angle.y, horizontal.center.y);

    const upward = gradientTrack({ ...linear, angle: 0 }, 200, 100, 1);
    assert.deepEqual(upward.start, { x: 100, y: 100 });
    assert.deepEqual(upward.end, { x: 100, y: 0 });
    assert.isDefined(upward.angle);
    assert.isBelow(upward.angle.x, upward.center.x);
    assert.equal(upward.angle.y, upward.center.y);

    // Non-square 45° CSS gradient line length: |200*sin(45°)| + |100*cos(45°)| = 150*sqrt(2).
    const diagonal = gradientTrack({ ...linear, angle: 45 }, 200, 100, 1);
    assert.closeTo(dist(diagonal.start, diagonal.end), 150 * Math.SQRT2, 1e-9);
    assert.closeTo(diagonal.start.x, 25, 1e-9);
    assert.closeTo(diagonal.start.y, 125, 1e-9);
    assert.closeTo(diagonal.end.x, 175, 1e-9);
    assert.closeTo(diagonal.end.y, -25, 1e-9);
    assert.closeTo(diagonal.stops[1]?.x ?? NaN, 100, 1e-9);
    assert.closeTo(diagonal.stops[1]?.y ?? NaN, 50, 1e-9);

    // Direction knob stays perpendicular to the gradient line.
    assert.isDefined(diagonal.angle);
    const lineDx = diagonal.end.x - diagonal.start.x;
    const lineDy = diagonal.end.y - diagonal.start.y;
    const knobDx = diagonal.angle.x - diagonal.center.x;
    const knobDy = diagonal.angle.y - diagonal.center.y;
    assert.closeTo(lineDx * knobDx + lineDy * knobDy, 0, 1e-9);
  });

  it("projects radial tracks from center to farthest corner for both contours and offsets stop near zero", () => {
    for (const contour of ["circle", "ellipse"] as const) {
      const centered = gradientTrack({ ...radialCircle, contour }, 200, 100, 1);
      assert.deepEqual(centered.center, { x: 100, y: 50 });
      assert.deepEqual(centered.start, centered.center);
      assert.deepEqual(centered.end, { x: 200, y: 100 });
      assert.isUndefined(centered.angle);
      assert.equal(centered.radius, 0);

      // First stop at 0% is offset perpendicularly so it does not obscure center.
      const firstStop = centered.stops[0];
      const lastStop = centered.stops[2];
      assert.isDefined(firstStop);
      assert.isDefined(lastStop);
      assert.isAbove(dist(firstStop, centered.center), 8);
      const trackDx = centered.end.x - centered.start.x;
      const trackDy = centered.end.y - centered.start.y;
      const stopDx = firstStop.x - centered.start.x;
      const stopDy = firstStop.y - centered.start.y;
      assert.closeTo(stopDx * trackDx + stopDy * trackDy, 0, 1e-9);
      assert.deepEqual(lastStop, centered.end);
    }

    // Off-center quadrants pick the farthest corner on a non-square box.
    const bottomLeft = gradientTrack({ ...radialEllipse, x: 25, y: 75 }, 200, 100, 1);
    assert.deepEqual(bottomLeft.center, { x: 50, y: 75 });
    assert.deepEqual(bottomLeft.end, { x: 200, y: 0 });

    const topRight = gradientTrack({ ...radialEllipse, x: 80, y: 20 }, 200, 100, 1);
    assert.deepEqual(topRight.center, { x: 160, y: 20 });
    assert.deepEqual(topRight.end, { x: 0, y: 100 });

    const bottomRight = gradientTrack({ ...radialEllipse, x: 75, y: 75 }, 200, 100, 1);
    assert.deepEqual(bottomRight.center, { x: 150, y: 75 });
    assert.deepEqual(bottomRight.end, { x: 0, y: 0 });

    // Low zoom still keeps 100% stop anchored on farthest corner.
    const zoomedOut = gradientTrack(radialCircle, 100, 100, 0.1);
    assert.deepEqual(zoomedOut.stops[2], zoomedOut.end);
    assert.isAbove(dist(zoomedOut.stops[0] ?? zoomedOut.center, zoomedOut.center), 10);
  });

  it("projects conic circle, clockwise stops, separated 0/100 endpoints and outer angle knob", () => {
    const track = gradientTrack({ ...conic, angle: 90, x: 40, y: 60 }, 200, 100, 1);
    assert.deepEqual(track.center, { x: 80, y: 60 });
    assert.closeTo(track.radius, 32, 1e-9);
    assert.deepEqual(track.start, track.center);
    assert.closeTo(dist(track.center, track.end), track.radius, 1e-9);
    assert.isDefined(track.angle);

    // At fill.angle = 90°, 0% and 100% point right (+x), 50% points left (-x).
    const stop0 = track.stops[0];
    const stop50 = track.stops[1];
    const stop100 = track.stops[2];
    assert.isDefined(stop0);
    assert.isDefined(stop50);
    assert.isDefined(stop100);
    assert.equal(stop0.y, track.center.y);
    assert.isAbove(stop0.x, track.center.x);
    assert.equal(stop100.y, track.center.y);
    assert.isAbove(stop100.x, track.center.x);
    assert.equal(stop50.y, track.center.y);
    assert.closeTo(stop50.x, track.center.x - track.radius, 1e-9);

    // Strict radial separation: 0 < stop0 < radius < stop100 < angle.
    const d0 = dist(track.center, stop0);
    const d100 = dist(track.center, stop100);
    const dAngle = dist(track.center, track.angle);
    assert.isAbove(d0, 0);
    assert.isBelow(d0, track.radius);
    assert.isAbove(d100, track.radius);
    assert.isAbove(dAngle, d100);

    // Clockwise sweep from 0°: 25% right, 50% down, 75% left.
    const quarter = gradientTrack(
      {
        kind: "conic",
        angle: 0,
        x: 50,
        y: 50,
        stops: [
          { position: 0, color: "#ff0000", opacity: 1 },
          { position: 25, color: "#00ff00", opacity: 1 },
          { position: 50, color: "#0000ff", opacity: 1 },
          { position: 75, color: "#ffff00", opacity: 1 },
        ],
      },
      200,
      200,
      1,
    );

    assert.closeTo(quarter.stops[1]?.x ?? NaN, 100 + quarter.radius, 1e-9);
    assert.closeTo(quarter.stops[1]?.y ?? NaN, 100, 1e-9);
    assert.closeTo(quarter.stops[2]?.x ?? NaN, 100, 1e-9);
    assert.closeTo(quarter.stops[2]?.y ?? NaN, 100 + quarter.radius, 1e-9);
    assert.closeTo(quarter.stops[3]?.x ?? NaN, 100 - quarter.radius, 1e-9);
    assert.closeTo(quarter.stops[3]?.y ?? NaN, 100, 1e-9);
    // Unnormalized angles project to the exact same track as their [0, 360) equivalents.
    const negLinear = gradientTrack({ ...linear, angle: -45 }, 200, 100, 1);
    const posLinear = gradientTrack({ ...linear, angle: 315 }, 200, 100, 1);
    assert.deepEqual(negLinear, posLinear);

    const wrappedConic = gradientTrack({ ...conic, angle: 405 }, 200, 100, 1);
    const baseConic = gradientTrack({ ...conic, angle: 45 }, 200, 100, 1);
    assert.deepEqual(wrappedConic, baseConic);
  });
});

describe("dragGradient angle rotation", () => {
  it("rotates linear gradient vector via perpendicular knob with magnet, shift, free and normalization", () => {
    const base: Gradient = { kind: "linear", angle: 90, stops: twoStops };
    const track = gradientTrack(base, 200, 100, 1);

    // Moving knob from 0° (up) to 45° (up-right) rotates linear vector from 90° to 135°.
    const rot45 = drag(base, { kind: "angle" }, pointOnRay(track.center, 45, 40));

    assert.equal(rot45.fill.kind, "linear");
    assert.equal(rot45.fill.kind === "linear" ? rot45.fill.angle : NaN, 135);
    assert.isTrue(rot45.snapped);

    // Within 3° of 135° snaps magnetically to 135°; at 4° away does not snap.
    const nearMagnet = drag(base, { kind: "angle" }, pointOnRay(track.center, 47.5, 40));

    assert.equal(nearMagnet.fill.kind === "linear" ? nearMagnet.fill.angle : NaN, 135);
    assert.isTrue(nearMagnet.snapped);

    const outsideMagnet = drag(base, { kind: "angle" }, pointOnRay(track.center, 49, 40));

    assert.closeTo(
      outsideMagnet.fill.kind === "linear" ? outsideMagnet.fill.angle : NaN,
      139,
      1e-9,
    );
    assert.isFalse(outsideMagnet.snapped);

    // Shift forces 15° steps; free disables both magnetic and shift snapping.
    const shifted = drag(base, { kind: "angle" }, pointOnRay(track.center, 11, 40), shiftOptions);

    assert.equal(shifted.fill.kind === "linear" ? shifted.fill.angle : NaN, 105);
    assert.isTrue(shifted.snapped);

    const freeNearMagnet = drag(base, { kind: "angle" }, pointOnRay(track.center, 47.5, 40), {
      shift: true,
      free: true,
    });

    assert.closeTo(
      freeNearMagnet.fill.kind === "linear" ? freeNearMagnet.fill.angle : NaN,
      137.5,
      1e-9,
    );
    assert.isFalse(freeNearMagnet.snapped);

    // Wraps and normalizes angles across 0°/360°.
    const wrapMagnet = drag(base, { kind: "angle" }, pointOnRay(track.center, 268, 40));

    assert.equal(wrapMagnet.fill.kind === "linear" ? wrapMagnet.fill.angle : NaN, 0);
    assert.isTrue(wrapMagnet.snapped);

    const wrapFree = dragGradient(
      { kind: "linear", angle: -45, stops: twoStops },
      200,
      100,
      1,
      { kind: "angle" },
      pointOnRay(track.center, 260, 40),
      freeOptions,
    );

    assert.closeTo(wrapFree.fill.kind === "linear" ? wrapFree.fill.angle : NaN, 350, 1e-9);
    assert.isFalse(wrapFree.snapped);
  });

  it("rotates conic angle directly with magnet, shift and normalization", () => {
    const track = gradientTrack(conic, 200, 100, 1);

    const toRight = drag(conic, { kind: "angle" }, pointOnRay(track.center, 92, 60));

    assert.equal(toRight.fill.kind === "conic" ? toRight.fill.angle : NaN, 90);
    assert.isTrue(toRight.snapped);

    const shiftWrap = drag(
      conic,
      { kind: "angle" },
      pointOnRay(track.center, 354, 60),
      shiftOptions,
    );

    assert.equal(shiftWrap.fill.kind === "conic" ? shiftWrap.fill.angle : NaN, 0);
    assert.isTrue(shiftWrap.snapped);

    const unnormalized = dragGradient(
      { ...conic, angle: 405 },
      200,
      100,
      1,
      { kind: "angle" },
      pointOnRay(track.center, 200, 60),
      freeOptions,
    );

    assert.closeTo(unnormalized.fill.kind === "conic" ? unnormalized.fill.angle : NaN, 200, 1e-9);
    assert.isFalse(unnormalized.snapped);
  });
});

describe("dragGradient centers and zoom snapping", () => {
  it("moves the center past the box and snaps within 5 screen pixels scaled by zoom", () => {
    const startRadial: Gradient = {
      kind: "radial",
      contour: "circle",
      x: 20,
      y: 20,
      stops: twoStops,
    };

    // At zoom = 1 on 200×100, 5 screen px = 5 local px.
    const snappedAt1x = drag(startRadial, { kind: "center" }, { x: 96, y: 54 });

    assert.equal(snappedAt1x.fill.kind === "radial" ? snappedAt1x.fill.x : NaN, 50);
    assert.equal(snappedAt1x.fill.kind === "radial" ? snappedAt1x.fill.y : NaN, 50);
    assert.isTrue(snappedAt1x.snapped);

    // At zoom = 2, 5 screen px = 2.5 local px so 4 local px away no longer snaps.
    const unsnappedAt2x = dragGradient(
      startRadial,
      200,
      100,
      2,
      { kind: "center" },
      { x: 96, y: 54 },
      defaultOptions,
    );

    assert.closeTo(unsnappedAt2x.fill.kind === "radial" ? unsnappedAt2x.fill.x : NaN, 48, 1e-9);
    assert.closeTo(unsnappedAt2x.fill.kind === "radial" ? unsnappedAt2x.fill.y : NaN, 54, 1e-9);
    assert.isFalse(unsnappedAt2x.snapped);

    // At zoom = 0.5, 5 screen px = 10 local px so 8 local px away snaps to 50%.
    const snappedAtHalf = dragGradient(
      startRadial,
      200,
      100,
      0.5,
      { kind: "center" },
      { x: 92, y: 58 },
      defaultOptions,
    );

    assert.equal(snappedAtHalf.fill.kind === "radial" ? snappedAtHalf.fill.x : NaN, 50);
    assert.equal(snappedAtHalf.fill.kind === "radial" ? snappedAtHalf.fill.y : NaN, 50);
    assert.isTrue(snappedAtHalf.snapped);

    // Free disables snapping.
    const freeCenter = drag(startRadial, { kind: "center" }, { x: 98, y: 52 }, freeOptions);

    assert.closeTo(freeCenter.fill.kind === "radial" ? freeCenter.fill.x : NaN, 49, 1e-9);
    assert.closeTo(freeCenter.fill.kind === "radial" ? freeCenter.fill.y : NaN, 52, 1e-9);
    assert.isFalse(freeCenter.snapped);

    // Paper lets the center leave the box, and no magnet pulls it back.
    const outside = drag(conic, { kind: "center" }, { x: -40, y: 160 });

    assert.equal(outside.fill.kind === "conic" ? outside.fill.x : NaN, -20);
    assert.equal(outside.fill.kind === "conic" ? outside.fill.y : NaN, 160);
    assert.isFalse(outside.snapped);
  });

  it("preserves a stationary center axis even when it sits within snap range of 50%", () => {
    const offCenter: Gradient = {
      kind: "radial",
      contour: "ellipse",
      x: 49,
      y: 20,
      stops: twoStops,
    };

    const track = gradientTrack(offCenter, 200, 100, 1);

    const verticalOnly = drag(offCenter, { kind: "center" }, { x: track.center.x, y: 73 });

    assert.equal(verticalOnly.fill.kind === "radial" ? verticalOnly.fill.x : NaN, 49);
    assert.equal(verticalOnly.fill.kind === "radial" ? verticalOnly.fill.y : NaN, 73);
    assert.isFalse(verticalOnly.snapped);
  });
});

describe("dragGradient stops", () => {
  it("projects linear stops on non-square diagonals, clamps to neighbors and scales snap by zoom", () => {
    const diagonal: Gradient = {
      kind: "linear",
      angle: 45,
      stops: [
        { position: 10, color: "#ff0000", opacity: 1 },
        { position: 40, color: "#00ff00", opacity: 1 },
        { position: 70, color: "#0000ff", opacity: 1 },
      ],
    };

    const track = gradientTrack(diagonal, 200, 100, 1);
    const dx = track.end.x - track.start.x;
    const dy = track.end.y - track.start.y;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;

    // Moving purely perpendicular to the diagonal keeps stop 1 at 40%.
    const origin1 = track.stops[1];
    assert.isDefined(origin1);

    const perpendicular = drag(
      diagonal,
      { kind: "stop", index: 1 },
      { x: origin1.x + uy * 30, y: origin1.y - ux * 30 },
      freeOptions,
    );

    assert.closeTo(perpendicular.fill.stops[1]?.position ?? NaN, 40, 1e-9);
    assert.isFalse(perpendicular.snapped);

    // 3 local px before 50% snaps at zoom = 1 (threshold 5px) but not at zoom = 2 (threshold 2.5px).
    const nearMid: Point = {
      x: track.center.x - ux * 3,
      y: track.center.y - uy * 3,
    };

    const snap1x = drag(diagonal, { kind: "stop", index: 1 }, nearMid);

    assert.equal(snap1x.fill.stops[1]?.position, 50);
    assert.isTrue(snap1x.snapped);

    const noSnap2x = dragGradient(
      diagonal,
      200,
      100,
      2,
      { kind: "stop", index: 1 },
      nearMid,
      defaultOptions,
    );

    assert.isBelow(noSnap2x.fill.stops[1]?.position ?? 100, 50);
    assert.isFalse(noSnap2x.snapped);

    // Neighbor clamping prevents stop 1 from crossing stop 0 (10%) or stop 2 (70%).
    const clampedLow = drag(diagonal, { kind: "stop", index: 1 }, track.start);

    assert.equal(clampedLow.fill.stops[1]?.position, 10);
    assert.isFalse(clampedLow.snapped);

    const clampedHigh = drag(diagonal, { kind: "stop", index: 1 }, track.end);

    assert.equal(clampedHigh.fill.stops[1]?.position, 70);
    assert.isFalse(clampedHigh.snapped);
  });

  it("drags radial stop 0 smoothly despite its perpendicular clearance offset", () => {
    const track = gradientTrack(radialCircle, 200, 100, 1);
    const origin0 = track.stops[0];
    assert.isDefined(origin0);

    // At rest on the offset handle, stop 0 stays unchanged at 0%.
    const rest = drag(radialCircle, { kind: "stop", index: 0 }, origin0);

    assert.strictEqual(rest.fill, radialCircle);
    assert.isFalse(rest.snapped);

    // Dragging halfway along the radial track (preserving the perpendicular offset) reaches 25%.
    const dx = track.end.x - track.start.x;
    const dy = track.end.y - track.start.y;

    const moved = drag(
      radialCircle,
      { kind: "stop", index: 0 },
      { x: origin0.x + dx * 0.25, y: origin0.y + dy * 0.25 },
      freeOptions,
    );

    assert.closeTo(moved.fill.stops[0]?.position ?? NaN, 25, 1e-9);
    assert.isFalse(moved.snapped);

    // Dragging stop 2 past the farthest corner clamps to 100% without snapping.
    const pastEnd = drag(
      radialCircle,
      { kind: "stop", index: 2 },
      { x: track.end.x + dx * 0.5, y: track.end.y + dy * 0.5 },
    );

    assert.equal(pastEnd.fill.stops[2]?.position, 100);
    assert.isFalse(pastEnd.snapped);
  });

  it("drags conic stops across angles, snaps within 5 screen px and clamps seam overshoots", () => {
    const track = gradientTrack(conic, 200, 100, 1);

    // Drag middle stop (index 1, bounds 0..100) to 90° -> 25%.
    const to25 = drag(
      conic,
      { kind: "stop", index: 1 },
      pointOnRay(track.center, 90, track.radius),
    );

    assert.closeTo(to25.fill.stops[1]?.position ?? NaN, 25, 1e-9);
    assert.isFalse(to25.snapped);

    // Within 5 screen px of 50% (180°) on radius 32: 4° = 2.23px <= 5px -> snaps at 1x, not at 3x.
    const near50 = pointOnRay(track.center, 184, track.radius);

    const snap1x = drag(conic, { kind: "stop", index: 1 }, near50);

    assert.equal(snap1x.fill.stops[1]?.position, 50);
    assert.isTrue(snap1x.snapped);

    const noSnap3x = dragGradient(
      conic,
      200,
      100,
      3,
      { kind: "stop", index: 1 },
      near50,
      defaultOptions,
    );

    assert.closeTo(noSnap3x.fill.stops[1]?.position ?? NaN, (184 / 360) * 100, 1e-9);
    assert.isFalse(noSnap3x.snapped);

    // Stop 0 (bounds 0..50) overshooting CCW across 0° clamps to 0%, never jumps to 50%.
    const ccwPast0 = drag(
      conic,
      { kind: "stop", index: 0 },
      pointOnRay(track.center, 340, track.radius),
    );

    assert.equal(ccwPast0.fill.stops[0]?.position, 0);
    assert.isFalse(ccwPast0.snapped);

    // Stop 2 (bounds 50..100) overshooting CW across 0° clamps to 100%, never jumps to 50%.
    const cwPast100 = drag(
      conic,
      { kind: "stop", index: 2 },
      pointOnRay(track.center, 20, track.radius),
    );

    assert.equal(cwPast100.fill.stops[2]?.position, 100);
    assert.isFalse(cwPast100.snapped);

    // Two-stop conic [0, 100]: stop 0 drags forward to 75% and stop 1 drags backward to 25%,
    // while small backward overshoots across the shared seam still clamp to 0% / 100%.
    const twoConic: Gradient = { kind: "conic", angle: 0, x: 50, y: 50, stops: twoStops };
    const twoTrack = gradientTrack(twoConic, 200, 200, 1);

    const stop0Forward = dragGradient(
      twoConic,
      200,
      200,
      1,
      { kind: "stop", index: 0 },
      pointOnRay(twoTrack.center, 270, twoTrack.radius),
      freeOptions,
    );

    assert.closeTo(stop0Forward.fill.stops[0]?.position ?? NaN, 75, 1e-9);

    const stop1Backward = dragGradient(
      twoConic,
      200,
      200,
      1,
      { kind: "stop", index: 1 },
      pointOnRay(twoTrack.center, 90, twoTrack.radius),
      freeOptions,
    );

    assert.closeTo(stop1Backward.fill.stops[1]?.position ?? NaN, 25, 1e-9);

    const stop0Overshoot = dragGradient(
      twoConic,
      200,
      200,
      1,
      { kind: "stop", index: 0 },
      pointOnRay(twoTrack.center, 350, twoTrack.radius),
      freeOptions,
    );

    assert.equal(stop0Overshoot.fill.stops[0]?.position, 0);

    const stop1Overshoot = dragGradient(
      twoConic,
      200,
      200,
      1,
      { kind: "stop", index: 1 },
      pointOnRay(twoTrack.center, 10, twoTrack.radius),
      freeOptions,
    );

    assert.equal(stop1Overshoot.fill.stops[1]?.position, 100);

    // Rotated conic (fill.angle = 135°) measures stop positions clockwise relative to fill.angle.
    const rotatedConic: Gradient = { kind: "conic", angle: 135, x: 50, y: 50, stops: threeStops };
    const rotatedTrack = gradientTrack(rotatedConic, 200, 200, 1);

    const rotated25 = dragGradient(
      rotatedConic,
      200,
      200,
      1,
      { kind: "stop", index: 1 },
      pointOnRay(rotatedTrack.center, 225, rotatedTrack.radius),
      freeOptions,
    );

    assert.closeTo(rotated25.fill.stops[1]?.position ?? NaN, 25, 1e-9);

    const rotatedCcwClamp = dragGradient(
      rotatedConic,
      200,
      200,
      1,
      { kind: "stop", index: 0 },
      pointOnRay(rotatedTrack.center, 120, rotatedTrack.radius),
      freeOptions,
    );

    assert.equal(rotatedCcwClamp.fill.stops[0]?.position, 0);
  });
});

describe("zero sizes and no-ops", () => {
  it("handles zero and degenerate dimensions without NaN or Infinity", () => {
    const sizes: readonly (readonly [number, number])[] = [
      [0, 0],
      [100, 0],
      [0, 100],
      [-50, -20],
    ];

    for (const [w, h] of sizes) {
      for (const fill of [linear, radialCircle, conic]) {
        const track = gradientTrack(fill, w, h, 0);
        assertAllFinite(track);
        assert.equal(track.radius, 0);
      }
    }

    // Zero-size box turns center and stop drags into clean no-ops.
    assert.strictEqual(
      dragGradient(radialCircle, 0, 0, 1, { kind: "center" }, { x: 40, y: 20 }, defaultOptions)
        .fill,
      radialCircle,
    );
    assert.strictEqual(
      dragGradient(linear, 0, 0, 1, { kind: "stop", index: 1 }, { x: 40, y: 20 }, defaultOptions)
        .fill,
      linear,
    );
    assert.strictEqual(
      dragGradient(
        radialCircle,
        0,
        0,
        1,
        { kind: "stop", index: 1 },
        { x: 40, y: 20 },
        defaultOptions,
      ).fill,
      radialCircle,
    );
    assert.strictEqual(
      dragGradient(conic, 100, 0, 1, { kind: "stop", index: 1 }, { x: 40, y: 20 }, defaultOptions)
        .fill,
      conic,
    );

    // Non-finite pointer coordinates are no-ops.
    assert.strictEqual(drag(linear, { kind: "angle" }, { x: Number.NaN, y: 0 }).fill, linear);
  });

  it("preserves exact unchanged values at rest and ignores inapplicable handles", () => {
    // Unnormalized angle near a 45° magnet stays untouched at rest even with shift enabled.
    const unnormalizedLinear: Gradient = {
      kind: "linear",
      angle: 404,
      stops: [
        { position: 1, color: "#ff0000", opacity: 1 },
        { position: 49.5, color: "#00ff00", opacity: 1 },
        { position: 99, color: "#0000ff", opacity: 1 },
      ],
    };

    const linearTrack = gradientTrack(unnormalizedLinear, 200, 100, 1);
    assert.isDefined(linearTrack.angle);

    for (const opts of [defaultOptions, shiftOptions, freeOptions]) {
      const restAngle = drag(unnormalizedLinear, { kind: "angle" }, linearTrack.angle, opts);

      assert.strictEqual(restAngle.fill, unnormalizedLinear);
      assert.isFalse(restAngle.snapped);

      for (const [index, stopPoint] of linearTrack.stops.entries()) {
        const restStop = drag(unnormalizedLinear, { kind: "stop", index }, stopPoint, opts);

        assert.strictEqual(restStop.fill, unnormalizedLinear);
        assert.isFalse(restStop.snapped);
      }
    }

    // Center near 50% stays untouched at rest.
    const nearCenterRadial: Gradient = {
      kind: "radial",
      contour: "circle",
      x: 49.5,
      y: 50.5,
      stops: twoStops,
    };

    const radialTrack = gradientTrack(nearCenterRadial, 200, 100, 1);

    const restCenter = drag(nearCenterRadial, { kind: "center" }, radialTrack.center);

    assert.strictEqual(restCenter.fill, nearCenterRadial);
    assert.isFalse(restCenter.snapped);

    // Conic angle and stops stay untouched at rest.
    const conicNear: Gradient = {
      kind: "conic",
      angle: -44,
      x: 49.5,
      y: 50.5,
      stops: [
        { position: 0, color: "#ff0000", opacity: 1 },
        { position: 49.5, color: "#00ff00", opacity: 1 },
        { position: 100, color: "#0000ff", opacity: 1 },
      ],
    };

    const conicTrack = gradientTrack(conicNear, 200, 100, 1);
    assert.isDefined(conicTrack.angle);
    assert.strictEqual(drag(conicNear, { kind: "angle" }, conicTrack.angle).fill, conicNear);
    assert.strictEqual(drag(conicNear, { kind: "center" }, conicTrack.center).fill, conicNear);

    for (const [index, stopPoint] of conicTrack.stops.entries()) {
      assert.strictEqual(drag(conicNear, { kind: "stop", index }, stopPoint).fill, conicNear);
    }

    // Inapplicable handles and out-of-range stop indices are no-ops.
    const invalidCases: readonly (readonly [Gradient, GradientHandle, Point])[] = [
      [linear, { kind: "center" }, { x: 10, y: 10 }],
      [radialCircle, { kind: "angle" }, { x: 10, y: 10 }],
      [linear, { kind: "stop", index: -1 }, { x: 10, y: 10 }],
      [linear, { kind: "stop", index: 99 }, { x: 10, y: 10 }],
      // Dragging directly onto pivot center has undefined angle -> no-op.
      [linear, { kind: "angle" }, { x: 100, y: 50 }],
      [conic, { kind: "angle" }, { x: 100, y: 50 }],
      [conic, { kind: "stop", index: 1 }, { x: 100, y: 50 }],
    ];

    for (const [fill, handle, pt] of invalidCases) {
      const result = drag(fill, handle, pt);
      assert.strictEqual(result.fill, fill);
      assert.isFalse(result.snapped);
    }
  });
});

describe("sized radial handles and hinted stop drags", () => {
  const sizedRadial: Gradient = {
    kind: "radial",
    radius: { x: 33.3333, y: 50 },
    x: 50,
    y: 50,
    mix: "oklab",
    stops: [
      { position: 0, color: "#112233", opacity: 1, hint: 28.91 },
      { position: 100, color: "#ffd680", opacity: 1 },
    ],
  };

  it("matches Paper radial handle math on a 120x80 box while keeping free horizontal center movement", () => {
    const track = gradientTrack(sizedRadial, 120, 80, 1);
    assert.isDefined(track.radiusX);
    assert.isDefined(track.radiusY);
    assert.closeTo(track.center.x, 60, 1e-3);
    assert.closeTo(track.center.y, 40, 1e-3);
    assert.closeTo(track.radiusX.x, 20, 1e-2);
    assert.closeTo(track.radiusX.y, 40, 1e-3);
    assert.closeTo(track.radiusY.x, 60, 1e-3);
    assert.closeTo(track.radiusY.y, 80, 1e-3);

    // Left end 20 px outward -> width only (50% x 50%).
    const wide = dragGradient(
      sizedRadial,
      120,
      80,
      1,
      { kind: "radius-x" },
      { x: track.radiusX.x - 20, y: track.radiusX.y + 30 },
      defaultOptions,
    );

    assert.isTrue(wide.fill.kind === "radial" && "radius" in wide.fill);

    if (wide.fill.kind === "radial" && "radius" in wide.fill) {
      assert.closeTo(wide.fill.radius.x, 50, 1e-2);
      assert.strictEqual(wide.fill.radius.y, 50);
    }

    // Bottom end 20 px down -> both radii scale by 1.5x (50% x 75%).
    const scaled = dragGradient(
      sizedRadial,
      120,
      80,
      1,
      { kind: "radius-y" },
      { x: track.radiusY.x, y: track.radiusY.y + 20 },
      defaultOptions,
    );

    assert.isTrue(scaled.fill.kind === "radial" && "radius" in scaled.fill);

    if (scaled.fill.kind === "radial" && "radius" in scaled.fill) {
      assert.closeTo(scaled.fill.radius.x, 50, 1e-2);
      assert.closeTo(scaled.fill.radius.y, 75, 1e-2);
    }

    // Bottom end moved sideways -> nothing changes.
    const sideways = dragGradient(
      sizedRadial,
      120,
      80,
      1,
      { kind: "radius-y" },
      { x: track.radiusY.x + 25, y: track.radiusY.y },
      defaultOptions,
    );

    assert.strictEqual(sideways.fill, sizedRadial);

    // Center 25 px up -> bottom end stays at 80 px, both radii scale (54.17% x 81.25% at 50% 18.75%).
    const lifted = dragGradient(
      sizedRadial,
      120,
      80,
      1,
      { kind: "center" },
      { x: track.center.x, y: track.center.y - 25 },
      { shift: false, free: true },
    );

    assert.isTrue(lifted.fill.kind === "radial" && "radius" in lifted.fill);

    if (lifted.fill.kind === "radial" && "radius" in lifted.fill) {
      assert.strictEqual(lifted.fill.x, 50);
      assert.closeTo(lifted.fill.y, 18.75, 1e-2);
      assert.closeTo(lifted.fill.radius.x, 54.1667, 1e-2);
      assert.closeTo(lifted.fill.radius.y, 81.25, 1e-2);
    }

    // Center moved sideways -> x updates freely while radii stay unchanged.
    const shifted = dragGradient(
      sizedRadial,
      120,
      80,
      1,
      { kind: "center" },
      { x: track.center.x + 18, y: track.center.y },
      { shift: false, free: true },
    );

    assert.isTrue(shifted.fill.kind === "radial" && "radius" in shifted.fill);

    if (shifted.fill.kind === "radial" && "radius" in shifted.fill) {
      assert.closeTo(shifted.fill.x, 65, 1e-2);
      assert.strictEqual(shifted.fill.y, 50);
      assert.deepStrictEqual(shifted.fill.radius, sizedRadial.radius);
    }
  });

  it("lets the center pass the anchored end and grow again, as Paper does", () => {
    const start: Gradient = {
      kind: "radial",
      radius: { x: 75, y: 112.5 },
      x: 50,
      y: 50,
      stops: twoStops,
    };

    // The bottom end sits at 130 px. Ten pixels before and thirty past it.
    const before = centerTo(start, 120);
    const past = centerTo(start, 160);
    assert.deepInclude(before, { y: 150 });
    assert.deepInclude(past, { y: 200 });
    assert.closeTo(isSizedRadial(before) ? before.radius.x : NaN, 8.3333, 1e-3);
    assert.closeTo(isSizedRadial(before) ? before.radius.y : NaN, 12.5, 1e-9);
    assert.closeTo(isSizedRadial(past) ? past.radius.x : NaN, 25, 1e-9);
    assert.closeTo(isSizedRadial(past) ? past.radius.y : NaN, 37.5, 1e-9);
  });

  it("does not snap a radial to nothing and lets an empty one grow back", () => {
    // Its end sits on the bottom edge, where the center would otherwise snap to 100%.
    const near = dragGradient(
      sizedRadial,
      120,
      80,
      1,
      { kind: "center" },
      { x: 60, y: 78 },
      defaultOptions,
    );

    assert.isFalse(near.snapped);
    assert.closeTo(isSizedRadial(near.fill) ? near.fill.radius.y : NaN, 2.5, 1e-9);

    const empty: Gradient = { ...sizedRadial, radius: { x: 0, y: 0 } };
    const track = gradientTrack(empty, 120, 80, 1);

    for (const stop of track.stops) assert.isAbove(stop.x, track.center.x + 10);

    for (const kind of ["radius-y", "center"] as const) {
      const grown = dragGradient(
        empty,
        120,
        80,
        1,
        { kind },
        { x: 60, y: 60 },
        { shift: false, free: true },
      ).fill;

      assert.closeTo(isSizedRadial(grown) ? grown.radius.y : NaN, 25, 1e-9, kind);
      assert.closeTo(isSizedRadial(grown) ? grown.radius.x : NaN, 16.6667, 1e-3, kind);
    }
  });

  it("drags the ends of a linear gradient past the box", () => {
    const line: Gradient = { kind: "linear", angle: 90, stops: twoStops };

    const start = drag(line, { kind: "stop", index: 0 }, { x: -50, y: 50 }).fill;
    const end = drag(line, { kind: "stop", index: 1 }, { x: 300, y: 50 }).fill;
    assert.strictEqual(start.stops[0]?.position, -25);
    assert.strictEqual(end.stops[1]?.position, 150);
  });

  it("handles one zero radius and rescales hints when dragging stops on canvas", () => {
    const zeroY: Gradient = {
      kind: "radial",
      radius: { x: 40, y: 0 },
      x: 50,
      y: 50,
      stops: [
        { position: 0, color: "#ff0000", opacity: 1, hint: 25 },
        { position: 100, color: "#0000ff", opacity: 1 },
      ],
    };

    const zeroTrack = gradientTrack(zeroY, 120, 80, 1);
    assertAllFinite(zeroTrack);
    assert.isDefined(zeroTrack.radiusY);

    const expanded = dragGradient(
      zeroY,
      120,
      80,
      1,
      { kind: "radius-y" },
      { x: zeroTrack.radiusY.x, y: zeroTrack.radiusY.y + 20 },
      defaultOptions,
    );

    assert.isTrue(expanded.fill.kind === "radial" && "radius" in expanded.fill);

    if (expanded.fill.kind === "radial" && "radius" in expanded.fill) {
      assert.strictEqual(expanded.fill.radius.x, 40);
      assert.strictEqual(expanded.fill.radius.y, 25);
    }

    // Dragging stop 0 past its old hint rescales the hint proportionally inside the new span.
    const linearHinted: Gradient = {
      kind: "linear",
      angle: 90,
      mix: "oklab",
      stops: [
        { position: 0, color: "#ff0000", opacity: 1, hint: 25 },
        { position: 100, color: "#0000ff", opacity: 1 },
      ],
    };

    const moved = dragGradient(
      linearHinted,
      200,
      100,
      1,
      { kind: "stop", index: 0 },
      { x: 100, y: 50 },
      defaultOptions,
    );

    assert.strictEqual(moved.fill.stops[0]?.position, 50);
    assert.strictEqual(moved.fill.stops[0]?.hint, 62.5);
  });
});
