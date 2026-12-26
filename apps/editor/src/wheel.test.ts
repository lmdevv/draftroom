import { assert, it } from "vitest";
import { toWorld, type Camera } from "@draftroom/core";
import { wheelCamera, type WheelInput, type WheelOptions } from "./wheel.ts";

const start: Camera = { x: -137.375, y: 48.625, zoom: 1.35 };

const at = { x: 312.75, y: 189.25 };

const pan = { zoom: false, invert: false };

const zoom = { zoom: true, invert: false };

const inverted = { zoom: true, invert: true };

const preferences = [pan, { zoom: false, invert: true }, zoom, inverted];

function step(camera: Camera, options: WheelOptions, gesture: Partial<WheelInput>) {
  return wheelCamera(
    camera,
    { at, deltaX: 0, deltaY: 0, pinch: false, horizontal: false, ...gesture },
    options,
  );
}

function anchored(before: Camera, after: Camera) {
  const world = toWorld(before, at);
  const result = toWorld(after, at);
  assert.closeTo(result.x, world.x, 1e-9);
  assert.closeTo(result.y, world.y, 1e-9);
}

it("pinches keep the cursor fixed regardless of Shift, horizontal motion or wheel settings", () => {
  for (const options of preferences) {
    const next = step(start, options, { pinch: true, horizontal: true, deltaX: 45, deltaY: -100 });
    assert.equal(Math.round((next.zoom / start.zoom) * 100), 149);
    anchored(start, next);
  }
});

it("zero deltas, including horizontal-only pinches, leave the camera untouched", () => {
  for (const options of preferences) {
    assert.strictEqual(step(start, options, {}), start);
    assert.strictEqual(step(start, options, { horizontal: true }), start);
    assert.strictEqual(step(start, options, { pinch: true, horizontal: true, deltaX: 60 }), start);
    assert.strictEqual(step(start, options, { pinch: true, deltaY: 1e-20 }), start);
  }
});

it("Shift pans along X and respects axes already converted by the browser", () => {
  for (const options of preferences) {
    for (const [deltaX, deltaY, expected] of [
      [0, 42, 42],
      [-28, 0, -28],
      [35, 90, 35],
    ] as const) {
      assert.deepEqual(step(start, options, { horizontal: true, deltaX, deltaY }), {
        ...start,
        x: start.x - expected,
      });
    }
  }
});

it("horizontal and diagonal motion always pan by the supplied deltas", () => {
  for (const options of preferences) {
    for (const [deltaX, deltaY] of [
      [18, -24],
      [-15, 0],
      [0, 70],
    ] as const) {
      if (options.zoom && deltaX === 0) continue;
      assert.deepEqual(step(start, options, { deltaX, deltaY }), {
        ...start,
        x: start.x - deltaX,
        y: start.y - deltaY,
      });
    }
  }
});

for (const deltaY of [62.25, -37.5]) {
  it("wheel inversion reverses a vertical delta of " + String(deltaY) + " px", () => {
    const normal = step(start, zoom, { deltaY });
    anchored(start, normal);
    assert.equal(normal.zoom < start.zoom, deltaY > 0);
    assert.deepEqual(step(start, inverted, { deltaY: -deltaY }), normal);
    assert.deepEqual(step(start, pan, { deltaY, pinch: true }), normal);
  });
}

for (const [deltaY, limit] of [
  [-8000, 256],
  [8000, 0.02],
] as const) {
  it("stops at " + String(limit * 100) + "% without drifting and allows reversing", () => {
    const capped = step(start, pan, { pinch: true, deltaY });
    assert.equal(capped.zoom, limit);
    anchored(start, capped);
    const farther = Math.sign(deltaY) * 120;
    assert.strictEqual(step(capped, pan, { pinch: true, deltaY: farther }), capped);
    assert.strictEqual(step(capped, zoom, { deltaY: farther }), capped);
    assert.strictEqual(step(capped, inverted, { deltaY: -farther }), capped);
    const back = step(capped, zoom, { deltaY: -farther });
    assert.notEqual(back.zoom, limit);
    assert.deepEqual(step(capped, inverted, { deltaY: farther }), back);
    anchored(capped, back);
  });
}

it("fractional zoom ticks compose around the same point", () => {
  const deltas = [-18.5, -24.25, -12.75, 15.5, -40];
  const stepped = deltas.reduce((camera, deltaY) => step(camera, zoom, { deltaY }), start);
  const combined = step(start, zoom, { deltaY: deltas.reduce((sum, value) => sum + value, 0) });
  assert.closeTo(stepped.zoom, combined.zoom, 1e-12);
  anchored(start, stepped);
  anchored(start, combined);
});

it("mixed input keeps the latest camera when switching from pan to zoom", () => {
  const zoomed = step(start, zoom, { pinch: true, deltaY: -100 });
  const panned = step(zoomed, zoom, { deltaX: 25.5, deltaY: -14.25 });
  const shifted = step(panned, zoom, { horizontal: true, deltaY: 30 });
  const latest = step(shifted, zoom, { horizontal: true, deltaX: -12.5, deltaY: 99 });
  assert.deepEqual(latest, {
    x: zoomed.x - 25.5 - 30 + 12.5,
    y: zoomed.y + 14.25,
    zoom: zoomed.zoom,
  });
  const out = step(latest, inverted, { deltaY: -80 });
  const restored = step(out, inverted, { deltaY: 80 });
  assert.isBelow(out.zoom, latest.zoom);
  assert.closeTo(restored.zoom, latest.zoom, 1e-12);
  anchored(latest, restored);
  const capped = step(restored, pan, { pinch: true, deltaY: -5000 });
  assert.strictEqual(capped.zoom, 256);
  assert.strictEqual(step(capped, pan, { pinch: true, deltaY: -200 }), capped);
});
