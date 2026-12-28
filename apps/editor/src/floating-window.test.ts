import { describe, expect, it } from "vitest";
import { clampFloatingPosition, movedFloatingPosition } from "./floating-window.ts";

describe("floating window geometry", () => {
  it("clamps dragged positions inside the viewport margin on all sides", () => {
    const size = { width: 300, height: 240 };
    const bounds = { width: 1200, height: 800 };

    expect(clampFloatingPosition({ left: -120, top: -50 }, size, bounds, 8)).toEqual({
      left: 8,
      top: 8,
    });

    expect(clampFloatingPosition({ left: 1100, top: 750 }, size, bounds, 8)).toEqual({
      left: 892,
      top: 552,
    });

    expect(clampFloatingPosition({ left: 420.4, top: 210.6 }, size, bounds, 8)).toEqual({
      left: 420,
      top: 211,
    });
  });

  it("keeps the top-left at the margin when the viewport is smaller than the window", () => {
    expect(
      clampFloatingPosition(
        { left: 100, top: 90 },
        { width: 530, height: 600 },
        { width: 400, height: 500 },
        8,
      ),
    ).toEqual({ left: 8, top: 8 });
  });

  it("applies drag deltas relative to the starting position and clamps to bounds", () => {
    const size = { width: 320, height: 260 };
    const bounds = { width: 1000, height: 700 };

    expect(
      movedFloatingPosition({ left: 500, top: 200 }, { x: -180, y: 120 }, size, bounds, 8),
    ).toEqual({ left: 320, top: 320 });

    expect(
      movedFloatingPosition({ left: 500, top: 200 }, { x: 400, y: 500 }, size, bounds, 8),
    ).toEqual({ left: 672, top: 432 });
  });
});
