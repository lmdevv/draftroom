import { LayerId, LocalFamily, newLayer, type Layer } from "@draftroom/core";
import { describe, expect, it } from "vitest";
import { FontId } from "./desktop-protocol.ts";
import { indexScene } from "./geometry.ts";
import {
  backdropWarningText,
  dropShadowWarningText,
  classifyBackdropLayer,
  hasTransparentPixel,
  pdfQualityPresets,
  printPageStyles,
  scaleBackdropFilterCss,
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

  it("scales pixel blur radii in backdrop-filter CSS while leaving percentage and angle filters intact", () => {
    expect(scaleBackdropFilterCss("blur(6px) saturate(150%) hue-rotate(30deg)", 2)).toBe(
      "blur(12px) saturate(150%) hue-rotate(30deg)",
    );
    expect(scaleBackdropFilterCss("blur(8px) brightness(110%)", 1.5)).toBe(
      "blur(12px) brightness(110%)",
    );
  });

  it("classifies supported vs unsupported backdrop-filter layers accurately", () => {
    const rootId = LayerId.make("board");
    const root = newLayer(rootId, "Frame", { x: 0, y: 0, width: 320, height: 200 });

    const glass: Layer = {
      ...newLayer(LayerId.make("glass"), "Frame", { x: 20, y: 80, width: 200, height: 80 }, rootId),
      name: "Glass Card",
      filters: [{ kind: "blur", target: "backdrop", visible: true, value: 8, unit: "px" }],
    };

    const rotated: Layer = {
      ...glass,
      id: LayerId.make("rotated"),
      name: "Tilted Glass",
      rotation: 12,
    };

    const blended: Layer = {
      ...glass,
      id: LayerId.make("blended"),
      name: "Multiply Glass",
      blendMode: "multiply",
    };

    const combined: Layer = {
      ...glass,
      id: LayerId.make("combined"),
      name: "Double Filter",
      filters: [
        { kind: "blur", target: "layer", visible: true, value: 2, unit: "px" },
        { kind: "blur", target: "backdrop", visible: true, value: 8, unit: "px" },
      ],
    };

    const nested: Layer = {
      ...newLayer(
        LayerId.make("nested"),
        "Rectangle",
        { x: 10, y: 10, width: 50, height: 30 },
        glass.id,
      ),
      name: "Nested Glass",
      filters: [{ kind: "blur", target: "backdrop", visible: true, value: 4, unit: "px" }],
    };

    const scene = indexScene({
      version: 1,
      name: "Backdrop",
      layers: [root, glass, nested, rotated, blended, combined],
    });

    expect(classifyBackdropLayer(scene, root, glass)).toEqual({
      kind: "supported",
      filterCss: "blur(8px)",
      blurRadiusPx: 8,
    });
    expect(classifyBackdropLayer(scene, root, rotated)).toEqual({
      kind: "unsupported",
      reason: "rotation or flip",
    });
    expect(classifyBackdropLayer(scene, root, { ...glass, flipX: true })).toEqual({
      kind: "unsupported",
      reason: "rotation or flip",
    });
    expect(classifyBackdropLayer(scene, root, blended)).toEqual({
      kind: "unsupported",
      reason: "blend mode",
    });
    expect(classifyBackdropLayer(scene, root, combined)).toEqual({
      kind: "unsupported",
      reason: "combined layer and backdrop filter",
    });
    expect(classifyBackdropLayer(scene, root, nested)).toEqual({
      kind: "unsupported",
      reason: "nested backdrop filter",
    });
    expect(backdropWarningText("Tilted Glass", "rotation")).toContain("Tilted Glass");
    expect(backdropWarningText("Tilted Glass", "rotation")).toContain("rotation");
    expect(dropShadowWarningText("Harbour")).toContain("Drop shadow on “Harbour”");
    expect(dropShadowWarningText(" ")).toContain("“Layer”");
  });
});
