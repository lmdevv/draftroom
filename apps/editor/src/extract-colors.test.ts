import { describe, expect, it } from "vitest";
import { extractPaletteFromRgba } from "./extract-colors.ts";

describe("extractPaletteFromRgba", () => {
  it("extracts dominant distinct colors sorted by area and ignores transparent pixels", () => {
    const width = 40;
    const height = 40;
    const rgba = new Uint8ClampedArray(width * height * 4);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;

        if (y < 10) {
          // Fully transparent strip — must be ignored
          rgba[offset] = 255;
          rgba[offset + 1] = 255;
          rgba[offset + 2] = 0;
          rgba[offset + 3] = 0;
        } else if (x < 24) {
          // 60% of opaque area: deep navy #1e3a8a
          rgba[offset] = 0x1e;
          rgba[offset + 1] = 0x3a;
          rgba[offset + 2] = 0x8a;
          rgba[offset + 3] = 255;
        } else if (y < 28) {
          // Coral #e11d48
          rgba[offset] = 0xe1;
          rgba[offset + 1] = 0x1d;
          rgba[offset + 2] = 0x48;
          rgba[offset + 3] = 255;
        } else {
          // Emerald #10b981
          rgba[offset] = 0x10;
          rgba[offset + 1] = 0xb9;
          rgba[offset + 2] = 0x81;
          rgba[offset + 3] = 255;
        }
      }
    }

    const palette = extractPaletteFromRgba(rgba, width, height, 5);
    expect(palette.map((item) => item.hex)).toEqual(["#1e3a8a", "#e11d48", "#10b981"]);
    expect(palette[0]?.share).toBeCloseTo(0.6, 1);
  });

  it("returns an empty palette for completely transparent images", () => {
    const rgba = new Uint8ClampedArray(16 * 16 * 4);
    expect(extractPaletteFromRgba(rgba, 16, 16, 5)).toEqual([]);
  });
});
