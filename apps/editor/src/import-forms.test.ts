import { describe, expect, it } from "vitest";
import { computeMeterColor } from "./import-forms.ts";

describe("computeMeterColor", () => {
  it("picks green, amber, or red according to HTML meter optimum/low/high regions", () => {
    // Optimum in high region (0.9): high=green, middle=amber, low=red
    expect(computeMeterColor(0.85, 0, 1, 0.3, 0.7, 0.9)).toBe("#16a34a");
    expect(computeMeterColor(0.5, 0, 1, 0.3, 0.7, 0.9)).toBe("#eab308");
    expect(computeMeterColor(0.1, 0, 1, 0.3, 0.7, 0.9)).toBe("#dc2626");

    // Optimum in low region (0.1): low=green, middle=amber, high=red
    expect(computeMeterColor(0.2, 0, 1, 0.3, 0.7, 0.1)).toBe("#16a34a");
    expect(computeMeterColor(0.5, 0, 1, 0.3, 0.7, 0.1)).toBe("#eab308");
    expect(computeMeterColor(0.9, 0, 1, 0.3, 0.7, 0.1)).toBe("#dc2626");

    // Optimum in middle region (default 0.5): middle=green, sides=amber
    expect(computeMeterColor(0.5, 0, 1, 0.3, 0.7, undefined)).toBe("#16a34a");
    expect(computeMeterColor(0.1, 0, 1, 0.3, 0.7, undefined)).toBe("#eab308");
    expect(computeMeterColor(0.9, 0, 1, 0.3, 0.7, undefined)).toBe("#eab308");
  });
});
