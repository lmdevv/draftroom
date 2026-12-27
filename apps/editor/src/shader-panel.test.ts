import { expect, it } from "vitest";
import { shaderDefinition, shaderKinds } from "@draftroom/core";
import { shaderPanelSpecs } from "./shader-panel-spec.ts";
import { cleanSliderValue, neutralMarkFor, snapSliderValue } from "./shader-slider.tsx";
import { joinShaderHex, splitShaderHex } from "./shader-color-row.tsx";

it("maps every shader parameter except the background color into a panel section", () => {
  for (const kind of shaderKinds) {
    const def = shaderDefinition(kind);
    const spec = shaderPanelSpecs[kind];
    expect(spec, kind + " panel spec").toBeDefined();

    const placed = new Set<string>([
      ...(spec.media?.maskParam !== undefined ? [spec.media.maskParam] : []),
      ...(spec.media?.params ?? []),
      ...spec.parameterOrder,
    ]);

    for (const block of spec.blocks) {
      if (block.type === "collapsible") {
        for (const key of block.section.params) placed.add(key);
      } else if (block.type === "group") {
        for (const key of block.params) placed.add(key);
      } else if (block.type === "colors") {
        if (block.section.kind === "single") {
          placed.add(block.section.key);

          if (block.section.last !== undefined) placed.add(block.section.last);
        } else if (block.section.kind === "group") {
          for (const key of block.section.keys) placed.add(key);
        }
      }
    }

    const paramKeys = new Set(def.params.map((param) => param.key));

    // Every referenced key must exist on the shader definition.
    for (const key of placed) {
      expect(paramKeys.has(key), kind + " references unknown param " + key).toBe(true);
    }

    // Every parameter must be placed, except colorBack, which the Fill section shows.
    for (const param of def.params) {
      if (param.key === "colorBack") continue;
      expect(placed.has(param.key), kind + " missing param " + param.key).toBe(true);
    }

    // Multi-color shaders must have a list color section.
    const hasListBlock = spec.blocks.some(
      (block) => block.type === "colors" && block.section.kind === "list",
    );

    expect(hasListBlock, kind + " list color section").toBe(def.colors !== undefined);
  }
});

it("snaps shader slider values near the neutral mark and formats hex/alpha cleanly", () => {
  expect(neutralMarkFor(-1, 1)).toBe(0);
  expect(neutralMarkFor(0, 1)).toBeUndefined();
  expect(neutralMarkFor(0.1, 4, 1)).toBe(1);
  expect(neutralMarkFor(0, 1, 0)).toBeUndefined();

  // On a track of 100 pixels, one pixel is 0.02. The mark holds within 4 pixels.
  expect(snapSliderValue(0.08, -1, 1, 100, 0)).toBe(0);
  expect(snapSliderValue(-0.08, -1, 1, 100, 0)).toBe(0);
  expect(snapSliderValue(0.09, -1, 1, 100, 0)).toBe(0.09);
  expect(snapSliderValue(0.03, -1, 1, 400, 0)).toBe(0.03);
  expect(snapSliderValue(0.25, 0, 1, 100)).toBe(0.25);
  expect(cleanSliderValue(0.1 + 0.2, 0, 1)).toBe(0.3);
  expect(Object.is(cleanSliderValue(-0, -1, 1), 0)).toBe(true);
  expect(cleanSliderValue(1.4, 0, 1)).toBe(1);

  expect(splitShaderHex("#ff3f2ecc")).toEqual({ rgb: "#ff3f2e", alphaPercent: 80 });
  expect(splitShaderHex("#6200fff0")).toEqual({ rgb: "#6200ff", alphaPercent: 94.1 });
  expect(splitShaderHex("#a600ff6e")).toEqual({ rgb: "#a600ff", alphaPercent: 43.1 });
  expect(splitShaderHex("#ffffff")).toEqual({ rgb: "#ffffff", alphaPercent: 100 });

  expect(joinShaderHex("#ff3f2e", 100)).toBe("#ff3f2e");
  expect(joinShaderHex("#ff3f2e", 80)).toBe("#ff3f2ecc");
  expect(joinShaderHex("#ff3f2e", 0)).toBe("#ff3f2e00");
});
