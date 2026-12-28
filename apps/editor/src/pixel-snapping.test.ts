import { assert, describe, it } from "vitest";
import { LayerId, newLayer, type Layer } from "@draftroom/core";
import { localPoint } from "./geometry.ts";
import { pixelSnapping } from "./pixel-snapping.ts";

const snapped = pixelSnapping(true);

const free = pixelSnapping(false);

const origin = { x: 10.25, y: -8.625 };

const layer = newLayer(LayerId.make("tile"), "Rectangle", { ...origin, width: 100, height: 50 });

describe("local pixel snapping", () => {
  it("rounds points on either side of zero and keeps exact coordinates when disabled", () => {
    assert.deepEqual(snapped.point(origin), { x: 10, y: -9 });
    assert.deepEqual(snapped.point({ x: -0.5, y: 0.5 }), { x: 0, y: 1 });
    assert.deepEqual(free.point(origin), origin);
  });

  it("supports half-pixel snapping for path points while keeping free mode exact", () => {
    const half = pixelSnapping(true, 0.5);
    const halfFree = pixelSnapping(false, 0.5);

    assert.deepEqual(half.point({ x: 10.2, y: 10.3 }), { x: 10, y: 10.5 });
    assert.deepEqual(half.point({ x: 10.74, y: 10.76 }), { x: 10.5, y: 11 });
    assert.deepEqual(half.point({ x: -0.26, y: -0.2 }), { x: -0.5, y: 0 });
    assert.deepEqual(halfFree.point({ x: 10.3, y: -0.26 }), { x: 10.3, y: -0.26 });
  });

  it("snaps the two ends of a drag independently", () => {
    const start = { x: 10.4, y: 20.6 };
    const end = { x: 50.6, y: 70.4 };
    const box = { x: 10, y: 21, width: 41, height: 49 };
    assert.deepEqual(snapped.draw(start, end, false), box);
    assert.deepEqual(snapped.draw(end, start, false), box);
  });

  it("keeps the starting corner when drawing a square in any direction", () => {
    for (const dx of [-4, 4]) {
      for (const dy of [-8, 8]) {
        const end = { x: origin.x + dx, y: origin.y + dy };

        for (const policy of [snapped, free]) {
          const anchor = policy.point(origin);
          assert.deepEqual(policy.draw(origin, end, true), {
            x: anchor.x + (dx < 0 ? -8 : 0),
            y: anchor.y + (dy < 0 ? -8 : 0),
            width: 8,
            height: 8,
          });
        }
      }
    }
  });

  it("preserves the direction of a reverse drag even when both ends round to one pixel", () => {
    const end = { x: 9.875, y: -8.75 };
    assert.deepEqual(snapped.draw(origin, end, false), { x: 9, y: -10, width: 1, height: 1 });
    assert.deepEqual(free.draw(origin, end, false), { x: 9.25, y: -9.625, width: 1, height: 1 });
  });

  it("snaps only moving axes and ignores projection noise", () => {
    const delta = { x: 0.375, y: 1e-14 };
    assert.deepEqual(snapped.move(origin, delta, false), { x: 11, y: origin.y });
    assert.deepEqual(free.move(origin, delta, false), { x: 10.625, y: origin.y });
  });

  it("locks to the dominant axis and chooses horizontal on ties", () => {
    assert.deepEqual(snapped.move(origin, { x: -2, y: 2 }, true), { x: 8, y: origin.y });
    assert.deepEqual(free.move(origin, { x: 2, y: -2.25 }, true), { x: origin.x, y: -10.875 });
  });
});

describe("corner resizing", () => {
  const flexible = {
    ...layer,
    width: 80.5,
    height: 60.625,
    widthSizing: { mode: "hug", min: 50.5, max: 100.5 },
    heightSizing: { mode: "fill", min: 30.5, max: 90.5 },
  } satisfies Layer;

  it("leaves responsive axes untouched on clicks, clamped drags and tiny rotation errors", () => {
    const atMin = { ...flexible, width: 50.5 };

    for (const policy of [snapped, free]) {
      assert.isUndefined(policy.resize(flexible, undefined, { x: 0, y: 1e-14 }, false));
      assert.isUndefined(policy.resize(atMin, undefined, { x: -50, y: 0 }, false));
      assert.isUndefined(policy.resize(flexible, undefined, { x: 0, y: 3 }, true));
    }

    assert.isUndefined(snapped.resize(layer, undefined, { x: 0.2, y: 0 }, false));
  });

  it("fixes only the dragged axis and preserves size limits", () => {
    assert.deepEqual(snapped.resize(flexible, undefined, { x: 1e-14, y: 10.2 }, false), {
      ...origin,
      height: 71,
      heightSizing: { mode: "fixed", min: 30.5, max: 90.5 },
    });
    assert.deepEqual(free.resize(flexible, undefined, { x: 0.25, y: 0 }, false), {
      ...origin,
      width: 80.75,
      widthSizing: { mode: "fixed", min: 50.5, max: 100.5 },
    });
  });

  it("respects fractional limits after snapping and never produces negative dimensions", () => {
    const delta = { x: -200, y: 50 };

    for (const policy of [snapped, free]) {
      const patch = policy.resize(flexible, undefined, delta, false);
      assert.strictEqual(patch?.width, 50.5);
      assert.strictEqual(patch?.height, 90.5);
      assert.deepEqual(policy.resize(layer, undefined, { x: -200, y: -80 }, false), {
        ...origin,
        width: 1,
        height: 1,
      });
    }
  });

  it("derives proportional height from the constrained width", () => {
    const delta = { x: 20.25, y: 90 };
    const bounded = { ...layer, widthSizing: flexible.widthSizing };
    assert.deepEqual(snapped.resize(layer, undefined, delta, true), {
      ...origin,
      width: 120,
      height: 60,
    });
    assert.deepEqual(free.resize(layer, undefined, delta, true), {
      ...origin,
      width: 120.25,
      height: 60.125,
    });
    assert.strictEqual(free.resize(bounded, undefined, delta, true)?.height, 50.25);
  });

  it("anchors the opposite corner when resizing a rotated layer", () => {
    const rotated = { ...layer, rotation: 35 };
    const before = localPoint(rotated)({ x: 0, y: 0 });

    for (const policy of [snapped, free]) {
      const patch = policy.resize(rotated, undefined, { x: 12.25, y: -5.5 }, false);
      assert.isDefined(patch);
      const after = localPoint({ ...rotated, ...patch })({ x: 0, y: 0 });
      assert.closeTo(after.x, before.x, 1e-9);
      assert.closeTo(after.y, before.y, 1e-9);
    }
  });
});
