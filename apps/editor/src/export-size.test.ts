import { expect, it } from "vitest";
import { imageDimensions } from "./export-size.ts";

it("rounds the scaled bounds only after applying the preset", () => {
  const bounds = { width: 56.45, height: 34.6 };
  expect(imageDimensions(bounds, 3)).toEqual({ width: 169, height: 104 });
  expect(imageDimensions(bounds, 0.5)).toEqual({ width: 28, height: 17 });
});

it("keeps the chosen edge exact and clamps the shorter edge to one pixel", () => {
  const landscape = { width: 8000, height: 10 };
  const portrait = { width: 10, height: 8000 };
  expect(imageDimensions(landscape, { axis: "width", pixels: 37 })).toEqual({
    width: 37,
    height: 1,
  });
  expect(imageDimensions(portrait, { axis: "height", pixels: 37 })).toEqual({
    width: 1,
    height: 37,
  });
  expect(imageDimensions(portrait, { axis: "width", pixels: 37 })).toEqual({
    width: 37,
    height: 29600,
  });
});
