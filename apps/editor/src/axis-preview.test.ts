import { describe, expect, it } from "vitest";
import { FontAxisTag, FontFeatureTag, typographyOf } from "@draftroom/core";
import { axisPreviewSample, axisPreviewStyle } from "./axis-preview.ts";
import type { InspectorAxis } from "./font-inspector.ts";

describe("font axis previews", () => {
  it("uses up to three characters of selected text and falls back to Ag when empty or mixed", () => {
    expect(axisPreviewSample(undefined)).toBe("Ag");
    expect(axisPreviewSample("")).toBe("Ag");
    expect(axisPreviewSample("   \n\t  ")).toBe("Ag");
    expect(axisPreviewSample("Hi")).toBe("Hi");
    expect(axisPreviewSample("  Forma  Studio ")).toBe("For");
    expect(axisPreviewSample("Äöüxyz")).toBe("Äöü");
  });

  it("counts flags, joined emoji and accents as one character", () => {
    expect(axisPreviewSample("🇩🇪🇫🇷🇮🇹🇪🇸")).toBe("🇩🇪🇫🇷🇮🇹");
    expect(axisPreviewSample("👨‍👩‍👧‍👦Family")).toBe("👨‍👩‍👧‍👦Fa");
    expect(axisPreviewSample("e\u0301te\u0301s")).toBe("e\u0301te\u0301");
  });

  it("applies the layer font and variation settings for optical size and custom axes", () => {
    const opsz: InspectorAxis = {
      tag: FontAxisTag.make("opsz"),
      label: "Optical Size",
      min: 8,
      max: 60,
      defaultValue: 14,
      drawn: true,
    };

    const custom: InspectorAxis = {
      tag: FontAxisTag.make("CASL"),
      label: "Casual",
      min: 0,
      max: 1,
      defaultValue: 0,
      drawn: true,
    };

    const typography = {
      ...typographyOf({ bold: false }),
      family: "Source Serif 4 Variable" as const,
      weight: 500,
      axes: { [FontAxisTag.make("GRAD")]: 50 },
      features: { [FontFeatureTag.make("ss01")]: 1 },
    };

    const lowOpsz = axisPreviewStyle(typography, opsz, opsz.min);
    expect(lowOpsz.fontFamily).toContain("Source Serif 4 Variable");
    expect(lowOpsz.fontWeight).toBe(500);
    expect(lowOpsz.fontOpticalSizing).toBe("none");
    expect(lowOpsz.fontVariationSettings).toBe('"GRAD" 50, "opsz" 8');
    expect(lowOpsz.fontFeatureSettings).toBe('"ss01" 1');

    const highCustom = axisPreviewStyle(typography, custom, custom.max);
    expect(highCustom.fontOpticalSizing).toBe("auto");
    expect(highCustom.fontVariationSettings).toBe('"CASL" 1, "GRAD" 50');
  });
});
