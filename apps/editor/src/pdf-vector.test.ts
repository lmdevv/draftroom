import { LocalFamily } from "@draftroom/core";
import { describe, expect, it } from "vitest";
import { FontId } from "./desktop-protocol.ts";
import {
  hasTransparentPixel,
  pdfQualityPresets,
  printPageStyles,
  targetRasterSize,
} from "./pdf-vector.ts";

describe("vector PDF quality and print CSS", () => {
  it("computes downsampled raster dimensions relative to page width without upscaling", () => {
    expect(targetRasterSize(2400, 1200, 400, pdfQualityPresets.high.scale)).toEqual({
      width: 800,
      height: 400,
    });
    expect(targetRasterSize(2400, 1200, 400, pdfQualityPresets.medium.scale)).toEqual({
      width: 600,
      height: 300,
    });
    expect(targetRasterSize(2400, 1200, 400, pdfQualityPresets.low.scale)).toEqual({
      width: 400,
      height: 200,
    });
    // Never upscale images smaller than target width.
    expect(targetRasterSize(300, 150, 400, pdfQualityPresets.high.scale)).toEqual({
      width: 300,
      height: 150,
    });
  });

  it("uses the specified JPEG quality tiers for high, medium and low", () => {
    expect(pdfQualityPresets.high).toMatchObject({ scale: 2, jpegQuality: 0.92 });
    expect(pdfQualityPresets.medium).toMatchObject({ scale: 1.5, jpegQuality: 0.8 });
    expect(pdfQualityPresets.low).toMatchObject({ scale: 1, jpegQuality: 0.6 });
  });

  it("detects transparent pixels so alpha images stay PNG instead of JPEG", () => {
    const opaque = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]);
    const translucent = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128]);
    const transparent = new Uint8ClampedArray([0, 0, 0, 0]);

    expect(hasTransparentPixel(opaque)).toBe(false);
    expect(hasTransparentPixel(translucent)).toBe(true);
    expect(hasTransparentPixel(transparent)).toBe(true);
  });

  it("emits exact CSS @page sizing, print-color-adjust and local @font-face rules", () => {
    const fontId = FontId.make("00000000-0000-4000-8000-000000000001");

    const css = printPageStyles(240, 144, [
      { id: fontId, family: LocalFamily.make("local:Mill Type"), weight: 700, italic: true },
    ]);

    expect(css).toContain("@page { size: 240px 144px; margin: 0; }");
    expect(css).toContain("width: 240px; height: 144px; overflow: hidden;");
    expect(css).toContain("-webkit-print-color-adjust: exact; print-color-adjust: exact;");
    expect(css).toContain('font-family: "local:Mill Type"');
    expect(css).toContain("font-style: italic; font-weight: 700;");
    expect(css).toContain('url("/fonts/00000000-0000-4000-8000-000000000001")');
  });
});
