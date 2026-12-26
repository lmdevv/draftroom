import { expect, it } from "vitest";
import { placeCorner, resizeFromCorner, turnedCorner } from "./turned-corner.ts";

// Measured in Paper on 2026-12-26 with a 120 by 80 rectangle.
const layer = { x: 100, y: 100, width: 120, height: 80, rotation: 30 };

it("reports the corner Paper shows for a rotated layer", () => {
  expect(turnedCorner(layer).x).toBeCloseTo(128.04, 2);
  expect(turnedCorner(layer).y).toBeCloseTo(75.36, 2);
  expect(turnedCorner({ ...layer, rotation: 0 })).toEqual({ x: 100, y: 100 });
});

it("moves the corner to the typed position", () => {
  const moved = { ...layer, ...placeCorner(layer, "x", -400) };
  expect(turnedCorner(moved).x).toBeCloseTo(-400);
  expect(turnedCorner(moved).y).toBeCloseTo(turnedCorner(layer).y);
});

it("keeps the corner still while the size changes", () => {
  const wide = { ...layer, ...resizeFromCorner(layer, "width", 200) };
  const large = { ...wide, ...resizeFromCorner(wide, "height", 160) };
  expect(turnedCorner(large).x).toBeCloseTo(128.04, 2);
  expect(turnedCorner(large).y).toBeCloseTo(75.36, 2);
  // Paper shows this position after the rotation goes back to 0.
  expect(large.x).toBeCloseTo(74.64, 2);
  expect(large.y).toBeCloseTo(114.64, 2);
});
